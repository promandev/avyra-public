"""Pruebas del servicio con clips sintéticos hechos con fotos públicas.

    python -m unittest -v test_worker     (necesita MODEL_PATH)
"""

import http.client
import io
import json
import os
import tempfile
import threading
import unittest
from unittest import mock

import av
import cv2
import numpy as np
from skimage import data

import recognizer as rec
import server as srv

WIDTH, HEIGHT = 1280, 720


def background():
    noise = np.random.default_rng(7).integers(105, 125, (HEIGHT // 8, WIDTH // 8, 3), dtype=np.uint8)
    return cv2.resize(noise, (WIDTH, HEIGHT), interpolation=cv2.INTER_CUBIC)


def clip(*photos, seconds=8, fps=10, small=False, night=0):
    """MP4 en el que cada foto cruza la imagen; `small` añade la pista de 640×360
    y `night`, tantos segundos de infrarrojo al principio."""
    out = io.BytesIO()
    with av.open(out, 'w', format='mp4') as box:
        sizes = [(WIDTH, HEIGHT)] + ([(640, 360)] if small else [])
        streams = []
        for w, h in sizes:
            stream = box.add_stream('h264', rate=fps, options={'crf': '20'})
            codec = stream.codec_context
            codec.width, codec.height, codec.pix_fmt, codec.gop_size = w, h, 'yuv420p', fps
            streams.append(stream)
        base = background()
        for n in range(seconds * fps):
            image = base.copy()
            for k, photo in enumerate(photos):
                ph, pw = photo.shape[:2]
                x = 40 + k * 620 + n * 200 // (seconds * fps)
                image[HEIGHT - ph : HEIGHT, x : x + pw] = photo
            infrared = n < night * fps
            if night and not infrared:
                image[..., :2] = image[..., :2] // 2
            for stream, size in zip(streams, sizes):
                frame = av.VideoFrame.from_ndarray(cv2.resize(image, size), format='bgr24')
                if infrared:
                    frame = frame.reformat(format='gray').reformat(format='yuv420p')
                box.mux(stream.encode(frame))
        for stream in streams:
            box.mux(stream.encode())
    return out.getvalue()


def photo(image, height):
    image = cv2.cvtColor(image[..., :3], cv2.COLOR_RGB2BGR)
    return cv2.resize(image, (round(image.shape[1] * height / image.shape[0]), height), interpolation=cv2.INTER_AREA)


PERSON = photo(data.astronaut(), 420)
CAT = photo(data.chelsea(), 260)


class DecideTest(unittest.TestCase):
    def test_one_blurred_crop_is_not_a_person(self):
        self.assertEqual(rec.decide([0.9, 0.1], []), (False, False))

    def test_two_crops_are_a_person(self):
        self.assertEqual(rec.decide([0.7, 0.65, 0.1], [0.0]), (True, False))

    def test_pet_with_a_doubtful_person_stays_unidentified(self):
        self.assertEqual(rec.decide([0.55, 0.0], [0.9]), (False, False))

    def test_person_and_pet(self):
        self.assertEqual(rec.decide([0.8, 0.8], [0.8]), (True, True))

    def test_nothing(self):
        self.assertEqual(rec.decide([], []), (False, False))


class SamePetTest(unittest.TestCase):
    CAT = (0.65, 0.68, 0.06, 0.21)

    def test_a_cat_seen_from_behind(self):
        self.assertTrue(rec.is_that_pet((0.66, 0.69, 0.06, 0.20), [(0.82, self.CAT)]))

    def test_someone_bending_over_the_cat(self):
        self.assertFalse(rec.is_that_pet((0.60, 0.40, 0.15, 0.50), [(0.82, self.CAT)]))

    def test_someone_small_in_another_place(self):
        self.assertFalse(rec.is_that_pet((0.05, 0.30, 0.06, 0.21), [(0.82, self.CAT)]))

    def test_a_doubtful_cat_explains_nothing(self):
        self.assertFalse(rec.is_that_pet(self.CAT, [(0.35, self.CAT)]))


def small_track(levels, night=lambda n: True, ball=None):
    """Pista pequeña a 4 por segundo; `levels` es el brillo de cada fotograma y `ball`,
    los fotogramas en los que cruza una pelota."""
    frames = rec.Frames()
    scene = cv2.resize(background(), (640, 360)).astype(np.float32)
    scene[40:160, 480:560] = 190  # la ventana, lo que más cambia con la exposición
    for n, level in enumerate(levels):
        image = np.clip(scene * level, 0, 255).astype(np.uint8)
        if ball and n in ball:
            x = 60 + (n - ball.start) * 20
            image[250:310, x : x + 60] = 250
        if night(n):
            image[:] = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)[..., None]
        else:
            image[..., :2] //= 2
        frames.add(image)
    return frames


class LightTest(unittest.TestCase):
    SETTLING = [1.35, 1.2, 1.1] + [1.0] * 60

    def test_switch_just_before_the_clip(self):
        self.assertTrue(rec.only_light_changed(small_track(self.SETTLING)))

    def test_switch_just_before_the_clip_and_something_moves(self):
        self.assertFalse(rec.only_light_changed(small_track(self.SETTLING, ball=range(30, 45))))

    def test_day_and_back_to_night_in_seconds(self):
        drift = list(np.linspace(1.12, 1.0, 60))
        frames = small_track(drift + [1.0] * 24 + drift, night=lambda n: not 60 <= n < 84)
        self.assertTrue(rec.only_light_changed(frames))

    def test_a_lamp_is_not_a_switch(self):
        self.assertFalse(rec.only_light_changed(small_track([1.0] * 30 + [1.3] * 30)))

    def test_exposure_that_takes_five_seconds_to_settle(self):
        levels = [1.0] * 6 + [1.5, 1.3, 1.2, 1.15] + [1.1] * 10 + [1.0] * 60
        frames = small_track(levels, night=lambda n: n >= 6)
        for n in range(16, 24):  # lo que tarda en aclararse una zona oscura
            frames.small[n][180:210, 200:240] = 90 if n < 22 else 200
        for n in range(24, len(frames)):
            frames.small[n][180:210, 200:240] = 200
        self.assertTrue(rec.only_light_changed(frames))

    def test_only_the_big_track_catches_the_switch(self):
        self.assertEqual(rec.settling_frames(small_track([1.7, 1.3, 1.2] + [1.0] * 37)), 3)
        self.assertEqual(rec.settling_frames(small_track([1.0] * 40)), 0)

    def test_a_lamp_that_lights_the_whole_room_is_not_steady(self):
        self.assertFalse(rec.steady(small_track([1.0] * 30 + [1.3] * 30)))
        self.assertTrue(rec.steady(small_track([1.0] * 60)))

    def test_exposure_does_not_move_anything(self):
        self.assertFalse(rec.moves(small_track(np.linspace(1.12, 1.0, 60))))
        self.assertTrue(rec.moves(small_track([1.0] * 60, ball=range(30, 45))))


class ServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = srv.make_server(rec.Recognizer(os.environ['MODEL_PATH']), '127.0.0.1', 0)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def call(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=60)
        try:
            conn.request(method, path, body, headers or {})
            reply = conn.getresponse()
            return reply.status, json.loads(reply.read())
        finally:
            conn.close()

    def classify(self, body):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(tempfile, 'tempdir', folder):
            result = self.call('POST', '/classify', body)
            self.assertEqual(os.listdir(folder), [], 'el clip temporal se ha quedado en disco')
        return result

    def test_health(self):
        status, body = self.call('GET', '/health')
        self.assertEqual((status, body['ok']), (200, True))

    def test_person(self):
        status, body = self.classify(clip(PERSON))
        self.assertEqual((status, body['person'], body['pet']), (200, True, False), body)

    def test_pet(self):
        status, body = self.classify(clip(CAT))
        self.assertEqual((status, body['person'], body['pet']), (200, False, True), body)

    def test_person_and_pet(self):
        status, body = self.classify(clip(PERSON, CAT))
        self.assertEqual((status, body['person'], body['pet']), (200, True, True), body)

    def test_nothing_moving(self):
        status, body = self.classify(clip(small=True))
        self.assertEqual((status, body['person'], body['pet'], body['second']), (200, False, False, True), body)
        self.assertEqual((body['still'], body['light'], body['steady']), (True, False, True), body)

    def test_daybreak(self):
        body = self.classify(clip(small=True, seconds=16, night=5))[1]
        self.assertEqual((body['person'], body['pet'], body['light'], body['still']), (False, False, True, False), body)

    def test_someone_walks_in_as_the_light_changes(self):
        body = self.classify(clip(PERSON, small=True, seconds=16, night=5))[1]
        self.assertEqual((body['person'], body['light']), (True, False), body)

    def test_something_unknown_moves_as_the_light_changes(self):
        ball = np.full((160, 160, 3), 250, np.uint8)
        body = self.classify(clip(ball, small=True, seconds=16, night=5))[1]
        self.assertEqual((body['person'], body['light'], body['still']), (False, False, False), body)

    def test_small_track_is_used_when_the_big_one_finds_nothing(self):
        with mock.patch.object(rec, 'read_frames', return_value=rec.Frames()):
            status, body = self.classify(clip(CAT, small=True))
        self.assertEqual((status, body['pet'], body['second']), (200, True, True), body)

    def test_corrupt_clip(self):
        self.assertEqual(self.classify(b'this is not a video' * 50)[0], 422)

    def test_bodies_that_are_refused(self):
        self.assertEqual(self.call('POST', '/classify', headers={'Content-Length': '0'})[0], 400)
        self.assertEqual(self.call('POST', '/classify', headers={'Content-Length': str(srv.MAX_BODY + 1)})[0], 413)
        self.assertEqual(self.call('POST', '/other', b'x')[0], 404)

    def test_one_clip_at_a_time(self):
        busy = self.server.RequestHandlerClass.busy
        with busy:
            self.assertEqual(self.call('POST', '/classify', b'x')[0], 503)


if __name__ == '__main__':
    unittest.main()
