/* Cuándo volver a poner en SpringBoard la biblioteca del aviso. C puro. */
#ifndef AK_QUIET_POLICY_H
#define AK_QUIET_POLICY_H

/* Un SpringBoard nuevo tan pronto tras cargarla huele a que se cayó por ella. */
#define AK_QUIET_SUSPECT_SECONDS 300
/* A la tercera seguida se deja de intentar hasta que se reinicie el servicio. */
#define AK_QUIET_MAX_SUSPECT 3

typedef struct {
    int pid;      /* el SpringBoard donde se puso; 0 = ninguno */
    long long at; /* cuándo, en segundos Unix */
    int suspect;  /* reinicios sospechosos seguidos */
} ak_quiet;

/* 1 si toca cargarla en `pid`; anota el intento en `state`. */
int ak_quiet_due(ak_quiet *state, int pid, long long now);

#endif
