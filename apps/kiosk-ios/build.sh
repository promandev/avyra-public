#!/usr/bin/env bash
# Compila desde WSL. Theos no admite rutas con espacios ni acentos, así que se
# copia el proyecto a una carpeta de Linux y los paquetes vuelven a ./packages.
#   ./build.sh            pruebas en el PC y paquete .deb
#   ./build.sh install    además lo instala por SSH (THEOS_DEVICE_IP=<IP-del-iPad>)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
work="${AK_BUILD_DIR:-$HOME/build/kiosk-ios}"
export THEOS="${THEOS:-$HOME/theos}"

mkdir -p "$work"
# Desde el disco de Windows todo llega con 777, y dpkg lo rechaza.
rsync -a --delete --chmod=D755,F644 --exclude .theos --exclude packages "$here/" "$work/"
cd "$work"

cc -Wall -Werror -ISources tests/screen_policy_test.c Sources/screen_policy.c -o /tmp/screen_policy_test
/tmp/screen_policy_test
cc -Wall -Werror -IDaemon tests/charge_policy_test.c Daemon/charge_policy.c -o /tmp/charge_policy_test
/tmp/charge_policy_test
cc -Wall -Werror -IDaemon tests/quiet_policy_test.c Daemon/quiet_policy.c -o /tmp/quiet_policy_test
/tmp/quiet_policy_test

chmod 755 layout/DEBIAN/postinst layout/DEBIAN/prerm
if [ "${1:-}" = "install" ]; then
  make clean package install
else
  make clean package
fi
mkdir -p "$here/packages"
cp packages/*.deb "$here/packages/"
