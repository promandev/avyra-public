import { NextResponse } from 'next/server';
import { z } from 'zod';

import { kickCvQueue } from '@/lib/cv/runtime';
import { compileLetter } from '@/lib/cv/service';
import { getPosting, requeuePosting } from '@/lib/cv/store';
import { busy, guard, idSchema, invalid, notFound } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST: pide al modelo una carta para una oferta ya lista (va a la cola).
 * PUT: compila la carta con el texto editado, sin modelo.
 */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const posting = await getPosting(gate.userId, id.data);
  if (!posting) return notFound();
  if (posting.status !== 'ready' && posting.status !== 'failed') return busy();
  if (!posting.selection) return NextResponse.json({ error: 'not_ready' }, { status: 409 });
  if (!posting.postingText) return NextResponse.json({ error: 'no_posting_text' }, { status: 409 });
  await requeuePosting(gate.userId, id.data, { letter: true });
  kickCvQueue();
  return NextResponse.json({ ok: true });
}

const letterSchema = z.object({ text: z.string().trim().min(20).max(6000) });

export async function PUT(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const parsed = letterSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error.flatten().fieldErrors);
  const result = await compileLetter(gate.userId, id.data, parsed.data.text);
  if (result.ok) return NextResponse.json({ ok: true });
  return NextResponse.json({ error: result.error, details: result.details }, { status: result.status });
}
