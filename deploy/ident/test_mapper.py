"""Offline synthetic conntrack datagrams. No kernel or internet access."""

import struct
import sys
import unittest
from configparser import ConfigParser
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import mapper


# The two IETF protocol anycast addresses are classified as global by
# ipaddress. They appear only as bytes in fixtures, never as socket targets.
LINE = b"172.19.0.4 48879 192.0.0.9 6697\n"
FLOW = mapper.parse(LINE)
LOCAL, PEER, HOST = b"\xac\x13\x00\x04", b"\xc0\x00\x00\x09", b"\xc0\x00\x00\x0a"


def nla(kind, value):
    return struct.pack("=HH", 4 + len(value), kind) + value + b"\0" * (-len(value) % 4)


def pair(source, sport, dest, dport, protocol=6):
    ip = nla(1, source) + nla(2, dest)
    tcp = (
        nla(1, bytes([protocol]))
        + nla(2, struct.pack(">H", sport))
        + nla(3, struct.pack(">H", dport))
    )
    return nla(0x8001, ip) + nla(0x8002, tcp)


def packet(
    *,
    original=pair(LOCAL, 48879, PEER, 6697),
    reply=pair(PEER, 6697, HOST, 40002),
    tcp_state=3,
    status=0x19E,
    kind=0x100,
    flags=2,
    seq=1,
    recipient=1234,
    family=2,
    extra=b"",
):
    payload = (
        bytes((family, 0, 0, 0))
        + nla(0x8001, original)
        + nla(0x8002, reply)
        + nla(3, struct.pack(">I", status))
        + nla(0x8004, nla(0x8001, nla(1, bytes([tcp_state]))))
        + nla(7, struct.pack(">I", 50))  # timeout, irrelevant here
        + extra
    )
    return struct.pack("=IHHII", 16 + len(payload), kind, flags, seq, recipient) + payload


class MapperTests(unittest.TestCase):
    def test_activation_is_local_and_uses_the_installed_mapper(self):
        config = ConfigParser(interpolation=None)
        for name in ("ghostlight-ident-map.socket", "ghostlight-ident-map@.service"):
            config.read_string(Path(__file__).with_name(name).read_text(encoding="utf-8"))
        listener = config["Socket"]
        self.assertEqual(listener["ListenStream"], "/run/ghostlight-ident-map.sock")
        self.assertEqual(listener["SocketGroup"], "ghostlight-ident")
        self.assertEqual(listener["SocketMode"], "0660")
        self.assertTrue(listener.getboolean("Accept"))
        service = config["Service"]
        self.assertEqual(
            service["ExecStart"],
            "/usr/bin/python3 -I -B -S /usr/local/lib/ghostlight-ident/mapper.py",
        )
        self.assertEqual(service["StandardInput"], "socket")
        self.assertEqual(service["StandardOutput"], "socket")
        self.assertEqual(service["StandardError"], "null")
        self.assertTrue(service.getboolean("DynamicUser"))
        self.assertEqual(service["RestrictAddressFamilies"], "AF_NETLINK")
        self.assertEqual(service["CapabilityBoundingSet"], "CAP_NET_ADMIN")
        self.assertEqual(service["AmbientCapabilities"], "CAP_NET_ADMIN")

    def test_invalid_input_never_contacts_netlink_or_echoes(self):
        for line in (
            b"", LINE[:-1], LINE[:-1] + b"\r\n", b" " + LINE, b"x" * 100,
            LINE.replace(b" ", b"\t"), LINE.replace(b"48879", b"+100"),
            LINE.replace(b"48879", b"0"), LINE.replace(b"6697", b"65536"),
            LINE.replace(b"6697", b"06697"), LINE.replace(b"6697", b"6\xff97"),
            LINE.replace(b"172.19.0.4", b"127.0.0.1"),
            LINE.replace(b"172.19.0.4", b"192.0.0.10"),
            LINE.replace(b"192.0.0.9", b"::1"), LINE.replace(b"192.0.0.9", b"10.0.0.1"),
            LINE.replace(b"192.0.0.9", b"224.0.0.1"),
        ):
            with self.subTest(line=line), patch.object(mapper, "lookup") as lookup:
                self.run_mapper(line).assert_not_called()
                lookup.assert_not_called()

    def run_mapper(self, line=LINE):
        with (
            patch.object(sys, "stdin", SimpleNamespace(buffer=BytesIO(line))),
            patch.object(mapper.os, "write") as write,
        ):
            mapper.main()
            return write

    def test_exact_single_get(self):
        with (
            patch.object(mapper.socket, "AF_NETLINK", 16, create=True),
            patch.object(mapper.socket, "socket") as create,
        ):
            sock = create.return_value.__enter__.return_value
            sock.getsockname.return_value = (1234, 0)
            sock.recvmsg.return_value = (packet(), [], 0, (0, 0))
            self.run_mapper(LINE + LINE).assert_called_once_with(1, b"192.0.0.10 40002\n")
            create.assert_called_once_with(16, mapper.socket.SOCK_RAW, 12)
            sock.bind.assert_called_once_with((0, 0))
            sock.recvmsg.assert_called_once_with(8192)
            payload = b"\x02\0\0\0" + nla(0x8001, pair(LOCAL, 48879, PEER, 6697))
            # CT_GET with only NLM_F_REQUEST. No multipart dump flags.
            header = struct.pack("=IHHII", 72, 0x101, 1, 1, 1234)
            sock.sendto.assert_called_once_with(header + payload, (0, 0))

    def test_translated_and_preserved_ports(self):
        for port in (1, 48879, 65535):
            data = packet(reply=pair(PEER, 6697, HOST, port), flags=0)
            self.assertEqual(mapper.mapping(data, 1234, FLOW), f"192.0.0.10 {port}\n".encode())

    def test_only_exact_live_source_translation(self):
        for data in (
            packet(original=pair(LOCAL, 48878, PEER, 6697)),
            packet(original=pair(b"\x0a\0\0\1", 48879, PEER, 6697)),
            packet(original=pair(LOCAL, 48879, HOST, 6697)),
            packet(original=pair(LOCAL, 48879, PEER, 6698)),
            packet(original=pair(LOCAL, 48879, PEER, 6697, 17)),
            packet(reply=pair(PEER, 6697, HOST, 40002, 17)),
            packet(reply=pair(HOST, 6697, HOST, 40002)),
            packet(reply=pair(PEER, 6698, HOST, 40002)),
            packet(reply=pair(PEER, 6697, LOCAL, 40002)),
            packet(reply=pair(PEER, 6697, HOST, 0)),
            packet(status=0x18E), packet(status=0x39E), packet(status=0x1BE),
            packet(tcp_state=2), packet(tcp_state=4),
            packet(kind=2), packet(flags=0x10), packet(recipient=1),
            packet(seq=2), packet(family=10), packet()[:-1], packet() + packet(),
            packet(extra=nla(3, b"\0" * 4)), packet(extra=b"\0" * 4),
        ):
            with self.subTest(data=data), self.assertRaises(ValueError):
                mapper.mapping(data, 1234, FLOW)

    def test_kernel_errors_spoofs_truncation_and_timeout_fail_closed(self):
        with (
            patch.object(mapper.socket, "AF_NETLINK", 16, create=True),
            patch.object(mapper.socket, "socket") as create,
        ):
            sock = create.return_value.__enter__.return_value
            sock.getsockname.return_value = (1234, 0)
            for result in (
                (packet(), [], 0, (77, 0)),
                (packet(), [], 0x20, (0, 0)),
                (packet(kind=2), [], 0, (0, 0)),
                (b"", [], 0, (0, 0)),
                (packet(original=b""), [], 0, (0, 0)),
                TimeoutError(), PermissionError(),
            ):
                sock.recvmsg.side_effect = [result]
                self.run_mapper().assert_not_called()


if __name__ == "__main__":
    unittest.main()
