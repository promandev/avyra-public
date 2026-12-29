import 'server-only';

import { sendPushToUser } from '../../push';
import { cvRuntime } from '../runtime';
import { createMailChecker, type MailChecker } from './check';
import { openGmail } from './imap';
import { cvMailStore } from './store';

const KEY = Symbol.for('avyra.cv.mail');

/** Un solo revisor por proceso, por lo mismo que la cola (ver `../runtime.ts`). */
export function mailChecker(): MailChecker {
  const holder = globalThis as unknown as Record<symbol, MailChecker | undefined>;
  return (holder[KEY] ??= createMailChecker({
    store: cvMailStore,
    open: (account) => openGmail(account),
    // Comparte candado con la generación de CV: el worker sólo atiende una cosa a la vez.
    classify: (input) => cvRuntime().lock.run(() => cvRuntime().worker.claude(input)),
    // Un día de margen: si el móvil está apagado, el aviso llega al encenderlo.
    notify: (userId, message) => sendPushToUser(userId, { ...message, ttlSeconds: 24 * 60 * 60 }),
    log: (message) => console.log(message),
    now: () => new Date(),
  }));
}
