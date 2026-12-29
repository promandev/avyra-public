"""Servicio HTTP interno: recibe un clip MP4 y dice si hay una persona o una mascota.

    GET  /health    → 200 {"ok": true, "model": "..."}
    POST /classify  → cuerpo MP4; 200 {"person": bool, "pet": bool, "light": bool, "still": bool, "steady": bool, ...}

Sólo lo llama `app` por la red interna de Docker. No conoce cámaras ni
contraseñas, no guarda nada y procesa un clip cada vez.
"""

import json
import os
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from recognizer import ClipError, Recognizer, release_memory

PORT = int(os.environ.get('PORT', '8092'))
MODEL = os.environ.get('MODEL_PATH', '/app/model.onnx')
MAX_BODY = 20 * 1024 * 1024
READ_TIMEOUT = 30


class Handler(BaseHTTPRequestHandler):
    recognizer = None
    busy = threading.Lock()
    timeout = READ_TIMEOUT

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(data)
        self.close_connection = True

    def do_GET(self):
        if self.path != '/health':
            return self.reply(404, {'error': 'not found'})
        self.reply(200, {'ok': True, 'model': os.path.basename(MODEL)})

    def do_POST(self):
        if self.path != '/classify':
            return self.reply(404, {'error': 'not found'})
        try:
            size = int(self.headers.get('Content-Length', ''))
        except ValueError:
            return self.reply(411, {'error': 'length required'})
        if size <= 0:
            return self.reply(400, {'error': 'empty body'})
        if size > MAX_BODY:
            return self.reply(413, {'error': 'clip too large'})
        if not self.busy.acquire(blocking=False):
            return self.reply(503, {'error': 'busy'})
        try:
            self.classify(size)
        finally:
            release_memory()
            self.busy.release()

    def classify(self, size):
        started = time.monotonic()
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'clip.mp4')
            with open(path, 'wb') as clip:
                left = size
                while left > 0:
                    chunk = self.rfile.read(min(left, 65536))
                    if not chunk:
                        return self.reply(400, {'error': 'incomplete body'})
                    clip.write(chunk)
                    left -= len(chunk)
            try:
                result = self.recognizer.classify(path)
            except ClipError as err:
                return self.reply(422, {'error': str(err)})
            except Exception as err:  # noqa: BLE001 - la app decide con un 500
                print(f'[clip] {type(err).__name__}: {err}', flush=True)
                return self.reply(500, {'error': 'recognition failed'})
        result['ms'] = round((time.monotonic() - started) * 1000)
        self.reply(200, result)

    def log_message(self, *args):
        pass


def make_server(recognizer, host='0.0.0.0', port=PORT):
    handler = type('BoundHandler', (Handler,), {'recognizer': recognizer, 'busy': threading.Lock()})
    return ThreadingHTTPServer((host, port), handler)


if __name__ == '__main__':
    server = make_server(Recognizer(MODEL))
    print(f'[clip] listening on {PORT}', flush=True)
    server.serve_forever()
