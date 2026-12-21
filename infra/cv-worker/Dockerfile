# cv-worker: Claude Code (sin herramientas) + tectonic para la sección Currículum.
#
# Versiones fijadas a propósito, con su sha256: un CLI nuevo puede cambiar
# flags o el formato de salida y romper la generación sin avisar. Para subir
# Claude Code, copia los checksums de linux-arm64 / linux-x64 de
# https://downloads.claude.ai/claude-code-releases/<versión>/manifest.json.
# Para subir tectonic, calcula el sha256 de los .tar.gz musl de su release.
#
# La caché de tectonic se llena al construir (prewarm.mjs) y el worker compila
# con --only-cached: en marcha no descarga nada. Si cambias las plantillas,
# reconstruye la imagen.

FROM node:22-bookworm-slim AS fetch

ARG CLAUDE_CODE_VERSION=2.1.302
ARG CLAUDE_SHA256_ARM64=2bd4f4e5ed5cb09955b490098f745321cb5491e7ea8c752ba1e3bb010cdadb10
ARG CLAUDE_SHA256_AMD64=60d7eb7f12fbb28a52533fe8be5884097403562aa02dc73991a021c7067e29a5
ARG TECTONIC_VERSION=0.17.0
ARG TECTONIC_SHA256_ARM64=b10954a95404f3ab2328d2fa59a5ebab8e657f893fab096f98be8db7c0c979b8
ARG TECTONIC_SHA256_AMD64=8533d07f9ccbd7a65824b9e0459041bca34af1eb33daba48f59215593753a3b7

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
    case "$(uname -m)" in \
      aarch64) cc=linux-arm64; ccsum="$CLAUDE_SHA256_ARM64"; tt=aarch64-unknown-linux-musl; ttsum="$TECTONIC_SHA256_ARM64" ;; \
      x86_64)  cc=linux-x64;   ccsum="$CLAUDE_SHA256_AMD64"; tt=x86_64-unknown-linux-musl;  ttsum="$TECTONIC_SHA256_AMD64" ;; \
      *) echo "Unsupported architecture $(uname -m)" >&2; exit 1 ;; \
    esac; \
    mkdir -p /out; \
    curl -fsSL -o /out/claude "https://downloads.claude.ai/claude-code-releases/${CLAUDE_CODE_VERSION}/${cc}/claude"; \
    echo "${ccsum}  /out/claude" | sha256sum -c -; \
    curl -fsSL -o /tmp/tectonic.tar.gz "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-${tt}.tar.gz"; \
    echo "${ttsum}  /tmp/tectonic.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/tectonic.tar.gz -C /out tectonic; \
    chmod 0755 /out/claude /out/tectonic

FROM node:22-bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.302
ARG TECTONIC_VERSION=0.17.0

# ca-certificates: Claude Code habla con la API por HTTPS y tectonic descarga
# su paquete al precalentar la caché.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY --from=fetch /out/claude /out/tectonic /usr/local/bin/

ENV NODE_ENV=production \
    CLAUDE_BIN=/usr/local/bin/claude \
    TECTONIC_BIN=/usr/local/bin/tectonic \
    CLAUDE_CODE_VERSION=${CLAUDE_CODE_VERSION} \
    TECTONIC_VERSION=${TECTONIC_VERSION} \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    CV_WORKER_PORT=8091

WORKDIR /app
COPY server.mjs prewarm.mjs ./
COPY templates ./templates
COPY prewarm ./prewarm

# Sin root: el usuario `node` (uid 1000) de la imagen base.
USER node
RUN node prewarm.mjs --fetch && node prewarm.mjs

EXPOSE 8091
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8091/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
