#include <assert.h>
#include <stdio.h>

#include "quiet_policy.h"

int main(void) {
    ak_quiet state = {0, 0, 0};

    /* Sin SpringBoard no hay nada que hacer; el primero se carga, y una vez. */
    assert(!ak_quiet_due(&state, 0, 1000));
    assert(ak_quiet_due(&state, 100, 1000));
    assert(!ak_quiet_due(&state, 100, 1040));

    /* Un reinicio de vez en cuando: se vuelve a poner. */
    assert(ak_quiet_due(&state, 200, 5000));

    /* Caídas seguidas: dos reintentos y se deja. */
    assert(ak_quiet_due(&state, 201, 5040));
    assert(ak_quiet_due(&state, 202, 5080));
    assert(!ak_quiet_due(&state, 203, 5120));
    assert(!ak_quiet_due(&state, 204, 5160));

    /* Mucho después, un SpringBoard nuevo vuelve a contar desde cero. */
    assert(ak_quiet_due(&state, 300, 9000));

    puts("quiet_policy: ok");
    return 0;
}
