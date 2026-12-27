import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { auth } from '@/lib/auth';
import { logEvent } from '@/lib/event-log';

export const dynamic = 'force-dynamic';

const schema = z.object({
  outcome: z.enum(['subscribed', 'unsubscribed', 'error']),
  permission: z.string().max(20),
  steps: z.array(z.string().max(300)).max(20),
});

// POST /api/push/log — lo que pasó en el navegador al activar o quitar los avisos.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

  const { outcome, permission, steps } = parsed.data;
  logEvent(`push.device_${outcome}`, {
    userId: session.user.id,
    metadata: { permission, steps, userAgent: req.headers.get('user-agent')?.slice(0, 200) },
  });
  return NextResponse.json({ ok: true });
}
