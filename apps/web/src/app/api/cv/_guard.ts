import { NextResponse } from 'next/server';
import { z } from 'zod';

import { MAX_POSTING_CHARS, MAX_QUESTION_CHARS, MIN_POSTING_CHARS, MIN_QUESTION_CHARS } from '@/lib/cv/prompt';
import { getSuperAdminSession } from '@/lib/super-admin';
import { isSameOriginRequest } from '@/lib/system-panel';

/**
 * Puerta común de `/api/cv/*` con sesión: sólo el super admin (a cualquier
 * otro se le contesta 404, como si la sección no existiera), y lo que escribe
 * además desde el propio sitio y con `application/json`.
 * Las rutas de `/api/cv/sync/` no pasan por aquí: usan el token del kit local.
 */
export async function guard(req: Request, { mutating, json = mutating }: { mutating: boolean; json?: boolean }) {
  const session = await getSuperAdminSession();
  const userId = session?.user?.id;
  if (!userId) return { error: notFound() } as const;
  if (mutating && !isSameOriginRequest(req)) {
    return { error: NextResponse.json({ error: 'cross_site' }, { status: 403 }) } as const;
  }
  if (json && !req.headers.get('content-type')?.includes('application/json')) {
    return { error: NextResponse.json({ error: 'invalid_request' }, { status: 415 }) } as const;
  }
  return { userId } as const;
}

export const invalid = (details?: unknown) =>
  NextResponse.json({ error: 'invalid_request', ...(details ? { details } : {}) }, { status: 400 });
export const notFound = () => NextResponse.json({ error: 'not_found' }, { status: 404 });
export const busy = () => NextResponse.json({ error: 'busy' }, { status: 409 });

export const idSchema = z.string().regex(/^[0-9a-f-]{36}$/);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\//i.test(v), 'Only http(s) URLs');

export const newPostingSchema = z.object({
  postingText: z.string().trim().min(MIN_POSTING_CHARS).max(MAX_POSTING_CHARS),
  url: httpUrl,
  title: optionalText(200),
  company: optionalText(200),
  location: optionalText(200),
  langChoice: z.enum(['auto', 'en', 'es']).default('auto'),
  letter: z.boolean().default(false),
  source: z.enum(['app', 'bookmarklet']).default('app'),
});

export const postingPatchSchema = z.object({
  title: optionalText(200),
  company: optionalText(200),
  location: optionalText(200),
  url: httpUrl,
});

export const questionSchema = z.object({ question: z.string().trim().min(MIN_QUESTION_CHARS).max(MAX_QUESTION_CHARS) });

export const noStore = { 'cache-control': 'no-store' } as const;
