/**
 * Qué se dice de una caída de Avyra. Sin base de datos ni Next: lo cargan los tests
 * de `node --test`. Quien vigila desde fuera es infra/outage-watch.
 */

export interface Outage {
  from: Date;
  to: Date;
  /** Hora del vigilante al contarlo: tras un corte de luz, la de la Raspberry puede ir mal. */
  now: Date;
}

export type OutageCause = 'power' | 'app' | 'internet';

/** Aviso que llega mientras Avyra no puede hablar: se deja escrito de antemano. */
export const DOWN_ALERT = {
  title: '🔌 Avyra no responde',
  body: 'Puede ser un corte de luz o de internet en casa. Te avisaré cuando vuelva.',
  url: '/dashboard',
  tag: 'outage',
};

const CAUSE_TEXT: Record<OutageCause, string> = {
  power: 'Probablemente se fue la luz.',
  app: 'La Raspberry siguió encendida: probablemente falló Avyra.',
  internet: 'Avyra siguió encendida: probablemente falló internet.',
};

/** `hostUptime` y `appUptime`: segundos que llevan encendidas la Raspberry y la app. */
export function likelyCause(outage: Outage, hostUptime: number, appUptime: number): OutageCause {
  // La vigilancia mira una vez por minuto: el corte pudo empezar uno antes.
  const age = (outage.now.getTime() - outage.from.getTime()) / 1000 + 60;
  if (hostUptime < age) return 'power';
  return appUptime < age ? 'app' : 'internet';
}

export function formatOutage({ from, to }: Pick<Outage, 'from' | 'to'>): string {
  const minutes = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

export function returnAlert(outage: Outage, cause: OutageCause) {
  return {
    title: '✅ Avyra ha vuelto',
    body: `No respondió durante ${formatOutage(outage)}. ${CAUSE_TEXT[cause]}`,
    url: '/dashboard',
    tag: 'outage',
  };
}

/** El corte que cuenta el vigilante, o `null` si no tiene sentido. */
export function parseOutage(body: unknown): Outage | null {
  const { from, to, now } = (body ?? {}) as Record<'from' | 'to' | 'now', unknown>;
  const [start, end, at] = [from, to, now].map((v) => (Number.isInteger(v) ? (v as number) : NaN)) as [number, number, number];
  // 8,64e15 es la última fecha que admite `Date`.
  if (!(start > 0 && end >= start && at >= end && at <= 8.64e15)) return null;
  return { from: new Date(start), to: new Date(end), now: new Date(at) };
}

export interface Recipient {
  userId: string;
  role: 'owner' | 'admin' | 'viewer';
  pushEnabled: boolean;
}

/** Administradores con los avisos encendidos, una vez cada uno aunque tengan varios hogares. */
export function outageRecipients(members: Recipient[]): string[] {
  return [...new Set(members.filter((m) => m.role !== 'viewer' && m.pushEnabled).map((m) => m.userId))];
}
