import { NextResponse } from 'next/server';
import { z } from 'zod';

import { kickCvQueue } from '@/lib/cv/runtime';
import { getPosting, requeuePosting } from '@/lib/cv/store';
import { busy, guard, idSchema, invalid, notFound } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({ fresh: z.boolean().default(false) }).default({ fresh: false });

/**
 * Vuelve a encolar una oferta. Sin `fresh` retoma desde donde falló (si ya
 * había selección, sólo compila); con `fresh` pide al modelo una selección nueva.
 */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return invalid();
  const posting = await getPosting(gate.userId, id.data);
  if (!posting) return notFound();
  if (posting.status !== 'failed' && posting.status !== 'ready') return busy();
  if (!posting.postingText && (parsed.data.fresh || !posting.selection)) {
    return NextResponse.json({ error: 'no_posting_text' }, { status: 409 });
  }
  await requeuePosting(gate.userId, id.data, { fresh: parsed.data.fresh });
  kickCvQueue();
  return NextResponse.json({ ok: true });
}
