#!/bin/sh
# Installs/updates the detection daemon on a Yi camera (yi-hack) and, with
# --motion, makes it record on any movement. Run it on the Pi, from the repo
# checkout (~/avyra):
#
#   sh scripts/cam-install-events.sh <camera-ip>           # daemon only
#   sh scripts/cam-install-events.sh <camera-ip> --motion  # daemon + any motion
#
# The camera must already have its own webhook.sh (device id + token): the
# daemon reads the URL from it, so nothing secret travels in this script.
#
# There is no option for the camera's own person/animal detection: it never
# reported a pet and, with it on, the firmware stops recording everything else.
# Avyra looks at the clips instead (infra/clip-recognizer), and checks every hour
# that the camera is still in this mode. Settings go to camera.conf too.
set -eu

CAM_IP="${1:-}"
MODE="${2:-}"
[ -n "$CAM_IP" ] || { echo "uso: $0 <ip-cámara> [--motion]" >&2; exit 2; }
case "$MODE" in ""|--motion) ;; *) echo "modo desconocido: $MODE" >&2; exit 2 ;; esac

HERE=$(cd "$(dirname "$0")" && pwd)
SSH="ssh -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new root@$CAM_IP"
SCRIPT_DIR=/tmp/sd/yi-hack/script
STAMP=$(date +%Y%m%d)

$SSH "grep -q 'https://.*/motion?type=motion' $SCRIPT_DIR/webhook.sh" || {
  echo "La cámara $CAM_IP no tiene webhook.sh con la URL de Avyra: instálalo antes." >&2
  exit 1
}

# Copia un fichero del repo a la cámara, guardando el anterior si cambia.
put() {
  src="$1"; dst="$2"
  if $SSH "cat $dst 2>/dev/null" | cmp -s - "$src"; then
    echo "= $dst sin cambios"
    return
  fi
  $SSH "[ -f $dst ] && cp $dst $dst.bak-$STAMP || true"
  $SSH "cat > $dst && chmod +x $dst" < "$src"
  echo "+ $dst actualizado"
}

put "$HERE/_cam-events-daemon.sh" "$SCRIPT_DIR/events_daemon.sh"
put "$HERE/_sound-webhook-salon.sh" "$SCRIPT_DIR/sound_webhook.sh"
# human/animal los vigila el demonio: los scripts por minuto quedan vacíos.
put "$HERE/_human-webhook-salon.sh" "$SCRIPT_DIR/human_webhook.sh"
put "$HERE/_animal-webhook-salon.sh" "$SCRIPT_DIR/animal_webhook.sh"

if [ -n "$MODE" ]; then
  $SSH "cd /tmp/sd/yi-hack/etc && cp camera.conf camera.conf.bak-$STAMP && \
    sed -i -e 's/^MOTION_DETECTION=.*/MOTION_DETECTION=yes/' \
           -e 's/^AI_HUMAN_DETECTION=.*/AI_HUMAN_DETECTION=no/' \
           -e 's/^AI_ANIMAL_DETECTION=.*/AI_ANIMAL_DETECTION=no/' camera.conf && \
    export PATH=\$PATH:/tmp/sd/yi-hack/bin && ipc_cmd -O on"
  echo "+ detección: cualquier movimiento"
  $SSH "grep -E '^(MOTION_DETECTION|AI_HUMAN_DETECTION|AI_ANIMAL_DETECTION|SOUND_DETECTION)=' /tmp/sd/yi-hack/etc/camera.conf"
fi

# Reiniciar el demonio para que cargue la versión nueva (el lanzador lo
# volvería a arrancar en el siguiente minuto; aquí se hace al momento).
$SSH "PID=\$(cat /tmp/.events_daemon.pid 2>/dev/null || true); \
  [ -n \"\$PID\" ] && kill \$PID 2>/dev/null || true; \
  rm -f /tmp/.events_daemon.pid; sh $SCRIPT_DIR/sound_webhook.sh; sleep 1; \
  ps | grep -v grep | grep events_daemon"
echo "Listo: $CAM_IP"
