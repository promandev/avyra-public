/** Tareas de hoy, una tarjeta por persona. */

import { html, safeColor, type Raw } from '../html.ts';
import type { KioskData } from '../view.ts';
import { actionUrl, tint, type RenderContext } from './common.ts';
import { icon } from './icons.ts';

export function renderTasks(ctx: RenderContext, data: KioskData): Raw {
  const { t, token } = ctx;
  const members = new Map(data.members.map((m) => [m.id, m]));
  const tasks = data.tasks.ok ? data.tasks.value : null;
  return html`<header class="bar"><h1>${t('tasksTitle')}</h1></header>
${
    !tasks
      ? html`<p class="empty">${t('unavailable')}</p>`
      : tasks.length === 0
        ? html`<p class="empty">${t('noTasks')}</p>`
        : html`<div class="scroll"><div class="groups">${tasks.map((group) => {
            const m = group.memberId ? members.get(group.memberId) : undefined;
            return html`<article class="card group">
<h2 style="background:${tint(m?.color ?? '#8B8D98', 0.16)}">${
              m ? html`<span class="avatar" style="background:${safeColor(m.color)}">${m.emoji ?? m.name.charAt(0)}</span>${m.name}` : t('anyone')
            }</h2>
${group.items.map(
  (it) => html`<form method="post" action="${actionUrl(token)}" data-kiosk="task.toggle">
<input type="hidden" name="action" value="task.toggle">
<input type="hidden" name="id" value="${it.task.id}">
<input type="hidden" name="done" value="${it.done ? '0' : '1'}">
<button type="submit" class="check${it.done ? ' done' : ''}" aria-pressed="${it.done ? 'true' : 'false'}">
<span class="box">${icon('check')}</span><span class="label">${it.task.emoji ? html`${it.task.emoji} ` : ''}${it.task.title}</span>${
    it.overdue ? html`<span class="badge">${t('overdue')}</span>` : ''
  }
</button>
</form>`,
)}
</article>`;
          })}</div></div>`
  }`;
}
