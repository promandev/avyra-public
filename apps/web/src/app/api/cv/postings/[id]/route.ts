import { NextResponse } from 'next/server';

import { deletePosting, getPosting, getPostingDetail, updatePostingFields } from '@/lib/cv/store';
import { busy, guard, idSchema, invalid, noStore, notFound, postingPatchSchema } from '../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Estado y detalle de una oferta. La página lo consulta cada 3 s mientras no acaba. */
export async function GET(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const detail = await getPostingDetail(gate.userId, id.data);
  if (!detail) return notFound();
  return NextResponse.json(detail, { headers: noStore });
}

/** Corrige puesto, empresa, ubicación o URL. */
export async function PATCH(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  const parsed = postingPatchSchema.safeParse(await req.json().catch(() => null));
  if (!id.success) return notFound();
  if (!parsed.success) return invalid(parsed.error.flatten().fieldErrors);
  if (!(await updatePostingFields(gate.userId, id.data, parsed.data))) return notFound();
  return NextResponse.json({ ok: true });
}

/** Borra la oferta y todos sus ficheros. No mientras se está generando. */
export async function DELETE(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const posting = await getPosting(gate.userId, id.data);
  if (!posting) return notFound();
  // Si la cola la reclama entre la lectura y el borrado, deletePosting no la toca.
  if (posting.status === 'selecting' || posting.status === 'rendering' || !(await deletePosting(gate.userId, id.data))) {
    return busy();
  }
  return NextResponse.json({ ok: true });
}
