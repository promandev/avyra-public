import { NextResponse } from 'next/server';

import { deleteQuestion, getPosting } from '@/lib/cv/store';
import { guard, idSchema, notFound } from '../../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string; questionId: string }> };

/** Borra una pregunta y su respuesta. No mientras se está contestando. */
export async function DELETE(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  const p = await params;
  const id = idSchema.safeParse(p.id);
  const questionId = idSchema.safeParse(p.questionId);
  if (!id.success || !questionId.success || !(await getPosting(gate.userId, id.data))) return notFound();
  const result = await deleteQuestion(id.data, questionId.data);
  if (result === 'not_found') return notFound();
  if (result === 'busy') return NextResponse.json({ error: 'question_running' }, { status: 409 });
  return NextResponse.json({ ok: true });
}
