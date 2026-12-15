#include "quiet_policy.h"

int ak_quiet_due(ak_quiet *state, int pid, long long now) {
    if (pid <= 0 || pid == state->pid) return 0;

    if (state->pid && now - state->at < AK_QUIET_SUSPECT_SECONDS) state->suspect++;
    else state->suspect = 0;

    state->pid = pid;
    state->at = now;
    return state->suspect < AK_QUIET_MAX_SUSPECT;
}
