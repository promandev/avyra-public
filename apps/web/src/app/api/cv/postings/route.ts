import { NextResponse } from 'next/server';

import { kickCvQueue } from '@/lib/cv/runtime';
import { createPosting, getPosting, listPostings, queuePosition } from '@/lib/cv/store';
import { guard, invalid, newPostingSchema, noStore } from '../_guard';

export const dynamic = 'force-dynamic';

/** Historial de ofertas, la más nueva primero. */
export async function GET(req: Request) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  return NextResponse.json({ postings: await listPostings(gate.userId) }, { headers: noStore });
}

/**
 * Encola una oferta y contesta enseguida: el modelo tarda minutos y el túnel
 * corta a los ~100 s, así que la página sigue el estado con GET.
 */
export async function POST(req: Request) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const parsed = newPostingSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error.flatten().fieldErrors);
  const d = parsed.data;
  const id = await createPosting(gate.userId, {
    postingText: d.postingText,
    url: d.url,
    title: d.title,
    company: d.company,
    location: d.location,
    langChoice: d.langChoice,
    letterRequested: d.letter,
    source: d.source,
  });
  kickCvQueue();
  const posting = await getPosting(gate.userId, id);
  return NextResponse.json(
    { id, status: posting?.status ?? 'queued', queuePosition: posting ? await queuePosition(posting) : null },
    { status: 201 },
  );
}
