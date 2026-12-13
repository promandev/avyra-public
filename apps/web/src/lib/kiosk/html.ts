/**
 * Plantillas HTML del kiosco, a mano y sin React.
 *
 * `html` escapa TODO lo que se interpola. Lo único que pasa tal cual es lo que ya
 * viene marcado con `raw()` o producido por otro `html`. Las plantillas usan
 * siempre atributos entre comillas dobles: el escape cubre `"` y `'`, pero un
 * atributo sin comillas se rompería con un espacio.
 */

export class Raw {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString(): string {
    return this.value;
  }
}

/** HTML de confianza. No lo uses con datos de fuera. */
export const raw = (value: string): Raw => new Raw(value);

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"'`]/g, (c) => ESCAPES[c]!);
}

function interpolate(value: unknown): string {
  if (value instanceof Raw) return value.value;
  if (value == null || value === false || value === true) return '';
  if (Array.isArray(value)) return value.map(interpolate).join('');
  return escapeHtml(value);
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = strings[0]!;
  for (let i = 0; i < values.length; i++) out += interpolate(values[i]) + strings[i + 1]!;
  return new Raw(out);
}

/** Un color `#RRGGBB`; cualquier otra cosa cae al gris de la familia. Va a un atributo `style`. */
export function safeColor(value: unknown, fallback = '#8B8D98'): string {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : fallback;
}

export interface PageOptions {
  lang: string;
  title: string;
  /** Clases del `<body>`: `night`, `saving`… */
  bodyClass: string;
  /** Versión de la app, para saltarse la caché de CSS y JS. */
  version: string;
  /** Cuerpo de la página (dentro de `#kiosk-root`, que es lo que se refresca). */
  content: Raw;
  /** Lo que va fuera de `#kiosk-root`: el salvapantallas. */
  overlay?: Raw;
  /** Sin JavaScript se recarga aquí cada 5 minutos: la dirección base, o sea, en reposo. */
  reloadUrl: string;
  /** Textos que usa el script. */
  offlineText: string;
  errorText: string;
  savedText: string;
  /** Datos que el script lee de `<body data-…>`. */
  data?: Record<string, string>;
}

/** Documento completo con las metas de iOS para la pantalla de inicio. */
export function renderPage(o: PageOptions): string {
  const dataAttrs = Object.entries(o.data ?? {})
    .map(([k, v]) => ` data-${k.replace(/[^a-z0-9-]/g, '')}="${escapeHtml(v)}"`)
    .join('');
  const v = encodeURIComponent(o.version);
  return html`<!DOCTYPE html>
<html lang="${o.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Avyra">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="theme-color" content="#24163F">
<meta name="format-detection" content="telephone=no">
<meta name="robots" content="noindex, nofollow">
<title>${o.title}</title>
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="icon" href="/icons/favicon-32x32.png">
<link rel="stylesheet" href="/kiosk-assets/kiosk.css?v=${v}">
<noscript><meta http-equiv="refresh" content="300; url=${o.reloadUrl}"></noscript>
</head>
<body class="${o.bodyClass}"${raw(dataAttrs)}>
${o.overlay ?? ''}
<div id="kiosk-offline" class="toast offline" hidden>${o.offlineText}</div>
<div id="kiosk-error" class="toast error" hidden>${o.errorText}</div>
<div id="kiosk-saved" class="toast saved" hidden>${o.savedText}</div>
<div id="kiosk-root">${o.content}</div>
<script src="/kiosk-assets/kiosk.js?v=${v}" defer></script>
</body>
</html>
`.value;
}

/**
 * Cabeceras de toda respuesta del kiosco. La CSP es propia (el kiosco queda fuera
 * del middleware de la app, que añade un nonce y `'strict-dynamic'`, que Safari 12
 * ignora): sólo scripts del propio origen. Los estilos en línea se permiten porque
 * los colores de cada persona van en `style`, y sólo salen de `safeColor`.
 */
export function kioskHeaders(opts: { production: boolean; contentType: string }): Headers {
  const csp = [
    `default-src 'none'`,
    `script-src 'self'`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data:`,
    `connect-src 'self'`,
    `font-src 'self'`,
    `form-action 'self'`,
    `base-uri 'none'`,
    `frame-ancestors 'none'`,
    ...(opts.production ? [`upgrade-insecure-requests`] : []),
  ].join('; ');
  const h = new Headers();
  h.set('Content-Type', opts.contentType);
  h.set('Cache-Control', 'no-store');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Robots-Tag', 'noindex, nofollow');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Content-Security-Policy', csp);
  return h;
}
