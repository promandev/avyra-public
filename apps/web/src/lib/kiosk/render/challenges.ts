/** Retos: una columna por niño, con sus caritas de hoy, la semana y el premio. */

import { FACES, type Face } from '../../family-challenges-logic.ts';
import { html, safeColor, type Raw } from '../html.ts';
import type { ChallengeView, ChildBoard, KioskData } from '../view.ts';
import { actionUrl, formatDay, tint, type RenderContext } from './common.ts';
import { face, icon } from './icons.ts';

const FACE_LABEL: Record<Face, string> = { green: 'faceGreen', orange: 'faceOrange', red: 'faceRed' };

/** La semana en miniatura: inicial del día y carita (o punto si ese día no toca). */
function weekStrip(ctx: RenderContext, challenge: ChallengeView, today: string): Raw {
  return html`<span class="strip">${challenge.cells.map(
    (cell) => html`<span class="strip-day${cell.day === today ? ' is-today' : ''}${cell.day > today ? ' is-future' : ''}" data-day="${cell.day}">
<span class="strip-letter">${formatDay(ctx.locale, cell.day, { weekday: 'narrow' })}</span>
${cell.due ? face(cell.face) : html`<i class="strip-off"></i>`}
</span>`,
  )}</span>`;
}

function faceButtons(ctx: RenderContext, challenge: ChallengeView, today: string, current: Face | null): Raw {
  return html`<div class="faces">${FACES.map(
    (level) => html`<form method="post" action="${actionUrl(ctx.token)}" data-kiosk="challenge.mark">
<input type="hidden" name="action" value="challenge.mark">
<input type="hidden" name="id" value="${challenge.id}">
<input type="hidden" name="day" value="${today}">
<input type="hidden" name="level" value="${current === level ? 'none' : level}">
<button type="submit" class="face-btn face-btn-${level}${current === level ? ' on' : ''}" data-level="${level}" aria-pressed="${current === level ? 'true' : 'false'}" aria-label="${ctx.t(FACE_LABEL[level])}">${face(level)}</button>
</form>`,
  )}</div>`;
}

function challengeItem(ctx: RenderContext, challenge: ChallengeView, today: string): Raw {
  const cell = challenge.cells.find((c) => c.day === today);
  const due = cell?.due ?? false;
  return html`<li class="challenge${due ? '' : ' is-rest'}">
<p class="challenge-title">${challenge.emoji ? html`<span class="challenge-emoji">${challenge.emoji}</span>` : ''}${challenge.title}</p>
${due ? faceButtons(ctx, challenge, today, cell!.face) : html`<p class="rest-day">${ctx.t('notToday')}</p>`}
${weekStrip(ctx, challenge, today)}
</li>`;
}

function rewardBox(ctx: RenderContext, board: ChildBoard): Raw | string {
  const reward = board.reward;
  if (!reward) return '';
  const done = Math.min(board.greens, reward.goal);
  const won = board.greens >= reward.goal;
  return html`<div class="reward${won ? ' is-won' : ''}">
${icon('trophy')}
<p class="reward-prize">${won ? html`<b>${ctx.t('rewardWon')}</b> ` : ''}${reward.prize}</p>
<p class="reward-count">${ctx.t('rewardProgress', { done: board.greens, goal: reward.goal })}</p>
<span class="meter"><span class="meter-fill" style="width:${Math.round((done / reward.goal) * 100)}%"></span></span>
</div>`;
}

function childColumn(ctx: RenderContext, board: ChildBoard, today: string): Raw {
  const { member, challenges } = board;
  // Lo de hoy primero.
  const due = (c: ChallengeView) => (c.cells.some((cell) => cell.day === today && cell.due) ? 0 : 1);
  const sorted = [...challenges].sort((a, b) => due(a) - due(b));
  const won = board.reward != null && board.greens >= board.reward.goal;
  return html`<article class="kid${won ? ' is-won' : ''}" data-kid="${member.id}">
<header class="kid-head" style="background:${tint(member.color, 0.16)}">
<span class="avatar" style="background:${safeColor(member.color)}">${member.emoji ?? member.name.charAt(0)}</span>
<h2>${member.name}</h2>
</header>
${rewardBox(ctx, board)}
${
    sorted.length === 0
      ? html`<p class="empty">${ctx.t('noChallengesKid')}</p>`
      : html`<ul class="challenge-list">${sorted.map((c) => challengeItem(ctx, c, today))}</ul>`
  }
</article>`;
}

export function renderChallenges(ctx: RenderContext, data: KioskData): Raw {
  const { t } = ctx;
  const boards = data.challenges.ok ? data.challenges.value : null;
  return html`<header class="bar"><h1>${t('challengesTitle')}</h1></header>
${
    !boards
      ? html`<p class="empty">${t('unavailable')}</p>`
      : boards.length === 0
        ? html`<p class="empty">${t('noChildren')}</p>`
        : html`<div class="kids kids-${Math.min(boards.length, 4)}">${boards.map((b) => childColumn(ctx, b, data.today))}</div>`
  }`;
}
