import { NextResponse } from 'next/server';
import { z } from 'zod';

import { runAutomationTick } from '@/lib/streaming-automation';
import {
  ControlError,
  exitManual,
  followChannel,
  getPanel,
  moveFollowed,
  selectChannel,
  setAutomationEnabled,
  setForced,
  setIncluded,
  setPower,
  setWatching,
  startChannelDrops,
  unfollowChannel,
} from '@/lib/streaming-control';
import { getSuperAdminSession } from '@/lib/super-admin';
import { isMinerConfigured, MinerUnavailableError } from '@/lib/twitch-miner';

export const dynamic = 'force-dynamic';

/**
 * Mandos de la sección Streaming, reservados al super admin.
 *
 * GET devuelve el panel. POST ejecuta una orden y devuelve su resultado junto
 * al panel ya actualizado, para que la interfaz no dependa del siguiente sondeo
 * para reflejar el cambio. Esta ruta estática gana al proxy `[...path]`.
 */

const game = z.string().min(1).max(200);
const login = z.string().regex(/^[a-z0-9_]{1,25}$/);

const commandSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('power'), on: z.boolean() }),
  z.object({ op: z.literal('include'), game, included: z.boolean() }),
  z.object({ op: z.literal('force'), game: game.nullable() }),
  z.object({ op: z.literal('channelDrops'), login: z.string().min(1).max(200) }),
  z.object({ op: z.literal('channel'), channelId: z.number().int().positive() }),
  z.object({ op: z.literal('auto'), enabled: z.boolean() }),
  z.object({ op: z.literal('follow'), login: z.string().min(1).max(200) }),
  z.object({ op: z.literal('unfollow'), login }),
  z.object({ op: z.literal('move'), login, step: z.union([z.literal(-1), z.literal(1)]) }),
  z.object({ op: z.literal('watch'), login, on: z.boolean() }),
  z.object({ op: z.literal('tick') }),
  z.object({ op: z.literal('exitManual') }),
]);

type Command = z.infer<typeof commandSchema>;

/** Órdenes que hablan con el minero de drops y no tienen sentido sin él. */
const NEEDS_MINER = new Set<Command['op']>([
  'power',
  'include',
  'force',
  'channelDrops',
  'channel',
  'exitManual',
]);

async function execute(command: Command): Promise<unknown> {
  switch (command.op) {
    case 'power':
      return setPower(command.on);
    case 'include':
      return setIncluded(command.game, command.included);
    case 'force':
      return setForced(command.game);
    case 'channelDrops':
      return startChannelDrops(command.login);
    case 'channel':
      return selectChannel(command.channelId);
    case 'auto':
      return setAutomationEnabled(command.enabled);
    case 'follow':
      return followChannel(command.login);
    case 'unfollow':
      return unfollowChannel(command.login);
    case 'move':
      return moveFollowed(command.login, command.step);
    case 'watch':
      return setWatching(command.login, command.on);
    case 'tick': {
      const pick = await runAutomationTick({ countIdle: false });
      return { watching: pick?.login ?? null };
    }
    case 'exitManual':
      return exitManual();
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

export async function GET() {
  if (!(await getSuperAdminSession())) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  return NextResponse.json(await getPanel());
}

export async function POST(req: Request) {
  if (!(await getSuperAdminSession())) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const parsed = commandSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Orden no válida' }, { status: 400 });
  }

  // El seguimiento funciona sin el minero de drops configurado; sus órdenes no.
  if (NEEDS_MINER.has(parsed.data.op) && !isMinerConfigured()) {
    return NextResponse.json({ error: 'miner_not_configured' }, { status: 503 });
  }

  try {
    const result = await execute(parsed.data);
    return NextResponse.json({ result, panel: await getPanel() });
  } catch (err) {
    if (err instanceof ControlError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof MinerUnavailableError) {
      return NextResponse.json(
        { error: 'miner_unavailable', detail: err.message },
        { status: 503 },
      );
    }
    console.error('[streaming] Control failed:', parsed.data.op, err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error desconocido' },
      { status: 500 },
    );
  }
}
