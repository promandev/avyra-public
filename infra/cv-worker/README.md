# cv-worker

Sidecar de la sección **Currículum** (`/dashboard/cv`). Hace las dos cosas pesadas de generar un CV
a medida y nada más:

- `POST /claude`: ejecuta Claude Code en modo no interactivo (`claude -p`) con **todas las
  herramientas desactivadas**, sin ajustes ni MCP, y devuelve el JSON que pide el esquema.
- `POST /compile`: compila con tectonic el cuerpo LaTeX que le manda la app (CV o carta) y devuelve
  el PDF.
- `GET /health`: modelo, versiones fijadas, si hay token y si está ocupado.

No tiene base de datos ni secretos de la app: solo `CLAUDE_CODE_OAUTH_TOKEN`. Vive en la red
`internal` de compose, sin puertos publicados; la app le habla en `http://cv-worker:8091`
(`CV_WORKER_URL`). Atiende un trabajo pesado a la vez: una segunda llamada recibe `409 busy` y la app
reintenta.

## Puesta en marcha

1. En el ordenador, con la cuenta de la suscripción de Claude:

   ```sh
   claude setup-token
   ```

   Genera un token de larga duración ligado a la suscripción (no es una API key ni gasta saldo de
   API).

2. En la Pi, añádelo a `~/avyra/infra/.env` (ver `infra/.env.example`):

   ```sh
   CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-...
   CV_CLAUDE_MODEL=opus        # opcional; el de respaldo es sonnet
   ```

3. Construye y arranca el worker, y recrea la app para que vea `CV_WORKER_URL`:

   ```sh
   cd ~/avyra && git pull --ff-only
   cd infra
   docker compose up -d --build cv-worker
   docker compose up -d app
   ```

4. Comprueba que está sano y que ve el token:

   ```sh
   docker compose ps cv-worker
   docker compose exec cv-worker node -e "fetch('http://localhost:8091/health').then(r => r.json()).then(console.log)"
   ```

   La página `/dashboard/cv` también avisa si el worker no está configurado, no responde o no tiene
   token.

Cambios en `docker-compose.yml` no se aplican solos en la Pi: hay que repetir el paso 3.

## Cuándo reconstruir la imagen

`docker compose up -d --build cv-worker` en la Pi después de:

- cambiar `templates/` (preámbulos LaTeX del CV y de la carta) o `prewarm/`: la caché de tectonic se
  llena al construir compilando esos documentos, y en marcha se compila con `--only-cached` (sin
  red). Un paquete LaTeX nuevo que no esté en la caché hace fallar la compilación con
  `compile_error`;
- cambiar `server.mjs` o `prewarm.mjs`;
- subir la versión de Claude Code o de tectonic.

La primera construcción en la Pi tarda unos 25 minutos (descarga de ~285 MB del CLI y del paquete de
TeX). La imagen ocupa unos 870 MB.

## Subir versiones

Las dos herramientas van fijadas con su sha256 en el `Dockerfile` (`ARG`), porque un CLI nuevo puede
cambiar flags o el formato de salida sin avisar.

- **Claude Code**: cambia `CLAUDE_CODE_VERSION` y copia los checksums de `linux-arm64` y `linux-x64`
  de `https://downloads.claude.ai/claude-code-releases/<versión>/manifest.json`.
- **tectonic**: cambia `TECTONIC_VERSION` y calcula el sha256 de
  `tectonic-<versión>-aarch64-unknown-linux-musl.tar.gz` y del `x86_64` de la release en GitHub.

Después, prueba en local (abajo) y reconstruye en la Pi.

## Errores que devuelve

| Código | Qué significa | Qué hacer |
|---|---|---|
| `auth` | Falta el token o ya no vale | `claude setup-token` de nuevo y actualizar `.env` |
| `usage_limit` | Límite de uso de la suscripción alcanzado | Reintentar desde la oferta cuando se renueve |
| `timeout` | El modelo o tectonic no acabaron a tiempo (5 min / 2 min) | Reintentar |
| `invalid_output` | El modelo no devolvió el JSON del esquema | La app reintenta una vez sola |
| `compile_error` | LaTeX no compiló; el final del log va en el detalle | Revisar plantillas o el texto editado |
| `busy` | Ya hay un trabajo en marcha | La app espera y reintenta |

## Memoria (Raspberry Pi 4)

Medido en la Pi: el worker en reposo usa unos 55 MB; el CLI de Claude llega a unos 210 MB al arrancar
(en una llamada real, ~230 MB durante 20-60 s); tectonic, unos 150-185 MB mientras compila. Nunca
corren a la vez. En la Pi `mem_limit` de Docker no tiene efecto, así que no se limita por compose.

## Pruebas en local

```sh
node --test "infra/cv-worker/test/*.test.mjs"   # con un claude y un tectonic falsos
TECTONIC_BIN=/ruta/a/tectonic node infra/cv-worker/prewarm.mjs --fetch   # compila los documentos de prewarm/
```
