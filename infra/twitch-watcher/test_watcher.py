"""Pruebas sin red: python -m unittest discover infra/twitch-watcher"""

import asyncio
import base64
import json
import unittest
from datetime import datetime, timezone

import watcher

TARGET = {"login": "canal", "channelId": "1", "streamId": "2", "gameName": "Juego", "gameId": "3"}
MEDIA = "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\nhttps://cdn.example/a.ts\n#EXTINF:2.0,\nb.ts\n"


class FakeTwitch:
    def __init__(self):
        self.token = "secreto"
        self.playlist = MEDIA
        self.heads: list[str] = []
        self.minutes = 0

    async def variant_url(self, login):
        return "https://cdn.example/v/index.m3u8?sig=firmado"

    async def request(self, method, url, **_):
        if method == "HEAD":
            self.heads.append(url)
            return 200, ""
        return 200, self.playlist

    async def minute(self, target):
        self.minutes += 1
        return True


class PlaylistTest(unittest.TestCase):
    def test_segments_resolve_against_the_playlist(self):
        self.assertEqual(
            watcher.playlist_urls(MEDIA, "https://cdn.example/v/index.m3u8"),
            ["https://cdn.example/a.ts", "https://cdn.example/v/b.ts"],
        )

    def test_master_takes_variants(self):
        master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8\n"
        self.assertEqual(
            watcher.playlist_urls(master, "https://u.example/x.m3u8", master=True),
            ["https://u.example/low.m3u8"],
        )

    def test_anything_else_is_empty(self):
        for text in ("", "<html>", "#EXTM3U\nsuelto.ts\n", "#EXTM3U\n#EXTINF:2,\nftp://x/a\n"):
            self.assertEqual(watcher.playlist_urls(text, "https://cdn.example/i.m3u8"), [])


class TargetTest(unittest.TestCase):
    def test_accepts_and_normalises(self):
        self.assertEqual(watcher.parse_target({**TARGET, "login": "CANAL"}), TARGET)
        self.assertIsNone(watcher.parse_target(None))

    def test_rejects_anything_that_could_bend_a_url(self):
        for bad in ({**TARGET, "login": "a/../b"}, {**TARGET, "streamId": "x"}, {}, "canal"):
            with self.assertRaises(ValueError):
                watcher.parse_target(bad)

    def test_spade_payload(self):
        form = watcher.spade_form(TARGET, 7, datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc))
        event = json.loads(base64.b64decode(form["data"]))[0]
        self.assertEqual(event["event"], "minute-watched")
        self.assertEqual(event["properties"]["user_id"], 7)
        self.assertEqual(event["properties"]["broadcast_id"], "2")


class LeaseTest(unittest.TestCase):
    def test_expires_unless_renewed(self):
        now = [0.0]
        lease = watcher.Lease(180, clock=lambda: now[0])
        lease.set(TARGET)
        now[0] = 179
        self.assertEqual(lease.current(), TARGET)
        lease.set(TARGET)
        now[0] = 358
        self.assertEqual(lease.current(), TARGET)
        now[0] = 360
        self.assertIsNone(lease.current())


class BalanceTest(unittest.TestCase):
    def test_found_wherever_it_is(self):
        body = {"data": {"community": {"channel": {"self": {"communityPoints": {"balance": 40}}}}}}
        self.assertEqual(watcher.find_balance(body), 40)
        self.assertIsNone(watcher.find_balance({"data": None}))


class WatcherTest(unittest.TestCase):
    def run_steps(self, twitch, times):
        async def go():
            subject = watcher.Watcher(twitch, watcher.Lease())
            subject.set_target(TARGET)
            for _ in range(times):
                await subject.step(TARGET)
            return subject.status()

        return asyncio.run(go())

    def test_each_segment_is_asked_once_and_one_minute_is_sent(self):
        twitch = FakeTwitch()
        status = self.run_steps(twitch, 3)
        self.assertEqual(len(twitch.heads), 2)
        self.assertEqual(twitch.minutes, 1)
        self.assertEqual(status["minutes"], 1)

    def test_status_carries_no_secret(self):
        text = json.dumps(self.run_steps(FakeTwitch(), 1))
        self.assertNotIn("secreto", text)
        self.assertNotIn("firmado", text)

    def test_broken_playlist_sends_no_minute(self):
        twitch = FakeTwitch()
        twitch.playlist = "<html>"
        with self.assertRaises(watcher.WatchError):
            self.run_steps(twitch, 1)
        self.assertEqual(twitch.minutes, 0)


if __name__ == "__main__":
    unittest.main()
