"""Linux integration check. Run only in a disposable, empty network namespace."""

import os
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

# These addresses must never leave the private loopback-only test namespace.
INTERNAL = "172.20.0.2"
EXTERNAL = "192.0.0.10"
PEER = "192.0.0.9"
FOUND = "USERID : UNIX :radio"
MISSING = "ERROR : NO-USER"


def configure() -> None:
    if (sys.platform != "linux" or os.geteuid() != 0 or not __debug__
            or os.path.samefile("/proc/self/ns/net", "/proc/1/ns/net")
            or [name for _, name in socket.if_nameindex()] != ["lo"]):
        raise SystemExit("Run with sudo unshare --net in a new namespace on a Linux host")
    ip = "/usr/sbin/ip"
    subprocess.run([ip, "link", "set", "lo", "up"], check=True)
    for address in (INTERNAL, EXTERNAL, PEER):
        subprocess.run([ip, "addr", "add", address + "/32", "dev", "lo"], check=True)
    # Change the port intentionally. Matching just the container port must fail.
    rules = f"""
table ip test_ident {{
    chain translate {{
        type nat hook postrouting priority srcnat;
        ip saddr {INTERNAL} ip daddr {PEER} tcp dport 6697 snat to {EXTERNAL}:55001
    }}
}}
"""
    subprocess.run(["/usr/sbin/nft", "-f", "-"], input=rules, text=True, check=True)


def verify(path: str, aliases: str) -> None:
    import mapper
    import responder

    with socket.socket(socket.AF_UNIX) as control, socket.socket(socket.AF_UNIX) as mapping:
        control.bind(path + "/control")
        control.listen()
        mapping.bind(path + "/map")
        mapping.listen()
        mapping.settimeout(1)
        with closing(responder.Responder(
            control, EXTERNAL, mapper=path + "/map", port_aliases=aliases
        )) as service:
            def advance(predicate):
                deadline = time.monotonic() + 3
                while not predicate():
                    assert time.monotonic() < deadline, "Timed out waiting for responder"
                    service.step(0.05)

            def check_reply(source, port, remote, expected):
                with socket.create_connection((EXTERNAL, 113), 2, (source, 0)) as query:
                    query.sendall(f"{port},{remote}\r\n".encode())
                    advance(lambda: bool(service.requests))
                    advance(lambda: not service.requests)
                    assert query.recv(128) == f"{port} , {remote} : {expected}\r\n".encode()

            with socket.socket(socket.AF_UNIX) as attempt:
                attempt.settimeout(1)
                attempt.connect(path + "/control")
                advance(lambda: service.listener is not None)
                assert attempt.recv(32) == b"READY\n"
                # Ask before the control stream supplies the original connection.
                reported = 7001 if aliases == "auto" else 6697
                with socket.create_connection((EXTERNAL, 113), 2, (PEER, 0)) as early:
                    early.sendall(f"55001,{reported}\r\n".encode())
                    advance(lambda: bool(service.requests))
                    attempt.sendall(f"{INTERNAL} 44001 {PEER} 6697 radio\n".encode())
                    advance(lambda: bool(service.mappers))
                    with mapping.accept()[0] as request:
                        request.settimeout(1)
                        facts = request.recv(64)
                        assert facts == f"{INTERNAL} 44001 {PEER} 6697\n".encode()
                        request.sendall(mapper.lookup(mapper.parse(facts)))
                    advance(lambda: not service.requests)
                    assert early.recv(128) == f"55001 , {reported} : {FOUND}\r\n".encode()
                for remote in (6697, 7000, 7001):
                    allowed = remote != 7001 or aliases == "auto"
                    check_reply(PEER, 55001, remote, FOUND if allowed else MISSING)
                    check_reply(PEER, 44001, remote, MISSING)
                    check_reply(INTERNAL, 55001, remote, MISSING)
            advance(lambda: service.listener is None)
            with socket.socket() as test:
                assert test.connect_ex((EXTERNAL, 113)) != 0


if __name__ == "__main__":
    configure()
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    # Compare both policies against the same live source translation.
    with socket.create_server((PEER, 6697)) as irc, socket.socket() as outbound:
        outbound.settimeout(2)
        outbound.bind((INTERNAL, 44001))
        outbound.connect((PEER, 6697))
        peer, address = irc.accept()
        with peer:
            assert address == (EXTERNAL, 55001)
            for aliases in (f"{PEER}:6697=7000", "auto"):
                with tempfile.TemporaryDirectory() as directory:
                    verify(directory, aliases)
    print("Manual and automatic port checks, early query, peer and listener shutdown passed.")
