/**
 * Iniciales para el avatar de la ficha de cuenta: la primera letra de las dos
 * primeras palabras del nombre o, sin nombre, de la parte local del correo.
 * Lógica pura (la usan la barra lateral y los tests).
 */

/** Primer carácter visible: un emoji compuesto o una letra con tilde cuentan como uno. */
function firstGrapheme(word: string): string {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const it = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word)[Symbol.iterator]();
    return it.next().value?.segment ?? '';
  }
  return Array.from(word)[0] ?? '';
}

export function initialsFor(name: string | null | undefined, email: string | null | undefined): string {
  const fromName = (name ?? '').trim();
  const source = fromName || (email ?? '').split('@')[0] || '';
  const words = source
    .split(fromName ? /\s+/ : /[\s._+-]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  const letters = words.slice(0, 2).map(firstGrapheme).join('');
  return letters.toLocaleUpperCase('es') || '?';
}
