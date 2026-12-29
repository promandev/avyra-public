import { NextResponse } from 'next/server';
import { z } from 'zod';

import { kickCvQueue } from '@/lib/cv/runtime';
import { CvPostingBusy, upsertImportedPosting } from '@/lib/cv/store';
import { cvTokenUser } from '@/lib/cv/token-auth';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ slug: string }> };

/** Next corta el cuerpo a 10 MB al pasar por el middleware: se rechaza antes con un mensaje claro. */
const MAX_FILES_BYTES = 9 * 1024 * 1024;
const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  tex: 'application/x-tex',
  md: 'text/markdown',
  txt: 'text/plain',
  json: 'application/json',
};

const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const bodySchema = z.object({
  kind: z.enum(['posting', 'general']),
  posting: z
    .object({
      title: text(200),
      company: text(200),
      location: text(200),
      url: text(2000),
      description: text(100_000),
    })
    .nullish(),
  selection: z.record(z.string(), z.unknown()).nullish(),
  lang: z.enum(['en', 'es']).nullish(),
  letterText: text(20_000),
  createdAt: z.string().datetime({ offset: true }).nullish(),
  files: z
    .array(
      z.object({
        name: z
          .string()
          .min(1)
          .max(200)
          .refine((n) => !/[\\/]/.test(n), 'No folders in file names'),
        base64: z.string(),
      }),
    )
    .max(20)
    .default([]),
});

/**
 * Importa (o vuelve a importar) una carpeta de `postings/` del kit local, por
 * su slug. Sólo con token `avcv_…`.
 */
export async function PUT(req: Request, { params }: Ctx) {
  const userId = await cvTokenUser(req);
  if (!userId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const slug = slugSchema.safeParse((await params).slug);
  if (!slug.success) return NextResponse.json({ error: 'invalid_slug' }, { status: 400 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request', details: parsed.error.flatten().fieldErrors }, { status: 400 });
  const d = parsed.data;

  const files = d.files.map((f) => {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
    return { fileName: f.name, mime: MIME_BY_EXT[ext] ?? 'application/octet-stream', bytes: Buffer.from(f.base64, 'base64') };
  });
  if (files.reduce((n, f) => n + f.bytes.length, 0) > MAX_FILES_BYTES) {
    return NextResponse.json({ error: 'too_large' }, { status: 413 });
  }

  const selection = (d.selection ?? null) as Record<string, unknown> | null;
  const lang = d.lang ?? (selection?.lang === 'es' || selection?.lang === 'en' ? selection.lang : null);
  try {
    const result = await upsertImportedPosting(userId, slug.data, {
      kind: d.kind,
      title: d.posting?.title ?? null,
      company: d.posting?.company ?? null,
      location: d.posting?.location ?? null,
      url: d.posting?.url && /^https?:\/\//i.test(d.posting.url) ? d.posting.url : null,
      postingText: d.posting?.description ?? null,
      selection,
      lang,
      letterText: d.letterText,
      createdAt: d.createdAt ? new Date(d.createdAt) : null,
      files,
    });
    // Para que la cola saque sus datos clave.
    kickCvQueue();
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (err) {
    if (err instanceof CvPostingBusy) return NextResponse.json({ error: 'busy' }, { status: 409 });
    throw err;
  }
}
