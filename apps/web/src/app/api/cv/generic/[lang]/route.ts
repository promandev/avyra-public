import { NextResponse } from 'next/server';

import { prepareGenericCv } from '@/lib/cv/service';
import { guard, noStore, notFound } from '../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ lang: string }> };

/**
 * Prepara el CV genérico con el banco actual (sin modelo) y contesta qué
 * fichero descargar de `/api/cv/files/<id>`.
 */
export async function POST(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const { lang } = await params;
  if (lang !== 'es' && lang !== 'en') return notFound();
  const result = await prepareGenericCv(gate.userId, lang);
  if (result.ok) return NextResponse.json({ fileId: result.fileId }, { headers: noStore });
  return NextResponse.json({ error: result.error, details: result.details }, { status: result.status });
}
