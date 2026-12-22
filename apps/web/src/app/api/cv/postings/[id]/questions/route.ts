import { NextResponse } from 'next/server';

import { kickCvQueue } from '@/lib/cv/runtime';
import { createQuestion, getCurrentBankRow, getPosting, listQuestions } from '@/lib/cv/store';
import { guard, idSchema, invalid, noStore, notFound, questionSchema } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Preguntas de una oferta. La página las consulta cada 3 s mientras alguna no acaba. */
export async function GET(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success || !(await getPosting(gate.userId, id.data))) return notFound();
  return NextResponse.json({ questions: await listQuestions(id.data) }, { headers: noStore });
}

/** Encola una pregunta y contesta enseguida; la oferta no cambia de estado. */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const parsed = questionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error.flatten().fieldErrors);
  if (!(await getPosting(gate.userId, id.data))) return notFound();
  if (!(await getCurrentBankRow(gate.userId))) return NextResponse.json({ error: 'no_bank' }, { status: 409 });
  const questionId = await createQuestion(id.data, parsed.data.question);
  kickCvQueue();
  return NextResponse.json({ id: questionId }, { status: 201 });
}
