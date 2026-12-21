import 'server-only';
import { randomInt } from 'node:crypto';

import {
  applyFollow,
  currentPick,
  getAutomationState,
  getMinerGames,
  patchAutomationState,
  runFollowStep,
  syncRotation,
  updateAutomationState,
} from './streaming-automation';
import {
  addChannel,
  elapsedMin,
  followList,
  IDLE_TICKS,
  MAX_FOLLOWED,
  moveChannel,
  phaseOf,
  removeChannel,
  setManual,
  type Phase,
} from './streaming-follow';
import { sameGame } from './streaming-rotation';
import { isCampaignMinable } from './twitch-drops';
import { getLiveStream, TwitchLookupError } from './twitch-live';
import { minerRequest, type MinerCampaign, type MinerChannel } from './twitch-miner';
import { getWatcherStatus } from './twitch-watcher';

/**
 * Órdenes manuales de la sección Streaming.
 *
 * Van todas detrás de una ruta (`/api/streaming/control`) y no como server
 * actions. Next ejecuta las server actions de un cliente de una en una: con el
 * panel sondeándose cada pocos segundos, un clic esperaba a que acabase el
 * sondeo en curso y parecía que el botón no respondía.
 *
 * Los drops (qué juegos se minan) y el seguimiento (a quién se ve) se mandan
 * por separado.
 */

/** Cuánto se espera a que el minero descubra canales del juego elegido. */
const CHANNEL_WAIT_MS = 15_000;
const CHANNEL_POLL_MS = 1_500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Error con mensaje apto para enseñar al usuario y su código HTTP. */
export class ControlError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'ControlError';
  }
}

export interface FollowedChannel {
  login: string;
  phase: Phase;
  /** Minutos que lleva la emisión. */
  elapsedMin: number | null;
  joinAfterMin: number | null;
  leaveAfterMin: number | null;
  manual: 'on' | 'off' | null;
}

export interface StreamingPanel {
  /** False si el contenedor del minero no contesta. */
  minerOk: boolean;
  /** Juegos que tiene el minero ahora mismo, por orden de preferencia. */
  minerGames: string[];
  mining: boolean;
  includedGames: string[];
  forcedGame: string | null;
  autoEnabled: boolean;
  /** El minero lleva rato sin ver nada, así que el seguimiento puede entrar. */
  idle: boolean;
  follow: FollowedChannel[];
  /** A quién está viendo el visor ahora. */
  watching: { login: string; manual: boolean; minutes: number } | null;
  /** `ok` a false si el visor no contesta; `error` es su código de fallo. */
  watcher: { ok: boolean; error: string | null };
  lastTickAt: string | null;
}

export async function getPanel(): Promise<StreamingPanel> {
  const [state, games, watcher] = await Promise.all([
    getAutomationState(),
    getMinerGames(),
    getWatcherStatus(),
  ]);
  const now = new Date();
  const minerGames = games ?? [];
  // Si falla sin haber acreditado nada, no se anuncia como visto.
  const seeing = watcher?.target && !(watcher.error && watcher.minutes === 0) ? watcher : null;

  const follow = followList(state.followedChannels, state.preferredChannelName).map((login) => {
    const row = state.followSessions[login];
    const live = row?.live === true;
    return {
      login,
      phase: phaseOf(row, now),
      elapsedMin: live ? elapsedMin(row, now) : null,
      joinAfterMin: live ? (row.joinAfterMin ?? null) : null,
      leaveAfterMin: live ? (row.leaveAfterMin ?? null) : null,
      manual: live ? (row.manual ?? null) : null,
    };
  });

  return {
    // Con el minero caído el panel se pinta igual, con sus mandos deshabilitados.
    minerOk: games !== null,
    minerGames,
    mining: state.dropsOn ?? minerGames.length > 0,
    includedGames: state.includedGames,
    forcedGame: state.forcedGame,
    autoEnabled: state.autoEnabled,
    idle: state.idleTicks >= IDLE_TICKS,
    follow,
    watching: seeing?.target
      ? {
          login: seeing.target,
          manual: currentPick(state, now)?.manual ?? false,
          minutes: seeing.minutes,
        }
      : null,
    watcher: { ok: watcher !== null, error: watcher?.error ?? null },
    lastTickAt: state.lastTickAt?.toISOString() ?? null,
  };
}

/** POST al minero que convierte su rechazo en un error legible. */
async function minerPost<T>(path: string, body: unknown = {}): Promise<T | null> {
  const { status, data } = await minerRequest<(T & { detail?: unknown }) | null>(path, {
    method: 'POST',
    body,
  });
  if (status >= 400) {
    const detail = typeof data?.detail === 'string' ? data.detail : `HTTP ${status}`;
    throw new ControlError(`El minero rechazó la orden: ${detail}`, 502);
  }
  return data;
}

// ─── Minero de drops ─────────────────────────────────────────────────────────

/** Nombre del juego tal cual lo publica Twitch, si hay algo que minar en él. */
async function minableGame(game: string): Promise<string> {
  const wanted = game.trim();
  if (!wanted) throw new ControlError('Falta indicar el juego');

  const { data } = await minerRequest<{ campaigns?: MinerCampaign[] }>('campaigns');
  const campaigns = (data?.campaigns ?? []).filter((c) => sameGame(c.game_name, wanted));
  const [first] = campaigns;
  if (!first) throw new ControlError(`El minero no tiene campañas de ${wanted}`, 404);
  if (!campaigns.some(isCampaignMinable)) {
    throw new ControlError(
      `Las campañas de ${first.game_name} exigen vincular la cuenta con el juego antes de minar`,
      409,
    );
  }
  return first.game_name;
}

export async function setPower(on: boolean): Promise<{ on: boolean; game: string | null }> {
  await getAutomationState();
  await patchAutomationState({ dropsOn: on });
  if (!on) await minerPost('mode/exit-manual');
  await syncRotation();
  const games = await getMinerGames();
  return { on, game: games?.[0] ?? null };
}

/** Marca o desmarca un juego de insignias o emoticonos para la rotación. */
export async function setIncluded(
  game: string,
  included: boolean,
): Promise<{ game: string; included: boolean }> {
  const name = included ? await minableGame(game) : game.trim();
  await updateAutomationState((state) => {
    const rest = state.includedGames.filter((g) => !sameGame(g, name));
    return { includedGames: included ? [...rest, name] : rest };
  });
  await syncRotation();
  return { game: name, included };
}

/** Fuerza un juego (y enciende el minado) o, con `null`, suelta el forzado. */
export async function setForced(game: string | null): Promise<{ game: string | null }> {
  const name = game === null ? null : await minableGame(game);
  await getAutomationState();
  await patchAutomationState({ forcedGame: name, ...(name ? { dropsOn: true } : {}) });
  await syncRotation();
  return { game: name };
}

/**
 * Mina drops en el canal de una persona concreta: fuerza el juego al que está
 * jugando y fija ese canal. Si su emisión no tiene los drops activos, el minero
 * no puede acreditarlos ahí y se cae a otro canal del mismo juego; se avisa.
 */
export async function startChannelDrops(
  raw: string,
): Promise<{ login: string; game: string; channel: string | null; pinned: boolean }> {
  const login = normaliseLogin(raw);
  if (!login) throw new ControlError('Escribe el nombre del canal o pega su enlace');

  const live = await liveOrFail(login);
  if (!live) throw new ControlError(`${login} no está emitiendo ahora mismo`, 409);
  if (!live.gameName) {
    throw new ControlError(`Twitch no dice a qué está jugando ${live.login}`, 409);
  }

  let game: string;
  try {
    game = (await setForced(live.gameName)).game ?? live.gameName;
  } catch (err) {
    if (err instanceof ControlError && (err.status === 404 || err.status === 409)) {
      throw new ControlError(
        `${live.login} está jugando a ${live.gameName}, que no tiene drops que puedas minar`,
        409,
      );
    }
    throw err;
  }

  const channel = await pinChannel(game, live.channelId);
  return {
    login: live.login,
    game,
    channel,
    pinned: channel?.toLowerCase() === live.login.toLowerCase(),
  };
}

/**
 * Fija un canal del juego: el preferido si emite con drops, si no uno al azar.
 * Sin canal a tiempo devuelve `null` y el minero sigue buscando por su cuenta.
 */
async function pinChannel(game: string, preferId: number): Promise<string | null> {
  const deadline = Date.now() + CHANNEL_WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(CHANNEL_POLL_MS);
    const { data } = await minerRequest<{ channels?: MinerChannel[] }>('channels');
    const candidates = (data?.channels ?? []).filter(
      (c) => c.online && c.drops_enabled && c.game !== null && sameGame(c.game, game),
    );
    if (candidates.length === 0) continue;

    const pick =
      candidates.find((c) => c.id === preferId) ?? candidates[randomInt(candidates.length)];
    if (!pick) continue;

    const { status } = await minerRequest('channels/select', {
      method: 'POST',
      body: { channel_id: pick.id },
    });
    if (status < 400) return pick.name;
  }
  return null;
}

export async function selectChannel(channelId: number): Promise<{ channel: string }> {
  const { data } = await minerRequest<{ channels?: MinerChannel[] }>('channels');
  const channel = data?.channels?.find((c) => c.id === channelId);
  if (!channel) throw new ControlError('Ese canal ya no está en la lista del minero', 404);
  if (!channel.online) throw new ControlError(`${channel.name} ya no está emitiendo`, 409);

  await minerPost('channels/select', { channel_id: channelId });
  return { channel: channel.name };
}

export async function exitManual(): Promise<{ alreadyAuto: boolean }> {
  const data = await minerPost<{ success?: boolean }>('mode/exit-manual');
  // El minero contesta 200 con success:false cuando ya elegía canal solo; antes
  // eso se tomaba por éxito y el botón parecía no hacer nada.
  return { alreadyAuto: data?.success === false };
}

// ─── Seguimiento ─────────────────────────────────────────────────────────────

/** Acepta el nombre del canal o su enlace completo. */
export function normaliseLogin(raw: string): string {
  return raw
    .trim()
    .replace(/^.*twitch\.tv\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .toLowerCase();
}

async function liveOrFail(login: string) {
  try {
    return await getLiveStream(login);
  } catch (err) {
    if (err instanceof TwitchLookupError) {
      throw new ControlError(err.message, err.notFound ? 404 : 502);
    }
    throw err;
  }
}

/** Cambia la lista de seguidos partiendo siempre de la que haya en ese momento. */
async function editFollowList(edit: (list: string[]) => string[]): Promise<void> {
  await updateAutomationState((state) => ({
    followedChannels: edit(followList(state.followedChannels, state.preferredChannelName)),
  }));
}

export async function followChannel(raw: string): Promise<{ login: string; live: boolean }> {
  const login = normaliseLogin(raw);
  if (!login) throw new ControlError('Escribe el nombre del canal o pega su enlace');
  const live = await liveOrFail(login);

  const state = await getAutomationState();
  const list = followList(state.followedChannels, state.preferredChannelName);
  if (!list.includes(login) && list.length >= MAX_FOLLOWED) {
    throw new ControlError(`La lista admite ${MAX_FOLLOWED} canales como mucho`, 409);
  }

  await editFollowList((current) => addChannel(current, login));
  await runFollowStep({ countIdle: false });
  return { login, live: live !== null };
}

export async function unfollowChannel(login: string): Promise<{ login: string }> {
  await editFollowList((list) => removeChannel(list, login));
  await runFollowStep({ countIdle: false });
  return { login };
}

export async function moveFollowed(login: string, step: -1 | 1): Promise<{ login: string }> {
  await editFollowList((list) => moveChannel(list, login, step));
  await applyFollow();
  return { login };
}

export async function setAutomationEnabled(enabled: boolean): Promise<{ enabled: boolean }> {
  await getAutomationState();
  await patchAutomationState({ autoEnabled: enabled });
  await applyFollow();
  return { enabled };
}

/** Ver un canal, o dejar de verlo, a mano. Vale hasta que acabe su emisión. */
export async function setWatching(
  login: string,
  on: boolean,
): Promise<{ login: string; on: boolean }> {
  // Puede que todavía no haya ninguna comprobación que sepa de esta emisión.
  await runFollowStep({ countIdle: false });
  const state = await getAutomationState();
  if (!state.followSessions[login]?.live) {
    throw new ControlError(`${login} no está emitiendo ahora mismo`, 409);
  }
  await updateAutomationState((row) => ({
    followSessions: setManual(row.followSessions, login, on),
  }));
  await applyFollow();
  return { login, on };
}
