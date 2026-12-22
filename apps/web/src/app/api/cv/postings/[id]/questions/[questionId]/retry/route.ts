import { NextResponse } from 'next/server';

import { kickCvQueue } from '@/lib/cv/runtime';
import { getPosting, retryQuestion } from '@/lib/cv/store';
import { guard, idSchema, notFound } from '../../../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string; questionId: string }> };

/** Vuelve a encolar una pregunta que falló, con el mismo texto. */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  const p = await params;
  const id = idSchema.safeParse(p.id);
  const questionId = idSchema.safeParse(p.questionId);
  if (!id.success || !questionId.success || !(await getPosting(gate.userId, id.data))) return notFound();
  if (!(await retryQuestion(id.data, questionId.data))) return notFound();
  kickCvQueue();
  return NextResponse.json({ ok: true });
}
