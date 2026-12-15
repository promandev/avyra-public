#include <stdlib.h>

#include "charge_policy.h"

int ak_charge_keep_awake(const ak_battery *b) {
    return b->read_ok && b->external && !b->full_mode;
}

int ak_charge_next(const ak_battery *b, int limit_ma) {
    int target = 0;
    int next;

    /* Ante la duda, carga normal. */
    if (!b->read_ok || b->full_mode || b->percent < AK_CHARGE_EMERGENCY) return AK_CHARGE_RESTORE;
    if (!b->external) return AK_CHARGE_RESTORE;

    /* Por encima de la banda se tira de batería hasta volver a ella (con margen). */
    if (b->percent > AK_CHARGE_HIGH) return 0;
    if (limit_ma == 0 && b->percent > AK_CHARGE_HIGH - 2) return 0;

    /* Por debajo se carga despacio, cada vez menos al acercarse. */
    if (b->percent < AK_CHARGE_LOW) target = 200 + (AK_CHARGE_LOW - b->percent) * 30;
    if (b->temp_centi >= AK_CHARGE_HOT) target = 0;

    if (limit_ma == AK_CHARGE_RESTORE) return AK_CHARGE_START_MA;

    next = limit_ma;
    if (abs(target - b->amperage_ma) > AK_CHARGE_DEADBAND_MA)
        next += (target - b->amperage_ma) * AK_CHARGE_GAIN / 100;

    if (next < 0) next = 0;
    if (next > AK_CHARGE_MAX_MA) next = AK_CHARGE_MAX_MA;
    return next;
}
