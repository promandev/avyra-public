#include <assert.h>
#include <stdio.h>
#include "screen_policy.h"

#define H(h, m) ((h) * 60 + (m))

int main(void) {
    ak_screen_settings s = ak_screen_defaults();

    /* valores sin conexión: apagada de 00:00 a 08:00 */
    assert(ak_screen_is_on(&s, 1000, H(23, 59), 0));
    assert(!ak_screen_is_on(&s, 1000, H(0, 0), 0));
    assert(!ak_screen_is_on(&s, 1000, H(7, 59), 0));
    assert(ak_screen_is_on(&s, 1000, H(8, 0), 0));

    /* horario que cruza la medianoche */
    s.off_start = H(23, 0);
    s.off_end = H(7, 0);
    assert(!ak_screen_is_on(&s, 1000, H(23, 30), 0));
    assert(!ak_screen_is_on(&s, 1000, H(2, 0), 0));
    assert(ak_screen_is_on(&s, 1000, H(7, 0), 0));
    assert(ak_screen_is_on(&s, 1000, H(22, 59), 0));

    /* horas iguales: nunca se apaga por horario */
    s.off_start = s.off_end = H(3, 0);
    assert(ak_screen_is_on(&s, 1000, H(3, 0), 0));

    /* fuera de casa gana al horario, y el forzado gana a fuera de casa */
    s = ak_screen_defaults();
    s.away = 1;
    assert(!ak_screen_is_on(&s, 1000, H(12, 0), 0));
    s.override_state = AK_OVERRIDE_ON;
    s.override_until = 2000;
    assert(ak_screen_is_on(&s, 1999, H(12, 0), 0));
    /* caducado: vuelve a mandar fuera de casa */
    assert(!ak_screen_is_on(&s, 2000, H(12, 0), 0));

    /* apagada a mano de día */
    s = ak_screen_defaults();
    s.override_state = AK_OVERRIDE_OFF;
    s.override_until = 2000;
    assert(!ak_screen_is_on(&s, 1000, H(12, 0), 0));
    assert(ak_screen_is_on(&s, 2000, H(12, 0), 0));

    /* un toque la enciende un minuto */
    s = ak_screen_defaults();
    assert(ak_screen_is_on(&s, 1059, H(2, 0), 1000));
    assert(!ak_screen_is_on(&s, 1060, H(2, 0), 1000));
    s.wake_on_touch = 0;
    assert(!ak_screen_is_on(&s, 1001, H(2, 0), 1000));

    /* «Me voy»: un toque lo termina aunque Avyra aún no lo sepa */
    s = ak_screen_defaults();
    s.away = 1;
    s.away_by_screen = 1;
    s.away_seq = 3;
    s.wake_on_touch = 0;
    assert(!ak_screen_is_on(&s, 1000, H(12, 0), 0));
    assert(ak_touch_ends_away(&s, 1000));
    s.dismissed_seq = 3;
    assert(!ak_touch_ends_away(&s, 1000));
    assert(ak_screen_is_on(&s, 1000, H(12, 0), 0));
    /* de madrugada se ve un minuto y luego manda el horario */
    s.welcome_until = 1060;
    assert(ak_screen_is_on(&s, 1059, H(2, 0), 0));
    assert(!ak_screen_is_on(&s, 1060, H(2, 0), 0));
    /* el siguiente «Me voy» vuelve a apagar, también dentro de ese minuto */
    s.away_seq = 4;
    assert(!ak_screen_is_on(&s, 1030, H(12, 0), 0));
    assert(!ak_screen_is_on(&s, 2000, H(12, 0), 0));

    /* fuera de casa puesto desde Avyra: un toque no lo termina */
    s = ak_screen_defaults();
    s.away = 1;
    assert(!ak_touch_ends_away(&s, 1000));
    /* apagada a mano: tampoco */
    s.away_by_screen = 1;
    s.away_seq = 1;
    s.override_state = AK_OVERRIDE_OFF;
    assert(!ak_touch_ends_away(&s, 1000));

    puts("screen_policy: ok");
    return 0;
}
