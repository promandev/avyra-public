import { NextResponse } from 'next/server';
import { z } from 'zod';

import { rerenderCv } from '@/lib/cv/service';
import { guard, idSchema, invalid, notFound } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({ selection: z.record(z.string(), z.unknown()) });

/** Recompila el CV con la selección editada en el móvil. No llama al modelo. */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalid();
  const result = await rerenderCv(gate.userId, id.data, parsed.data.selection);
  if (result.ok) return NextResponse.json({ ok: true });
  return NextResponse.json({ error: result.error, details: result.details }, { status: result.status });
}
