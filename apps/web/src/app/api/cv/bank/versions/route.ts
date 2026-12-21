import { NextResponse } from 'next/server';

import { listBankVersions } from '@/lib/cv/store';
import { guard, noStore } from '../../_guard';

export const dynamic = 'force-dynamic';

/** Historial de versiones del banco, la más nueva primero. */
export async function GET(req: Request) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  return NextResponse.json({ versions: await listBankVersions(gate.userId) }, { headers: noStore });
}
