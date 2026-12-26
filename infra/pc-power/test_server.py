"""python -m unittest (los del socket necesitan Linux; en Windows se saltan)."""
import http.client
import json
import os
import socket
import stat
import subprocess
import tempfile
import threading
import unittest
from unittest import mock

import server
from server import Config, Power, PowerError

CFG = Config(mac=bytes.fromhex("02005e000001"), host="192.0.2.10", user="u", broadcast="192.0.2.255", secrets="/s")


class Fake:
    def __init__(self, online: bool) -> None:
        self.online, self.now, self.ran, self.sent, self.fail = online, 0.0, [], 0, None
        self.power = Power(CFG, probe=lambda _: self.online, ssh=self.ssh, send=self.send, clock=lambda: self.now)

    def ssh(self, _cfg, action):
        if self.fail:
            raise self.fail
        self.ran.append(action)

    def send(self, _cfg):
        self.sent += 1


class ConfigTest(unittest.TestCase):
    def test_packet(self):
        packet = server.magic_packet(server.parse_mac("02-00-5E-00-00-01"))
        self.assertEqual(len(packet), 102)
        self.assertEqual(packet, b"\xff" * 6 + bytes.fromhex("02005e000001") * 16)

    def test_env(self):
        self.assertIsNone(Config.from_env({}))
        cfg = Config.from_env({"PC_MAC": "02:00:5e:00:00:01", "PC_HOST": "192.0.2.10"})
        self.assertEqual((cfg.broadcast, cfg.user), ("192.0.2.255", "avyra-power"))
        for bad in ({"PC_MAC": "zz", "PC_HOST": "192.0.2.10"}, {"PC_MAC": "02005e000001", "PC_HOST": "-oProxyCommand=x"}):
            with self.assertRaises(ValueError):
                Config.from_env(bad)


class PowerTest(unittest.TestCase):
    def setUp(self):
        # Sin seguimiento en segundo plano salvo en sus propias pruebas.
        patcher = mock.patch.object(Power, "_follow")
        patcher.start()
        self.addCleanup(patcher.stop)

    def refuses(self, fake, action, code):
        with self.assertRaises(PowerError) as ctx:
            fake.power.act(action)
        self.assertEqual(ctx.exception.code, code)

    def test_status_never_wakes(self):
        f = Fake(False)
        for _ in range(5):
            self.assertEqual(f.power.status(), {"online": False, "pending": None, "failed": None})
        self.assertEqual(f.sent, 0)

    def test_wake_until_online(self):
        f = Fake(False)
        self.assertEqual(f.power.act("wake")["pending"], {"action": "wake", "remainingSeconds": 180})
        self.assertEqual(f.sent, 1)
        self.refuses(f, "wake", "busy")
        f.online = True
        self.assertEqual(f.power.status(), {"online": True, "pending": None, "failed": None})

    def test_wake_gives_up_and_can_retry(self):
        f = Fake(False)
        f.power.act("wake")
        f.now = 180
        self.assertEqual(f.power.status(), {"online": False, "pending": None, "failed": "wake"})
        self.assertIsNone(f.power.act("wake")["failed"])
        self.assertEqual(f.sent, 2)

    def watch(self, fake, step, ticks):
        """Ejecuta el seguimiento con un reloj simulado; `ticks` cambia el PC por el camino."""
        def sleep(_):
            fake.now += step
            ticks(fake)
        with mock.patch.object(server.time, "sleep", sleep):
            fake.power._watch(fake.power._pending)

    def test_wake_repeats_for_a_minute_and_stops_when_online(self):
        f = Fake(False)
        f.power.act("wake")
        self.watch(f, 5, lambda f: setattr(f, "online", f.now >= 100))
        self.assertEqual(f.sent, 1 + 12)
        self.assertIsNone(f.power.status()["pending"])

    def test_suspend_is_settled_with_the_tab_closed(self):
        f = Fake(True)
        f.power.act("suspend")
        self.watch(f, 5, lambda f: setattr(f, "online", False))
        f.now, f.online = 9999, True
        self.assertEqual(f.power.status(), {"online": True, "pending": None, "failed": None})

    def test_wake_when_already_on_sends_nothing(self):
        f = Fake(True)
        self.assertIsNone(f.power.act("wake")["pending"])
        self.assertEqual(f.sent, 0)

    def test_suspend(self):
        f = Fake(True)
        self.assertEqual(f.power.act("suspend")["pending"]["action"], "suspend")
        self.assertEqual(f.ran, ["suspend"])
        f.online = False
        self.assertIsNone(f.power.status()["pending"])

    def test_offline_pc_is_not_contacted(self):
        f = Fake(False)
        self.refuses(f, "suspend", "offline")
        self.refuses(f, "shutdown", "offline")
        self.assertEqual(f.ran, [])

    def test_shutdown_countdown_and_cancel(self):
        f = Fake(True)
        self.refuses(f, "cancel", "nothing_to_cancel")
        f.power.act("shutdown")
        f.now = 20
        self.assertEqual(f.power.status()["pending"], {"action": "shutdown", "remainingSeconds": 40})
        self.assertEqual(f.power.act("cancel"), {"online": True, "pending": None, "failed": None})
        self.assertEqual(f.ran, ["shutdown", "cancel"])

    def test_shutdown_cancelled_at_the_pc(self):
        f = Fake(True)
        f.power.act("shutdown")
        f.now = 239
        self.assertEqual(f.power.status()["pending"]["remainingSeconds"], 0)
        f.now = 240
        self.assertEqual(f.power.status()["failed"], "shutdown")

    def test_ssh_failure_leaves_nothing_pending(self):
        f = Fake(True)
        f.fail = PowerError("ssh_failed", 502)
        self.refuses(f, "suspend", "ssh_failed")
        self.assertIsNone(f.power.status()["pending"])


class SshTest(unittest.TestCase):
    def run_with(self, **kw):
        with mock.patch.object(server.subprocess, "run", **kw) as run:
            server.run_ssh(CFG, "suspend")
            return run

    def test_only_an_explicit_ok_counts(self):
        done = lambda code, out: subprocess.CompletedProcess([], code, out, "x")
        args = self.run_with(return_value=done(0, "OK suspend\r\n")).call_args[0][0]
        self.assertEqual(args[-2:], ["u@192.0.2.10", "suspend"])
        self.assertIn("StrictHostKeyChecking=yes", args)
        for result, code in ((done(255, ""), "ssh_failed"), (done(1, "DENIED"), "refused"), (done(0, "OK shutdown"), "refused")):
            with self.assertLogs("pc-power"), self.assertRaises(PowerError) as ctx:
                self.run_with(return_value=result)
            self.assertEqual(ctx.exception.code, code)

    def test_timeout(self):
        with self.assertRaises(PowerError) as ctx:
            self.run_with(side_effect=subprocess.TimeoutExpired("ssh", 15))
        self.assertEqual(ctx.exception.code, "timeout")


@unittest.skipUnless(hasattr(socket, "AF_UNIX"), "sin sockets Unix")
class SocketTest(unittest.TestCase):
    def start(self, power):
        path = os.path.join(tempfile.mkdtemp(), "s")
        srv = server.serve(path, power)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return path

    def call(self, path, method, url):
        conn = http.client.HTTPConnection("x")
        conn.sock = socket.socket(socket.AF_UNIX)
        conn.sock.connect(path)
        conn.request(method, url)
        res = conn.getresponse()
        body = json.loads(res.read())
        conn.close()
        return res.status, body

    def test_routes(self):
        f = Fake(True)
        path = self.start(f.power)
        self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o660)
        self.assertEqual(self.call(path, "GET", "/status")[1]["online"], True)
        self.assertEqual(self.call(path, "GET", "/suspend"), (404, {"error": "not_found"}))
        self.assertEqual(self.call(path, "POST", "/format"), (404, {"error": "not_found"}))
        self.assertEqual(self.call(path, "POST", "/cancel"), (409, {"error": "nothing_to_cancel"}))
        self.assertEqual(self.call(path, "POST", "/suspend")[0], 200)
        self.assertEqual(f.ran, ["suspend"])

    def test_not_configured(self):
        path = self.start(None)
        self.assertEqual(self.call(path, "GET", "/status"), (503, {"error": "not_configured"}))
        self.assertEqual(self.call(path, "POST", "/wake"), (503, {"error": "not_configured"}))


if __name__ == "__main__":
    unittest.main()
