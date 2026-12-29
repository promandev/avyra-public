/**
 * Vigila desde fuera de casa que Avyra responde, y avisa si deja de hacerlo.
 *
 * Es un Worker de Cloudflare: con un corte de luz o de internet, nada de lo que hay en
 * casa puede avisar. Cada minuto pregunta a la dirección pública de Avyra. Tras cinco
 * minutos sin respuesta manda los avisos que Avyra le dejó ya cifrados y firmados
 * (apps/web/src/lib/outage-watch.ts); cuando vuelve, se lo cuenta y ella dice qué pasó.
 *
 * Aquí no hay claves de notificaciones ni direcciones: APP_URL y SECRET son secretos del
 * Worker. Se despliega a mano desde esta carpeta con `npx wrangler deploy`.
 */

const OUTAGE_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;
const MAX_BODY = 64 * 1024;
const MAX_ALERTS = 40; // el plan gratuito permite 50 peticiones por pasada

const json = (body, status = 200) => Response.json(body, { status });

async function authorized(request, secret) {
  const given = request.headers.get('authorization') ?? '';
  if (!secret) return false;
  const digest = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(`Bearer ${secret}`)]);
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a[i] ^ b[i];
  return different === 0;
}

/** Los avisos preparados por Avyra, o `null` si algo no cuadra. */
export function parseAlerts(text) {
  let list;
  try {
    list = JSON.parse(text)?.alerts;
  } catch {
    return null;
  }
  if (!Array.isArray(list) || list.length > MAX_ALERTS) return null;
  const valid = list.every(
    (a) =>
      typeof a?.url === 'string' &&
      a.url.startsWith('https://') &&
      typeof a.body === 'string' &&
      a.headers !== null &&
      typeof a.headers === 'object' &&
      Object.values(a.headers).every((v) => typeof v === 'string'),
  );
  return valid ? list.map(({ url, headers, body }) => ({ url, headers, body })) : null;
}

/** Una sola instancia: guarda el estado y se encarga de que cada aviso salga una vez. */
export class Watch {
  constructor(state, env) {
    this.storage = state.storage;
    this.env = env;
    this.busy = false;
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/tick') {
      // Una pasada lenta no se solapa con la siguiente.
      if (this.busy) return json({ ok: true });
      this.busy = true;
      try {
        await this.tick(Date.now());
      } finally {
        this.busy = false;
      }
      return json({ ok: true });
    }
    if (pathname === '/alerts') {
      const alerts = parseAlerts(await request.text());
      if (!alerts) return json({ error: 'Invalid alerts' }, 400);
      await this.storage.put({ alerts, renewedAt: Date.now() });
      return json({ ok: true, alerts: alerts.length });
    }
    const [outage, last, alerts, renewedAt, past] = await Promise.all(
      ['outage', 'last', 'alerts', 'renewedAt', 'past'].map((key) => this.storage.get(key)),
    );
    return json({
      enabled: this.env.ENABLED === '1',
      last: last ?? null,
      outage: outage ? { since: outage.since, alerted: !!outage.alerted } : null,
      alerts: alerts?.length ?? 0,
      renewedAt: renewedAt ?? null,
      past: past ?? [],
    });
  }

  async alive() {
    try {
      const res = await fetch(`${this.env.APP_URL}/api/health?t=${Date.now()}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // Sin la casa contesta Cloudflare con su propia página de error.
      return res.status === 200 && (await res.json())?.ok === true;
    } catch {
      return false;
    }
  }

  async tick(now) {
    const ok = await this.alive();
    const outage = await this.storage.get('outage');
    await this.storage.put('last', { at: now, ok });
    if (ok) {
      if (outage) await this.end(outage, now);
      return;
    }
    if (!outage) {
      await this.storage.put('outage', { since: now });
      return;
    }
    if (now - outage.since < OUTAGE_MS || this.env.ENABLED !== '1') return;

    const alerts = (await this.storage.get('alerts')) ?? [];
    // Volvió un momento y se ha vuelto a caer antes de contarlo: es el mismo corte.
    const { back: _, ...same } = outage;
    // Los avisos se fijan al empezar: `left` son los que aún no han salido.
    const left = outage.left ?? alerts;
    const failed = await Promise.all(left.map((alert) => this.send(alert)));
    await this.storage.put('outage', { ...same, alerted: true, left: left.filter((_alert, i) => failed[i]) });
  }

  /** Devuelve si hay que volver a intentarlo. */
  async send({ url, headers, body }) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: Uint8Array.from(atob(body), (c) => c.charCodeAt(0)),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return res.status === 429 || res.status >= 500;
    } catch {
      return true;
    }
  }

  async end(outage, now) {
    if (outage.alerted) {
      const back = outage.back ?? now;
      if (!outage.back) await this.storage.put('outage', { ...outage, back });
      try {
        const res = await fetch(`${this.env.APP_URL}/api/outage`, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.env.SECRET}`, 'content-type': 'application/json' },
          body: JSON.stringify({ from: outage.since, to: back, now }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) return;
      } catch {
        return;
      }
    }
    // Las últimas caídas, también las que no llegan a avisar: sirven para ver si hay falsas alarmas.
    const past = (await this.storage.get('past')) ?? [];
    await this.storage.put('past', [...past, { from: outage.since, to: outage.back ?? now }].slice(-20));
    await this.storage.delete('outage');
  }
}

const watch = (env) => env.WATCH.get(env.WATCH.idFromName('home'));

export default {
  async scheduled(_event, env) {
    await watch(env).fetch('https://watch/tick');
  },

  async fetch(request, env) {
    if (!(await authorized(request, env.SECRET))) return json({ error: 'Unauthorized' }, 401);
    const { pathname } = new URL(request.url);
    if (pathname === '/status' && request.method === 'GET') return watch(env).fetch('https://watch/status');
    if (pathname === '/alerts' && request.method === 'PUT') {
      if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return json({ error: 'Too large' }, 413);
      const body = await request.text();
      if (body.length > MAX_BODY) return json({ error: 'Too large' }, 413);
      return watch(env).fetch('https://watch/alerts', { method: 'PUT', body });
    }
    return json({ error: 'Not found' }, 404);
  },
};
