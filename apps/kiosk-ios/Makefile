# Theos, esquema con raíz (iOS 12 con Chimera). Compilar con ./build.sh desde WSL.
TARGET := iphone:clang:14.5:12.0
ARCHS = arm64
INSTALL_TARGET_PROCESSES = AvyraKiosk

include $(THEOS)/makefiles/common.mk

APPLICATION_NAME = AvyraKiosk
AvyraKiosk_FILES = $(wildcard Sources/*.m) $(wildcard Sources/*.c)
AvyraKiosk_FRAMEWORKS = UIKit WebKit CoreGraphics
AvyraKiosk_CFLAGS = -fobjc-arc
AvyraKiosk_CODESIGN_FLAGS = -Sentitlements.plist

include $(THEOS_MAKE_PATH)/application.mk

# Cuidado de la batería: /usr/bin/avyrad, arrancado por launchd
# (layout/Library/LaunchDaemons).
TOOL_NAME = avyrad
avyrad_FILES = $(wildcard Daemon/*.c)
avyrad_FRAMEWORKS = IOKit CoreFoundation
avyrad_CFLAGS = -IDaemon
avyrad_CODESIGN_FLAGS = -SDaemon/entitlements.plist

include $(THEOS_MAKE_PATH)/tool.mk

# El aviso del cable sin certificar: /usr/lib/libAvyraQuiet.dylib, que `avyrad`
# carga en SpringBoard.
LIBRARY_NAME = libAvyraQuiet
libAvyraQuiet_FILES = Quiet/quiet.m
libAvyraQuiet_FRAMEWORKS = Foundation
libAvyraQuiet_CFLAGS = -fobjc-arc

include $(THEOS_MAKE_PATH)/library.mk
