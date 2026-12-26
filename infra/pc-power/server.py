"""pc-power: enciende, suspende y apaga el PC de casa.

Va en la red del host porque el paquete de Wake-on-LAN es un broadcast y no
sale del bridge de Docker. No abre ningún puerto: la app le habla por un socket
Unix, y el destino sale sólo del entorno (nadie puede pedirle otra máquina).

Suspender y apagar van por SSH con una clave que en el PC sólo puede lanzar esas
acciones (ver infra/windows/README.md).
"""
from __future__ import annotations

import json
import logging
import os
import re
import socket
import socketserver
import subprocess
import threading
import time
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler

log = logging.getLogger("pc-power")

SSH_PORT = 22
PROBE_TIMEOUT_S = 1.5
SSH_TIMEOUT_S = 15
WAKE_LIMIT_S = 180
SUSPEND_LIMIT_S = 60
SHUTDOWN_DELAY_S = 60
# Lo que puede tardar Windows en cerrarse una vez acabada la cuenta atrás.
SHUTDOWN_GRACE_S = 180
WATCH_EVERY_S = 5
# El paquete puede perderse en el WiFi: se repite un rato si el PC no contesta.
WAKE_REPEAT_S = 60


class PowerError(Exception):
    def __init__(self, code: str, status: int) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


def parse_mac(text: str) -> bytes:
    digits = re.sub(r"[:\-]", "", text.strip())
    if not re.fullmatch(r"[0-9a-fA-F]{12}", digits):
        raise ValueError("MAC no válida")
    return bytes.fromhex(digits)


def magic_packet(mac: bytes) -> bytes:
    return b"\xff" * 6 + mac * 16


@dataclass(frozen=True)
class Config:
    mac: bytes
    host: str
    user: str
    broadcast: str
    secrets: str

    @staticmethod
    def from_env(env: dict[str, str]) -> "Config | None":
        """`None` si falta la MAC o la dirección: la app lo enseña como no configurado."""
        mac, host = env.get("PC_MAC", "").strip(), env.get("PC_HOST", "").strip()
        if not mac or not host:
            return None
        if not re.fullmatch(r"\d{1,3}(\.\d{1,3}){3}", host):
            raise ValueError("PC_HOST tiene que ser una IPv4")
        return Config(
            mac=parse_mac(mac),
            host=host,
            user=env.get("PC_USER", "").strip() or "avyra-power",
            broadcast=env.get("PC_BROADCAST", "").strip() or host.rsplit(".", 1)[0] + ".255",
            secrets=env.get("PC_SECRETS_DIR", "/secrets"),
        )


def send_packet(cfg: Config) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        s.sendto(magic_packet(cfg.mac), (cfg.broadcast, 9))


def probe(cfg: Config) -> bool:
    """¿Contesta el PC? Sólo abre y cierra una conexión: no lo despierta."""
    try:
        with socket.create_connection((cfg.host, SSH_PORT), PROBE_TIMEOUT_S):
            return True
    except OSError:
        return False


def ssh_command(cfg: Config, action: str) -> list[str]:
    return [
        "ssh", "-F", "/dev/null", "-T",
        "-i", f"{cfg.secrets}/id_ed25519",
        "-o", "BatchMode=yes",
        "-o", "IdentitiesOnly=yes",
        "-o", "StrictHostKeyChecking=yes",
        "-o", f"UserKnownHostsFile={cfg.secrets}/known_hosts",
        # Nombre fijo: la clave del PC sigue valiendo si le cambia la IP.
        "-o", "HostKeyAlias=avyra-pc",
        "-o", "ConnectTimeout=5",
        f"{cfg.user}@{cfg.host}", action,
    ]


def run_ssh(cfg: Config, action: str) -> None:
    """Lanza la acción en el PC; éxito sólo si el PC contesta `OK <acción>`."""
    try:
        done = subprocess.run(
            ssh_command(cfg, action), stdin=subprocess.DEVNULL,
            capture_output=True, text=True, errors="replace", timeout=SSH_TIMEOUT_S,
        )
    except subprocess.TimeoutExpired:
        raise PowerError("timeout", 504) from None
    if f"OK {action}" in done.stdout.splitlines():
        return
    log.warning("ssh %s: código %s: %s", action, done.returncode, done.stderr.strip()[-300:])
    # 255 es fallo del propio ssh (red, clave o huella); el resto, del PC.
    raise PowerError("ssh_failed" if done.returncode == 255 else "refused", 502)


@dataclass
class Pending:
    action: str
    since: float
    limit: float


class Power:
    """Última acción pedida y si ya se ha cumplido."""

    def __init__(self, cfg: Config, *, probe=probe, ssh=run_ssh, send=send_packet, clock=time.monotonic) -> None:
        self.cfg = cfg
        self._probe, self._ssh, self._send, self._clock = probe, ssh, send, clock
        self._lock = threading.Lock()
        self._pending: Pending | None = None
        self._failed: str | None = None

    def status(self) -> dict:
        with self._lock:
            before = self._pending
        online = self._probe(self.cfg)
        with self._lock:
            # Si entre medias ha entrado otra acción, este sondeo es anterior a ella.
            if self._pending is before:
                self._settle(online)
            return self._snapshot(online)

    def _settle(self, online: bool) -> None:
        p = self._pending
        if p is None:
            # Un fallo deja de tener sentido cuando el PC acaba como se pidió.
            if self._failed == "wake" and online or self._failed in ("suspend", "shutdown") and not online:
                self._failed = None
            return
        if online == (p.action == "wake"):
            self._pending = self._failed = None
        elif self._clock() - p.since >= p.limit:
            self._pending, self._failed = None, p.action

    def _snapshot(self, online: bool) -> dict:
        p, pending = self._pending, None
        if p:
            total = SHUTDOWN_DELAY_S if p.action == "shutdown" else p.limit
            left = max(0, round(total - (self._clock() - p.since)))
            pending = {"action": p.action, "remainingSeconds": left}
        return {"online": online, "pending": pending, "failed": self._failed}

    def _begin(self, action: str, limit: float) -> Pending:
        self._pending, self._failed = Pending(action, self._clock(), limit), None
        return self._pending

    def _follow(self, mine: Pending) -> None:
        threading.Thread(target=self._watch, args=(mine,), daemon=True).start()

    def _watch(self, mine: Pending) -> None:
        """Sigue la acción hasta que acaba, aunque nadie tenga la pestaña abierta.

        Sin esto, un PC suspendido desde Avyra y encendido a mano horas después
        saldría como «no se pudo suspender» al volver a mirar.
        """
        while True:
            time.sleep(WATCH_EVERY_S)
            self.status()
            with self._lock:
                if self._pending is not mine:
                    return
                again = mine.action == "wake" and self._clock() - mine.since <= WAKE_REPEAT_S
            if again:
                try:
                    self._send(self.cfg)
                except OSError as err:
                    log.warning("no se pudo repetir el paquete: %s", err)

    def act(self, action: str) -> dict:
        now = self.status()
        busy = now["pending"]
        if action == "cancel":
            if not busy or busy["action"] != "shutdown":
                raise PowerError("nothing_to_cancel", 409)
            self._ssh(self.cfg, "cancel")
            with self._lock:
                self._pending = None
                return self._snapshot(True)
        if busy:
            raise PowerError("busy", 409)
        if action == "wake":
            return self._wake(now["online"])
        if not now["online"]:
            raise PowerError("offline", 409)
        limit = SUSPEND_LIMIT_S if action == "suspend" else SHUTDOWN_DELAY_S + SHUTDOWN_GRACE_S
        with self._lock:
            if self._pending:
                raise PowerError("busy", 409)
            mine = self._begin(action, limit)
        try:
            self._ssh(self.cfg, action)
        except PowerError:
            with self._lock:
                if self._pending is mine:
                    self._pending = None
            raise
        self._follow(mine)
        with self._lock:
            return self._snapshot(True)

    def _wake(self, online: bool) -> dict:
        with self._lock:
            if online:
                return self._snapshot(True)
            if self._pending:
                raise PowerError("busy", 409)
            try:
                self._send(self.cfg)
            except OSError as err:
                log.warning("no se pudo enviar el paquete: %s", err)
                raise PowerError("send_failed", 502) from None
            mine = self._begin("wake", WAKE_LIMIT_S)
            snapshot = self._snapshot(False)
        self._follow(mine)
        return snapshot


ACTIONS = {"/wake": "wake", "/suspend": "suspend", "/shutdown": "shutdown", "/cancel": "cancel"}


def make_handler(power: Power | None):
    class Handler(BaseHTTPRequestHandler):
        server_version = "pc-power"
        sys_version = ""

        def _reply(self, status: int, body: dict) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _run(self, work) -> None:
            if power is None:
                return self._reply(503, {"error": "not_configured"})
            try:
                self._reply(200, work())
            except PowerError as err:
                self._reply(err.status, {"error": err.code})

        def do_GET(self) -> None:
            if self.path != "/status":
                return self._reply(404, {"error": "not_found"})
            self._run(power.status if power else None)

        def do_POST(self) -> None:
            action = ACTIONS.get(self.path)
            if action is None:
                return self._reply(404, {"error": "not_found"})
            log.info("acción: %s", action)
            self._run(lambda: power.act(action))

        def log_message(self, *args) -> None:
            pass  # un sondeo cada pocos segundos: no merece una línea

    return Handler


def serve(path: str, power: Power | None, gid: int | None = None):
    """Servidor escuchando en `path`, accesible sólo para root y el grupo de la app."""

    class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
        daemon_threads = True

    if os.path.exists(path):
        os.unlink(path)
    previous = os.umask(0o117)
    try:
        server = Server(path, make_handler(power))
    finally:
        os.umask(previous)
    if gid is not None:
        os.chown(path, 0, gid)
    return server


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    cfg = Config.from_env(dict(os.environ))
    if cfg is None:
        log.warning("faltan PC_MAC o PC_HOST: se contesta «no configurado»")
    path = os.environ.get("PC_SOCKET", "/run/pc-power/pc-power.sock")
    with serve(path, Power(cfg) if cfg else None, int(os.environ.get("PANEL_GID") or 1000)) as server:
        log.info("escuchando en %s", path)
        server.serve_forever()


if __name__ == "__main__":
    main()
