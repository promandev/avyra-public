import { NextResponse } from 'next/server';
import { z } from 'zod';

import { createCvToken, listCvTokens } from '@/lib/cv/token-auth';
import { guard, invalid, noStore } from '../_guard';

export const dynamic = 'force-dynamic';

/** Tokens del kit local (nunca el token en sí: sólo se ve al crearlo). */
export async function GET(req: Request) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  return NextResponse.json({ tokens: await listCvTokens(gate.userId) }, { headers: noStore });
}

const createSchema = z.object({ name: z.string().trim().min(1).max(60) });

export async function POST(req: Request) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalid();
  const created = await createCvToken(gate.userId, parsed.data.name);
  return NextResponse.json(created, { status: 201, headers: noStore });
}
