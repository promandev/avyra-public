"""Ve un directo de Twitch como lo hace el minero de drops, sin descargar vídeo.

Cada diez segundos pide la lista de segmentos del directo y hace un HEAD a los
nuevos; una vez por minuto manda el evento de «minuto visto». Usa la sesión que
guarda el minero (volumen de sólo lectura), para que el token no pase nunca por
la aplicación web. No escribe en el registro ni el token ni las URL firmadas.

API en la red interna:
  POST /target  {"target": {login, channelId, streamId, gameName, gameId} | null}
  GET  /status
El objetivo caduca a los tres minutos si la app no lo renueva.

Prueba a mano:  python watcher.py --probe <canal> --control 10 --minutes 15
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime, timezone
from urllib.parse import urlencode, urljoin, urlsplit

COOKIES_PATH = os.environ.get("MINER_COOKIES", "/miner-data/cookies.jar")
# No `PORT`: la imagen del minero ya la define con el suyo.
PORT = int(os.environ.get("WATCHER_PORT", "8090"))

# El token que guarda el minero se emitió para la app de Android.
ANDROID_CLIENT_ID = "kd1unb4b3q4t58fwlpcbzcbnm76a8fp"
ANDROID_UA = (
    "Dalvik/2.1.0 (Linux; U; Android 16; SM-S911B Build/TP1A.220624.014) "
    "tv.twitch.android.app/25.3.0/2503006"
)
WEB_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko"
WEB_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
)
GQL_URL = "https://gql.twitch.tv/gql"
PLAYBACK_TOKEN_HASH = "__TWITCH_QUERY_HASH__"
POINTS_HASH = "__TWITCH_QUERY_HASH__"
FALLBACK_SPADE_URL = "https://beacon.twitch.tv/track"
SPADE_PATTERN = re.compile(r'"beacon_?url": ?"(https://[^"]+)"', re.I)
SETTINGS_PATTERN = re.compile(r'src="(https://[\w.]+/config/settings\.[0-9a-f]{32}\.js)"', re.I)

POLL_SECONDS = 10
SPADE_SECONDS = 59
LEASE_SECONDS = 180
SEEN_LIMIT = 256
LOGIN_PATTERN = re.compile(r"[a-z0-9_]{1,25}")

log = logging.getLogger("watcher")


class WatchError(Exception):
    """Fallo con un código corto, apto para enseñar y registrar."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


# ─── Lógica pura ────────────────────────────────────────────────────────────


def playlist_urls(playlist: str, base: str, *, master: bool = False) -> list[str]:
    """Direcciones de una lista HLS: variantes si `master`, segmentos si no."""
    if not playlist.lstrip().startswith("#EXTM3U"):
        return []
    tag = "#EXT-X-STREAM-INF:" if master else "#EXTINF:"
    urls: list[str] = []
    pending = False
    for raw in playlist.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            pending = pending or line.startswith(tag)
            continue
        if not pending:
            return []
        url = urljoin(base, line)
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username:
            return []
        urls.append(url)
        pending = False
    return [] if pending else urls


def parse_target(data: object) -> dict | None:
    """Valida el canal pedido; lo que venga mal se rechaza entero."""
    if data is None:
        return None
    if not isinstance(data, dict):
        raise ValueError("target")
    login = str(data.get("login") or "").lower()
    channel_id = str(data.get("channelId") or "")
    stream_id = str(data.get("streamId") or "")
    if not LOGIN_PATTERN.fullmatch(login) or not channel_id.isdigit() or not stream_id.isdigit():
        raise ValueError("target")
    return {
        "login": login,
        "channelId": channel_id,
        "streamId": stream_id,
        "gameName": str(data.get("gameName") or "")[:200],
        "gameId": str(data.get("gameId") or "")[:32],
    }


def spade_form(target: dict, user_id: int, now: datetime) -> dict:
    payload = [
        {
            "event": "minute-watched",
            "properties": {
                "broadcast_id": target["streamId"],
                "channel_id": target["channelId"],
                "channel": target["login"],
                "client_time": now.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
                "game": target["gameName"],
                "game_id": target["gameId"],
                "hidden": False,
                "is_live": True,
                "live": True,
                "location": "channel",
                "logged_in": True,
                "minutes_logged": 1,
                "muted": False,
                "player": "site",
                "user_id": int(user_id),
            },
        }
    ]
    raw = json.dumps(payload, separators=(",", ":")).encode("utf8")
    return {"data": base64.b64encode(raw).decode("ascii")}


class Lease:
    """Canal pedido por la app, que caduca si deja de renovarlo."""

    def __init__(self, seconds: int = LEASE_SECONDS, clock=time.monotonic):
        self.seconds = seconds
        self.clock = clock
        self._target: dict | None = None
        self._until = 0.0

    def set(self, target: dict | None) -> None:
        self._target = target
        self._until = self.clock() + self.seconds if target else 0.0

    def current(self) -> dict | None:
        if self._target and self.clock() >= self._until:
            self._target = None
        return self._target


def find_balance(data: object) -> int | None:
    """Saldo de puntos dentro de la respuesta de `ChannelPointsContext`."""
    if isinstance(data, dict):
        points = data.get("communityPoints")
        if isinstance(points, dict) and isinstance(points.get("balance"), int):
            return points["balance"]
        values = data.values()
    elif isinstance(data, list):
        values = data
    else:
        return None
    for value in values:
        found = find_balance(value)
        if found is not None:
            return found
    return None


# ─── Red ────────────────────────────────────────────────────────────────────


class Twitch:
    def __init__(self, http):
        self.http = http
        self.token = ""
        self.user_id = 0
        self.device_id = ""
        self.session_id = secrets.token_hex(8)
        self._spade: tuple[float, str] | None = None

    async def request(self, method: str, url: str, *, timeout: float = 8, **kwargs) -> tuple[int, str]:
        import aiohttp

        try:
            async with self.http.request(
                method, url, timeout=aiohttp.ClientTimeout(total=timeout), **kwargs
            ) as response:
                return response.status, "" if method == "HEAD" else await response.text()
        except (aiohttp.ClientError, asyncio.TimeoutError) as err:
            # Sólo el tipo: el mensaje de aiohttp puede llevar la URL firmada.
            log.info("red: %s en %s", type(err).__name__, urlsplit(url).hostname)
            raise WatchError("network") from None

    async def login(self) -> None:
        """Lee la sesión del minero y la valida contra Twitch."""
        import aiohttp
        from yarl import URL

        jar = aiohttp.CookieJar()
        try:
            jar.load(COOKIES_PATH)
        except Exception:
            raise WatchError("no_session") from None
        cookies = jar.filter_cookies(URL("https://www.twitch.tv"))
        if "auth-token" not in cookies:
            raise WatchError("no_session")
        token = cookies["auth-token"].value
        status, text = await self.request(
            "GET", "https://id.twitch.tv/oauth2/validate",
            headers={"Authorization": f"OAuth {token}"},
        )
        data = json.loads(text) if status == 200 else {}
        if data.get("client_id") != ANDROID_CLIENT_ID or not str(data.get("user_id", "")).isdigit():
            raise WatchError("no_session")
        self.token = token
        self.user_id = int(data["user_id"])
        self.device_id = cookies["unique_id"].value if "unique_id" in cookies else secrets.token_hex(16)

    async def gql(self, operation: str, sha: str, variables: dict) -> dict:
        status, text = await self.request(
            "POST", GQL_URL,
            headers={
                "Client-Id": ANDROID_CLIENT_ID,
                "Authorization": f"OAuth {self.token}",
                "User-Agent": ANDROID_UA,
                "X-Device-Id": self.device_id,
                "Client-Session-Id": self.session_id,
                "Origin": "https://www.twitch.tv",
                "Referer": "https://www.twitch.tv",
            },
            json={
                "operationName": operation,
                "extensions": {"persistedQuery": {"version": 1, "sha256Hash": sha}},
                "variables": variables,
            },
        )
        if status == 401:
            self.token = ""
            raise WatchError("no_session")
        if status != 200:
            raise WatchError("twitch")
        return json.loads(text)

    async def variant_url(self, login: str) -> str:
        body = await self.gql(
            "PlaybackAccessToken", PLAYBACK_TOKEN_HASH,
            {"isLive": True, "isVod": False, "login": login, "platform": "web",
             "playerType": "site", "vodID": ""},
        )
        token = (body.get("data") or {}).get("streamPlaybackAccessToken") or {}
        if not token.get("value") or not token.get("signature"):
            raise WatchError("playback_token")
        query = urlencode({"sig": token["signature"], "token": token["value"]})
        master = f"https://usher.ttvnw.net/api/channel/hls/{login}.m3u8?{query}"
        status, text = await self.request("GET", master, headers={"User-Agent": ANDROID_UA})
        variants = playlist_urls(text, master, master=True) if status == 200 else []
        if not variants:
            raise WatchError("playlist")
        # La última suele ser sólo audio o la de menor tasa.
        return variants[-1]

    async def spade_url(self, login: str) -> str:
        if self._spade and time.monotonic() - self._spade[0] < 6 * 3600:
            return self._spade[1]
        try:
            _, html = await self.request("GET", f"https://www.twitch.tv/{login}", headers={"User-Agent": WEB_UA})
            match = SPADE_PATTERN.search(html)
            if not match and (settings := SETTINGS_PATTERN.search(html)):
                _, script = await self.request("GET", settings.group(1), headers={"User-Agent": WEB_UA})
                match = SPADE_PATTERN.search(script)
        except WatchError:
            match = None
        if not match:
            return FALLBACK_SPADE_URL
        self._spade = (time.monotonic(), match.group(1))
        return match.group(1)

    async def minute(self, target: dict) -> bool:
        status, _ = await self.request(
            "POST", await self.spade_url(target["login"]),
            data=spade_form(target, self.user_id, datetime.now(timezone.utc)),
            headers={"User-Agent": ANDROID_UA, "X-Device-Id": self.device_id},
        )
        return status == 204

    async def balance(self, login: str) -> int | None:
        return find_balance(await self.gql("ChannelPointsContext", POINTS_HASH, {"channelLogin": login}))


class Watcher:
    def __init__(self, twitch: Twitch, lease: Lease):
        self.twitch = twitch
        self.lease = lease
        self.wake = asyncio.Event()
        self.key: tuple[str, str] | None = None
        self.variant = ""
        self.seen: dict[str, None] = {}
        self.minutes = 0
        self.last_spade: float | None = None
        self.last_segment_at: str | None = None
        self.error: str | None = None

    def set_target(self, target: dict | None) -> None:
        previous = self.lease.current()
        self.lease.set(target)
        if (previous or {}).get("streamId") != (target or {}).get("streamId"):
            self.wake.set()

    def status(self) -> dict:
        target = self.lease.current()
        same = target is not None and self.key == (target["login"], target["streamId"])
        return {
            "target": target["login"] if target else None,
            "minutes": self.minutes if same else 0,
            "lastSegmentAt": self.last_segment_at if same else None,
            "error": self.error if target else None,
        }

    async def step(self, target: dict) -> None:
        """Una pasada: segmentos nuevos y, si toca, el minuto."""
        key = (target["login"], target["streamId"])
        if key != self.key:
            self.key, self.variant, self.minutes = key, "", 0
            self.seen.clear()
            self.last_spade = self.last_segment_at = None
        if not self.twitch.token:
            await self.twitch.login()
        if not self.variant:
            self.variant = await self.twitch.variant_url(target["login"])
        status, playlist = await self.twitch.request("GET", self.variant, headers={"User-Agent": ANDROID_UA})
        segments = playlist_urls(playlist, self.variant) if status == 200 else []
        if not segments:
            self.variant = ""
            raise WatchError("playlist")
        for url in segments:
            if url in self.seen:
                continue
            status, _ = await self.twitch.request("HEAD", url, timeout=3, headers={"User-Agent": ANDROID_UA})
            if status != 200:
                self.variant = ""
                raise WatchError("segments")
            self.seen[url] = None
            if len(self.seen) > SEEN_LIMIT:
                del self.seen[next(iter(self.seen))]
        self.last_segment_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        if self.last_spade is None or time.monotonic() - self.last_spade >= SPADE_SECONDS:
            self.last_spade = time.monotonic()
            if not await self.twitch.minute(target):
                raise WatchError("telemetry")
            self.minutes += 1

    async def run(self) -> None:
        while True:
            self.wake.clear()
            target = self.lease.current()
            started = time.monotonic()
            if target:
                try:
                    await self.step(target)
                    self.error = None
                except WatchError as err:
                    if err.code != self.error:
                        log.warning("%s: %s", target["login"], err.code)
                    self.error = err.code
                except Exception as err:  # el bucle no puede morir
                    log.warning("%s: %s", target["login"], type(err).__name__)
                    self.error = "internal"
            try:
                await asyncio.wait_for(self.wake.wait(), max(1, POLL_SECONDS - (time.monotonic() - started)))
            except asyncio.TimeoutError:
                pass


# ─── Servidor y prueba a mano ───────────────────────────────────────────────


async def serve() -> None:
    import aiohttp
    from aiohttp import web

    async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar()) as http:
        watcher = Watcher(Twitch(http), Lease())

        async def get_status(_request):
            return web.json_response(watcher.status())

        async def post_target(request):
            try:
                body = await request.json()
                target = parse_target(body["target"])
            except (ValueError, KeyError, TypeError):
                return web.json_response({"error": "invalid_target"}, status=400)
            watcher.set_target(target)
            return web.json_response(watcher.status())

        app = web.Application(client_max_size=4096)
        app.add_routes([web.get("/status", get_status), web.post("/target", post_target)])
        runner = web.AppRunner(app, access_log=None)
        await runner.setup()
        await web.TCPSite(runner, "0.0.0.0", PORT).start()
        log.info("escuchando en %s", PORT)
        await watcher.run()


async def probe(login: str, control: float, minutes: float) -> None:
    """Mide los puntos del canal antes y después de verlo."""
    import aiohttp

    async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar()) as http:
        twitch = Twitch(http)
        await twitch.login()
        _, text = await twitch.request(
            "POST", GQL_URL, headers={"Client-Id": WEB_CLIENT_ID},
            json={"query": f'query{{user(login:"{login}"){{id stream{{id game{{id name}}}}}}}}'},
        )
        user = (json.loads(text).get("data") or {}).get("user") or {}
        stream = user.get("stream")
        if not stream:
            log.warning("%s no está emitiendo", login)
            raise SystemExit(2)
        game = stream.get("game") or {}
        target = parse_target({"login": login, "channelId": user["id"], "streamId": stream["id"],
                               "gameName": game.get("name"), "gameId": game.get("id")})

        async def report(label: str) -> None:
            log.info("%s: puntos=%s", label, await twitch.balance(login))

        await report("inicio")
        if control:
            await asyncio.sleep(control * 60)
            await report(f"tras {control:g} min sin el vigilante")
        watcher = Watcher(twitch, Lease())
        watcher.set_target(target)
        task = asyncio.create_task(watcher.run())
        elapsed = 0.0
        while elapsed < minutes:
            step = min(1.0, minutes - elapsed)
            await asyncio.sleep(step * 60)
            elapsed += step
            watcher.set_target(target)
            if elapsed % 5 == 0 or elapsed >= minutes:
                state = watcher.status()
                await report(f"vigilando {elapsed:g} min (minutos={state['minutes']} error={state['error']})")
        task.cancel()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--probe")
    parser.add_argument("--control", type=float, default=0)
    parser.add_argument("--minutes", type=float, default=15)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    if args.probe:
        login = args.probe.lower()
        if not LOGIN_PATTERN.fullmatch(login):
            parser.error("canal no válido")
        asyncio.run(probe(login, args.control, args.minutes))
    else:
        asyncio.run(serve())


if __name__ == "__main__":
    main()
