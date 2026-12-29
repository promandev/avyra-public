/** Elige y limpia la parte de texto de un correo. */

export interface BodyNode {
  part?: string;
  type: string;
  disposition?: string;
  childNodes?: BodyNode[];
}

/** Identificador de la primera parte de ese tipo que no sea un adjunto. */
export function findPart(node: BodyNode | undefined, type: 'text/plain' | 'text/html'): string | null {
  if (!node || node.disposition === 'attachment') return null;
  // Un correo sin partes no trae número: todo él es la parte 1.
  if (node.type.toLowerCase() === type) return node.part ?? '1';
  for (const child of node.childNodes ?? []) {
    const found = findPart(child, type);
    if (found) return found;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function htmlToText(html: string): string {
  return tidy(
    html
      .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
      .replace(/<(style|script|head|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ')
      .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
        if (!code.startsWith('#')) return ENTITIES[code.toLowerCase()] ?? whole;
        const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
      }),
  );
}

/** Quita espacios repetidos y los caracteres invisibles con que se rellenan los avances. */
export function tidy(text: string): string {
  return text
    .replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
