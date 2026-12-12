#!/bin/sh
# Installs/updates the detection daemon on a Yi camera (yi-hack) and, with
# --ai, switches its detection from "any motion" to on-camera AI (person +
# animal). Run it on the Pi, from the repo checkout (~/avyra):
#
#   sh scripts/cam-install-events.sh <camera-ip>           # daemon only
#   sh scripts/cam-install-events.sh <camera-ip> --ai      # daemon + AI mode
#   sh scripts/cam-install-events.sh <camera-ip> --motion  # back to any motion
#
# The camera must already have its own webhook.sh (device id + token): the
# daemon reads the URL from it, so nothing secret travels in this script.
#
# AI mode, and why it exists: the cats set off the generic motion detector all
# day. Firmware 11.x/12.x can instead classify on the camera itself
# (`ipc_cmd -O off` + `-a on` person + `-N on` animal), but only with generic
# motion OFF — that is how the firmware works, not a choice made here. The SD
# then only records when a person or an animal is seen (plus the sound clips
# the daemon starts), and the server notifies people and sounds but not pets.
# Settings go to camera.conf too, so system.sh re-applies them at boot.
set -eu

CAM_IP="${1:-}"
MODE="${2:-}"
[ -n "$CAM_IP" ] || { echo "uso: $0 <ip-cámara> [--ai|--motion]" >&2; exit 2; }
case "$MODE" in ""|--ai|--motion) ;; *) echo "modo desconocido: $MODE" >&2; exit 2 ;; esac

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
  HV=$($SSH "cut -c1-2 /home/homever")
  case "$HV" in
    11|12) ;;
    *) echo "Firmware $HV: el modo IA de este script solo está probado en 11.x/12.x." >&2; exit 1 ;;
  esac
  if [ "$MODE" = "--ai" ]; then
    MD=no; AI=yes
    APPLY="ipc_cmd -O off; sleep 0.5; ipc_cmd -a on; sleep 0.2; ipc_cmd -N on"
  else
    MD=yes; AI=no
    APPLY="ipc_cmd -O on"
  fi
  $SSH "cd /tmp/sd/yi-hack/etc && cp camera.conf camera.conf.bak-$STAMP && \
    sed -i -e 's/^MOTION_DETECTION=.*/MOTION_DETECTION=$MD/' \
           -e 's/^AI_HUMAN_DETECTION=.*/AI_HUMAN_DETECTION=$AI/' \
           -e 's/^AI_ANIMAL_DETECTION=.*/AI_ANIMAL_DETECTION=$AI/' camera.conf && \
    export PATH=\$PATH:/tmp/sd/yi-hack/bin && $APPLY"
  echo "+ detección: $( [ "$MODE" = --ai ] && echo 'IA (persona + animal)' || echo 'cualquier movimiento')"
  $SSH "grep -E '^(MOTION_DETECTION|AI_HUMAN_DETECTION|AI_ANIMAL_DETECTION|SOUND_DETECTION)=' /tmp/sd/yi-hack/etc/camera.conf"
fi

# Reiniciar el demonio para que cargue la versión nueva (el lanzador lo
# volvería a arrancar en el siguiente minuto; aquí se hace al momento).
$SSH "PID=\$(cat /tmp/.events_daemon.pid 2>/dev/null || true); \
  [ -n \"\$PID\" ] && kill \$PID 2>/dev/null || true; \
  rm -f /tmp/.events_daemon.pid; sh $SCRIPT_DIR/sound_webhook.sh; sleep 1; \
  ps | grep -v grep | grep events_daemon"
echo "Listo: $CAM_IP"
