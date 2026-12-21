import { isCampaignMinable } from './twitch-drops.ts';
import type { MinerCampaign } from './twitch-miner';

/**
 * Qué juegos se le dan al minero y en qué orden.
 *
 * El minero trata `games_to_watch` como un orden de prioridad y pasa solo al
 * siguiente cuando no puede seguir con el primero, así que rotar es simplemente
 * mantener esa lista bien ordenada: delante lo que antes caduca, salvo que haya
 * un juego forzado.
 */

export interface RotationPlan {
  /** Juegos para el minero, el primero es el preferido. */
  games: string[];
  /** El juego forzado que sigue en vigor; `null` si no hay o ya no le queda nada. */
  forced: string | null;
}

export interface RotationChoices {
  /** Juegos sin vincular que el usuario ha marcado. */
  included: string[];
  forced: string | null;
}

export const sameGame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

interface Candidate {
  name: string;
  linked: boolean;
  endsAt: number;
}

/** Juegos con algo que ganar, con su fecha de fin más próxima. */
function pendingGames(campaigns: MinerCampaign[]): Map<string, Candidate> {
  const games = new Map<string, Candidate>();
  for (const campaign of campaigns) {
    if (campaign.expired || !isCampaignMinable(campaign)) continue;
    const key = campaign.game_name.toLowerCase();
    const parsed = Date.parse(campaign.ends_at);
    const endsAt = Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
    const known = games.get(key);
    games.set(key, {
      name: campaign.game_name,
      linked: campaign.linked || (known?.linked ?? false),
      endsAt: Math.min(endsAt, known?.endsAt ?? Number.MAX_SAFE_INTEGER),
    });
  }
  return games;
}

/**
 * La lista que debería tener el minero. `null` si el inventario está vacío: es
 * que se está recargando, y entonces no se toca nada ni se suelta el forzado.
 */
export function planRotation(
  campaigns: MinerCampaign[],
  { included, forced }: RotationChoices,
): RotationPlan | null {
  if (campaigns.length === 0) return null;

  const pending = pendingGames(campaigns);
  const kept = forced ? pending.get(forced.toLowerCase()) : undefined;
  const marked = new Set(included.map((g) => g.toLowerCase()));

  const queue = [...pending.entries()]
    .filter(([key, game]) => game !== kept && (game.linked || marked.has(key)))
    .map(([, game]) => game)
    .sort((a, b) => a.endsAt - b.endsAt || a.name.localeCompare(b.name));

  return {
    games: [...(kept ? [kept] : []), ...queue].map((g) => g.name),
    forced: kept?.name ?? null,
  };
}

/** Mismo contenido en el mismo orden: no hace falta escribir nada. */
export function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((game, i) => sameGame(game, b[i] ?? ''));
}

export interface ListChange {
  games: string[];
  /** El primero cambia: un canal elegido a mano ya no debe mandar. */
  exitManual: boolean;
}

/** Qué hay que escribir en el minero, o `null` si ya está como debe. */
export function listChange(current: string[], desired: string[]): ListChange | null {
  if (sameList(current, desired)) return null;
  const [before] = current;
  const [after] = desired;
  return {
    games: desired,
    exitManual: before !== undefined && (after === undefined || !sameGame(before, after)),
  };
}
