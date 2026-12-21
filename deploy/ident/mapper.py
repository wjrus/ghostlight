"""Resolve one live Docker TCP tuple to its host SNAT endpoint for ident."""

import os
import socket
import struct
import sys
from ipaddress import IPv4Address, IPv4Network
from typing import NamedTuple


class Flow(NamedTuple):
    source: IPv4Address
    sport: int
    destination: IPv4Address
    dport: int


PRIVATE = tuple(map(IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def public(address: IPv4Address) -> bool:
    return address.is_global and not address.is_multicast and not address.is_reserved


def parse(line: bytes) -> Flow:
    if not line.endswith(b"\n") or len(line) > 44:
        raise ValueError("invalid record")
    local, sport, peer, dport = line[:-1].split(b" ")
    for field in (sport, dport):
        if (
            not field.isdigit()
            or len(field) > 5
            or field.startswith(b"0")
            or int(field) > 65535
        ):
            raise ValueError("invalid TCP port")
    flow = Flow(
        IPv4Address(local.decode("ascii")), int(sport),
        IPv4Address(peer.decode("ascii")), int(dport),
    )
    if not any(flow.source in subnet for subnet in PRIVATE) or not public(flow.destination):
        raise ValueError("not outbound Docker IPv4")
    return flow


# Linux UAPI: netlink.h, netfilter/nfnetlink{,_conntrack}.h,
# nf_conntrack_common.h and nf_conntrack_tcp.h. Headers use native byte
# order. TCP ports, IPv4 addresses and conntrack status use network order.
NETLINK_NETFILTER = 12
CT_NEW, CT_GET = 0x100, 0x101  # NFNL_SUBSYS_CTNETLINK
REQUEST, MULTI = 1, 2
HEADER = struct.Struct("=IHHII")  # nlmsghdr
V4 = bytes((socket.AF_INET, 0, 0, 0))  # nfgenmsg: IPv4, version 0, default zone
ATTR = struct.Struct("=HH")
NESTED = 1 << 15
ORIGINAL, REPLY, STATUS, PROTOINFO = 1, 2, 3, 4
IP, PROTO = 1, 2
SRC, DST = 1, 2
NUMBER, SPORT, DPORT = 1, 2, 3
TCP, TCP_STATE = 1, 1
ESTABLISHED = b"\x03"
SEEN_REPLY, CONFIRMED, SRC_NAT, DST_NAT, SRC_NAT_DONE, DYING = 2, 8, 16, 32, 128, 512


def attribute(kind: int, data: bytes) -> bytes:
    return ATTR.pack(ATTR.size + len(data), kind) + data + bytes(-len(data) % 4)


def request(flow: Flow, port_id: int) -> bytes:
    ip = attribute(SRC, flow.source.packed) + attribute(DST, flow.destination.packed)
    proto = (
        attribute(NUMBER, bytes([socket.IPPROTO_TCP]))
        + attribute(SPORT, struct.pack("!H", flow.sport))
        + attribute(DPORT, struct.pack("!H", flow.dport))
    )
    pair = attribute(IP | NESTED, ip) + attribute(PROTO | NESTED, proto)
    payload = V4 + attribute(ORIGINAL | NESTED, pair)
    # No dump, subscription, counters reset or wildcard fallback. Each
    # fresh socket sends exactly one ordinary GET with sequence number 1.
    return HEADER.pack(HEADER.size + len(payload), CT_GET, REQUEST, 1, port_id) + payload


def attributes(data: bytes) -> dict[int, bytes]:
    result = {}
    offset = 0
    while offset < len(data):
        size, kind = ATTR.unpack_from(data, offset)
        kind &= 0x3FFF  # remove NLA_F_NESTED and NLA_F_NET_BYTEORDER
        end = offset + size
        if size < ATTR.size or end > len(data) or kind in result:
            raise ValueError("invalid attribute")
        result[kind] = data[offset + ATTR.size : end]
        offset = (end + 3) & ~3
    if offset != len(data):
        raise ValueError("missing attribute padding")
    return result


def tcp_tuple(data: bytes) -> Flow:
    pair = attributes(data)
    ip, proto = attributes(pair[IP]), attributes(pair[PROTO])
    if proto[NUMBER] != bytes([socket.IPPROTO_TCP]):
        raise ValueError("expected TCP")
    return Flow(
        IPv4Address(ip[SRC]),
        struct.unpack("!H", proto[SPORT])[0],
        IPv4Address(ip[DST]),
        struct.unpack("!H", proto[DPORT])[0],
    )


def mapping(data: bytes, port_id: int, flow: Flow) -> bytes:
    length, kind, flags, seq, recipient = HEADER.unpack_from(data)
    # ctnetlink_fill_info may set NLM_F_MULTI even for a single GET.
    if (
        length != len(data)
        or kind != CT_NEW
        or flags not in (0, MULTI)
        or seq != 1
        or recipient != port_id
        or data[HEADER.size : HEADER.size + 4] != V4
    ):
        raise ValueError("unexpected reply")
    fields = attributes(data[HEADER.size + 4 :])
    state = attributes(attributes(fields[PROTOINFO])[TCP])[TCP_STATE]
    status = struct.unpack("!I", fields[STATUS])[0]
    required = SEEN_REPLY | CONFIRMED | SRC_NAT | SRC_NAT_DONE
    if state != ESTABLISHED or status & required != required or status & (DST_NAT | DYING):
        raise ValueError("not a live outbound source mapping")
    reply = tcp_tuple(fields[REPLY])
    if (
        tcp_tuple(fields[ORIGINAL]) != flow
        or (reply.source, reply.sport) != (flow.destination, flow.dport)
        or not public(reply.destination)
        or not reply.dport
    ):
        raise ValueError("tuple mismatch")
    return f"{reply.destination} {reply.dport}\n".encode("ascii")


def lookup(flow: Flow) -> bytes:
    if not hasattr(socket, "AF_NETLINK"):
        raise OSError("Linux netlink unavailable")
    with socket.socket(socket.AF_NETLINK, socket.SOCK_RAW, NETLINK_NETFILTER) as sock:
        sock.settimeout(0.4)
        sock.bind((0, 0))
        port_id = sock.getsockname()[0]
        sock.sendto(request(flow, port_id), (0, 0))
        data, _, flags, sender = sock.recvmsg(8192)
        if flags or sender != (0, 0):
            raise ValueError("truncated or non-kernel reply")
        return mapping(data, port_id, flow)


def main() -> None:
    try:
        line = sys.stdin.buffer.readline(45)
        os.write(1, lookup(parse(line)))
    except (OSError, ValueError, KeyError, struct.error):
        # EOF is the only failure response. Never log queries or mappings.
        return


if __name__ == "__main__":
    main()
