"""Reconoce personas y mascotas en un clip de cámara.

El detector va sobre el recorte de lo que se mueve y no sobre la imagen entera:
en un plano general un gato ocupa tan poco que sale con confianzas de 0,1-0,4;
recortado sube a 0,7-0,9. Además, así no se analizan los objetos quietos.

El clip trae dos pistas de vídeo y se mira en dos pasos (y entre medias, de cerca lo
pequeño: un gato medio tapado al fondo se pierde en un recorte ancho):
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
# Un solo píxel que cambia ya son 81 tras ensancharlo: para decir que algo se mueve hace
# falta una mancha. Para buscar a alguien se sigue mirando todo.
MIN_MOVE = 150
# Reloj sobreimpreso, arriba a la izquierda: cambia cada segundo.
CLOCK = (28, 140)

PERSON_MIN = 0.60
PERSON_CROPS = 2
# Tan bajo porque el recorte ya se ciñe a lo que se mueve: en los clips vacíos de prueba nada llega.
PET_MIN = 0.20
# Con una mascota clara, una persona por debajo de PERSON_MIN pero por encima de
# esto deja el clip sin identificar: callar a una persona es peor que avisar de más.
PERSON_DOUBT = 0.50
# Un gato de espaldas en el comedero llega a 0,8 de persona. Si en ese mismo sitio, y
# con un tamaño parecido, otros fotogramas dejan claro que hay una mascota, es ella.
# El tamaño a secas no vale: una persona asomada a una puerta sale igual de pequeña.
SAME_PET_MIN = 0.50
SAME_PET_OVERLAP = 0.5
SAME_PET_SIZE = 1.6

# Mirada de cerca: sólo zonas de menos de esta parte del alto, y pocas, por el tiempo.
# Con tan poca imagen alrededor, para darlo por mascota tiene que verse clara dos veces.
CLOSE_AREA = 0.25
CLOSE_CROPS = 4
CLOSE_SIDE = 0.5

# De noche la cámara graba en infrarrojo, sin nada de color. Al pasar a color (o al
# revés) cambia toda la imagen y la cámara lo toma por movimiento.
INFRARED_COLOR = 1.5
# Fotogramas de la pista pequeña que tarda en asentarse la imagen tras el cambio.
SETTLE = 20
# La luz ya va cambiando un poco antes del salto.
UNSETTLE = 4
# Un tramo más corto no dice nada; en total hacen falta 5 segundos de imagen quieta.
MIN_PART = 12
MIN_STILL = 20
# Si el salto fue justo antes, el clip empieza con casi toda la imagen aclarándose u
# oscureciéndose a la vez. Nadie que pase por delante hace eso.
ALL_AT_ONCE = 0.8
# Se da por asentada cuando su brillo queda así de cerca del que tendrá al final.
SETTLED = 0.06
# Una lámpara que aclara toda la habitación por igual no «mueve» nada, pero cambia el
# brillo medio más que esto.
STEADY = 1.1

COCO_PERSON = 0
COCO_PETS = (15, 16)  # gato, perro


class ClipError(Exception):
    pass


class Frames:
    """Fotogramas del clip. A tamaño real van en JPEG: 30 de 1080p sin comprimir son 190 MB."""

    def __init__(self):
        self.small = []
        self.packed = []
        self.infrared = []
        self.width = self.height = 0

    def __len__(self):
        return len(self.packed)

    def add(self, image):
        self.height, self.width = image.shape[:2]
        reduced = cv2.resize(image, SMALL, interpolation=cv2.INTER_AREA)
        self.infrared.append(float(np.ptp(reduced, axis=2).mean()) < INFRARED_COLOR)
        gray = cv2.cvtColor(reduced, cv2.COLOR_BGR2GRAY)
        self.small.append(cv2.GaussianBlur(gray, (5, 5), 0))
        self.packed.append(cv2.imencode('.jpg', image, [cv2.IMWRITE_JPEG_QUALITY, 95])[1])

    def part(self, start, end):
        """Sólo ese tramo, para buscar movimiento en él."""
        out = Frames()
        out.small, out.packed = self.small[start:end], self.packed[start:end]
        out.width, out.height = self.width, self.height
        return out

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


def same_exposure(small):
    """Las mismas imágenes con el brillo de la de en medio.

    Tras un cambio de luz la cámara sigue ajustando la exposición unos segundos, y una
    ventana o un reflejo varían lo bastante como para parecer que se mueven.
    """
    levels = [max(1.0, float(image.mean())) for image in small]
    target = float(np.median(levels))
    return [cv2.convertScaleAbs(image, alpha=target / level) for image, level in zip(small, levels)]


def moving_areas(frames, gap=0, least=MIN_AREA):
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
            if area >= least:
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


def crop_around(frame, box, part=0.8):
    height, width = frame.shape[:2]
    x, y, w, h = box
    side = int(min(height, max(height * part, 3 * max(w, h))))
    left = int(np.clip(x + w // 2 - side // 2, 0, max(0, width - side)))
    top = int(np.clip(y + h // 2 - side // 2, 0, max(0, height - side)))
    return frame[top : top + side, left : left + side], (left, top)


def overlap(a, b):
    """Parte del recuadro `a` que cae dentro de `b`."""
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix = max(0, min(ax + aw, bx + bw) - max(ax, bx))
    iy = max(0, min(ay + ah, by + bh) - max(ay, by))
    return ix * iy / (aw * ah) if aw * ah > 0 else 0.0


def moves(frames):
    """¿Se mueve algo, sin contar los ajustes de exposición de la cámara?"""
    if len(frames) < 2:
        return False
    level = frames.part(0, len(frames))
    level.small = same_exposure(frames.small)
    return bool(moving_areas(level, least=MIN_MOVE))


def starts_settling(frames, after=SETTLE):
    """Entre el primer fotograma y el `after` cambió a la vez casi toda la imagen."""
    if len(frames) <= after:
        return False
    change = frames.small[0].astype(np.int16) - frames.small[after]
    return max(float((change > DIFF_LEVEL).mean()), float((change < -DIFF_LEVEL).mean())) >= ALL_AT_ONCE


def settling_frames(frames):
    """Fotogramas del principio en los que la imagen entera se está asentando.

    La pista grande empieza unos segundos antes que la pequeña, y a veces sólo ella
    trae el final del cambio de luz que hizo saltar la grabación.
    """
    levels = [float(image.mean()) for image in frames.small]
    if len(levels) < 4:
        return 0
    half = len(levels) // 2
    final = float(np.median(levels[half:]))
    count = 0
    while count < half and abs(levels[count] - final) > SETTLED * final:
        count += 1
    if count == 0:
        return 0
    change = frames.small[0].astype(np.int16) - frames.small[count]
    at_once = max(float((change > DIFF_LEVEL).mean()), float((change < -DIFF_LEVEL).mean()))
    return count if at_once >= ALL_AT_ONCE else 0


def steady(frames):
    """¿Tiene el clip el mismo brillo de principio a fin?"""
    levels = [float(image.mean()) for image in frames.small]
    return bool(levels) and max(levels) <= STEADY * max(1.0, min(levels))


def only_light_changed(frames):
    """La cámara pasó de infrarrojo a color, o al revés, y no se movió nada más.

    Vale también si el salto fue justo antes de empezar el clip.

    Se mira cada tramo por separado, contra su propio fondo. Si no queda bastante
    imagen quieta para comprobarlo, cuenta como que sí se movió algo: ante la duda, avisa.
    """
    cuts = [i for i in range(1, len(frames)) if frames.infrared[i] != frames.infrared[i - 1]]
    settling = starts_settling(frames)
    if not cuts and not settling:
        return False
    starts = [SETTLE if settling else 0] + [i + SETTLE for i in cuts]
    ends = [i - UNSETTLE for i in cuts] + [len(frames)]
    parts = [(start, end) for start, end in zip(starts, ends) if end - start >= MIN_PART]
    if sum(end - start for start, end in parts) < MIN_STILL:
        return False
    return not any(moves(frames.part(start, end)) for start, end in parts)


def is_that_pet(person, pets):
    """La supuesta persona está donde una mascota clara y no es mucho mayor que ella."""
    return any(
        score >= SAME_PET_MIN
        and overlap(person, box) >= SAME_PET_OVERLAP
        and person[2] <= SAME_PET_SIZE * box[2]
        and person[3] <= SAME_PET_SIZE * box[3]
        for score, box in pets
    )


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

    def scan(self, frames, gap=0, close=False):
        """(confianza, recuadro en la imagen, de 0 a 1) de persona y de mascota en cada recorte."""
        persons, pets = [], []
        areas = moving_areas(frames, gap)
        if close:
            areas = [(i, box) for i, box in areas if max(box[2:]) < CLOSE_AREA * frames.height][:CLOSE_CROPS]
        for index, moving in areas:
            image, (left, top) = crop_around(frames[index], moving, CLOSE_SIDE if close else 0.8)
            boxes, person, pet = self.detect(image)
            area = (moving[0] - left, moving[1] - top, moving[2], moving[3])

            def best(scores):
                for k in np.argsort(-scores)[:8]:
                    # Lo que no se ha movido no cuenta: una figura con forma humana
                    # en una estantería saldría como persona en todos los clips.
                    if overlap(boxes[k], area) >= 0.3:
                        x, y, w, h = boxes[k]
                        size = (frames.width, frames.height)
                        return float(scores[k]), ((x + left) / size[0], (y + top) / size[1], w / size[0], h / size[1])
                return 0.0, (0, 0, 0, 0)

            persons.append(best(person))
            pets.append(best(pet))
        return persons, pets

    def classify(self, path):
        seen = []

        def judge(frames, gap=0, close=False):
            persons, pets = self.scan(frames, gap, close)
            seen.extend(pets)
            person_scores = [
                0.0 if score >= PERSON_DOUBT and is_that_pet(box, seen) else score for score, box in persons
            ]
            return person_scores, [score for score, _ in pets]

        frames = read_frames(path)
        persons, pets = judge(frames)
        is_person, is_pet = decide(persons, pets)
        if not is_person and not is_pet and max(persons, default=0.0) < PERSON_DOUBT:
            near_persons, near_pets = judge(frames, close=True)
            clear = sum(score >= SAME_PET_MIN for score in near_pets) >= 2
            if clear and max(near_persons) < PERSON_DOUBT:
                is_pet, pets = True, near_pets
        second = not is_person and not is_pet
        light = still = even = False
        if second:
            # Cada pista decide por su cuenta: sumar sus recortes daba personas falsas.
            top = max(persons, default=0.0)
            settling = settling_frames(frames)
            moved = moves(frames.part(settling, len(frames)))
            even = settling == 0 and steady(frames)
            del frames
            frames = read_small_frames(path)
            persons, pets = judge(frames, gap=4)
            still = len(frames) > 0 and not moved and not moves(frames)
            even = even and steady(frames)
            is_person, is_pet = decide(persons, pets)
            if is_pet and not is_person and top >= PERSON_DOUBT:
                is_pet = False
            if not is_person and not is_pet and max([top, *persons]) < PERSON_DOUBT:
                light = only_light_changed(frames) or (still and settling > 0)
        return {
            'person': is_person,
            'pet': is_pet,
            'light': light,
            'still': still and not light,
            'steady': even,
            'personScore': round(sorted(persons, reverse=True)[1], 3) if len(persons) > 1 else 0.0,
            'petScore': round(max(pets, default=0.0), 3),
            'second': second,
        }
