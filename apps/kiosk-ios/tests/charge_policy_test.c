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
    assert(ak_charge_next(&b, 500) == AK_CHARGE_RESTORE);
    assert(ak_charge_next(&b, AK_CHARGE_RESTORE) == AK_CHARGE_RESTORE);
    /* cortado y «sin cargador»: se sigue decidiendo */
    assert(ak_charge_next(&b, 0) == 0);

    /* por encima de la banda, batería hasta el 58 % */
    b = at(98, 0);
    assert(ak_charge_next(&b, AK_CHARGE_RESTORE) == 0);
    b = at(59, -400);
    assert(ak_charge_next(&b, 0) == 0);
    b = at(58, -400);
    assert(ak_charge_next(&b, 0) == AK_CHARGE_STEP_MA);

    /* dentro de la banda se busca corriente cero */
    b = at(50, 400);
    assert(ak_charge_next(&b, AK_CHARGE_RESTORE) == AK_CHARGE_START_MA);
    assert(ak_charge_next(&b, 800) == 700);
    b = at(50, -400);
    assert(ak_charge_next(&b, 800) == 900);
    b = at(50, 30);
    assert(ak_charge_next(&b, 800) == 800);

    /* por debajo se carga con moderación */
    b = at(35, 0);
    assert(ak_charge_next(&b, 800) == 900);
    b = at(35, 700);
    assert(ak_charge_next(&b, 800) == 700);

    /* caliente no se añade carga, ni estando baja */
    b = at(35, 200);
    b.temp_centi = 3600;
    assert(ak_charge_next(&b, 800) == 700);

    /* sin salirse de los límites */
    b = at(50, 900);
    assert(ak_charge_next(&b, 0) == 0);
    b = at(50, -900);
    assert(ak_charge_next(&b, AK_CHARGE_MAX_MA) == AK_CHARGE_MAX_MA);

    puts("charge_policy: ok");
    return 0;
}
