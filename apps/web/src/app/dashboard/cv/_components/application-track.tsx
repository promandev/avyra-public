'use client';

import { ClipboardCheck, Clock, Inbox, MessagesSquare, PencilLine, Send, Trophy, X, type LucideIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { trackOf, type ApplicationMark, type ApplicationStatus, type ApplicationStep } from '@/lib/cv/application';

/**
 * Cómo se dibuja una candidatura: un recorrido de cinco pasos que «rechazada»
 * y «sin respuesta» cortan donde se quedó. Violeta para lo que avanza, rojo
 * para el rechazo y gris para el resto; los colores de estado de la casa
 * (luz, calor, frío, en directo) no se usan aquí.
 */

export const APPLICATION_ICONS: Record<ApplicationStatus | 'not_sent', LucideIcon> = {
  not_sent: PencilLine,
  sent: Send,
  received: Inbox,
  in_process: MessagesSquare,
  technical_test: ClipboardCheck,
  offer: Trophy,
  rejected: X,
  no_reply: Clock,
};

/** Un día suelto (`YYYY-MM-DD`): se formatea en UTC para que no baile con la zona horaria. */
export function useDayFormat() {
  const format = useFormatter();
  return (day: string) =>
    format.dateTime(new Date(`${day}T12:00:00Z`), {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
      ...(day.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: '2-digit' }),
    });
}

export function ApplicationBadge({ status, date }: { status: ApplicationStatus | null; date?: string | null }) {
  const t = useTranslations('cv.application.status');
  const day = useDayFormat();
  const key = status ?? 'not_sent';
  const Icon = APPLICATION_ICONS[key];
  const tone =
    status === 'offer'
      ? 'bg-primary text-primary-foreground'
      : status === 'rejected'
        ? 'bg-destructive/10 text-destructive'
        : status === null || status === 'no_reply'
          ? 'bg-muted text-muted-foreground'
          : 'bg-primary/10 text-primary';
  return (
    <span className="inline-flex shrink-0 items-center gap-2 text-xs">
      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${tone}`}>
        <Icon className="size-3.5" aria-hidden />
        {t(key)}
      </span>
      {date && <span className="text-muted-foreground tnum">{day(date)}</span>}
    </span>
  );
}

/** Versión de la lista: decorativa, el estado va escrito al lado. */
export function CompactTrack({ entries }: { entries: ApplicationMark[] }) {
  const { steps, ending } = trackOf(entries);
  const Ending = ending && APPLICATION_ICONS[ending.status];
  return (
    <span aria-hidden className="inline-flex items-center">
      {steps.map((s, i) => (
        <span key={s.status} className="inline-flex items-center">
          {i > 0 && <span className={`h-0.5 w-3 ${s.reached ? 'bg-primary/60' : 'bg-border'}`} />}
          <span
            className={
              s.state === 'current'
                ? 'size-3 rounded-full bg-primary ring-2 ring-primary/25'
                : s.state === 'done'
                  ? 'size-2 rounded-full bg-primary/60'
                  : 'size-2 rounded-full border border-muted-foreground/50'
            }
          />
        </span>
      ))}
      {ending && Ending && (
        <span className="inline-flex items-center">
          {steps.length > 0 && <span className={`h-0.5 w-3 ${ending.status === 'rejected' ? 'bg-destructive/50' : 'bg-border'}`} />}
          <span
            className={`grid size-4 place-items-center rounded-full ${
              ending.status === 'rejected' ? 'bg-destructive text-destructive-foreground' : 'bg-muted-foreground text-background'
            }`}
          >
            <Ending className="size-2.5" strokeWidth={3} />
          </span>
        </span>
      )}
    </span>
  );
}

/** Versión del detalle: cada paso abre el formulario con ese estado. */
export function FullTrack({ entries, onPick }: { entries: ApplicationMark[]; onPick: (status: ApplicationStep) => void }) {
  const t = useTranslations('cv.application');
  const day = useDayFormat();
  const { steps, ending } = trackOf(entries);
  const Ending = ending && APPLICATION_ICONS[ending.status];
  const count = steps.length + (ending ? 1 : 0);

  return (
    <ol className="grid" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`, maxWidth: `${count * 9}rem` }}>
      {steps.map((s, i) => {
        const Icon = APPLICATION_ICONS[s.status];
        const name = t(`status.${s.status}`);
        return (
          <li key={s.status} aria-current={s.state === 'current' ? 'step' : undefined} className="relative">
            {i > 0 && (
              <span
                aria-hidden
                className={`absolute left-[calc(-50%+1.375rem)] right-[calc(50%+1.375rem)] top-[1.375rem] border-t-2 ${s.reached ? 'border-primary/60' : 'border-dashed border-border'}`}
              />
            )}
            <button
              type="button"
              onClick={() => onPick(s.status)}
              aria-label={t(s.date ? 'stepDone' : 'stepEmpty', { step: name, date: s.date ? day(s.date) : '' })}
              className="group relative flex w-full flex-col items-center gap-1 rounded-lg px-0.5 pb-1 pt-1 text-center"
            >
              <span
                className={`grid size-9 place-items-center rounded-full transition group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${
                  s.state === 'current'
                    ? 'bg-primary text-primary-foreground ring-4 ring-primary/20'
                    : s.state === 'done'
                      ? 'border-2 border-primary/60 bg-card text-primary'
                      : 'border-2 border-dashed border-border bg-card text-muted-foreground'
                }`}
              >
                <Icon className="size-4" aria-hidden />
              </span>
              <span className={`text-xs leading-tight ${s.state === 'current' ? 'font-semibold' : s.state === 'done' ? '' : 'text-muted-foreground'}`}>{name}</span>
              {s.date && <span className="text-xs text-muted-foreground tnum">{day(s.date)}</span>}
            </button>
          </li>
        );
      })}
      {ending && Ending && (
        <li aria-current="step" className="relative flex flex-col items-center gap-1 px-0.5 pb-1 pt-1 text-center">
          {steps.length > 0 && (
            <span
              aria-hidden
              className={`absolute left-[calc(-50%+1.375rem)] right-[calc(50%+1.375rem)] top-[1.375rem] border-t-2 ${
                ending.status === 'rejected' ? 'border-destructive/50' : 'border-dashed border-border'
              }`}
            />
          )}
          <span
            className={`relative grid size-9 place-items-center rounded-full ${
              ending.status === 'rejected' ? 'bg-destructive text-destructive-foreground' : 'bg-muted-foreground text-background'
            }`}
          >
            <Ending className="size-4" aria-hidden />
          </span>
          <span className="text-xs font-semibold leading-tight">{t(`status.${ending.status}`)}</span>
          <span className="text-xs text-muted-foreground tnum">{day(ending.date)}</span>
        </li>
      )}
    </ol>
  );
}
