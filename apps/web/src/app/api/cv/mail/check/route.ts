import { NextResponse } from 'next/server';

import { mailChecker } from '@/lib/cv/mail/runtime';
import { busy, guard } from '../../_guard';

export const dynamic = 'force-dynamic';

/** Empieza una revisión y contesta sin esperarla: la página pregunta después si ha acabado. */
export async function POST(req: Request) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  if (!(await mailChecker().checkNow(gate.userId))) return busy();
  return NextResponse.json({ ok: true }, { status: 202 });
}
