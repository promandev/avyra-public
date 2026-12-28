import { NextResponse } from 'next/server';

import { parseEntry } from '@/lib/cv/application';
import { addApplicationEntry, getPosting, listApplicationEntries } from '@/lib/cv/store';
import { guard, idSchema, noStore, notFound } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Historial de la candidatura, de lo más reciente a lo más antiguo. */
export async function GET(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success || !(await getPosting(gate.userId, id.data))) return notFound();
  return NextResponse.json({ entries: await listApplicationEntries(id.data) }, { headers: noStore });
}

/** Añade una entrada. No toca la oferta ni su CV. */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  const posting = id.success ? await getPosting(gate.userId, id.data) : null;
  if (!posting) return notFound();
  // Un CV general no es de ninguna oferta: no hay candidatura que seguir.
  if (posting.kind === 'general') return NextResponse.json({ error: 'not_applicable' }, { status: 409 });
  const parsed = parseEntry(await req.json().catch(() => null));
  if ('problem' in parsed) return NextResponse.json({ error: parsed.problem }, { status: 400 });
  return NextResponse.json({ id: await addApplicationEntry(posting.id, parsed.entry) }, { status: 201 });
}
