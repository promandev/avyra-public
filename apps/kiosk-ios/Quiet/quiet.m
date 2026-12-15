/*
 * Calla el aviso «Puede que este accesorio no sea compatible» del iPad del
 * kiosco (cable sin certificar). Se inyecta en SpringBoard y sustituye un único
 * método: el que, además de enseñar el aviso, enciende la pantalla.
 *
 * No depende de Substrate ni Substitute: la carga `avyrad` con la herramienta de
 * Chimera. Se quita reiniciando SpringBoard.
 */
#import <Foundation/Foundation.h>
#import <objc/message.h>
#import <objc/runtime.h>
#include <stdio.h>
#include <unistd.h>

/* El pid de SpringBoard donde quedó puesta: sirve para comprobarlo desde fuera. */
#define AK_QUIET_MARKER "/var/mobile/Library/Caches/app.avyra.kiosk.quiet"

static void (*original)(id, SEL, BOOL);

static void always_supported(id self, SEL selector, BOOL unsupported) {
    (void)unsupported;
    original(self, selector, NO);
}

static void install(void) {
    Class controller = objc_getClass("SBUIController");
    SEL selector = sel_registerName("setIsConnectedToUnsupportedChargingAccessory:");
    Method method = controller ? class_getInstanceMethod(controller, selector) : NULL;
    if (!method) return;
    original = (void (*)(id, SEL, BOOL))method_setImplementation(method, (IMP)always_supported);

    /* Si el aviso ya está en pantalla, pasar a «compatible» lo retira. */
    SEL shared = sel_registerName("sharedInstance");
    if ([controller respondsToSelector:shared]) {
        id instance = ((id (*)(id, SEL))objc_msgSend)(controller, shared);
        original(instance, selector, NO);
    }

    FILE *file = fopen(AK_QUIET_MARKER, "w");
    if (!file) return;
    fprintf(file, "%d\n", getpid());
    fclose(file);
}

__attribute__((constructor)) static void start(void) {
    dispatch_async(dispatch_get_main_queue(), ^{ install(); });
}
