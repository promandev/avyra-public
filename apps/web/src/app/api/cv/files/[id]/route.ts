import { contentDisposition } from '@/lib/cv/naming';
import { getFile } from '@/lib/cv/store';
import { guard, idSchema, notFound } from '../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Descarga un PDF o `.tex` con su nombre (tildes incluidas). `?inline=1` lo abre en el navegador. */
export async function GET(req: Request, { params }: Ctx) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound();
  const file = await getFile(gate.userId, id.data);
  if (!file) return notFound();
  const inline = new URL(req.url).searchParams.get('inline') === '1' && file.mime === 'application/pdf';
  const type = file.mime.startsWith('text/') || file.mime === 'application/x-tex' ? `${file.mime}; charset=utf-8` : file.mime;
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'content-type': type,
      'content-length': String(file.bytes.length),
      'content-disposition': contentDisposition(file.fileName, inline),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
