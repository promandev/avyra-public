import { NextResponse } from 'next/server';

import { kickCvQueue } from '@/lib/cv/runtime';
import { requeueFacts } from '@/lib/cv/store';
import { guard, idSchema, notFound } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Vuelve a sacar los datos clave de una oferta (van a la cola). */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success || !(await requeueFacts(gate.userId, id.data))) return notFound();
  kickCvQueue();
  return NextResponse.json({ ok: true });
}
