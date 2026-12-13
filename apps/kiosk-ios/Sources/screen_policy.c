#include "screen_policy.h"

ak_screen_settings ak_screen_defaults(void) {
    ak_screen_settings s = {0, AK_OVERRIDE_AUTO, 0, 0, 8 * 60, 1};
    return s;
}

int ak_in_off_hours(int minute, int off_start, int off_end) {
    if (off_start == off_end) return 0;
    if (off_start < off_end) return minute >= off_start && minute < off_end;
    return minute >= off_start || minute < off_end; /* cruza la medianoche */
}

int ak_screen_is_on(const ak_screen_settings *s, long long now, int local_minute, long long last_touch) {
    int forced = s->override_state != AK_OVERRIDE_AUTO && (s->override_until == 0 || now < s->override_until);
    int on;

    if (forced) {
        on = s->override_state == AK_OVERRIDE_ON;
    } else {
        on = !s->away && !ak_in_off_hours(local_minute, s->off_start, s->off_end);
    }
    if (!on && s->wake_on_touch && last_touch > 0 && now - last_touch < AK_WAKE_SECONDS) on = 1;
    return on;
}
