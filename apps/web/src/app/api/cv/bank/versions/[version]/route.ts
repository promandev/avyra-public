import { NextResponse } from 'next/server';
import { z } from 'zod';

import { contentDisposition } from '@/lib/cv/naming';
import { getBankVersion, saveBank } from '@/lib/cv/store';
import { guard, invalid, notFound } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ version: string }> };

const versionSchema = z.coerce.number().int().min(1);

/** Descarga una versión como `content-bank.json` (`?view=1` la devuelve para leerla en la página). */
export async function GET(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  const version = versionSchema.safeParse((await params).version);
  if (!version.success) return notFound();
  const row = await getBankVersion(gate.userId, version.data);
  if (!row) return notFound();
  const view = new URL(req.url).searchParams.get('view') === '1';
  return new Response(row.raw, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      ...(view ? {} : { 'content-disposition': contentDisposition(`content-bank.v${row.label}.json`) }),
    },
  });
}

const restoreSchema = z.object({ baseVersion: z.number().int().min(0) });

/** Restaura una versión antigua como versión nueva (el historial no se reescribe). */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const version = versionSchema.safeParse((await params).version);
  const parsed = restoreSchema.safeParse(await req.json().catch(() => null));
  if (!version.success) return notFound();
  if (!parsed.success) return invalid();
  const row = await getBankVersion(gate.userId, version.data);
  if (!row) return notFound();
  const result = await saveBank(gate.userId, row.raw, parsed.data.baseVersion, 'app');
  if (result.status === 'invalid') return NextResponse.json({ error: 'invalid_bank', errors: result.errors }, { status: 422 });
  if (result.status === 'conflict') {
    return NextResponse.json({ error: 'conflict', version: result.version, label: result.label, hash: result.hash }, { status: 409 });
  }
  return NextResponse.json(result);
}
