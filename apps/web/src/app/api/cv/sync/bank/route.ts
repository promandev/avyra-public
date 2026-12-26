import { NextResponse } from 'next/server';
import { z } from 'zod';

import { getCurrentBankRow, saveBank } from '@/lib/cv/store';
import { cvTokenUser } from '@/lib/cv/token-auth';

export const dynamic = 'force-dynamic';

/**
 * Sincronización del banco con el kit local del PC (`scripts/avyra-sync.mjs`).
 * Sólo con token `avcv_…`; la sesión del navegador no sirve aquí.
 */

const unauthorized = () => NextResponse.json({ error: 'unauthorized' }, { status: 401 });

export async function GET(req: Request) {
  const userId = await cvTokenUser(req);
  if (!userId) return unauthorized();
  const row = await getCurrentBankRow(userId);
  return NextResponse.json(
    row ? { version: row.version, label: row.label, hash: row.hash, raw: row.raw } : { version: 0, label: null, hash: null, raw: null },
    { headers: { 'cache-control': 'no-store' } },
  );
}

const putSchema = z.object({
  baseVersion: z.number().int().min(0),
  raw: z.string().min(2).max(1_000_000),
  major: z.boolean().optional(),
});

/** Sube el banco del PC. Base vieja → 409 con la versión actual; mismo contenido → 200 sin versión nueva. */
export async function PUT(req: Request) {
  const userId = await cvTokenUser(req);
  if (!userId) return unauthorized();
  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  const result = await saveBank(userId, parsed.data.raw, parsed.data.baseVersion, 'pc', { major: parsed.data.major });
  if (result.status === 'invalid') return NextResponse.json({ error: 'invalid_bank', errors: result.errors }, { status: 422 });
  if (result.status === 'conflict') {
    return NextResponse.json({ error: 'conflict', version: result.version, label: result.label, hash: result.hash }, { status: 409 });
  }
  return NextResponse.json(result);
}
