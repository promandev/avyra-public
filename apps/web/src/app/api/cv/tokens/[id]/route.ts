import { NextResponse } from 'next/server';

import { revokeCvToken } from '@/lib/cv/token-auth';
import { guard, idSchema, notFound } from '../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Revoca un token: deja de valer al momento y queda en la lista como revocado. */
export async function DELETE(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  if (!(await revokeCvToken(gate.userId, id.data))) return notFound();
  return NextResponse.json({ ok: true });
}
