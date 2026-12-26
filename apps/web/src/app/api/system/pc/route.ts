import { NextResponse } from 'next/server';
import { z } from 'zod';

import { env } from '@/lib/env';
import { callPcPower, PC_ACTIONS, type PcResult } from '@/lib/pc-power';
import { clientIp, logPanelEvent } from '@/lib/system-panel';
import { guard } from '../_guard';

export const dynamic = 'force-dynamic';

const answer = (result: PcResult) =>
  result.ok
    ? NextResponse.json(result.status)
    : NextResponse.json({ error: result.code }, { status: result.http });

export async function GET(req: Request) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  return answer(await callPcPower(env.PC_POWER_SOCKET, 'status'));
}

const bodySchema = z.object({ action: z.enum(PC_ACTIONS) });

const LOG_NAMES = {
  wake: 'ENCENDER',
  suspend: 'SUSPENDER',
  shutdown: 'APAGAR',
  cancel: 'CANCELAR APAGADO',
} as const;

export async function POST(req: Request) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });

  const { action } = parsed.data;
  const result = await callPcPower(env.PC_POWER_SOCKET, action);
  await logPanelEvent(
    `PC ${LOG_NAMES[action]} resultado=${result.ok ? 'ok' : result.code} usuario=${gate.session.user?.email ?? '?'} ip=${clientIp(req)}`,
  );
  return answer(result);
}
