# clip-recognizer

Recibe un clip MP4 de una cámara y responde si se ve una persona, una mascota,
las dos cosas o ninguna. Todo se analiza en casa: ninguna imagen sale a un
servicio externo.

- `GET /health`
- `POST /classify` con el MP4 en el cuerpo (20 MB como mucho). Un clip cada vez:
  si está ocupado responde 503. El clip temporal se borra siempre.

Sólo lo llama `app`, por la red interna de Docker (`http://clip-recognizer:8092`).
Si está parado, los avisos salen como «movimiento», igual que antes de tenerlo.

## Construir y actualizar

En la Raspberry, sin ningún despliegue en marcha (los dos a la vez saturan la
tarjeta):

```
cd ~/avyra/infra && docker compose build clip-recognizer && docker compose up -d clip-recognizer
```

## Pruebas

```
docker build --target test infra/clip-recognizer
```

Usan fotos públicas (las de scikit-image), nunca imágenes de casa.
