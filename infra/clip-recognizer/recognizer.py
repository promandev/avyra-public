"""Reconoce personas y mascotas en un clip de cámara.

El detector va sobre el recorte de lo que se mueve y no sobre la imagen entera:
en un plano general un gato ocupa tan poco que sale con confianzas de 0,1-0,4;
recortado sube a 0,7-0,9. Además, así no se analizan los objetos quietos.

El clip trae dos pistas de vídeo y se mira en dos pasos:
1. La grande (1080p), sólo los fotogramas clave (uno cada 2-4 s): descodificar
   los 1200 de 60 s ocuparía la Raspberry más que el propio modelo.
2. Si ahí no sale nadie, la pequeña (360p) a 4 imágenes por segundo: con menos
   detalle, pero pilla al gato que cruza entre dos fotogramas clave.
"""

import ctypes
import os

import av
import cv2
import numpy as np

# Las versiones oficiales de onnxruntime envían datos de uso a Microsoft. Se apaga
# antes de importarlo: después ya habría mandado el primer aviso.
os.environ['ORT_DISABLE_TELEMETRY'] = '1'

import onnxruntime as ort  # noqa: E402

SIZE = 416
SMALL = (480, 270)
MAX_FRAMES = 40
# 60 s a 4 por segundo: la pista pequeña sí cabe entera.
MAX_SMALL_FRAMES = 280
MAX_CROPS = 12
# Clips con menos fotogramas clave que esto se descodifican enteros (4 por segundo).
MIN_KEYFRAMES = 6
DIFF_LEVEL = 18
MIN_AREA = 60  # píxeles de la imagen reducida
# Reloj sobreimpreso, arriba a la izquierda: cambia cada segundo.
CLOCK = (28, 140)

PERSON_MIN = 0.60
PERSON_CROPS = 2
# Tan bajo porque el recorte ya se ciñe a lo que se mueve: en los clips vacíos de prueba nada llega.
PET_MIN = 0.20
# Con una mascota clara, una persona por debajo de PERSON_MIN pero por encima de
# esto deja el clip sin identificar: callar a una persona es peor que avisar de más.
PERSON_DOUBT = 0.50

COCO_PERSON = 0
COCO_PETS = (15, 16)  # gato, perro


class ClipError(Exception):
    pass


class Frames:
    """Fotogramas del clip. A tamaño real van en JPEG: 30 de 1080p sin comprimir son 190 MB."""

    def __init__(self):
        self.small = []
        self.packed = []
        self.width = self.height = 0

    def __len__(self):
        return len(self.packed)

    def add(self, image):
        self.height, self.width = image.shape[:2]
        gray = cv2.cvtColor(cv2.resize(image, SMALL, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
        self.small.append(cv2.GaussianBlur(gray, (5, 5), 0))
        self.packed.append(cv2.imencode('.jpg', image, [cv2.IMWRITE_JPEG_QUALITY, 95])[1])

    def __getitem__(self, index):
        return cv2.imdecode(self.packed[index], cv2.IMREAD_COLOR)


def _frames(path, keyframes, small=False):
    out = Frames()
    with av.open(path) as box:
        videos = box.streams.video
        stream = (min if small else max)(videos, key=lambda v: v.codec_context.width)
        if small and len(videos) < 2:
            return out
        stream.codec_context.thread_type = 'SLICE'
        stream.codec_context.thread_count = 2
        if keyframes:
            stream.codec_context.skip_frame = 'NONKEY'
            step = 1
        else:
            step = max(1, round(float(stream.average_rate or 20) / 4))
        for n, frame in enumerate(box.decode(stream)):
            if n % step == 0:
                out.add(frame.to_ndarray(format='bgr24'))
            if len(out) >= (MAX_SMALL_FRAMES if small else MAX_FRAMES):
                break
    return out


def read_frames(path):
    try:
        frames = _frames(path, True)
        if len(frames) < MIN_KEYFRAMES:
            every = _frames(path, False)
            frames = every if len(every) else frames
    except Exception as err:
        raise ClipError(f'unreadable clip: {type(err).__name__}') from err
    if len(frames) == 0:
        raise ClipError('clip without frames')
    return frames


def read_small_frames(path):
    """La pista pequeña; vacía si el clip sólo trae una. Que falle no invalida la grande."""
    try:
        return _frames(path, False, small=True)
    except Exception:  # noqa: BLE001
        return Frames()


def still_background(small):
    """Mediana de cada píxel. Por franjas: de una vez serían otros 70 MB con 280 imágenes."""
    out = np.empty_like(small[0])
    for top in range(0, out.shape[0], 30):
        rows = np.stack([image[top : top + 30] for image in small])
        out[top : top + 30] = np.median(rows, axis=0, overwrite_input=True).astype(np.uint8)
    return out


def moving_areas(frames, gap=0):
    """[(índice, (x, y, w, h))] de lo que cambia, de más a menos superficie.

    `gap`: fotogramas mínimos entre dos elegidos, para no gastar todos los
    recortes en el mismo segundo.
    """
    if len(frames) < 2:
        return []
    sx, sy = frames.width / SMALL[0], frames.height / SMALL[1]
    background = still_background(frames.small)
    kernel = np.ones((9, 9), np.uint8)
    found = []
    for i, gray in enumerate(frames.small):
        mask = (cv2.absdiff(gray, background) > DIFF_LEVEL).astype(np.uint8)
        mask[: CLOCK[0], : CLOCK[1]] = 0
        mask = cv2.dilate(mask, kernel)
        count, _, stats, _ = cv2.connectedComponentsWithStats(mask)
        # Las dos zonas mayores: en una puede ir el gato y en la otra la persona.
        order = sorted(range(1, count), key=lambda j: -stats[j, cv2.CC_STAT_AREA])[:2]
        for j in order:
            x, y, w, h, area = (int(v) for v in stats[j])
            if area >= MIN_AREA:
                found.append((area, i, (int(x * sx), int(y * sy), int(w * sx), int(h * sy))))
    found.sort(key=lambda item: -item[0])
    chosen = []
    for _, i, box in found:
        if gap and any(abs(i - j) < gap for j, _ in chosen):
            continue
        chosen.append((i, box))
        if len(chosen) == MAX_CROPS:
            break
    return chosen


def crop_around(frame, box):
    height, width = frame.shape[:2]
    x, y, w, h = box
    side = int(min(height, max(height * 0.8, 3 * max(w, h))))
    left = int(np.clip(x + w // 2 - side // 2, 0, max(0, width - side)))
    top = int(np.clip(y + h // 2 - side // 2, 0, max(0, height - side)))
    return frame[top : top + side, left : left + side], (left, top)


def overlap(a, b):
    """Parte del recuadro `a` que cae dentro de `b`."""
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix = max(0, min(ax + aw, bx + bw) - max(ax, bx))
    iy = max(0, min(ay + ah, by + bh) - max(ay, by))
    return ix * iy / max(1.0, aw * ah)


def decide(person_scores, pet_scores):
    """Una persona hace falta verla en dos recortes: en uno solo, un gato borroso lo parece."""
    persons = sorted(person_scores, reverse=True)
    person = len(persons) >= PERSON_CROPS and persons[PERSON_CROPS - 1] >= PERSON_MIN
    pet = max(pet_scores, default=0) >= PET_MIN
    if pet and not person and persons and persons[0] >= PERSON_DOUBT:
        pet = False
    return person, pet


def release_memory():
    """Devuelve al sistema lo que dejó libre el clip: glibc se queda con unos 50 MB."""
    try:
        ctypes.CDLL('libc.so.6').malloc_trim(0)
    except (OSError, AttributeError):
        pass


class Recognizer:
    def __init__(self, model, threads=2):
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        # Sin esto onnxruntime se queda con la memoria del pico para siempre.
        options.enable_cpu_mem_arena = False
        self.session = ort.InferenceSession(model, options, providers=['CPUExecutionProvider'])
        self.input = self.session.get_inputs()[0].name
        grids, strides = [], []
        for stride in (8, 16, 32):
            n = SIZE // stride
            ys, xs = np.mgrid[:n, :n]
            grids.append(np.stack([xs, ys], -1).reshape(-1, 2))
            strides.append(np.full((n * n, 1), stride))
        self.grid = np.concatenate(grids)
        self.stride = np.concatenate(strides)

    def detect(self, image):
        """(confianza, recuadro) de la mejor persona que se mueva y de la mejor mascota."""
        height, width = image.shape[:2]
        ratio = min(SIZE / height, SIZE / width)
        fitted = cv2.resize(image, (int(width * ratio), int(height * ratio)), interpolation=cv2.INTER_AREA)
        canvas = np.full((SIZE, SIZE, 3), 114, np.uint8)
        canvas[: fitted.shape[0], : fitted.shape[1]] = fitted
        blob = canvas.transpose(2, 0, 1)[None].astype(np.float32)
        out = self.session.run(None, {self.input: blob})[0][0]
        centers = (out[:, :2] + self.grid) * self.stride / ratio
        sizes = np.exp(out[:, 2:4]) * self.stride / ratio
        boxes = np.concatenate([centers - sizes / 2, sizes], axis=1)
        scores = out[:, 4:5] * out[:, 5:]
        return boxes, scores[:, COCO_PERSON], scores[:, COCO_PETS].max(axis=1)

    def scan(self, frames, gap=0):
        """Confianza de persona y de mascota en cada recorte."""
        persons, pets = [], []
        for index, moving in moving_areas(frames, gap):
            image, (left, top) = crop_around(frames[index], moving)
            boxes, person, pet = self.detect(image)
            area = (moving[0] - left, moving[1] - top, moving[2], moving[3])

            def best(scores):
                for k in np.argsort(-scores)[:8]:
                    # Lo que no se ha movido no cuenta: una figura con forma humana
                    # en una estantería saldría como persona en todos los clips.
                    if overlap(boxes[k], area) >= 0.3:
                        return float(scores[k])
                return 0.0

            persons.append(best(person))
            pets.append(best(pet))
        return persons, pets

    def classify(self, path):
        frames = read_frames(path)
        persons, pets = self.scan(frames)
        is_person, is_pet = decide(persons, pets)
        second = not is_person and not is_pet
        if second:
            # Cada pista decide por su cuenta: sumar sus recortes daba personas falsas.
            top = max(persons, default=0.0)
            del frames
            frames = read_small_frames(path)
            persons, pets = self.scan(frames, gap=4)
            is_person, is_pet = decide(persons, pets)
            if is_pet and not is_person and top >= PERSON_DOUBT:
                is_pet = False
        return {
            'person': is_person,
            'pet': is_pet,
            'personScore': round(sorted(persons, reverse=True)[1], 3) if len(persons) > 1 else 0.0,
            'petScore': round(max(pets, default=0.0), 3),
            'second': second,
        }
