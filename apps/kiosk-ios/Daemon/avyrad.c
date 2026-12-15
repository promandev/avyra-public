/*
 * Cuidado de la batería del iPad del kiosco (root, jailbreak). Limita la corriente
 * del puerto Lightning según `charge_policy` y deja su estado para la app.
 *
 *   avyrad status        lee la batería y el límite, sin tocar nada
 *   avyrad limit <mA>    pone un límite (para las pruebas; 0 = tirar de batería;
 *                        con `run` en marcha, lo vuelve a cambiar)
 *   avyrad restore       devuelve la carga normal
 *   avyrad run           el bucle que la regula
 *
 * El mismo bucle pone en SpringBoard la biblioteca que calla el aviso del cable
 * (`Quiet/quiet.m`).
 *
 * Ante cualquier fallo, y antes de salir o dormirse, se devuelve la carga normal.
 * Desenchufar o reiniciar el iPad también la devuelve.
 */
#include <CoreFoundation/CoreFoundation.h>
#include <dispatch/dispatch.h>
#include <dlfcn.h>
#include <mach/mach.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/sysctl.h>
#include <time.h>
#include <unistd.h>

#include "charge_policy.h"
#include "quiet_policy.h"

#define AK_QUIET_LIBRARY "/usr/lib/libAvyraQuiet.dylib"
#define AK_INJECTOR "/chimera/inject_criticald"
extern char **environ;

/* El SDK de iOS no trae las cabeceras de IOKit: sólo lo que se usa. */
typedef mach_port_t io_object_t;
typedef io_object_t io_service_t;
typedef io_object_t io_connect_t;
typedef struct IONotificationPort *IONotificationPortRef;
extern const mach_port_t kIOMasterPortDefault;
extern CFMutableDictionaryRef IOServiceMatching(const char *name);
extern io_service_t IOServiceGetMatchingService(mach_port_t master, CFDictionaryRef matching);
extern CFTypeRef IORegistryEntryCreateCFProperty(io_service_t entry, CFStringRef key, CFAllocatorRef allocator, uint32_t options);
extern kern_return_t IOServiceOpen(io_service_t service, task_port_t task, uint32_t type, io_connect_t *connect);
extern kern_return_t IOServiceClose(io_connect_t connect);
extern kern_return_t IOObjectRelease(io_object_t object);
extern io_connect_t IORegisterForSystemPower(void *refcon, IONotificationPortRef *port,
                                             void (*callback)(void *, io_service_t, natural_t, void *),
                                             io_object_t *notifier);
extern void IONotificationPortSetDispatchQueue(IONotificationPortRef port, dispatch_queue_t queue);
extern kern_return_t IOAllowPowerChange(io_connect_t port, intptr_t notification);
extern kern_return_t IOPMAssertionCreateWithName(CFStringRef type, uint32_t level, CFStringRef name, uint32_t *assertion);
extern kern_return_t IOPMAssertionRelease(uint32_t assertion);
#define AK_ASSERTION_ON 255
#define AK_MSG_CAN_SLEEP 0xe0000270
#define AK_MSG_WILL_SLEEP 0xe0000280
#define AK_MSG_HAS_WOKEN 0xe0000300

#define AK_PREFS "/var/mobile/Library/Preferences/app.avyra.kiosk.plist"
#define AK_STATUS "/var/mobile/Library/Caches/app.avyra.kiosk.avyrad"
/* El medidor de batería tarda hasta 30 s en reflejar un cambio: decidir antes
   sería corregir dos veces lo mismo. La app da por parado el servicio a los 90 s. */
#define AK_PERIOD_SECONDS 40

/* libIOAccessoryManager: la lectura va al servicio y las órdenes, a una conexión. */
static kern_return_t (*get_limit)(io_service_t, uint32_t *);
static kern_return_t (*set_limit)(io_connect_t, uint32_t);
static kern_return_t (*restore_limit)(io_connect_t);

static int limit_ma = AK_CHARGE_RESTORE;
static int asleep = 0;
static io_connect_t power_port;

static int load_accessory(void) {
    void *lib = dlopen("/usr/lib/libIOAccessoryManager.dylib", RTLD_NOW);
    if (!lib) return 0;
    get_limit = dlsym(lib, "IOAccessoryManagerGetUSBCurrentLimitBase");
    set_limit = dlsym(lib, "IOAccessoryManagerSetUSBCurrentLimitBase");
    restore_limit = dlsym(lib, "IOAccessoryManagerRestoreUSBCurrentLimitBase");
    return get_limit && set_limit && restore_limit;
}

/* `AK_CHARGE_RESTORE` devuelve la carga normal. 1 si el puerto obedeció. */
static int apply(int ma) {
    io_service_t service = IOServiceGetMatchingService(kIOMasterPortDefault, IOServiceMatching("IOAccessoryManager"));
    io_connect_t connect = 0;
    kern_return_t result = KERN_FAILURE;
    if (!service) return 0;
    if (IOServiceOpen(service, mach_task_self(), 0, &connect) == KERN_SUCCESS) {
        result = ma == AK_CHARGE_RESTORE ? restore_limit(connect) : set_limit(connect, (uint32_t)ma);
        IOServiceClose(connect);
    }
    IOObjectRelease(service);
    return result == KERN_SUCCESS;
}

static long port_limit(void) {
    io_service_t service = IOServiceGetMatchingService(kIOMasterPortDefault, IOServiceMatching("IOAccessoryManager"));
    uint32_t value = 0;
    long out = -1;
    if (service) {
        if (get_limit(service, &value) == KERN_SUCCESS) out = value;
        IOObjectRelease(service);
    }
    return out;
}

static int read_number(io_service_t source, CFStringRef key, long long *out) {
    CFTypeRef value = IORegistryEntryCreateCFProperty(source, key, kCFAllocatorDefault, 0);
    int ok = 0;
    if (value) {
        if (CFGetTypeID(value) == CFNumberGetTypeID()) {
            ok = CFNumberGetValue((CFNumberRef)value, kCFNumberLongLongType, out);
        } else if (CFGetTypeID(value) == CFBooleanGetTypeID()) {
            *out = CFBooleanGetValue((CFBooleanRef)value);
            ok = 1;
        }
        CFRelease(value);
    }
    return ok;
}

/* Si hay cable con corriente. La batería (`ExternalConnected`) deja de verlo con un
   límite bajo; el puerto no: 0 = nada, 1 = cargador, también con el límite a 0. */
static int plugged(void) {
    io_service_t service = IOServiceGetMatchingService(kIOMasterPortDefault, IOServiceMatching("IOAccessoryManager"));
    long long type = 0;
    if (!service) return 0;
    if (!read_number(service, CFSTR("IOAccessoryUSBConnectType"), &type)) type = 0;
    IOObjectRelease(service);
    return type != 0;
}

static ak_battery read_battery(void) {
    ak_battery b = {0, 0, 0, 0, 0, 0};
    io_service_t source = IOServiceGetMatchingService(kIOMasterPortDefault, IOServiceMatching("IOPMPowerSource"));
    long long current = 0, max = 0, amperage = 0, temperature = 0;
    if (!source) return b;
    if (read_number(source, CFSTR("CurrentCapacity"), &current) && read_number(source, CFSTR("MaxCapacity"), &max) &&
        max > 0 && read_number(source, CFSTR("InstantAmperage"), &amperage) &&
        read_number(source, CFSTR("Temperature"), &temperature)) {
        b.read_ok = 1;
        b.percent = (int)(current * 100 / max);
        b.amperage_ma = (int)amperage;
        b.temp_centi = (int)temperature;
        b.external = plugged();
    }
    IOObjectRelease(source);
    return b;
}

/* El modo que se eligió en Avyra, tal como lo guardó la app. */
static int full_mode(void) {
    FILE *file = fopen(AK_PREFS, "rb");
    UInt8 buffer[16384];
    size_t length;
    int full = 0;
    if (!file) return 0;
    length = fread(buffer, 1, sizeof buffer, file);
    fclose(file);

    CFDataRef data = CFDataCreate(kCFAllocatorDefault, buffer, (CFIndex)length);
    if (!data) return 0;
    CFPropertyListRef list = CFPropertyListCreateWithData(kCFAllocatorDefault, data, kCFPropertyListImmutable, NULL, NULL);
    CFRelease(data);
    if (!list) return 0;
    if (CFGetTypeID(list) == CFDictionaryGetTypeID()) {
        CFTypeRef settings = CFDictionaryGetValue((CFDictionaryRef)list, CFSTR("settings"));
        if (settings && CFGetTypeID(settings) == CFDictionaryGetTypeID()) {
            CFTypeRef mode = CFDictionaryGetValue((CFDictionaryRef)settings, CFSTR("chargeMode"));
            full = mode && CFEqual(mode, CFSTR("full"));
        }
    }
    CFRelease(list);
    return full;
}

/* «ok|unavailable <centésimas de grado> <enchufado> <segundos Unix>» para la app. */
static void write_status(const char *state, int temp_centi, int external) {
    FILE *file = fopen(AK_STATUS ".tmp", "w");
    if (!file) return;
    fprintf(file, "%s %d %d %lld\n", state, temp_centi, external, (long long)time(NULL));
    fclose(file);
    chmod(AK_STATUS ".tmp", 0644);
    rename(AK_STATUS ".tmp", AK_STATUS);
}

static int springboard_pid(void) {
    int name[] = {CTL_KERN, KERN_PROC, KERN_PROC_ALL};
    size_t size = 0;
    int pid = 0;
    if (sysctl(name, 3, NULL, &size, NULL, 0) != 0) return 0;
    struct kinfo_proc *list = malloc(size);
    if (!list) return 0;
    if (sysctl(name, 3, list, &size, NULL, 0) == 0) {
        for (size_t i = 0; i < size / sizeof *list; i++) {
            if (strcmp(list[i].kp_proc.p_comm, "SpringBoard") == 0) pid = list[i].kp_proc.p_pid;
        }
    }
    free(list);
    return pid;
}

/* SpringBoard pierde la biblioteca al reiniciarse: se vuelve a poner. */
static void quiet_cable_warning(void) {
    static ak_quiet state;
    int pid = springboard_pid();
    if (access(AK_INJECTOR, X_OK) != 0 || access(AK_QUIET_LIBRARY, R_OK) != 0) return;
    if (!ak_quiet_due(&state, pid, time(NULL))) return;

    char number[16];
    snprintf(number, sizeof number, "%d", pid);
    char *arguments[] = {AK_INJECTOR, number, AK_QUIET_LIBRARY, NULL};
    pid_t child = 0;
    int failed = posix_spawn(&child, AK_INJECTOR, NULL, NULL, arguments, environ);
    printf("quiet: springboard=%d %s\n", pid, failed ? "(failed)" : "");
    fflush(stdout);
}

static void release_port(void) {
    apply(AK_CHARGE_RESTORE);
    limit_ma = AK_CHARGE_RESTORE;
}

/* Con la pantalla apagada o el iPad bloqueado, iOS lo suspende a los pocos
   segundos; la aserción lo mantiene despierto sin encender la pantalla. */
static void keep_awake(int wanted) {
    static uint32_t assertion = 0;
    if (wanted && !assertion) {
        if (IOPMAssertionCreateWithName(CFSTR("PreventUserIdleSystemSleep"), AK_ASSERTION_ON,
                                        CFSTR("app.avyra.kiosk.avyrad"), &assertion) != KERN_SUCCESS)
            assertion = 0;
        printf("awake: %s\n", assertion ? "held" : "(refused)");
        fflush(stdout);
    } else if (!wanted && assertion) {
        IOPMAssertionRelease(assertion);
        assertion = 0;
        printf("awake: released\n");
        fflush(stdout);
    }
}

static void tick(void) {
    if (asleep) return;
    quiet_cable_warning();
    ak_battery b = read_battery();
    b.full_mode = full_mode();
    keep_awake(ak_charge_keep_awake(&b));
    int next = ak_charge_next(&b, limit_ma);
    int ok = 1;

    /* El límite se pierde al desenchufar y volver a enchufar, y no siempre se ve
       (con el puerto cortado): mientras haya uno, se vuelve a poner cada vez. */
    if (next != limit_ma || next != AK_CHARGE_RESTORE) {
        int changed = next != limit_ma;
        ok = apply(next);
        if (ok) limit_ma = next;
        else release_port();
        if (changed || !ok) {
            printf("battery=%d%% amperage=%dmA temp=%.1f limit=%d %s\n", b.percent, b.amperage_ma,
                   b.temp_centi / 100.0, next, ok ? "" : "(refused)");
            fflush(stdout);
        }
    }
    write_status(ok && b.read_ok ? "ok" : "unavailable", b.temp_centi, b.external);
}

/* Dormido no se puede vigilar la batería: antes de dormir, carga normal. */
static void power_changed(void *refcon, io_service_t service, natural_t message, void *argument) {
    (void)refcon;
    (void)service;
    if (message == AK_MSG_WILL_SLEEP) {
        asleep = 1;
        release_port();
    } else if (message == AK_MSG_HAS_WOKEN) {
        asleep = 0;
        /* El reloj del temporizador no corre dormido: sin esto el puerto seguiría
           suelto hasta acumular 40 s despierto. */
        tick();
    }
    if (message == AK_MSG_WILL_SLEEP || message == AK_MSG_CAN_SLEEP) IOAllowPowerChange(power_port, (intptr_t)argument);
}

static void on_signal(int number, dispatch_block_t block) {
    signal(number, SIG_IGN);
    dispatch_source_t source = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, (uintptr_t)number, 0, dispatch_get_main_queue());
    dispatch_source_set_event_handler(source, block);
    dispatch_resume(source);
}

static int run(void) {
    signal(SIGCHLD, SIG_IGN); /* el inyector no se espera: que no deje zombis */
    /* Puede venir de un arranque anterior que dejó el puerto limitado. */
    release_port();

    dispatch_block_t quit = ^{
        release_port();
        unlink(AK_STATUS);
        exit(0);
    };
    on_signal(SIGTERM, quit);
    on_signal(SIGINT, quit);
    on_signal(SIGHUP, quit);

    IONotificationPortRef notifications = NULL;
    io_object_t notifier = 0;
    power_port = IORegisterForSystemPower(NULL, &notifications, power_changed, &notifier);
    if (power_port) IONotificationPortSetDispatchQueue(notifications, dispatch_get_main_queue());

    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(timer, DISPATCH_TIME_NOW, AK_PERIOD_SECONDS * NSEC_PER_SEC, NSEC_PER_SEC);
    dispatch_source_set_event_handler(timer, ^{ tick(); });
    dispatch_resume(timer);
    dispatch_main();
}

int main(int argc, char **argv) {
    const char *command = argc > 1 ? argv[1] : "";
    if (!load_accessory()) {
        fprintf(stderr, "avyrad: libIOAccessoryManager not available\n");
        write_status("unavailable", 0, 0);
        return 1;
    }
    if (strcmp(command, "status") == 0) {
        ak_battery b = read_battery();
        printf("read=%d battery=%d%% amperage=%dmA temp=%.1f external=%d portLimit=%ld full=%d\n", b.read_ok, b.percent,
               b.amperage_ma, b.temp_centi / 100.0, b.external, port_limit(), full_mode());
        return b.read_ok ? 0 : 1;
    }
    if (strcmp(command, "limit") == 0 && argc > 2) {
        char *end = NULL;
        long ma = strtol(argv[2], &end, 10);
        if (!end || *end || ma < 0 || ma > AK_CHARGE_MAX_MA) {
            fprintf(stderr, "avyrad: limit must be 0..%d\n", AK_CHARGE_MAX_MA);
            return 2;
        }
        int ok = apply((int)ma);
        printf("set %ld: %s, portLimit=%ld\n", ma, ok ? "ok" : "refused", port_limit());
        return ok ? 0 : 1;
    }
    if (strcmp(command, "restore") == 0) {
        int ok = apply(AK_CHARGE_RESTORE);
        printf("restore: %s, portLimit=%ld\n", ok ? "ok" : "refused", port_limit());
        return ok ? 0 : 1;
    }
    if (strcmp(command, "run") == 0) return run();
    fprintf(stderr, "usage: avyrad status | limit <mA> | restore | run\n");
    return 2;
}
