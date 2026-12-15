#include <assert.h>
#include <stdio.h>
#include "charge_policy.h"

/* read_ok, external, full_mode, percent, amperage, temp */
static ak_battery at(int percent, int amperage) {
    ak_battery b = {1, 1, 0, percent, amperage, 2800};
    return b;
}

int main(void) {
    ak_battery b;

    /* ante la duda, carga normal */
    b = at(50, 0);
    b.read_ok = 0;
    assert(ak_charge_next(&b, 500) == AK_CHARGE_RESTORE);
    b = at(50, 0);
    b.full_mode = 1;
    assert(ak_charge_next(&b, 500) == AK_CHARGE_RESTORE);
    b = at(29, -100);
    assert(ak_charge_next(&b, 0) == AK_CHARGE_RESTORE);
    b = at(50, 0);
    b.external = 0;
    assert(ak_charge_next(&b, AK_CHARGE_RESTORE) == AK_CHARGE_RESTORE);
    assert(ak_charge_next(&b, 0) == AK_CHARGE_RESTORE);

    /* por encima de la banda, batería hasta el 58 % */
    b = at(90, 980);
    assert(ak_charge_next(&b, AK_CHARGE_RESTORE) == 0);
    b = at(59, -1000);
    assert(ak_charge_next(&b, 0) == 0);
    b = at(58, -1000);
    assert(ak_charge_next(&b, 0) == 600);

    /* dentro de la banda se busca corriente cero */
    b = at(50, 400);
    assert(ak_charge_next(&b, AK_CHARGE_RESTORE) == AK_CHARGE_START_MA);
    assert(ak_charge_next(&b, 800) == 560);
    b = at(50, -400);
    assert(ak_charge_next(&b, 500) == 740);
    b = at(50, 30);
    assert(ak_charge_next(&b, 800) == 800);

    /* por debajo se carga con moderación */
    b = at(35, 0);
    assert(ak_charge_next(&b, 800) == 1010);
    b = at(35, 700);
    assert(ak_charge_next(&b, 1200) == 990);

    /* caliente no se añade carga, ni estando baja */
    b = at(35, 200);
    b.temp_centi = 3600;
    assert(ak_charge_next(&b, 800) == 680);

    /* sin salirse de los límites */
    b = at(50, 900);
    assert(ak_charge_next(&b, 100) == 0);
    b = at(50, -900);
    assert(ak_charge_next(&b, 2000) == AK_CHARGE_MAX_MA);

    /* con lo medido en el iPad (batería = 1,2 × puerto − 1000) se estabiliza */
    int limit = AK_CHARGE_START_MA, i;
    for (i = 0; i < 12; i++) {
        b = at(50, limit * 6 / 5 - 1000);
        limit = ak_charge_next(&b, limit);
    }
    assert(limit >= 780 && limit <= 885);

    /* despierto mientras haya cargador que regular */
    b = at(90, 0);
    assert(ak_charge_keep_awake(&b));
    b.external = 0;
    assert(!ak_charge_keep_awake(&b));
    b = at(90, 0);
    b.full_mode = 1;
    assert(!ak_charge_keep_awake(&b));
    b = at(90, 0);
    b.read_ok = 0;
    assert(!ak_charge_keep_awake(&b));

    puts("charge_policy: ok");
    return 0;
}
