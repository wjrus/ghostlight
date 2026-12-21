"""Only Unix sockets in a private directory and kernel-selected loopback ports."""

import select
import socket
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import responder
else:
    import responder

HOST = "127.0.0.1"
FACTS = b"172.22.0.8 41111 127.0.0.1 6697"
QUERY = b"52222 , 6697\r\n"
MAPPING = b"127.0.0.1 52222\n"
FOUND = b"52222 , 6697 : USERID : UNIX :radio_1\r\n"
MISSING = b"52222 , 6697 : ERROR : NO-USER\r\n"
ALIASES = "127.0.0.1:6697=7000,127.0.0.2:6697=7001"
ALIAS_QUERY = b"52222,7000\r\n"
ALIAS_FOUND = b"52222 , 7000 : USERID : UNIX :radio_1\r\n"
ALIAS_MISSING = b"52222 , 7000 : ERROR : NO-USER\r\n"


def readable(stream):
    return bool(select.select([stream], [], [], 0)[0])


class ResponderTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(directory.cleanup)
        self.control = self.listener(directory.name + "/app")
        self.mapper = self.listener(directory.name + "/map")
        self.service = None
        self.start()
        self.addCleanup(lambda: self.service.close())
        clock = patch.object(responder, "time")
        self.now = clock.start().monotonic
        self.now.return_value = 100
        self.addCleanup(clock.stop)

    def start(self, aliases=""):
        if self.service is not None:
            self.service.close()
        self.service = responder.Responder(
            self.control, HOST, tcp_port=0, mapper=self.mapper.getsockname(), port_aliases=aliases
        )

    def track(self, stream):
        stream.settimeout(0.5)
        self.addCleanup(stream.close)
        return stream

    def listener(self, path):
        stream = self.track(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM))
        stream.bind(path)
        stream.listen()
        return stream

    def pump(self, count=3):
        for _ in range(count):
            self.service.step(0.002)

    def begin(self):
        stream = self.track(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM))
        stream.connect(self.control.getsockname())
        self.pump()
        self.assertEqual(stream.recv(16), b"READY\n")
        return stream

    def client(self, data=QUERY):
        destination = self.service.listener.getsockname()
        self.assertEqual(destination[0], HOST)
        self.assertGreater(destination[1], 1024)
        stream = self.track(socket.create_connection(destination, timeout=0.5))
        if data:
            stream.sendall(data)
        self.pump()
        return stream

    def mapping(self, app, facts=FACTS, name=b"radio_1"):
        app.sendall(facts + b" " + name + b"\n")
        self.pump()
        mapper = self.track(self.mapper.accept()[0])
        self.assertEqual(mapper.recv(100), facts + b"\n")
        return mapper

    def register(self, facts=FACTS, name=b"radio_1", reply=MAPPING):
        app = self.begin()
        mapper = self.mapping(app, facts, name)
        if reply:
            mapper.sendall(reply)
        mapper.close()
        self.pump()
        return app

    def test_only_one_numeric_address_and_a_listening_unix_socket(self):
        self.assertIsNone(self.service.listener)
        for address in ["", "0.0.0.0", "localhost", "1.2.3", "::1", "224.0.0.1"]:
            with self.assertRaises(ValueError):
                responder.Responder(self.control, address, tcp_port=0)
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as invalid:
            with self.assertRaises(ValueError):
                responder.Responder(invalid, HOST, tcp_port=0)

    def test_busy_public_port_and_excess_attempts_never_get_ready(self):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as busy:
            busy.bind((HOST, 0))
            busy.listen()
            self.service.tcp_port = busy.getsockname()[1]
            app = self.track(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM))
            app.connect(self.control.getsockname())
            self.pump()
            self.assertEqual(app.recv(16), b"")
            self.assertIsNone(self.service.listener)
        for _ in range(responder.MAX_ATTEMPTS):
            self.begin()
        extra = self.track(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM))
        extra.connect(self.control.getsockname())
        self.pump()
        self.assertEqual(extra.recv(16), b"")
        self.assertEqual(len(self.service.attempts), responder.MAX_ATTEMPTS)

    def test_ready_before_dial_and_fragmented_early_query(self):
        app = self.begin()
        client = self.client(b"\t52222,")
        client.sendall(b" 6697 \r\n")
        app.sendall(FACTS[:5])
        self.pump()
        self.assertFalse(readable(client))
        self.assertFalse(readable(self.mapper))
        app.sendall(FACTS[5:] + b" radio_1\n")
        self.pump()
        mapper = self.track(self.mapper.accept()[0])
        self.assertEqual(mapper.recv(100), FACTS + b"\n")
        mapper.sendall(MAPPING[:-1])
        self.pump()
        self.assertFalse(readable(client))
        mapper.sendall(b"\n")
        self.pump()
        self.assertEqual(client.recv(100), FOUND)
        self.assertEqual(client.recv(1), b"")
        self.assertEqual(mapper.recv(1), b"")
        self.assertEqual(self.client().recv(100), FOUND)
        self.assertFalse(readable(self.mapper))

    def test_public_ip_and_both_ports_must_match_not_the_private_port(self):
        app = self.register()
        for ports in [b"41111,6697", b"6697,52222", b"52222,6667", b"52222,7000"]:
            reply = self.client(ports + b"\r\n").recv(100)
            self.assertTrue(reply.endswith(b" : ERROR : NO-USER\r\n"))
        self.assertFalse(readable(self.mapper))
        app.close()
        self.pump()
        other = self.register(facts=b"172.22.0.8 41111 127.0.0.2 6697")
        self.assertEqual(self.client().recv(100), MISSING)
        other.close()
        self.pump()
        self.register(reply=b"127.0.0.2 52222\n")
        self.assertEqual(self.client().recv(100), MISSING)

    def test_port_aliases_are_explicit_and_unambiguous(self):
        self.assertEqual(responder.parse_port_aliases(""), {})
        self.assertEqual(responder.parse_port_aliases(ALIASES), {
            (HOST, 6697): 7000, ("127.0.0.2", 6697): 7001,
        })
        for value in [
            "*:6697=7000", "localhost:6697=7000", "0.0.0.0:6697=7000",
            "127.0.0.1:6697", "127.0.0.1:6697=*", "127.0.0.1:6697=6697",
            "127.0.0.1:0=7000", "127.0.0.1:65536=7000",
            "127.0.0.1:6697=0", "127.0.0.1:6697=65536",
            ALIASES + ",", ALIASES + ",127.0.0.1:6697=7000",
            ALIASES + ",127.0.0.1:6697=7002",
        ]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                responder.parse_port_aliases(value)

    def test_port_alias_still_requires_peer_and_translated_source(self):
        self.start(ALIASES)
        app = self.begin()
        early = self.client(ALIAS_QUERY)
        mapper = self.mapping(app)  # Asserts the original 6697 tuple reaches conntrack.
        self.assertFalse(readable(early))
        mapper.sendall(MAPPING)
        self.pump()
        self.assertEqual(early.recv(100), ALIAS_FOUND)
        self.assertEqual(self.client().recv(100), FOUND)
        for query in (b"41111,7000\r\n", b"52223,7000\r\n", b"52222,7001\r\n"):
            self.assertTrue(self.client(query).recv(100).endswith(b"ERROR : NO-USER\r\n"))
        app.close()
        self.pump()
        self.register(facts=b"172.22.0.8 41111 127.0.0.2 6697")
        self.assertEqual(self.client(ALIAS_QUERY).recv(100), ALIAS_MISSING)
        self.assertTrue(self.client(b"52222,7001\r\n").recv(100).endswith(b"ERROR : NO-USER\r\n"))
        self.assertFalse(readable(self.mapper))

    def test_port_alias_and_direct_match_cannot_displace_each_other(self):
        self.start(ALIASES)
        first = self.register()
        mapper = self.mapping(self.begin(), b"172.22.0.9 43333 127.0.0.1 7000", b"other")
        waiting = self.client(ALIAS_QUERY)
        self.assertFalse(readable(waiting))
        mapper.sendall(MAPPING)
        self.pump()
        self.assertEqual(waiting.recv(100), ALIAS_MISSING)
        self.assertEqual(self.client(ALIAS_QUERY).recv(100), ALIAS_MISSING)
        self.assertEqual(self.client().recv(100), FOUND)
        first.close()
        self.pump()
        self.assertEqual(self.client().recv(100), MISSING)  # No reverse alias.
        self.assertEqual(self.client(ALIAS_QUERY).recv(100),
                         b"52222 , 7000 : USERID : UNIX :other\r\n")

    def test_auto_accepts_changed_server_port_only_for_verified_peer_and_client(self):
        for invalid in ("AUTO", "auto," + ALIASES, ALIASES + ",auto"):
            with self.assertRaises(ValueError):
                responder.Responder(self.control, HOST, tcp_port=0, port_aliases=invalid)
        self.start("auto")
        app = self.begin()
        early = self.client(ALIAS_QUERY)
        mapper = self.mapping(app)
        self.assertFalse(readable(early))
        mapper.sendall(MAPPING)
        self.pump()
        self.assertEqual(early.recv(100), ALIAS_FOUND)
        self.assertEqual(self.client().recv(100), FOUND)
        for query in (b"41111,7000", b"52223,7000", b"7000,52222"):
            self.assertTrue(self.client(query + b"\r\n").recv(100).endswith(b"ERROR : NO-USER\r\n"))
        for query in (b"52222,0", b"52222,65536", b"52222,*"):
            reply = self.client(query + b"\r\n").recv(100)
            self.assertTrue(reply.endswith(b"ERROR : INVALID-PORT\r\n"))
        app.close()
        self.pump()
        self.register(facts=b"172.22.0.8 41111 127.0.0.2 6697")
        self.assertEqual(self.client(ALIAS_QUERY).recv(100), ALIAS_MISSING)
        self.assertFalse(readable(self.mapper))

    def test_auto_waits_for_possible_collision_across_server_ports(self):
        self.start("auto")
        self.register()
        other = self.begin()
        waiting = self.client(ALIAS_QUERY)
        self.assertFalse(readable(waiting))
        mapper = self.mapping(other, b"172.22.0.9 43333 127.0.0.1 6667", b"other")
        self.assertFalse(readable(waiting))
        mapper.sendall(MAPPING)
        self.pump()
        self.assertEqual(waiting.recv(100), ALIAS_MISSING)
        self.assertEqual(self.client().recv(100), MISSING)
        other.close()
        self.pump()
        self.assertEqual(self.client(ALIAS_QUERY).recv(100), ALIAS_FOUND)

    def test_auto_distinguishes_client_ports_and_rejects_failed_mapping(self):
        self.start("auto")
        self.register()
        other = b"172.22.0.9 43333 127.0.0.1 6667"
        self.register(other, b"other", b"127.0.0.1 53333\n")
        self.assertEqual(self.client(ALIAS_QUERY).recv(100), ALIAS_FOUND)
        self.assertEqual(self.client(b"53333,7000\r\n").recv(100),
                         b"53333 , 7000 : USERID : UNIX :other\r\n")
        self.register(b"172.22.0.9 45555 127.0.0.1 6668", b"unknown", reply=b"")
        self.assertEqual(self.client(ALIAS_QUERY).recv(100), ALIAS_MISSING)

    def test_auto_waiting_request_cannot_switch_to_another_registration(self):
        self.start("auto")
        first = self.register()
        other = self.begin()
        waiting = self.client(ALIAS_QUERY)
        self.assertFalse(readable(waiting))
        first.close()
        self.pump()
        mapper = self.mapping(other, b"172.22.0.9 43333 127.0.0.1 6667", b"other")
        mapper.sendall(MAPPING)
        self.pump()
        self.assertEqual(waiting.recv(100), ALIAS_MISSING)
        self.assertEqual(self.client(ALIAS_QUERY).recv(100),
                         b"52222 , 7000 : USERID : UNIX :other\r\n")

    def test_auto_does_not_guess_when_a_dial_stalls_or_closes(self):
        self.start("auto")
        self.register()
        other = self.begin()
        stalled = self.client(ALIAS_QUERY)
        self.now.return_value += responder.MATCH_TIMEOUT
        self.pump()
        self.assertEqual(stalled.recv(100), ALIAS_MISSING)
        waiting = self.client(ALIAS_QUERY)
        other.close()
        self.pump()
        self.assertEqual(waiting.recv(100), ALIAS_MISSING)
        self.assertEqual(self.client(ALIAS_QUERY).recv(100), ALIAS_FOUND)

    def test_ambiguity_disconnect_and_extra_registration_bytes(self):
        first = self.register()
        second = self.register(facts=b"172.22.0.9 43333 127.0.0.1 6697", name=b"other")
        self.assertEqual(self.client().recv(100), MISSING)
        second.close()
        self.pump()
        self.assertEqual(self.client().recv(100), FOUND)
        public = self.service.listener.getsockname()
        first.sendall(b"another request\n")
        self.pump()
        self.assertIsNone(self.service.listener)
        with self.assertRaises(OSError):
            socket.create_connection(public, timeout=0.25)
        self.service.tcp_port = public[1]
        app = self.register()
        self.assertEqual(self.client().recv(100), FOUND)
        app.close()
        self.pump()
        self.assertIsNone(self.service.listener)

    def test_only_current_attempts_can_answer_waiting_query(self):
        original = self.begin()
        client = self.client()
        self.register()
        original.close()
        self.pump()
        self.assertEqual(client.recv(100), MISSING)
        self.assertEqual(self.client().recv(100), FOUND)

    def test_stalled_dial_does_not_block_exact_mapping(self):
        self.begin()
        self.register()
        self.assertEqual(self.client().recv(100), FOUND)
        mapper = self.mapping(self.begin(), facts=b"172.22.0.9 43333 127.0.0.1 6697")
        waiting = self.client()
        self.assertFalse(readable(waiting))
        mapper.sendall(MAPPING)
        self.pump()
        self.assertEqual(waiting.recv(100), MISSING)

    def test_closed_or_expired_attempt_never_contacts_mapper(self):
        app = self.begin()
        app.sendall(FACTS + b" radio_1\n")
        app.close()
        self.pump()
        self.assertFalse(readable(self.mapper))
        app = self.begin()
        self.now.return_value += responder.LIFETIME
        app.sendall(FACTS + b" radio_1\n")
        self.pump()
        self.assertFalse(readable(self.mapper))
        self.assertIsNone(self.service.listener)

    def test_cancellation_while_mapping_never_publishes(self):
        app = self.begin()
        mapper = self.mapping(app)
        client = self.client()
        mapper.sendall(MAPPING)
        app.close()
        self.pump()
        self.assertEqual(client.recv(100), MISSING)
        self.assertIsNone(self.service.listener)
        self.assertFalse(self.service.mappers)

    def test_malformed_or_unmapped_results_never_fall_back(self):
        for data in [b"", b"127.0.0.1 0\n", b"127.0.0.1 65536\n", b"alias 52222\n",
                     MAPPING + b"x", b"127.0.0.1 52222 extra username\n"]:
            app = self.register(reply=data)
            self.assertEqual(self.client().recv(100), MISSING)
            app.close()
            self.pump()
        self.mapper.close()
        app = self.begin()
        app.sendall(FACTS + b" radio_1\n")
        self.pump()
        self.assertEqual(self.client().recv(100), MISSING)

    def test_malformed_private_frames_do_not_reach_mapper(self):
        for value in [FACTS + b" name with spaces\n", FACTS + b" name:extra\n",
                      FACTS + b" user\r\n", FACTS + b" \xff\n", FACTS + b" user\nsecond\n",
                      FACTS + b" " + b"a" * 31 + b"\n", b"1.2.3.4 1 host 6697 test\n",
                      b"1.2.3.4 0 4.3.2.1 6697 test\n", b"1.2.3.4 1 4.3.2.1 65536 test\n",
                      b"x" * 97]:
            app = self.begin()
            app.sendall(value)
            self.pump()
            self.assertIsNone(self.service.listener)
            self.assertFalse(readable(self.mapper))

    def test_malformed_public_queries_never_reach_mapper(self):
        self.register()
        for query in [b"0,6697", b"65536,6697", b"-1,6697", b"52222,0", b"junk", b"1\t2,3"]:
            reply = self.client(query + b"\r\n").recv(100)
            self.assertTrue(reply.endswith(b" : ERROR : INVALID-PORT\r\n"))
        for query in [b"1" * 65, QUERY + QUERY]:
            self.assertEqual(self.client(query).recv(100), b"")
        self.assertFalse(readable(self.mapper))

    def test_deadlines_are_absolute_for_read_mapping_and_attempt(self):
        app = self.begin()
        client = self.client(b"5")
        waiting = self.client()
        self.now.return_value += responder.READ_TIMEOUT
        self.pump()
        self.assertEqual(client.recv(100), b"")
        self.now.return_value += responder.MATCH_TIMEOUT
        self.pump()
        self.assertEqual(waiting.recv(100), MISSING)
        mapper = self.mapping(app)
        self.now.return_value += responder.MAP_TIMEOUT
        self.pump()
        self.assertEqual(mapper.recv(1), b"")
        self.assertEqual(self.client().recv(100), MISSING)
        self.now.return_value = 100 + responder.LIFETIME
        self.pump()
        self.assertIsNone(self.service.listener)
        self.assertEqual(app.recv(1), b"")

    def test_peer_and_rate_bounds_preserve_control_responsiveness(self):
        app = self.begin()
        for _ in range(responder.PER_PEER + 1):
            self.client(b"")
        self.assertEqual(len(self.service.requests), responder.PER_PEER)
        for _ in range(responder.PER_SECOND - responder.PER_PEER):
            self.client(b"")
        self.assertEqual(len(self.service.accepted), responder.PER_SECOND)
        self.assertFalse(self.service.accepting)
        self.now.return_value += 1
        self.pump()
        self.assertTrue(self.service.accepting)
        app.close()
        self.pump()
        self.assertIsNone(self.service.listener)
        self.assertFalse(self.service.requests)


if __name__ == "__main__":
    unittest.main()
