import { NextResponse } from 'next/server';

import { deleteApplicationEntry, getPosting } from '@/lib/cv/store';
import { guard, idSchema, notFound } from '../../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string; entryId: string }> };

/** Borra una entrada; el estado pasa a ser el de la más reciente que quede. */
export async function DELETE(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  const p = await params;
  const id = idSchema.safeParse(p.id);
  const entryId = idSchema.safeParse(p.entryId);
  if (!id.success || !entryId.success || !(await getPosting(gate.userId, id.data))) return notFound();
  if (!(await deleteApplicationEntry(id.data, entryId.data))) return notFound();
  return NextResponse.json({ ok: true });
}
