import { NextRequest, NextResponse } from 'next/server';

import { parseOutage } from '@/lib/outage';
import { isOutageWatch, reportOutage } from '@/lib/outage-watch';

export const dynamic = 'force-dynamic';

/** POST /api/outage: el vigilante externo cuenta que Avyra ha estado sin responder. */
export async function POST(req: NextRequest) {
  if (!isOutageWatch(req.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const outage = parseOutage(await req.json().catch(() => null));
  if (!outage) return NextResponse.json({ error: 'Invalid outage' }, { status: 400 });
  await reportOutage(outage);
  return NextResponse.json({ ok: true });
}
