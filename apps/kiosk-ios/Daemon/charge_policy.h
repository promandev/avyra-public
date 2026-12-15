/*
 * Cuánta corriente dejar pasar por el puerto para que la batería de un iPad
 * enchufado todo el día se quede entre el 40 y el 60 %. C puro: se prueba en el
 * PC (tests/). Las cifras de escalones y márgenes se ajustan con las medidas en
 * el propio iPad.
 */
#ifndef AK_CHARGE_POLICY_H
#define AK_CHARGE_POLICY_H

/* Sin límite propio: manda lo que el iPad negoció con el cargador. */
#define AK_CHARGE_RESTORE (-1)

#define AK_CHARGE_LOW 40
#define AK_CHARGE_HIGH 60
/* Por debajo de esto se carga sin condiciones. */
#define AK_CHARGE_EMERGENCY 30
/* Centésimas de grado a partir de las que no se añade carga. */
#define AK_CHARGE_HOT 3500
#define AK_CHARGE_START_MA 500
/* Parte de la diferencia que se corrige cada vez, en tanto por ciento. En el
   iPad mini 2 cada mA del puerto son algo más de 1 mA de batería. */
#define AK_CHARGE_GAIN 60
#define AK_CHARGE_MAX_MA 2100
/* Corriente de batería que se considera «ni carga ni descarga». */
#define AK_CHARGE_DEADBAND_MA 60

typedef struct {
    int read_ok;
    int external;    /* hay cargador en el puerto, limitado o no */
    int full_mode;   /* «carga completa» elegida en Avyra */
    int percent;
    int amperage_ma; /* positiva si la batería carga */
    int temp_centi;
} ak_battery;

/* El límite que toca ahora, partiendo del puesto (`AK_CHARGE_RESTORE` si ninguno). */
int ak_charge_next(const ak_battery *b, int limit_ma);

/* Si hay que impedir que el iPad se suspenda: dormido no se regula y carga hasta
   el 100 %. */
int ak_charge_keep_awake(const ak_battery *b);

#endif
