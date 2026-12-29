/**
 * Primer filtro de la revisión del correo: decide, mirando sólo remitente,
 * asunto e hilo, qué mensajes pueden ser respuesta a una candidatura activa.
 * Lo que no pasa de aquí no se descarga ni sale de la Raspberry.
 */

export interface MailEnvelope {
  /** Huella del Message-ID; el identificador real no se guarda. */
  hash: string;
  threadHash: string | null;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAt: Date;
}

/** Sistemas con los que las empresas gestionan candidaturas y desde los que contestan. */
const TRACKING_DOMAINS = [
  'ashbyhq.com',
  'bamboohr.com',
  'breezy.hr',
  'gem.com',
  'greenhouse.io',
  'greenhouse-mail.io',
  'icims.com',
  'jobvite.com',
  'join.com',
  'lever.co',
  'myworkday.com',
  'personio.com',
  'personio.de',
  'pinpointhq.com',
  'recruitee.com',
  'smartrecruiters.com',
  'successfactors.com',
  'successfactors.eu',
  'teamtailor.com',
  'teamtailor-mail.com',
  'workable.com',
  'workablemail.com',
];

/** Portales que mezclan avisos de candidaturas con publicidad: el asunto tiene que hablar de una candidatura. */
const JOB_BOARD_DOMAINS = [
  'linkedin.com',
  'indeed.com',
  'indeedemail.com',
  'infojobs.net',
  'tecnoempleo.com',
  'welcometothejungle.com',
  'wellfound.com',
];

/** Buzones de alertas de empleo y de avisos sociales, nunca de respuestas. */
const ALERT_SENDER =
  /^(job-?alerts?|jobs-listings|alerts?|newsletters?|news|marketing|digest|updates-noreply|notifications-noreply|invitations?|groups-noreply|editors-noreply)([-+.].*)?$/;

const APPLICATION_WORDS =
  /\b(appl(y|ied|ying|ication|ications|icant)|candida(te|cy|tura|turas|to|ta)|interview|entrevista|recruit(er|ing|ment)|hiring|vacan(cy|te)|proceso de selecci[oó]n|selection process|prueba t[eé]cnica|technical (test|assessment|interview)|take-home|solicitud|inscripci[oó]n|position|puesto|oferta|next steps?|pr[oó]ximos pasos)\b/i;

const plain = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const compact = (value: string) => plain(value).replace(/ /g, '');

/**
 * Nombres por los que se puede reconocer a una empresa. El campo es libre y a
 * veces trae más cosas: «Empresa (vía Agencia, …)», «Empresa, para un cliente…».
 */
export function companyNames(company: string | null): string[] {
  if (!company) return [];
  const [outside = '', ...inside] = company.split('(');
  const pieces = [outside, ...inside.map((p) => p.split(')')[0] ?? '')].flatMap((piece, i) => {
    const intermediary = [...piece.matchAll(/\bv[ií]a\s+([^,;()]+)/gi)].map((m) => m[1] ?? '');
    const main = piece.replace(/\bv[ií]a\s.*$/i, '').split(/[,;:]/)[0]!.trim();
    // Entre paréntesis hay notas además de nombres: sólo cuenta lo que empieza como un nombre.
    return i === 0 || /^\p{Lu}/u.test(main) ? [main, ...intermediary] : intermediary;
  });
  return [...new Set(pieces.map((p) => p.trim()).filter((p) => compact(p).length >= 3))];
}

const domainOf = (address: string) => address.toLowerCase().split('@')[1] ?? '';
const under = (domain: string, list: readonly string[]) => list.some((d) => domain === d || domain.endsWith(`.${d}`));
const hasWords = (text: string, words: string) => ` ${plain(text)} `.includes(` ${words} `);

/** Primera palabra del nombre, si basta por sí sola para reconocerlo. */
const shortName = (name: string) => {
  const first = plain(name).split(' ')[0] ?? '';
  return first.length >= 5 ? first : null;
};

function fromCompany(mail: MailEnvelope, name: string): boolean {
  const labels = domainOf(mail.fromAddress).split('.').slice(0, -1).map(compact);
  const whole = compact(name);
  const short = shortName(name);
  if (labels.some((label) => label === whole || (short !== null && label.startsWith(short)))) return true;
  return hasWords(mail.fromName, plain(name)) || (short !== null && hasWords(mail.fromName, short));
}

function inSubject(mail: MailEnvelope, name: string): boolean {
  const short = shortName(name);
  return hasWords(mail.subject, plain(name)) || (short !== null && hasWords(mail.subject, short));
}

export interface FilterContext {
  /** Campo «empresa» de cada candidatura activa. */
  companies: readonly (string | null)[];
  /** Hilos en los que ya apareció una respuesta. */
  knownThreads: ReadonlySet<string>;
  /** Dirección del propio buzón: lo que escribe el dueño no es una respuesta. */
  ownAddress: string;
}

export function isCandidate(mail: MailEnvelope, ctx: FilterContext): boolean {
  const address = mail.fromAddress.toLowerCase();
  if (!address || address === ctx.ownAddress.toLowerCase()) return false;
  if (ALERT_SENDER.test(address.split('@')[0] ?? '')) return false;
  if (mail.threadHash && ctx.knownThreads.has(mail.threadHash)) return true;

  const domain = domainOf(address);
  const talksOfApplication = APPLICATION_WORDS.test(mail.subject);
  if (under(domain, JOB_BOARD_DOMAINS)) return talksOfApplication;
  if (under(domain, TRACKING_DOMAINS)) return true;

  const names = ctx.companies.flatMap(companyNames);
  // Hay empresas con nombre de palabra corriente: en el asunto no basta con que aparezca.
  return names.some((name) => fromCompany(mail, name) || (talksOfApplication && inSubject(mail, name)));
}
