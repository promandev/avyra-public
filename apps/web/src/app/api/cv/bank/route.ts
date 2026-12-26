import { NextResponse } from 'next/server';
import { z } from 'zod';

import { parseBank } from '@/lib/cv/bank';
import { getCurrentBankRow, saveBank } from '@/lib/cv/store';
import { guard, invalid, noStore } from '../_guard';

export const dynamic = 'force-dynamic';

/** Unas decenas de KB hoy; holgura de sobra sin dejar subir cualquier cosa. */
const MAX_BANK_CHARS = 1_000_000;

/** Banco actual: el texto tal cual se guardó, su versión y los avisos (traducciones que faltan). */
export async function GET(req: Request) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  const row = await getCurrentBankRow(gate.userId);
  if (!row) return NextResponse.json({ version: 0, label: null, raw: null, hash: null, warnings: [] }, { headers: noStore });
  const parsed = parseBank(row.raw);
  return NextResponse.json(
    {
      version: row.version,
      label: row.label,
      raw: row.raw,
      hash: row.hash,
      source: row.source,
      createdAt: row.createdAt,
      warnings: parsed.ok ? parsed.warnings : [],
    },
    { headers: noStore },
  );
}

const putSchema = z.object({
  baseVersion: z.number().int().min(0),
  raw: z.string().min(2).max(MAX_BANK_CHARS),
  major: z.boolean().optional(),
});

/**
 * Guarda una versión nueva. `baseVersion` es la versión desde la que se editó:
 * si mientras tanto llegó otra (p. ej. desde el PC), 409 y no se pisa nada.
 */
export async function PUT(req: Request) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalid();
  const result = await saveBank(gate.userId, parsed.data.raw, parsed.data.baseVersion, 'app', { major: parsed.data.major });
  if (result.status === 'invalid') return NextResponse.json({ error: 'invalid_bank', errors: result.errors }, { status: 422 });
  if (result.status === 'conflict') {
    return NextResponse.json({ error: 'conflict', version: result.version, label: result.label, hash: result.hash }, { status: 409 });
  }
  return NextResponse.json(result);
}
