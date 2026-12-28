# clip-recognizer: dice si en un clip de cámara hay una persona o una mascota.
#
# Se construye en la Raspberry (`docker compose build clip-recognizer`), nunca a la
# vez que un despliegue: las dos cosas juntas saturaron la tarjeta y dejaron el
# panel sin responder (2026-12-28). Cada dependencia va en su capa para que, si hay
# que parar, lo ya instalado no se repita.
#
# Modelo: YOLOX-tiny (Apache-2.0), fijado por su sha256.
FROM python:3.12-slim-bookworm AS base

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 MODEL_PATH=/app/yolox_tiny.onnx
WORKDIR /app
RUN pip install --no-cache-dir numpy==2.5.5
RUN pip install --no-cache-dir onnxruntime==1.32.0
RUN pip install --no-cache-dir opencv-python-headless==5.1.0.95
RUN pip install --no-cache-dir av==19.1.0
ARG MODEL_URL=https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx
ARG MODEL_SHA256=427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7
RUN python -c "import os, urllib.request; urllib.request.urlretrieve(os.environ['MODEL_URL'], os.environ['MODEL_PATH'])" \
 && echo "${MODEL_SHA256}  ${MODEL_PATH}" | sha256sum -c -
# Una sola zona de memoria: con una por hilo, lo que deja cada clip no se devuelve entero.
ENV MALLOC_ARENA_MAX=1
COPY recognizer.py server.py ./

FROM base AS test
COPY requirements-test.txt test_worker.py ./
RUN pip install --no-cache-dir -r requirements-test.txt && python -m unittest -v test_worker

FROM base
USER nobody
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8092/health', timeout=4)"]
CMD ["python", "server.py"]
