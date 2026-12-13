/** Tablón de notas. */

import { NOTE_COLORS, NOTE_MAX_LENGTH } from '../../family-types.ts';
import { html, type Raw } from '../html.ts';
import type { KioskData } from '../view.ts';
import { actionUrl, type RenderContext } from './common.ts';
import { icon } from './icons.ts';

const NOTES_SHOWN = 12;

export function renderNotes(ctx: RenderContext, data: KioskData): Raw {
  const { t, token } = ctx;
  const notes = data.notes.ok ? data.notes.value : null;
  return html`<header class="bar">
<h1>${t('notes')}</h1>
<form method="post" action="${actionUrl(token)}" data-kiosk="note.add" class="add">
<input type="hidden" name="action" value="note.add">
<input type="text" name="body" maxlength="${NOTE_MAX_LENGTH}" required autocomplete="off" placeholder="${t('notePlaceholder')}">
<span class="swatches">${NOTE_COLORS.map(
    (c, i) =>
      html`<label class="swatch c-${c}"><input type="radio" name="color" value="${c}" aria-label="${t(`color_${c}`)}"${i === 0 ? ' checked' : ''}><span></span></label>`,
  )}</span>
<button type="submit" class="btn primary">${icon('plus')}${t('add')}</button>
</form>
</header>
${
    !notes
      ? html`<p class="empty">${t('unavailable')}</p>`
      : notes.length === 0
        ? html`<p class="empty">${t('noNotes')}</p>`
        : html`<div class="scroll"><ul class="board">${notes.slice(0, NOTES_SHOWN).map(
            (n) => html`<li class="note c-${n.color}${n.pinned ? ' is-pinned' : ''}">
<p class="note-body">${n.body}</p>
<p class="note-author">${n.pinned ? icon('other') : ''}${n.authorName}</p>
<form method="post" action="${actionUrl(token)}" data-kiosk="note.delete" data-confirm="${t('confirmDelete')}">
<input type="hidden" name="action" value="note.delete">
<input type="hidden" name="id" value="${n.id}">
<button type="submit" class="del" aria-label="${t('delete')}">${icon('close')}</button>
</form>
</li>`,
          )}</ul></div>`
  }`;
}
