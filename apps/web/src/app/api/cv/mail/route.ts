import { NextResponse } from 'next/server';
import { z } from 'zod';

import { MailAuthError } from '@/lib/cv/mail/check';
import { openGmail } from '@/lib/cv/mail/imap';
import { mailChecker } from '@/lib/cv/mail/runtime';
import { deleteMailAccount, getMailAccountView, saveMailAccount } from '@/lib/cv/mail/store';
import { guard, invalid, noStore } from '../_guard';

export const dynamic = 'force-dynamic';

/** Buzón conectado (sin su contraseña) y si se está revisando ahora. */
export async function GET(req: Request) {
  const gate = await guard(req, { mutating: false });
  if ('error' in gate) return gate.error;
  return NextResponse.json(
    { account: await getMailAccountView(gate.userId), running: mailChecker().running },
    { headers: noStore },
  );
}

const connectSchema = z.object({
  address: z.string().trim().toLowerCase().email().max(200),
  // Google la enseña en grupos separados por espacios.
  password: z
    .string()
    .max(100)
    .transform((v) => v.replace(/\s/g, ''))
    .pipe(z.string().min(8)),
});

/** Conecta el buzón o cambia su contraseña. Se prueba antes de guardar. */
export async function PUT(req: Request) {
  const gate = await guard(req, { mutating: true });
  if ('error' in gate) return gate.error;
  const parsed = connectSchema.safeParse(await req.json().catch(() => null));
  // Sin detalles: citarían lo escrito en el campo de la contraseña.
  if (!parsed.success) return invalid();
  const { address, password } = parsed.data;
  try {
    await (await openGmail({ address, password })).close();
  } catch (err) {
    const rejected = err instanceof MailAuthError;
    return NextResponse.json({ error: rejected ? 'mail_auth' : 'mail_unreachable' }, { status: rejected ? 422 : 502 });
  }
  await saveMailAccount(gate.userId, address, password);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const gate = await guard(req, { mutating: true, json: false });
  if ('error' in gate) return gate.error;
  await deleteMailAccount(gate.userId);
  return NextResponse.json({ ok: true });
}
