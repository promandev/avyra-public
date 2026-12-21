import 'server-only';
import { randomInt } from 'node:crypto';
import { and, eq } from 'drizzle-orm';

import { getDb, streamingMinerSnapshot } from '@pradomotica/db';
import {
  followList,
  JOIN_WINDOW_MIN,
  LEAVE_WINDOW_MIN,
  nextIdleTicks,
  pickChannel,
  updateSessions,
  type Lookup,
  type Pick,
  type Sessions,
} from './streaming-follow';
import { listChange, planRotation } from './streaming-rotation';
import { getLiveStream } from './twitch-live';
import { minerRequest, type MinerCampaign, type MinerStatus } from './twitch-miner';
import { setWatcherTarget } from './twitch-watcher';

/**
 * Lo que la sección Streaming hace sola, una vez por minuto:
 *
 *  1. Rotación: mantiene la lista de juegos del minero ordenada por caducidad.
 *  2. Seguimiento: si el minero no está viendo nada, pone al visor a ver al
 *     primer canal de la lista que toque.
 *
 * Las reglas puras están en `streaming-rotation.ts` y `streaming-follow.ts`.
 */

const ROW_ID = 'default';

/** Estados del minero en los que el inventario está a medio cargar. */
const LOADING_STATUS = /^(Initializ|Fetching|Adding campaigns)/i;

export type AutomationState = typeof streamingMinerSnapshot.$inferSelect;

/** Lee la fila única, creándola vacía la primera vez. */
export async function getAutomationState(): Promise<AutomationState> {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(streamingMinerSnapshot)
    .where(eq(streamingMinerSnapshot.id, ROW_ID))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(streamingMinerSnapshot)
    .values({ id: ROW_ID })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  // Otra petición la creó entre medias.
  const [raced] = await db
    .select()
    .from(streamingMinerSnapshot)
    .where(eq(streamingMinerSnapshot.id, ROW_ID))
    .limit(1);
  if (!raced) throw new Error('No se pudo crear el estado del minero');
  return raced;
}

export async function patchAutomationState(
  values: Partial<AutomationState>,
): Promise<AutomationState> {
  const db = getDb();
  const [row] = await db
    .update(streamingMinerSnapshot)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(streamingMinerSnapshot.id, ROW_ID))
    .returning();
  if (!row) throw new Error('El estado del minero desapareció al actualizarlo');
  return row;
}

/**
 * Cambia la fila con ella bloqueada: el temporizador y los botones pueden
 * coincidir, y así ninguno pisa lo del otro ni se sortea dos veces.
 */
export async function updateAutomationState(
  change: (state: AutomationState) => Partial<AutomationState>,
): Promise<AutomationState> {
  await getAutomationState();
  return getDb().transaction(async (tx) => {
    const [state] = await tx
      .select()
      .from(streamingMinerSnapshot)
      .where(eq(streamingMinerSnapshot.id, ROW_ID))
      .for('update');
    if (!state) throw new Error('El estado del minero desapareció al actualizarlo');
    const [row] = await tx
      .update(streamingMinerSnapshot)
      .set({ ...change(state), updatedAt: new Date() })
      .where(eq(streamingMinerSnapshot.id, ROW_ID))
      .returning();
    return row ?? state;
  });
}

// ─── Rotación ────────────────────────────────────────────────────────────────

/** Juegos que tiene ahora el minero, o `null` si no contesta. */
export async function getMinerGames(): Promise<string[] | null> {
  try {
    const { status, data } = await minerRequest<{ games_to_watch?: string[] }>('settings');
    return status < 400 ? (data?.games_to_watch ?? []) : null;
  } catch {
    return null;
  }
}

export async function getMinerStatus(): Promise<MinerStatus | null> {
  try {
    const { status, data } = await minerRequest<MinerStatus>('status');
    return status < 400 ? data : null;
  } catch {
    return null;
  }
}

/** Canal que está viendo el minero de drops, según su texto de estado. */
export function minerWatchingLogin(status: MinerStatus | null): string | null {
  const name = /Watching:?\s+(.+?)(?:\s+for\s+.+)?$/i.exec(status?.status ?? '')?.[1];
  return name ? name.trim().toLowerCase() : null;
}

async function syncRotationOnce(): Promise<void> {
  let state = await getAutomationState();
  const current = await getMinerGames();
  if (current === null) return;

  if (state.dropsOn === null) {
    // Primera vez: encendido si el minero ya tenía algo que vigilar.
    state = await patchAutomationState({ dropsOn: current.length > 0 });
  }

  let desired: string[] = [];
  if (state.dropsOn) {
    const status = await getMinerStatus();
    if (!status || LOADING_STATUS.test(status.status)) return;

    const { data } = await minerRequest<{ campaigns?: MinerCampaign[] }>('campaigns');
    const plan = planRotation(data?.campaigns ?? [], {
      included: state.includedGames,
      forced: state.forcedGame,
    });
    if (!plan) return;

    if (state.forcedGame && !plan.forced) {
      // Condicionado: si entre tanto se ha forzado otro, ése se respeta.
      await getDb()
        .update(streamingMinerSnapshot)
        .set({ forcedGame: null, updatedAt: new Date() })
        .where(
          and(
            eq(streamingMinerSnapshot.id, ROW_ID),
            eq(streamingMinerSnapshot.forcedGame, state.forcedGame),
          ),
        );
      console.log(`[streaming] ${state.forcedGame} ya no tiene nada, se suelta el forzado`);
    }
    desired = plan.games;
  }

  const change = listChange(current, desired);
  if (!change) return;

  const { status } = await minerRequest('settings', {
    method: 'POST',
    body: { games_to_watch: change.games },
  });
  if (status >= 400) throw new Error(`El minero rechazó la lista de juegos (HTTP ${status})`);
  if (change.exitManual) {
    await minerRequest('mode/exit-manual', { method: 'POST', body: {} });
  }
  console.log(`[streaming] Juegos del minero: ${change.games.join(', ') || 'ninguno'}`);
}

let rotationQueue: Promise<unknown> = Promise.resolve();

/** Deja la lista del minero como debe. Las llamadas van de una en una. */
export function syncRotation(): Promise<void> {
  const run = rotationQueue.then(syncRotationOnce);
  rotationQueue = run.catch(() => undefined);
  return run;
}

// ─── Seguimiento ─────────────────────────────────────────────────────────────

async function lookup(login: string): Promise<Lookup> {
  try {
    const live = await getLiveStream(login);
    return live ? { status: 'live', ...live } : { status: 'offline' };
  } catch {
    return { status: 'unknown' };
  }
}

const drawMarks = () => ({
  // randomInt excluye el límite superior, de ahí el +1.
  joinAfterMin: randomInt(JOIN_WINDOW_MIN[0], JOIN_WINDOW_MIN[1] + 1),
  leaveAfterMin: randomInt(LEAVE_WINDOW_MIN[0], LEAVE_WINDOW_MIN[1] + 1),
});

/** A quién toca ver según lo guardado. */
export function currentPick(state: AutomationState, now = new Date()): Pick | null {
  return pickChannel({
    order: followList(state.followedChannels, state.preferredChannelName),
    sessions: state.followSessions,
    armed: state.autoEnabled,
    idleTicks: state.idleTicks,
    now,
  });
}

/** Último canal que se le ha pedido al visor, para anotar sólo los cambios. */
let pointed: string | null = null;

/** Le dice al visor a quién ver, o que no vea a nadie. */
async function pointWatcher(state: AutomationState, miner: MinerStatus | null): Promise<Pick | null> {
  const pick = currentPick(state);
  const row = pick ? state.followSessions[pick.login] : undefined;
  // Si el minero ya está en ese canal sus minutos cuentan: duplicar sólo
  // gastaría uno de los dos canales que Twitch acredita a la vez.
  const duplicated = pick !== null && minerWatchingLogin(miner) === pick.login;
  const login = pick && !duplicated ? pick.login : null;
  if (login !== pointed) {
    pointed = login;
    console.log(`[streaming] Visor: ${login ?? 'nadie'}`);
  }

  await setWatcherTarget(
    pick && !duplicated && row?.streamId && row.channelId
      ? {
          login: pick.login,
          channelId: row.channelId,
          streamId: row.streamId,
          gameName: row.gameName ?? null,
          gameId: row.gameId ?? null,
        }
      : null,
  );
  return pick;
}

/**
 * Consulta los canales seguidos y apunta el visor. `countIdle` sólo lo pone el
 * temporizador: pulsar dos veces «Comprobar» no son dos comprobaciones de que
 * el minero lleva rato parado.
 */
export async function runFollowStep({ countIdle }: { countIdle: boolean }): Promise<Pick | null> {
  const initial = await getAutomationState();
  const order = followList(initial.followedChannels, initial.preferredChannelName);
  const [miner, results] = await Promise.all([
    getMinerStatus(),
    Promise.all(order.map(async (login) => [login, await lookup(login)] as const)),
  ]);
  const lookups: Record<string, Lookup> = Object.fromEntries(results);
  const mining = minerWatchingLogin(miner) !== null;

  const state = await updateAutomationState((row) => {
    // La lista puede haber cambiado mientras se consultaba.
    const list = followList(row.followedChannels, row.preferredChannelName);
    const sessions: Sessions = updateSessions(list, row.followSessions, lookups, drawMarks);
    return {
      followSessions: sessions,
      idleTicks: mining ? 0 : countIdle ? nextIdleTicks(row.idleTicks, false) : row.idleTicks,
      lastTickAt: new Date(),
    };
  });

  return pointWatcher(state, miner);
}

/** Aplica al momento un cambio hecho a mano, sin volver a consultar Twitch. */
export async function applyFollow(): Promise<Pick | null> {
  return pointWatcher(await getAutomationState(), await getMinerStatus());
}

/** La comprobación completa. Un fallo del minero no impide seguir canales. */
export async function runAutomationTick({ countIdle = true } = {}): Promise<Pick | null> {
  try {
    await syncRotation();
  } catch (err) {
    console.error('[streaming] Rotation failed:', err instanceof Error ? err.message : err);
  }
  return runFollowStep({ countIdle });
}
