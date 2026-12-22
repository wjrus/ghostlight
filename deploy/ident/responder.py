"""Serve one ident lookup per TCP connection during Ghostlight's IRC registration."""

from __future__ import annotations

import ipaddress
import os
import re
import selectors
import socket
import time
from collections import deque
from dataclasses import dataclass, field

MAPPER = "/run/ghostlight-ident-map.sock"
LIFETIME = 60
MAP_TIMEOUT = 1.5
READ_TIMEOUT = 2
MATCH_TIMEOUT = 2.5
MAX_ATTEMPTS = 16
MAX_REQUESTS = 32
PER_SECOND = 16
PER_PEER = 8
PAIR = re.compile(rb"[ \t]*([0-9]{1,5})[ \t]*,[ \t]*([0-9]{1,5})[ \t]*\r?")


def ipv4(text: str) -> str:
    address = ipaddress.IPv4Address(text)
    if address.is_unspecified or address.is_multicast or address.is_reserved or str(address) != text:
        raise ValueError("Expected a single IPv4 address")
    return text


def port(text: str) -> int:
    if not re.fullmatch(r"[1-9][0-9]{0,4}", text) or int(text) > 65535:
        raise ValueError("Invalid TCP port")
    return int(text)


def parse_port_aliases(value: str) -> dict[tuple[str, int], int]:
    """Optional per-peer aliases for servers querying an internal listener port."""
    aliases = {}
    if value:
        for rule in value.split(","):
            endpoint, reported = rule.split("=")
            peer, actual = endpoint.split(":")
            key = (ipv4(peer), port(actual))
            alias = port(reported)
            if key in aliases or key[1] == alias:
                raise ValueError("Invalid ident port alias")
            aliases[key] = alias
    return aliases


def line(stream: socket.socket, buffer: bytearray, limit: int) -> bytes | None:
    """One bounded line. Trailing bytes on a private stream invalidate it."""
    data = stream.recv(limit + 1 - len(buffer))
    if not data:
        raise ValueError("Closed stream")
    buffer.extend(data)
    if len(buffer) > limit or b"\n" in buffer[:-1]:
        raise ValueError("Invalid frame")
    if not buffer.endswith(b"\n"):
        return None
    return bytes(buffer[:-1])


@dataclass
class Attempt:
    expires: float
    buffer: bytearray = field(default_factory=bytearray)
    peer: tuple[str, int] | None = None
    mapper: socket.socket | None = None
    map_deadline: float = 0
    public_port: int | None = None
    username: str = ""


def live(stream: socket.socket, attempt: Attempt) -> bool:
    # Even if the selector returned several events together, EOF and any
    # trailing registration bytes must revoke the mapping before a lookup.
    try:
        stream.recv(1, socket.MSG_PEEK)
    except BlockingIOError:
        return time.monotonic() < attempt.expires
    except OSError:
        return False
    return False


@dataclass
class Request:
    peer_ip: str
    expires: float
    # Never let a waiting request attach to a later connection, even if a
    # port or file descriptor is reused. Identity here is the socket object.
    attempts: frozenset[socket.socket]
    buffer: bytearray = field(default_factory=bytearray)
    ports: tuple[int, int] | None = None


class Responder:
    def __init__(self, control: socket.socket, address: str, *, tcp_port: int = 113,
                 mapper: str = MAPPER, port_aliases: str = ""):
        if (control.family != socket.AF_UNIX
                or control.getsockopt(socket.SOL_SOCKET, socket.SO_TYPE) != socket.SOCK_STREAM
                or not control.getsockname()):
            raise ValueError("Expected a bound Unix stream")
        self.address = ipv4(address)
        self.auto_ports = port_aliases == "auto"
        self.port_aliases = {} if self.auto_ports else parse_port_aliases(port_aliases)
        self.tcp_port = tcp_port
        self.mapper_path = mapper
        self.control = control
        self.control.setblocking(False)
        self.selector = selectors.DefaultSelector()
        self.selector.register(control, selectors.EVENT_READ)
        self.listener: socket.socket | None = None
        self.accepting = False
        self.attempts: dict[socket.socket, Attempt] = {}
        self.mappers: dict[socket.socket, Attempt] = {}
        self.requests: dict[socket.socket, Request] = {}
        self.accepted: deque[float] = deque()

    def _begin(self, stream: socket.socket) -> None:
        if len(self.attempts) >= MAX_ATTEMPTS:
            stream.close()
            return
        if self.listener is None:
            listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            try:
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                listener.setblocking(False)
                listener.bind((self.address, self.tcp_port))
                listener.listen(MAX_REQUESTS)
            except OSError:
                listener.close()
                stream.close()
                return
            self.listener = listener
        self.attempts[stream] = Attempt(time.monotonic() + LIFETIME)
        self.selector.register(stream, selectors.EVENT_READ)
        try:
            stream.sendall(b"READY\n")
        except OSError:
            self._end(stream)

    def _end(self, stream: socket.socket) -> None:
        attempt = self.attempts.pop(stream)
        self._unmap(attempt)
        self.selector.unregister(stream)
        stream.close()
        if self.auto_ports:
            # A query waiting for other dials cannot move to a different
            # connection when a possible match goes away.
            for client, request in list(self.requests.items()):
                if stream not in request.attempts:
                    continue
                if attempt.peer and attempt.peer[0] != request.peer_ip:
                    continue
                if request.ports is None or attempt.public_port in (None, request.ports[0]):
                    self._finish(client)
        if not self.attempts and self.listener:
            if self.accepting:
                self.selector.unregister(self.listener)
            self.listener.close()
            self.listener = None
            self.accepting = False
            for client in list(self.requests):
                self._finish(client)

    def _register(self, stream: socket.socket, attempt: Attempt) -> None:
        # Once registered, *any* readability (including EOF) revokes it.
        if attempt.peer is not None:
            self._end(stream)
            return
        try:
            raw = line(stream, attempt.buffer, 96)
            if raw is None:
                return
            local, source, peer, remote, username = raw.decode("ascii").split(" ")
            ipv4(local)
            port(source)
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,30}", username):
                raise ValueError("Invalid IRC username")
            attempt.peer = (ipv4(peer), port(remote))
        except (ValueError, OSError):
            self._end(stream)
            return
        if not live(stream, attempt):
            self._end(stream)
            return
        attempt.buffer.clear()
        # This is the only path to the mapper. Never pass a username or
        # any bytes supplied by a public connection to the privileged service.
        mapper = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            mapper.setblocking(False)
            mapper.connect(self.mapper_path)
            mapper.sendall(raw.rsplit(b" ", 1)[0] + b"\n")
        except OSError:
            mapper.close()
            return
        attempt.mapper = mapper
        attempt.username = username
        attempt.map_deadline = time.monotonic() + MAP_TIMEOUT
        self.mappers[mapper] = attempt
        self.selector.register(mapper, selectors.EVENT_READ)

    def _unmap(self, attempt: Attempt) -> None:
        if attempt.mapper is not None:
            mapper = attempt.mapper
            self.selector.unregister(mapper)
            del self.mappers[mapper]
            mapper.close()
            attempt.mapper = None
            attempt.buffer.clear()
            if attempt.public_port is None:
                attempt.username = ""

    def _mapped(self, mapper: socket.socket, attempt: Attempt) -> None:
        try:
            raw = line(mapper, attempt.buffer, 24)
            if raw is None:
                return
            address, external = raw.decode("ascii").split(" ")
            if address == self.address and time.monotonic() < attempt.map_deadline:
                attempt.public_port = port(external)
        except (ValueError, OSError):
            # EOF, an invalid mapping or an unavailable mapper means no match.
            attempt.public_port = None
        self._unmap(attempt)

    def _admit(self, client: socket.socket, peer_ip: str) -> None:
        now = time.monotonic()
        self.accepted.append(now)
        try:
            local_ip = client.getsockname()[0]
        except OSError:
            client.close()
            return
        if (local_ip != self.address
                or sum(item.peer_ip == peer_ip for item in self.requests.values()) >= PER_PEER):
            client.close()
            return
        self.requests[client] = Request(peer_ip, now + READ_TIMEOUT, frozenset(self.attempts))
        self.selector.register(client, selectors.EVENT_READ)

    def _query(self, client: socket.socket, request: Request) -> None:
        try:
            raw = line(client, request.buffer, 64)
            if raw is None or time.monotonic() >= request.expires:
                return
        except (ValueError, OSError):
            self._finish(client)
            return
        self.selector.unregister(client)
        match = PAIR.fullmatch(raw)
        request.ports = (int(match[1]), int(match[2])) if match else (0, 0)
        if not all(1 <= value <= 65535 for value in request.ports):
            self._finish(client, "ERROR : INVALID-PORT")
        else:
            request.expires = time.monotonic() + MATCH_TIMEOUT

    def _finish(self, client: socket.socket, reply: str = "ERROR : NO-USER") -> None:
        request = self.requests.pop(client)
        with client:
            if request.ports is None:
                self.selector.unregister(client)
                return
            local, remote = request.ports
            try:
                client.sendall(f"{local} , {remote} : {reply}\r\n".encode("ascii"))
            except OSError:
                # A short write or disconnect ends this one-shot request.
                return

    def _answer(self, client: socket.socket, request: Request, now: float) -> None:
        if request.ports is None:
            if now >= request.expires:
                self._finish(client)
            return
        local, remote = request.ports
        matches = []
        dialing = False
        mapping = False
        for stream, attempt in self.attempts.items():
            if attempt.peer is None:
                dialing |= stream in request.attempts
            # In auto mode even an apparent exact match could be another
            # listener's internal port. Count all mappings for this peer.
            elif attempt.peer[0] == request.peer_ip and (
                self.auto_ports
                or attempt.peer[1] == remote
                or self.port_aliases.get(attempt.peer) == remote
            ):
                if attempt.mapper is not None:
                    mapping = True
                elif self.auto_ports and attempt.public_port is None:
                    # A failed mapping could hide a client port collision.
                    self._finish(client)
                    return
                elif attempt.public_port == local:
                    matches.append(stream)
        if len(matches) > 1 or now >= request.expires:
            self._finish(client)
            return
        # Without a reliable server port, an unresolved original dial
        # could still claim the same peer and translated client port.
        if mapping or (dialing and (self.auto_ports or not matches)):
            return
        if matches and matches[0] in request.attempts:
            stream = matches[0]
            attempt = self.attempts[stream]
            if live(stream, attempt):
                # ircu rejects OTHER as an opaque identifier. This Linux host
                # returns a usable IRC username for the matching connection.
                self._finish(client, "USERID : UNIX :" + attempt.username)
                return
        self._finish(client)

    def step(self, timeout: float | None = None) -> None:
        now = time.monotonic()
        while self.accepted and self.accepted[0] <= now - 1:
            self.accepted.popleft()
        deadlines = [entry.expires for entry in self.attempts.values()]
        deadlines.extend(entry.map_deadline for entry in self.mappers.values())
        deadlines.extend(entry.expires for entry in self.requests.values())
        if self.listener:
            # Stop polling the public listener while throttled. The private
            # control socket, mapper replies and expirations remain responsive.
            if len(self.accepted) >= PER_SECOND:
                deadlines.append(self.accepted[0] + 1)
            enabled = len(self.accepted) < PER_SECOND and len(self.requests) < MAX_REQUESTS
            if enabled != self.accepting:
                if enabled:
                    self.selector.register(self.listener, selectors.EVENT_READ)
                else:
                    self.selector.unregister(self.listener)
                self.accepting = enabled
        if timeout is not None:
            deadlines.append(now + timeout)
        delay = max(0.0, min(deadlines) - now) if deadlines else None
        for key, _ in self.selector.select(delay):
            stream = key.fileobj
            if stream is self.control or stream is self.listener:
                try:
                    child, address = stream.accept()
                except (BlockingIOError, ConnectionAbortedError):
                    continue
                child.setblocking(False)
                if stream is self.control:
                    self._begin(child)
                else:
                    self._admit(child, address[0])
            elif stream in self.attempts:
                self._register(stream, self.attempts[stream])
            elif stream in self.mappers:
                self._mapped(stream, self.mappers[stream])
            elif stream in self.requests:
                self._query(stream, self.requests[stream])
        now = time.monotonic()
        for stream, attempt in list(self.attempts.items()):
            if now >= attempt.expires:
                self._end(stream)
            elif attempt.mapper and now >= attempt.map_deadline:
                self._unmap(attempt)
        for client, request in list(self.requests.items()):
            self._answer(client, request, now)

    def close(self) -> None:
        for stream in list(self.attempts):
            self._end(stream)
        self.selector.close()


def main() -> None:
    if (os.geteuid() == 0 or os.getenv("LISTEN_PID") != str(os.getpid())
            or os.getenv("LISTEN_FDS") != "1"):
        raise SystemExit("Expected non-root socket activation")
    try:
        with socket.socket(fileno=3) as control:
            if not control.getsockopt(socket.SOL_SOCKET, socket.SO_ACCEPTCONN):
                raise ValueError("Expected a listening socket")
            control.set_inheritable(False)
            responder = Responder(control, os.getenv("IDENT_ADDRESS", ""),
                                  port_aliases=os.getenv("IDENT_PORT_ALIASES", ""))
            try:
                while True:
                    responder.step()
            finally:
                responder.close()
    except (OSError, ValueError):
        raise SystemExit("Ident service configuration or socket failure") from None


if __name__ == "__main__":
    main()
