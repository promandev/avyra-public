'use client';

import { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Film,
  Loader2,
  Mic,
  PawPrint,
  Play,
  Trash2,
  User,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import {
  DETECTION_TYPES,
  detectionTags,
  itemMatchesFilter,
  primaryTag,
  type DetectionType,
  type EventItem,
  type RecordingSegment,
} from './camera-events';

/**
 * Estilo de cada tipo de detección, compartido con la barra de 24 h del modal.
 *
 * El hover va dentro de `@media (hover: hover)`: con Tailwind 3 un `hover:`
 * normal se queda "pegado" en el móvil tras tocar el botón, así que un filtro
 * recién desmarcado seguía pareciendo marcado (lo que se veía como "se queda
 * seleccionado siempre").
 */
export const TAG_STYLE: Record<
  DetectionType,
  { icon: LucideIcon; badge: string; active: string; idle: string; bar: string; tick: string; dot: string }
> = {
  human: {
    icon: User,
    badge: 'bg-green-400/15 text-green-500',
    active: 'bg-green-400/20 text-green-500',
    idle: '[@media(hover:hover)]:hover:text-green-500 [@media(hover:hover)]:hover:bg-green-400/10',
    bar: 'bg-green-400/90 border-green-500',
    tick: 'bg-green-400',
    dot: 'bg-green-400',
  },
  animal: {
    icon: PawPrint,
    badge: 'bg-purple-400/15 text-purple-500',
    active: 'bg-purple-400/20 text-purple-500',
    idle: '[@media(hover:hover)]:hover:text-purple-500 [@media(hover:hover)]:hover:bg-purple-400/10',
    bar: 'bg-purple-400/90 border-purple-500',
    tick: 'bg-purple-400',
    dot: 'bg-purple-400',
  },
  sound: {
    icon: Mic,
    badge: 'bg-blue-400/15 text-blue-500',
    active: 'bg-blue-400/20 text-blue-500',
    idle: '[@media(hover:hover)]:hover:text-blue-500 [@media(hover:hover)]:hover:bg-blue-400/10',
    bar: 'bg-blue-400/90 border-blue-500',
    tick: 'bg-blue-400',
    dot: 'bg-blue-400',
  },
  motion: {
    icon: Activity,
    badge: 'bg-yellow-400/15 text-yellow-500',
    active: 'bg-yellow-400/20 text-yellow-500',
    idle: '[@media(hover:hover)]:hover:text-yellow-500 [@media(hover:hover)]:hover:bg-yellow-400/10',
    bar: 'bg-yellow-400/90 border-yellow-500',
    tick: 'bg-yellow-400',
    dot: 'bg-yellow-400',
  },
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
}

interface CameraEventsPanelProps {
  items: EventItem[];
  segments: RecordingSegment[];
  isLive: boolean;
  playingIndex: number;
  playingProxyUrl: string | null;
  /** Detección en curso (sondeo en vivo) — solo cámaras sin SD. */
  motionActive: boolean;
  soundActive: boolean;
  deletingEventId: string | null;
  onPlaySegment: (seg: RecordingSegment, index?: number) => void;
  onHideClip: (firstIndex: number) => void;
  onDeleteDetection: (id: string) => void;
}

export function CameraEventsPanel({
  items,
  segments,
  isLive,
  playingIndex,
  playingProxyUrl,
  motionActive,
  soundActive,
  deletingEventId,
  onPlaySegment,
  onHideClip,
  onDeleteDetection,
}: CameraEventsPanelProps) {
  const t = useTranslations('cameras');
  const [filter, setFilter] = useState<DetectionType | 'all'>('all');
  const [expanded, setExpanded] = useState<string | null>(null);

  const visible = useMemo(() => items.filter((it) => itemMatchesFilter(it, filter)), [items, filter]);

  return (
    <div className="border-t border-border/60 lg:border-t-0 lg:border-l flex flex-col min-h-0 flex-1 lg:flex-none lg:max-h-none lg:w-72">
      <div className="px-4 py-2 shrink-0 flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          {t('events')}
        </span>
        {motionActive && (
          <span className="size-1.5 rounded-full bg-yellow-500 animate-pulse" title={t('motion')} />
        )}
        {soundActive && (
          <span className="size-1.5 rounded-full bg-blue-500 animate-pulse" title={t('sound')} />
        )}
        <div className="ml-auto flex items-center gap-1" role="group" aria-label={t('events')}>
          {DETECTION_TYPES.map((type) => {
            const style = TAG_STYLE[type];
            const Icon = style.icon;
            const on = filter === type;
            return (
              <button
                key={type}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(on ? 'all' : type)}
                title={t(type)}
                className={[
                  'rounded-md p-1 transition outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  on ? style.active : `text-muted-foreground/50 ${style.idle}`,
                ].join(' ')}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-y-auto min-h-0 flex-1 styled-scrollbar">
        {visible.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">{t('noEventsForFilter')}</p>
        ) : (
          <div className="divide-y divide-border/40">
            {visible.map((item) =>
              item.kind === 'clip' ? (
                <ClipRow
                  key={item.key}
                  item={item}
                  segments={segments}
                  isLive={isLive}
                  playingIndex={playingIndex}
                  expanded={expanded === item.key}
                  onToggle={() => setExpanded(expanded === item.key ? null : item.key)}
                  onPlaySegment={onPlaySegment}
                  onHide={() => {
                    if (expanded === item.key) setExpanded(null);
                    onHideClip(item.event.firstIndex);
                  }}
                />
              ) : (
                <DetectionRow
                  key={item.key}
                  item={item}
                  isPlaying={!isLive && !!item.detection.clipUrl && playingProxyUrl === item.detection.clipUrl}
                  deleting={deletingEventId === item.detection.id}
                  onPlaySegment={onPlaySegment}
                  onDelete={() => onDeleteDetection(item.detection.id)}
                />
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TagBadge({ tags }: { tags: DetectionType[] }) {
  return (
    <div
      className={`shrink-0 flex items-center gap-1 rounded-md px-1.5 py-0.5 ${TAG_STYLE[primaryTag(tags)].badge}`}
    >
      {tags.map((tag) => {
        const Icon = TAG_STYLE[tag].icon;
        return <Icon key={tag} className="size-3" />;
      })}
    </div>
  );
}

/** Acción dentro de la fila (div con rol de botón: la fila ya es un <button>). */
function RowAction({
  onActivate,
  title,
  className,
  children,
}: {
  onActivate: () => void;
  title: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        onActivate();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onActivate();
        }
      }}
      className={className}
    >
      {children}
    </div>
  );
}

function ClipRow({
  item,
  segments,
  isLive,
  playingIndex,
  expanded,
  onToggle,
  onPlaySegment,
  onHide,
}: {
  item: Extract<EventItem, { kind: 'clip' }>;
  segments: RecordingSegment[];
  isLive: boolean;
  playingIndex: number;
  expanded: boolean;
  onToggle: () => void;
  onPlaySegment: (seg: RecordingSegment, index?: number) => void;
  onHide: () => void;
}) {
  const t = useTranslations('cameras');
  const evt = item.event;
  const isPlayingThis = !isLive && playingIndex >= evt.firstIndex && playingIndex <= evt.lastIndex;
  const segCount = evt.lastIndex - evt.firstIndex + 1;
  const playFirst = () => {
    const s = segments[evt.firstIndex];
    if (s) onPlaySegment(s, evt.firstIndex);
  };

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className={[
          'flex items-center gap-3 w-full px-4 py-2.5 text-left transition-colors',
          isPlayingThis ? 'bg-primary/10' : '[@media(hover:hover)]:hover:bg-accent/50',
        ].join(' ')}
      >
        {expanded ? (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <TagBadge tags={item.tags} />
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium">
            {formatTime(evt.startIso)} – {formatTime(evt.endIso)}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {formatDuration(evt.durationSec)} · {segCount} {segCount === 1 ? t('clip') : t('clips')}
          </p>
        </div>
        <RowAction
          onActivate={playFirst}
          title={t('playEvent')}
          className={[
            'shrink-0 flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer',
            isPlayingThis
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground [@media(hover:hover)]:hover:bg-primary/15 [@media(hover:hover)]:hover:text-primary',
          ].join(' ')}
        >
          <Play className="size-3" />
        </RowAction>
        <RowAction
          onActivate={onHide}
          title={t('deleteEvent')}
          className="shrink-0 rounded-md p-1 text-muted-foreground/30 [@media(hover:hover)]:hover:text-destructive [@media(hover:hover)]:hover:bg-destructive/10 transition cursor-pointer"
        >
          <Trash2 className="size-3" />
        </RowAction>
      </button>

      {expanded && (
        <div className="bg-muted/30">
          {segments.slice(evt.firstIndex, evt.lastIndex + 1).map((seg, segIdx) => {
            const globalIdx = evt.firstIndex + segIdx;
            const isSegPlaying = !isLive && playingIndex === globalIdx;
            return (
              <button
                key={globalIdx}
                type="button"
                onClick={() => onPlaySegment(seg, globalIdx)}
                className={[
                  'flex items-center gap-3 w-full pl-11 pr-4 py-2 text-left transition-colors border-t border-border/20',
                  isSegPlaying ? 'bg-primary/10' : '[@media(hover:hover)]:hover:bg-accent/40',
                ].join(' ')}
              >
                <Film className="size-3 shrink-0 text-muted-foreground/60" />
                <span className="text-xs font-mono">{formatTime(seg.startIso)}</span>
                <span className="text-[11px] text-muted-foreground">{formatDuration(seg.durationSec)}</span>
                <span className="flex-1" />
                {isSegPlaying ? (
                  <span className="shrink-0 size-2 rounded-full bg-primary animate-pulse" />
                ) : (
                  <Play className="size-3 shrink-0 text-muted-foreground/40" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function DetectionRow({
  item,
  isPlaying,
  deleting,
  onPlaySegment,
  onDelete,
}: {
  item: Extract<EventItem, { kind: 'detection' }>;
  isPlaying: boolean;
  deleting: boolean;
  onPlaySegment: (seg: RecordingSegment, index?: number) => void;
  onDelete: () => void;
}) {
  const t = useTranslations('cameras');
  const det = item.detection;
  const clip: RecordingSegment | null = det.clipUrl
    ? {
        startIso: det.occurredAt,
        durationSec: 0,
        proxyUrl: det.clipUrl,
        motion: det.type === 'motion',
        sound: det.type === 'sound',
      }
    : null;

  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <TagBadge tags={detectionTags(det)} />
      <span className="text-xs font-mono font-medium">
        {new Date(det.occurredAt).toLocaleTimeString(undefined, {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })}
      </span>
      <span className="flex-1 min-w-0 truncate text-[11px] text-muted-foreground">
        {t(det.type)}
        {!clip && <span className="text-muted-foreground/60"> · {t('noVideo')}</span>}
      </span>
      {clip && (
        <button
          type="button"
          onClick={() => onPlaySegment(clip)}
          className={[
            'shrink-0 flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer',
            isPlaying
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground [@media(hover:hover)]:hover:bg-primary/15 [@media(hover:hover)]:hover:text-primary',
          ].join(' ')}
          title={t('playEvent')}
        >
          <Play className="size-3" />
        </button>
      )}
      <button
        type="button"
        onClick={onDelete}
        disabled={deleting}
        className="shrink-0 rounded-md p-1 text-muted-foreground/40 [@media(hover:hover)]:hover:text-destructive [@media(hover:hover)]:hover:bg-destructive/10 transition disabled:opacity-30"
        title={t('deleteEvent')}
      >
        {deleting ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
      </button>
    </div>
  );
}
