/* Cuándo está encendida la pantalla. C puro: se prueba en el PC (tests/). */
#ifndef AK_SCREEN_POLICY_H
#define AK_SCREEN_POLICY_H

#define AK_WAKE_SECONDS 60

typedef enum { AK_OVERRIDE_AUTO = 0, AK_OVERRIDE_ON, AK_OVERRIDE_OFF } ak_override;

typedef struct {
    int away;
    ak_override override_state;
    long long override_until; /* segundos Unix; 0 = no caduca */
    int off_start;            /* minutos desde medianoche */
    int off_end;
    int wake_on_touch;
    int away_by_screen;        /* «Me voy» pulsado en la pantalla */
    int away_seq;              /* cuál de ellos es */
    int dismissed_seq;         /* el último que un toque dio por terminado */
    long long welcome_until;   /* encendida hasta aquí tras volver */
} ak_screen_settings;

/* Lo que vale sin haber hablado nunca con Avyra: apagada de 00:00 a 08:00. */
ak_screen_settings ak_screen_defaults(void);

int ak_in_off_hours(int minute, int off_start, int off_end);

/*
 * Precedencia: forzada > fuera de casa > horario > encendida. Estando apagada,
 * un toque la enciende AK_WAKE_SECONDS. `last_touch` es 0 si no hubo ninguno.
 */
int ak_screen_is_on(const ak_screen_settings *s, long long now, int local_minute, long long last_touch);

/*
 * Un «Me voy» que un toque ya terminó no cuenta, aunque Avyra aún no lo sepa
 * (sin red): la pantalla no puede volver a apagarse sola.
 */
int ak_is_away(const ak_screen_settings *s);

/* Si tocar ahora la pantalla apagada debe terminar el «Me voy». */
int ak_touch_ends_away(const ak_screen_settings *s, long long now);

#endif
