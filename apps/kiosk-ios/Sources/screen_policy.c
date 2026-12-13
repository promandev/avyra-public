#include "screen_policy.h"

ak_screen_settings ak_screen_defaults(void) {
    ak_screen_settings s = {0, AK_OVERRIDE_AUTO, 0, 0, 8 * 60, 1, 0, 0, 0, 0};
    return s;
}

static int is_forced(const ak_screen_settings *s, long long now) {
    return s->override_state != AK_OVERRIDE_AUTO && (s->override_until == 0 || now < s->override_until);
}

int ak_is_away(const ak_screen_settings *s) {
    return s->away && !(s->away_by_screen && s->away_seq == s->dismissed_seq);
}

int ak_touch_ends_away(const ak_screen_settings *s, long long now) {
    return s->away_by_screen && ak_is_away(s) && !is_forced(s, now);
}

int ak_in_off_hours(int minute, int off_start, int off_end) {
    if (off_start == off_end) return 0;
    if (off_start < off_end) return minute >= off_start && minute < off_end;
    return minute >= off_start || minute < off_end; /* cruza la medianoche */
}

int ak_screen_is_on(const ak_screen_settings *s, long long now, int local_minute, long long last_touch) {
    int on;

    if (is_forced(s, now)) {
        on = s->override_state == AK_OVERRIDE_ON;
    } else {
        on = !ak_is_away(s) && !ak_in_off_hours(local_minute, s->off_start, s->off_end);
    }
    if (!on && !ak_is_away(s) && now < s->welcome_until) on = 1;
    if (!on && s->wake_on_touch && last_touch > 0 && now - last_touch < AK_WAKE_SECONDS) on = 1;
    return on;
}
