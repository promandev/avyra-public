'use client';

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Volume2,
  VolumeX,
  Volume1,
  Maximize2,
  Minimize2,
  AlertCircle,
  Loader2,
  Settings2,
  Check,
  Radio,
  Trash2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Download,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  CalendarDays,
  Film,
  Star,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Hls from 'hls.js';
import { updateCameraRtsp } from './actions';
import {
  DETECTION_TYPES,
  buildEventItems,
  primaryTag,
  type DetectionType,
  type MotionEventEntry,
  type RecordingEvent,
  type RecordingSegment,
} from './camera-events';
import { CameraEventsPanel, TAG_STYLE } from './camera-events-panel';

interface CameraModalProps {
  cameraId: string;
  cameraName: string;
  isTablet?: boolean;
  tabletPaired?: boolean;
  tabletStatus?: string | null;
  tabletPairingData?: string | null;
  initialTimestamp?: string | null;
  /** Owner o admin del hogar: puede poner la URL RTSP y vaciar la SD. */
  canManage?: boolean;
  onClose: () => void;
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

function todayStr() {
  return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * Envía al registro interno de cámaras (sólo lo ve el super admin) un fallo que
 * únicamente ve el navegador: un 524 del túnel, un ICE que no conecta, una
 * sesión HLS caducada… Nunca debe interferir con la reproducción.
 */
function reportCameraIssue(
  cameraId: string,
  issue: {
    level: 'error' | 'warn' | 'info';
    stage: 'webrtc' | 'hls' | 'player' | 'recordings';
    message: string;
    httpStatus?: number;
    detail?: Record<string, unknown>;
  },
) {
  try {
    const conn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
    void fetch(`/api/cameras/${cameraId}/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        ...issue,
        detail: {
          ...issue.detail,
          online: navigator.onLine,
          ...(conn?.effectiveType && { net: conn.effectiveType }),
          hidden: document.visibilityState === 'hidden',
        },
      }),
    }).catch(() => undefined);
  } catch { /* nunca romper la reproducción por el registro */ }
}

/**
 * Fuera de casa WebRTC nunca conecta (go2rtc solo anuncia su IP de la LAN) y
 * cada cámara perdía 5-10 s probándolo antes de pasar a HLS. Si en esta sesión
 * del navegador falló hace poco, se va directo a HLS. Caduca sola para volver
 * a intentarlo al llegar a casa.
 */
const WEBRTC_FAILED_KEY = 'avyra:cam-webrtc-failed-at';
const WEBRTC_SKIP_MS = 30 * 60_000;

function webrtcRecentlyFailed(): boolean {
  try {
    const at = Number(sessionStorage.getItem(WEBRTC_FAILED_KEY));
    return at > 0 && Date.now() - at < WEBRTC_SKIP_MS;
  } catch {
    return false;
  }
}

function rememberWebrtcResult(failed: boolean) {
  try {
    if (failed) sessionStorage.setItem(WEBRTC_FAILED_KEY, String(Date.now()));
    else sessionStorage.removeItem(WEBRTC_FAILED_KEY);
  } catch { /* modo privado: sin memoria, se prueba WebRTC cada vez */ }
}

/** Estado del <video> en el momento de un fallo, para el registro. */
function videoSnapshot(video: HTMLVideoElement): Record<string, unknown> {
  let bufferedS = 0;
  try {
    const b = video.buffered;
    if (b.length) bufferedS = Math.round((b.end(b.length - 1) - video.currentTime) * 10) / 10;
  } catch { /* ignorar */ }
  return {
    videoWidth: video.videoWidth,
    readyState: video.readyState,
    networkState: video.networkState,
    paused: video.paused,
    bufferedS,
  };
}

function isoToMinutes(iso: string): number {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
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

function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Reloj de reproducción en minutos:segundos (ej. 3:07) a partir de segundos. */
function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ─── Mini DatePicker ──────────────────────────────────────────────────────────

interface DatePickerProps {
  value: string; // YYYYMMDD
  onChange: (v: string) => void;
  maxDate?: Date;
}

function DatePicker({ value, onChange, maxDate }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [popupStyle, setPopupStyle] = useState<React.CSSProperties>({});

  const selYear = parseInt(value.slice(0, 4), 10);
  const selMonth = parseInt(value.slice(4, 6), 10) - 1;
  const selDay = parseInt(value.slice(6, 8), 10);

  const [viewYear, setViewYear] = useState(selYear);
  const [viewMonth, setViewMonth] = useState(selMonth);

  // Sync view when value changes externally
  useEffect(() => {
    setViewYear(parseInt(value.slice(0, 4), 10));
    setViewMonth(parseInt(value.slice(4, 6), 10) - 1);
  }, [value]);

  // Calculate portal position when opening — opens upward if not enough space below
  useEffect(() => {
    if (open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const POPUP_HEIGHT = 290; // approximate calendar height in px
      const spaceBelow = window.innerHeight - rect.bottom;
      const style: React.CSSProperties = {
        position: 'fixed',
        right: window.innerWidth - rect.right,
        zIndex: 9999,
      };
      if (spaceBelow >= POPUP_HEIGHT || spaceBelow >= rect.top) {
        style.top = rect.bottom + 4;
      } else {
        style.bottom = window.innerHeight - rect.top + 4;
      }
      setPopupStyle(style);
    }
  }, [open]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (
        triggerRef.current && !triggerRef.current.contains(e.target as Node) &&
        popupRef.current && !popupRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const limit = maxDate ?? new Date();
  limit.setHours(23, 59, 59, 999);

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  // Monday-first: getDay() 0=Sun → offset = (day + 6) % 7
  const firstDow = new Date(viewYear, viewMonth, 1).getDay();
  const firstOffset = (firstDow + 6) % 7;

  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);

  const selDate = new Date(selYear, selMonth, selDay);
  const displayStr = selDate.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  // Mon-first weekday labels via Intl (Jan 1 2024 was a Monday)
  const weekdayLabels = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(
      new Date(2024, 0, 1 + i),
    ),
  );

  const monthLabel = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
  }).format(new Date(viewYear, viewMonth, 1));

  function canGoNext() {
    return new Date(viewYear, viewMonth + 1, 1) <= limit;
  }

  function prevMonth() {
    if (viewMonth === 0) { setViewYear((y) => y - 1); setViewMonth(11); }
    else setViewMonth((m) => m - 1);
  }

  function nextMonth() {
    if (!canGoNext()) return;
    if (viewMonth === 11) { setViewYear((y) => y + 1); setViewMonth(0); }
    else setViewMonth((m) => m + 1);
  }

  function selectDay(day: number) {
    const d = new Date(viewYear, viewMonth, day);
    if (d > limit) return;
    onChange(
      `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`,
    );
    setOpen(false);
  }

  return (
    <div ref={triggerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded border border-border bg-background px-2 py-0.5 text-xs text-foreground hover:bg-accent transition"
      >
        <CalendarDays className="size-3 text-muted-foreground" />
        {displayStr}
        <ChevronDown className="size-3 text-muted-foreground" />
      </button>

      {open && createPortal(
        <div ref={popupRef} style={popupStyle} className="w-64 rounded-xl border border-border bg-card p-3 shadow-xl">
          {/* Month navigation */}
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={prevMonth}
              className="rounded p-1 hover:bg-accent text-muted-foreground hover:text-foreground transition"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-xs font-semibold capitalize">
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={nextMonth}
              disabled={!canGoNext()}
              className="rounded p-1 hover:bg-accent text-muted-foreground hover:text-foreground transition disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          {/* Weekday headers */}
          <div className="grid grid-cols-7 mb-1">
            {weekdayLabels.map((label, i) => (
              <div
                key={i}
                className="text-center text-[10px] font-medium text-muted-foreground py-1"
              >
                {label}
              </div>
            ))}
          </div>

          {/* Day grid */}
          <div className="grid grid-cols-7 gap-y-0.5">
            {Array.from({ length: firstOffset }, (_, i) => (
              <div key={`pad-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const day = i + 1;
              const thisDate = new Date(viewYear, viewMonth, day);
              const isSel =
                viewYear === selYear && viewMonth === selMonth && day === selDay;
              const isToday =
                thisDate.getFullYear() === todayMidnight.getFullYear() &&
                thisDate.getMonth() === todayMidnight.getMonth() &&
                thisDate.getDate() === todayMidnight.getDate();
              const isDisabled = thisDate > limit;
              return (
                <button
                  key={day}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => selectDay(day)}
                  className={[
                    'relative flex items-center justify-center rounded-md text-xs py-1.5 transition select-none',
                    isDisabled
                      ? 'opacity-25 cursor-not-allowed'
                      : 'cursor-pointer hover:bg-accent',
                    isSel
                      ? 'bg-primary text-primary-foreground hover:bg-primary font-semibold'
                      : isToday
                        ? 'text-primary font-semibold'
                        : '',
                  ].join(' ')}
                >
                  {day}
                  {isToday && !isSel && (
                    <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 size-1 rounded-full bg-primary" />
                  )}
                </button>
              );
            })}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────

export function CameraModal({ cameraId, cameraName, isTablet, tabletPaired, tabletStatus, tabletPairingData, initialTimestamp, canManage = false, onClose }: CameraModalProps) {
  const t = useTranslations('cameras');
  const tc = useTranslations('common');
  const tRef = useRef(t);
  tRef.current = t;
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  // Watchdog WebRTC→HLS: si no hay frames reales, cae a HLS.
  const webrtcWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Watchdog HLS→error: si HLS no renderiza frames, muestra error.
  const hlsWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Reintentos automáticos del directo HLS antes de mostrar el error. Se
  // reinician en cuanto hay imagen real (ver watcher de frames).
  const hlsRetriesRef = useRef(0);
  const hlsRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startHlsRef = useRef<() => void>(() => undefined);
  const containerRef = useRef<HTMLDivElement>(null);

  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(true); // inicia muted para autoplay fiable
  const [streamError, setStreamError] = useState<string | null>(null);
  const [streamReady, setStreamReady] = useState(false);
  const [isLive, setIsLive] = useState(true);
  const [hasAudioTrack, setHasAudioTrack] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(0);

  // ── Seguimiento del directo para el registro de cámaras ──────────────────
  // Lo que antes se veía en la propia ventana (insignia "HLS", "Sin audio",
  // diagnóstico…) ahora va al registro: cuánto tardó la imagen, por qué vía,
  // si el usuario se cansó de esperar o si el directo se congeló.
  /** performance.now() al empezar a conectar el directo; null si no hay intento en curso. */
  const liveStartRef = useRef<number | null>(null);
  /** Ya hubo imagen real en este intento (vídeo avanzando, no solo metadatos). */
  const framesSeenRef = useRef(false);
  /** Vía del intento en curso (webrtc/hls), para el registro. */
  const liveModeRef = useRef<'webrtc' | 'hls' | null>(null);
  const hasAudioRef = useRef(false);
  useEffect(() => {
    hasAudioRef.current = hasAudioTrack;
  }, [hasAudioTrack]);
  /**
   * Fotogramas que el <video> ha presentado de verdad (requestVideoFrameCallback
   * o, si no existe, el contador de fotogramas decodificados). Es lo único que
   * distingue un directo de una imagen congelada: con el HLS de go2rtc el vídeo
   * tenía tamaño, no estaba en pausa y `currentTime` avanzaba sin pintar nada.
   */
  const presentedFramesRef = useRef(0);
  /** Valor del contador al empezar el intento en curso: listo = 2 fotogramas nuevos desde aquí. */
  const attemptFramesBaseRef = useRef(0);
  /** performance.now() del último fotograma nuevo (vigilante de congelación). */
  const lastFrameAtRef = useRef(0);
  /** El usuario pausó el directo con un toque: no es una congelación. */
  const userPausedRef = useRef(false);
  /** Congelaciones en esta vista del directo; a la tercera (HLS) se muestra el error. */
  const freezeCountRef = useRef(0);
  const isLiveRef = useRef(true);
  useEffect(() => {
    isLiveRef.current = isLive;
  }, [isLive]);

  // Snapshot de fondo: se carga al abrir el modal y se usa como fondo
  // mientras conecta o si hay error (en lugar de negro puro).
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);

  // Barra de tiempo: minutos del día (0-1439)
  const [segments, setSegments] = useState<RecordingSegment[]>([]);
  const [events, setEvents] = useState<RecordingEvent[]>([]);
  const [motionEvents, setMotionEvents] = useState<MotionEventEntry[]>([]);
  const [motionActive, setMotionActive] = useState(false);
  const [soundActive, setSoundActive] = useState(false);
  /** Grabaciones de IP Webcam (modet), usadas para botones de play en la lista de detecciones */
  const [ipWebcamSegs, setIpWebcamSegs] = useState<(RecordingSegment & { mtimeMs: number })[]>([]);
  const [selectedDate, setSelectedDate] = useState(() => {
    if (initialTimestamp) {
      try {
        return new Date(initialTimestamp).toISOString().slice(0, 10).replace(/-/g, '');
      } catch { /* fallback */ }
    }
    return todayStr();
  });
  const autoPlayedRef = useRef(false);
  /** Avisos pendientes de la grabación en curso; se descartan al cambiar o cerrar. */
  const segmentListenersRef = useRef<AbortController | null>(null);
  const [playingSegment, setPlayingSegment] = useState<RecordingSegment | null>(null);
  const [playingIndex, setPlayingIndex] = useState(-1);

  // ── Controles de reproducción (pausa + scrub minuto/segundo) ───────────────
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [playbackTime, setPlaybackTime] = useState(0);
  const [playbackDuration, setPlaybackDuration] = useState(0);

  // ── Borrado de SD ─────────────────────────────────────────────────────────
  const [clearingSD, setClearingSD] = useState(false);
  const [clearSDResult, setClearSDResult] = useState<'success' | 'error' | null>(null);

  const [loadingRecordings, setLoadingRecordings] = useState(false);
  /** Por qué no hay listado: antes un fallo se mostraba como "sin grabaciones". */
  const [recordingsError, setRecordingsError] = useState<'unreachable' | 'failed' | null>(null);
  const [recordingsPartial, setRecordingsPartial] = useState(false);
  const [recordingsReload, setRecordingsReload] = useState(0);

  // ── Borrado individual de motion events ───────────────────────────────────
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);

  // ── Clips de la SD + detecciones, cruzados (lista y colores de la barra) ──
  const eventItems = useMemo(() => buildEventItems(events, motionEvents), [events, motionEvents]);
  const clipTags = useMemo(() => {
    const map = new Map<number, DetectionType[]>();
    for (const it of eventItems) if (it.kind === 'clip') map.set(it.event.firstIndex, it.tags);
    return map;
  }, [eventItems]);

  // ── Estado para formulario RTSP inline ────────────────────────────────────
  const [errorType, setErrorType] = useState<'no_rtsp' | 'no_go2rtc' | 'no_stream_active' | 'other' | null>(null);
  const [showRtspForm, setShowRtspForm] = useState(false);
  const [rtspInput, setRtspInput] = useState('');
  const [savingRtsp, setSavingRtsp] = useState(false);
  const [rtspSaved, setRtspSaved] = useState(false);

  // ── Estado para tablet agent ──────────────────────────────────────────────
  const [tabletActivating, setTabletActivating] = useState(false);
  const [pairingCopied, setPairingCopied] = useState(false);

  // ── Pantalla completa ─────────────────────────────────────────────────────
  // nativeFullscreen: Fullscreen API (Android/desktop) + orientation.lock.
  // pseudoFullscreen: fallback iOS Safari (no soporta requestFullscreen en
  // divs) — overlay fijo; si el dispositivo está en vertical se rota el
  // contenido 90° vía CSS (cssRotate) para simular el modo apaisado.
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [cssRotate, setCssRotate] = useState(false);
  const isFullscreen = nativeFullscreen || pseudoFullscreen;

  // Ref ESTABLE para el <video>: React solo la invoca al montar/desmontar el
  // elemento. La versión anterior era una arrow inline (identidad nueva en cada
  // render), así que React la re-ejecutaba en CADA render y su `el.muted = true`
  // volvía a silenciar el vídeo justo después de que el usuario activara el
  // sonido (cualquier setState —p.ej. el reloj de reproducción— re-muteaba).
  const attachVideoRef = useCallback((el: HTMLVideoElement | null) => {
    (videoRef as React.MutableRefObject<HTMLVideoElement | null>).current = el;
    if (!el) return;
    el.muted = true; // arrancar muted para permitir autoplay (solo al montar)
    // Cerrar la ventana tiene que callar el vídeo. Se hace aquí porque al
    // desmontar React suelta la referencia antes de las limpiezas de los
    // efectos, y un <video> fuera de la página puede seguir sonando (iPhone).
    return () => {
      segmentListenersRef.current?.abort();
      el.pause();
      el.srcObject = null;
      el.removeAttribute('src');
      el.load();
      (videoRef as React.MutableRefObject<HTMLVideoElement | null>).current = null;
    };
  }, []);

  const sendTabletCommand = useCallback(async (action: 'start' | 'stop') => {
    setTabletActivating(true);
    try {
      await fetch(`/api/cameras/${cameraId}/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
    } finally {
      setTabletActivating(false);
    }
  }, [cameraId]);

  // ── Teardown WebRTC, HLS y MJPEG ────────────────────────────────────────
  const closePC = useCallback(() => {
    if (webrtcWatchdogRef.current) {
      clearTimeout(webrtcWatchdogRef.current);
      webrtcWatchdogRef.current = null;
    }
    if (hlsWatchdogRef.current) {
      clearTimeout(hlsWatchdogRef.current);
      hlsWatchdogRef.current = null;
    }
    if (hlsRetryTimerRef.current) {
      clearTimeout(hlsRetryTimerRef.current);
      hlsRetryTimerRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.srcObject = null;
      video.removeAttribute('src');
    }
    // Stop any active MJPEG stream (tablet live view)
    if (isTablet) {
      const img = imgRef.current;
      if (img) img.src = '';
    }
  }, [isTablet]);

  /**
   * Avisa al servidor de que esta ventana ya no necesita el buffer HLS de la
   * cámara (se cerró, se abrió una grabación o WebRTC ya da imagen): lo para a
   * los ~4 s si nadie más lo lee, en vez de esperar 20 s sin peticiones. Con
   * sendBeacon el aviso sale aunque la página se esté cerrando.
   */
  const closeHlsBuffer = useCallback(() => {
    if (isTablet) return;
    const url = `/api/cameras/${cameraId}/stream?close=1`;
    try {
      if (navigator.sendBeacon?.(url)) return;
    } catch {
      // sendBeacon puede lanzar con cuotas agotadas: se usa fetch.
    }
    fetch(url, { method: 'POST', keepalive: true }).catch(() => undefined);
  }, [cameraId, isTablet]);

  /**
   * Registra que se dejó de esperar el directo sin ver imagen (se cerró la
   * ventana o se abrió una grabación). Es justo el caso del "se queda en el
   * 95 %": no hay error que mostrar, solo una espera que nunca acaba, y sin
   * esto no quedaba rastro. Por debajo de 3 s no cuenta (abrir y cerrar).
   */
  const reportLiveAbandon = useCallback((why: string) => {
    const start = liveStartRef.current;
    liveStartRef.current = null;
    if (start === null || framesSeenRef.current) return;
    const ms = Math.round(performance.now() - start);
    if (ms < 3000) return;
    const video = videoRef.current;
    reportCameraIssue(cameraId, {
      level: 'warn',
      stage: 'player',
      message: `${why} sin imagen tras ${(ms / 1000).toFixed(1)} s (vía ${liveModeRef.current ?? '?'}, reintentos HLS ${hlsRetriesRef.current})`,
      detail: { ms, mode: liveModeRef.current, ...(video && videoSnapshot(video)) },
    });
  }, [cameraId]);

  // ── Fallback HLS cuando WebRTC no puede establecerse ─────────────────────
  // /api/cameras/[id]/stream sirve el directo desde el buffer de la app (lee el
  // HLS de go2rtc en la red interna y lo reagrupa en segmentos de ~1 s), así que
  // funciona desde cualquier red (LAN o exterior vía Cloudflare).
  const startHlsStream = useCallback(() => {
    if (hlsRef.current) return; // Ya hay una instancia HLS activa
    const video = videoRef.current;
    if (!video) return;
    // Intento nuevo: la imagen cuenta desde aquí (2 fotogramas nuevos).
    framesSeenRef.current = false;
    attemptFramesBaseRef.current = presentedFramesRef.current;
    setStreamReady(false);
    setStreamError(null);
    setErrorType(null);
    liveModeRef.current = 'hls';

    const hlsUrl = `/api/cameras/${cameraId}/stream`;

    // streamReady NO se marca aquí: lo hace el contador de fotogramas
    // presentados. Así el spinner permanece hasta que hay imagen de verdad.
    // `httpStatus` (si se conoce) concreta el motivo del fallo en el mensaje —
    // clave para diagnosticar fallos desde redes externas.
    //
    // Los fallos suelen ser pasajeros: el 404 típico es el buffer de la cámara
    // ya parado (20 s sin peticiones: pestaña en segundo plano, móvil que
    // cambia de antena). Un master nuevo lo arranca otra vez, así que antes de
    // mostrar el error se reintenta desde cero.
    const MAX_RETRIES = 3;
    let failed = false;
    const fail = (httpStatus?: number, reason?: string, opts?: { noRetry?: boolean }) => {
      if (failed) return;
      failed = true;
      if (hlsWatchdogRef.current) {
        clearTimeout(hlsWatchdogRef.current);
        hlsWatchdogRef.current = null;
      }
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      const attempt = hlsRetriesRef.current + 1;
      const willRetry = !opts?.noRetry && attempt <= MAX_RETRIES;
      const start = liveStartRef.current;
      reportCameraIssue(cameraId, {
        level: willRetry ? 'warn' : 'error',
        stage: 'hls',
        httpStatus,
        message: `${reason ?? 'Fallo del reproductor HLS'}${willRetry ? ` — reintento ${attempt}/${MAX_RETRIES}` : ' — se muestra error al usuario'}`,
        detail: {
          hadFrames: framesSeenRef.current,
          ...(start !== null && { sinceOpenMs: Math.round(performance.now() - start) }),
          ...videoSnapshot(video),
        },
      });
      setStreamReady(false);
      if (willRetry) {
        hlsRetriesRef.current = attempt;
        hlsRetryTimerRef.current = setTimeout(() => {
          hlsRetryTimerRef.current = null;
          video.removeAttribute('src');
          startHlsRef.current();
        }, 1500 * attempt);
        return;
      }
      // El fallo ya queda registrado: cerrar la ventana después no es un
      // "abandono" que haya que apuntar otra vez.
      liveStartRef.current = null;
      setErrorType('other');
      setStreamError(
        httpStatus
          ? tRef.current('httpError', { status: httpStatus })
          : tRef.current('connectionError'),
      );
    };

    // Watchdog: si en 25 s no hay imagen EN MARCHA (fotogramas nuevos), reintentar
    // (y al final mostrar el error) en vez de dejar el spinner clavado en el 95 %.
    // Un primer fotograma que no avanza no cuenta como imagen.
    if (hlsWatchdogRef.current) clearTimeout(hlsWatchdogRef.current);
    hlsWatchdogRef.current = setTimeout(() => {
      if (!framesSeenRef.current) fail(undefined, 'Sin imagen tras 25 s de HLS');
    }, 25_000);

    if (Hls.isSupported()) {
      // Timeouts generosos: el master espera hasta 20 s a que el buffer tenga
      // imagen en frío (go2rtc arrancando ffmpeg) y el default de hls.js son
      // 10 s → abortaba con error fatal SIN código HTTP desde redes externas.
      //
      // Latencia: el buffer publica segmentos de ~1 s que empiezan en keyframe,
      // así que basta con ir 2 s por detrás del último (`liveSyncDuration`) y
      // acelerar un poco (hasta 1,25×, sin cambiar el tono del audio) cuando se
      // queda más atrás: al entrar con el buffer ya caliente o tras un tirón.
      // hls.js 1.6.16 solo ajusta la velocidad con `lowLatencyMode`; sin
      // etiquetas LL-HLS (EXT-X-PART…) en la playlist no cambia nada más.
      // `backBufferLength` evita que el móvil guarde toda la sesión en memoria.
      //
      // Ojo con añadir opciones de latencia: hls.js valida la combinación al
      // construir y LANZA si no le cuadra (`liveMaxLatencyDuration*` o
      // `liveSyncDurationCount` mezclados con `liveSyncDuration`). Con
      // `liveMaxLatencyDurationCount` sin `liveSyncDurationCount` (8-nov) el
      // constructor fallaba siempre, dentro de un setTimeout que nadie
      // capturaba: el directo fuera de casa no llegó a pedir ni el playlist
      // durante un mes. Por eso la construcción va en este try/catch.
      const LIVE_SYNC_S = 2;
      let hls: Hls;
      try {
        hls = new Hls({
          lowLatencyMode: true,
          liveSyncDuration: LIVE_SYNC_S,
          maxLiveSyncPlaybackRate: 1.25,
          backBufferLength: 10,
          manifestLoadingTimeOut: 30_000,
          manifestLoadingMaxRetry: 2,
          levelLoadingTimeOut: 20_000,
          fragLoadingTimeOut: 30_000,
        });
        hlsRef.current = hls;
        hls.loadSource(hlsUrl);
        hls.attachMedia(video);
      } catch (err) {
        // Un fallo al montar el reproductor no se arregla reintentando.
        fail(undefined, `No se pudo crear el reproductor HLS: ${err instanceof Error ? err.message : String(err)}`, {
          noRetry: true,
        });
        return;
      }

      // Sin colchón: antes se pausaba el vídeo en cada `waiting` hasta tener
      // unos segundos en buffer, pero eso dejaba la reproducción fuera de los
      // rangos cargados y bloqueaba la recuperación de tirones de hls.js (solo
      // actúa con el vídeo en marcha). Ahora hls.js mantiene la distancia al
      // directo él solo; aquí solo se apuntan los tirones largos.
      let stallStartedAt: number | null = null;
      let lastStallAt = Number.NEGATIVE_INFINITY;
      const onWaiting = () => {
        if (hlsRef.current !== hls || !framesSeenRef.current) return;
        stallStartedAt ??= performance.now();
        lastStallAt = performance.now();
      };
      const onPlaying = () => {
        if (stallStartedAt === null) return;
        const ms = Math.round(performance.now() - stallStartedAt);
        stallStartedAt = null;
        if (ms >= 4000) {
          reportCameraIssue(cameraId, {
            level: 'warn',
            stage: 'player',
            message: `Directo HLS congelado ${(ms / 1000).toFixed(1)} s esperando datos`,
            detail: { ms },
          });
        }
      };
      video.addEventListener('waiting', onWaiting);
      video.addEventListener('playing', onPlaying);
      // hls.js suma 1 s a la distancia objetivo por cada tirón (hasta 2 s más) y
      // no la baja nunca; la espera antes del primer fotograma ya cuenta como
      // uno. Con imagen y 30 s sin tirones se vuelve a los 2 s (reasignar la
      // distancia pone su contador a cero).
      const relax = setInterval(() => {
        if (hlsRef.current !== hls || !framesSeenRef.current) return;
        if (performance.now() - lastStallAt < 30_000) return;
        if ((hls.targetLatency ?? 0) > LIVE_SYNC_S + 0.01) hls.targetLatency = LIVE_SYNC_S;
      }, 2_000);
      hls.on(Hls.Events.DESTROYING, () => {
        clearInterval(relax);
        video.removeEventListener('waiting', onWaiting);
        video.removeEventListener('playing', onPlaying);
      });
      // El <video> tiene autoPlay; por si el navegador lo ignorase, se arranca a
      // mano con el primer fragmento (iOS puede negar play() con sonido: mejor
      // seguir sin audio que quedarse parado).
      hls.once(Hls.Events.FRAG_BUFFERED, () => {
        if (!video.paused) return;
        video.play().catch(() => {
          video.muted = true;
          setMuted(true);
          video.play().catch(() => undefined);
        });
      });

      // El HLS lleva el AAC de la cámara, pero hasAudioTrack solo lo marcaba el
      // ontrack de WebRTC: en HLS la UI decía "sin audio" y no ofrecía
      // activarlo aunque el sonido llegaba. El buffer sirve audio y vídeo en
      // los mismos segmentos, así que hls.js lo anuncia como una sola pista
      // `audiovideo` y hay que mirar su códec.
      hls.on(Hls.Events.BUFFER_CODECS, (_ev: unknown, data: { audio?: unknown; audiovideo?: { codec?: string } }) => {
        if (data.audio || /mp4a|opus/i.test(data.audiovideo?.codec ?? '')) setHasAudioTrack(true);
      });
      let mediaRecoveries = 0;
      hls.on(Hls.Events.ERROR, (_ev: unknown, data: { fatal: boolean; type?: string; details?: string; response?: { code?: number } }) => {
        if (!data.fatal) return;
        // Error de decodificación: hls.js sabe recuperarse sin sesión nueva.
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
          mediaRecoveries++;
          reportCameraIssue(cameraId, {
            level: 'warn',
            stage: 'player',
            message: `Error de decodificación (${data.details ?? '?'}) — recuperando`,
          });
          hls.recoverMediaError();
          return;
        }
        // code 0 = la petición no llegó a responder (red caída, CORS, 524
        // cortado por el túnel antes de cabeceras…).
        const code = data.response?.code || undefined;
        fail(code, `hls.js ${data.type ?? ''}/${data.details ?? ''}`);
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      // Safari: HLS nativo
      video.src = hlsUrl;
      video.addEventListener('loadedmetadata', () => {
        const tracks = (video as HTMLVideoElement & { audioTracks?: { length: number } }).audioTracks;
        if (!tracks || tracks.length > 0) setHasAudioTrack(true);
        video.play().catch(() => undefined);
      }, { once: true });
      video.addEventListener('error', () => {
        const err = video.error;
        fail(undefined, `Safari HLS nativo: código ${err?.code ?? '?'} ${err?.message ?? ''}`.trim());
      }, { once: true });
    } else {
      setErrorType('no_go2rtc');
      setStreamError(tRef.current('noGo2rtc'));
    }
  }, [cameraId]);
  startHlsRef.current = startHlsStream;

  // ── Inicializar stream en directo (MJPEG para tablets, WebRTC para el resto) ──
  const initLiveStream = useCallback(async () => {
    closePC();
    hlsRetriesRef.current = 0;
    setStreamError(null);
    setErrorType(null);
    setStreamReady(false);

    // Tablet cameras: use MJPEG stream directly — no WebRTC/go2rtc needed.
    if (isTablet) {
      const img = imgRef.current;
      if (img) {
        img.src = `/api/cameras/${cameraId}/live-stream?t=${Date.now()}`;
      }
      return;
    }

    const video = videoRef.current;
    if (!video) return;

    liveStartRef.current = performance.now();
    framesSeenRef.current = false;
    attemptFramesBaseRef.current = presentedFramesRef.current;
    lastFrameAtRef.current = performance.now();
    userPausedRef.current = false;
    freezeCountRef.current = 0;
    liveModeRef.current = 'webrtc';

    // Fuera de casa WebRTC no conecta nunca: si ya falló hace poco en esta
    // sesión, ir directo a HLS en lugar de esperar otra vez a que falle.
    if (webrtcRecentlyFailed()) {
      startHlsStream();
      return;
    }

    // Mientras se prueba WebRTC, el servidor ya va arrancando el buffer HLS: si
    // WebRTC falla (fuera de casa), el directo HLS está listo al momento. Si
    // WebRTC da imagen, el aviso de cierre lo para (ver closeHlsBuffer).
    fetch(`/api/cameras/${cameraId}/stream?warm=1`, { cache: 'no-store' }).catch(() => undefined);

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pcRef.current = pc;

    // Watchdog: WebRTC negocia el SDP correctamente vía HTTPS aunque ICE no
    // conecte (p.ej. fuera de la LAN, donde 192.168.x:8555 es inalcanzable).
    // En ese caso `ontrack` se dispara pero NUNCA llega vídeo → pantalla negra.
    // Por eso NO usamos la llegada del track como señal de éxito: a los 8 s
    // comprobamos si hay fotogramas nuevos y, si no, caemos a HLS.
    if (webrtcWatchdogRef.current) clearTimeout(webrtcWatchdogRef.current);
    webrtcWatchdogRef.current = setTimeout(() => {
      if (pcRef.current !== pc) return;
      if (framesSeenRef.current) return; // WebRTC sí está pintando vídeo
      // Esperado fuera de la LAN (el ICE sólo anuncia la IP privada): info.
      reportCameraIssue(cameraId, {
        level: 'info',
        stage: 'webrtc',
        message: `WebRTC sin imagen en 8 s (ICE ${pc.iceConnectionState}) → se pasa a HLS`,
      });
      // Solo cuenta como "esta red no llega por WebRTC" si ICE llegó a probar
      // y no conectó. Con ICE en "new" el servidor aún no había respondido
      // (go2rtc lento), y con ICE conectado sin imagen falla la cámara, no la red.
      const ice = pc.iceConnectionState;
      if (ice === 'checking' || ice === 'failed' || ice === 'disconnected') rememberWebrtcResult(true);
      closePC();
      startHlsStream();
    }, 8_000);

    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });

    // Función auxiliar para (re)intentar play cuando llega un track de vídeo.
    // Con ffmpeg:#audio=opus, go2rtc suele enviar primero el track de audio
    // Opus (está listo antes). Cuando video.srcObject se asigna solo con audio,
    // Chrome puede pausar el elemento. Al llegar el track de vídeo debemos
    // volver a llamar a play() para que el navegador renderice ambos.
    const tryPlay = () => {
      video.play().catch(() => undefined);
    };

    pc.ontrack = (event) => {
      if (event.track.kind === 'audio') {
        setHasAudioTrack(true);
      }

      // NOTA: la llegada del track NO marca streamReady ni cancela el watchdog.
      // `ontrack` se dispara en la negociación SDP, antes de que ICE conecte y
      // de que llegue vídeo. streamReady lo marca el watcher de frames reales.
      const stream = event.streams[0];
      if (stream) {
        if (video.srcObject !== stream) {
          video.srcObject = stream;
        }
        tryPlay();
      } else if (!(video.srcObject instanceof MediaStream)) {
        video.srcObject = new MediaStream([event.track]);
        tryPlay();
      } else {
        (video.srcObject as MediaStream).addTrack(event.track);
        tryPlay();
      }
    };

    // connectionstatechange: re-play si se recupera; fallback HLS si ICE falla
    // (fallo ICE ocurre p.ej. cuando el browser está fuera de la LAN y no puede
    // alcanzar 192.168.1.x:8555 directamente).
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected' && video.paused) {
        tryPlay();
      }
      if (pc.connectionState === 'failed') {
        if (pcRef.current !== pc) return;
        const hadFrames = framesSeenRef.current;
        reportCameraIssue(cameraId, {
          level: hadFrames ? 'warn' : 'info',
          stage: 'webrtc',
          message: hadFrames
            ? 'Conexión WebRTC perdida en pleno directo → se pasa a HLS'
            : 'ICE de WebRTC falló → se pasa a HLS',
        });
        if (!hadFrames) rememberWebrtcResult(true);
        closePC();
        startHlsStream();
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Esperar a que ICE gathering termine (máx. 1,5 s: en la LAN el candidato
      // útil, el de host, sale al momento)
      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === 'complete') { resolve(); return; }
        const check = () => {
          if (pc.iceGatheringState === 'complete') {
            pc.removeEventListener('icegatheringstatechange', check);
            resolve();
          }
        };
        pc.addEventListener('icegatheringstatechange', check);
        setTimeout(resolve, 1500);
      });

      // Guardia: abortar si este PC ya no es el activo (React Strict Mode
      // desmonta y remonta efectos en desarrollo, lo que cierra el PC antes
      // de que la cadena async termine).
      if (pcRef.current !== pc) return;

      const res = await fetch(`/api/cameras/${cameraId}/webrtc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp' },
        body: pc.localDescription!.sdp,
      });

      // Guardia: verificar de nuevo tras la petición de red
      if (pcRef.current !== pc) return;

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        closePC();
        if (text === 'NO_RTSP_URL' || res.status === 422) {
          liveStartRef.current = null;
          setErrorType('no_rtsp');
          setStreamError(tRef.current('noRtsp'));
        } else if (text === 'NO_STREAM_ACTIVE' || res.status === 409) {
          liveStartRef.current = null;
          setErrorType('no_stream_active');
          setStreamError(tRef.current('noStreamActive'));
        } else {
          // go2rtc no disponible o error transitorio → intentar HLS automáticamente
          reportCameraIssue(cameraId, {
            level: 'warn',
            stage: 'webrtc',
            httpStatus: res.status,
            message: `Señalización WebRTC falló (${text.slice(0, 120) || 'sin cuerpo'}) → se pasa a HLS`,
          });
          startHlsStream();
        }
        return;
      }

      const answerSdp = await res.text();
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });

      // Fuera de la LAN el único candidato de go2rtc es la IP privada: ICE se
      // queda en "checking" para siempre. En la LAN conecta en <1 s tras la
      // respuesta, así que si a los 3 s no hay ICE, no esperar al watchdog
      // con la pantalla en negro.
      setTimeout(() => {
        if (pcRef.current !== pc) return;
        const ice = pc.iceConnectionState;
        if (ice === 'connected' || ice === 'completed' || framesSeenRef.current) return;
        reportCameraIssue(cameraId, {
          level: 'info',
          stage: 'webrtc',
          message: `ICE sin conectar 3 s después de la respuesta (ICE ${ice}) → se pasa a HLS`,
        });
        rememberWebrtcResult(true);
        closePC();
        startHlsStream();
      }, 3_000);
    } catch (err) {
      if (pcRef.current !== pc) return;
      reportCameraIssue(cameraId, {
        level: 'warn',
        stage: 'webrtc',
        message: `Error en la negociación WebRTC: ${err instanceof Error ? err.message : String(err)} → se pasa a HLS`,
      });
      closePC();
      startHlsStream();
    }
  }, [cameraId, closePC, isTablet, startHlsStream]);

  // ── Guardar URL RTSP y reintentar ─────────────────────────────────────────
  const saveRtspAndRetry = useCallback(async () => {
    if (!rtspInput) return;
    setSavingRtsp(true);
    const result = await updateCameraRtsp(cameraId, rtspInput);
    setSavingRtsp(false);
    if (result.error) {
      setStreamError(result.error);
      return;
    }
    setRtspSaved(true);
    setShowRtspForm(false);
    setTimeout(() => {
      setRtspSaved(false);
      initLiveStream();
    }, 800);
  }, [cameraId, rtspInput, initLiveStream]);

  // ── Reproducir segmento grabado ────────────────────────────────────────────
  const playSegment = useCallback(
    (seg: RecordingSegment, index?: number) => {
      const video = videoRef.current;
      if (!video) return;

      reportLiveAbandon('Se abrió una grabación');
      closePC();
      closeHlsBuffer();
      setIsLive(false);
      // La grabación anterior se para antes de cargar la nueva, y sus avisos
      // pendientes (canplay, cálculo de duración) no deben actuar sobre esta.
      segmentListenersRef.current?.abort();
      const listeners = new AbortController();
      segmentListenersRef.current = listeners;
      const { signal } = listeners;
      video.pause();
      setPlayingSegment(seg);
      setPlayingIndex(index ?? segments.indexOf(seg));
      setStreamError(null);
      setErrorType(null);
      setStreamReady(false);

      // Sembrar la duración con el valor que ya conoce el servidor (calculado a
      // partir de startTs/endTs de la APK). Los MP4 de MediaRecorder reportan
      // video.duration === Infinity hasta que se fuerza el cálculo, así que sin
      // esto la barra de reproducción se queda clavada en 0 y no se puede ni
      // arrastrar ni saltar. Ver onDur más abajo, que ya no la pisa con 0.
      setPlaybackTime(0);
      setPlaybackDuration(seg.durationSec > 0 ? seg.durationSec : 0);

      video.srcObject = null;
      video.src = seg.proxyUrl;
      video.load();
      // Forzar el cálculo de la duración real cuando el MP4 la reporta como
      // Infinity (típico de grabaciones de Android): saltar más allá del final
      // hace que el navegador indexe el fichero y exponga duración + seekable.
      // Auto-reparable: si la fuente no soporta Range el salto se quedaría
      // colgado, así que un timeout vuelve a 0 para no romper la reproducción.
      video.addEventListener('loadedmetadata', function onMeta() {
        if (Number.isFinite(video.duration)) return;
        let done = false;
        const reset = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('durationchange', onSeeked);
          video.currentTime = 0;
        };
        const onSeeked = () => { if (Number.isFinite(video.duration)) reset(); };
        const timer = setTimeout(reset, 3000);
        signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
        video.addEventListener('seeked', onSeeked, { signal });
        video.addEventListener('durationchange', onSeeked, { signal });
        try {
          video.currentTime = 1e7;
        } catch {
          reset();
        }
      }, { once: true, signal });
      video.addEventListener('canplay', () => {
        setStreamReady(true);
        video.play().catch(() => undefined);
      }, { once: true, signal });
      video.addEventListener('error', () =>
        setStreamError(tRef.current('loadFragmentError')),
        { once: true, signal },
      );
    },
    [closePC, closeHlsBuffer, segments, reportLiveAbandon],
  );

  // ── Reproducción continua: avanzar al siguiente segmento ──────────────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video || isLive) return;

    const handleEnded = () => {
      const nextIdx = playingIndex + 1;
      const next = segments[nextIdx];
      if (next) {
        playSegment(next, nextIdx);
      }
    };

    video.addEventListener('ended', handleEnded);
    return () => video.removeEventListener('ended', handleEnded);
  }, [isLive, playingIndex, segments, playSegment]);

  const backToLive = useCallback(() => {
    segmentListenersRef.current?.abort();
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load(); // reset to empty state (fires 'emptied', not 'error')
    }
    setIsLive(true);
    setPlayingSegment(null);
    initLiveStream();
  }, [initLiveStream]);

  // ── Sincronizar la barra de reproducción con el elemento <video> ──────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onTime = () => setPlaybackTime(video.currentTime);
    // Solo actualizar con la duración del navegador cuando es válida; si es
    // Infinity/NaN conservamos la duración sembrada desde el servidor.
    const onDur = () => {
      const d = video.duration;
      if (Number.isFinite(d) && d > 0) setPlaybackDuration(d);
    };
    const onPlay = () => setPlaybackPaused(false);
    const onPause = () => setPlaybackPaused(true);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('durationchange', onDur);
    video.addEventListener('loadedmetadata', onDur);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    return () => {
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('durationchange', onDur);
      video.removeEventListener('loadedmetadata', onDur);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
    };
  }, []);

  // ── Play/pausa y salto a minuto/segundo concretos en la grabación ─────────
  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      userPausedRef.current = false;
      // Al reanudar, el vigilante de congelación cuenta desde ahora.
      lastFrameAtRef.current = performance.now();
      video.play().catch(() => undefined);
    } else {
      userPausedRef.current = true;
      video.pause();
    }
  }, []);

  const seekTo = useCallback((time: number) => {
    const video = videoRef.current;
    if (!video) return;
    // Preferir la duración real del navegador; si es Infinity/NaN, usar la
    // duración conocida del servidor (playbackDuration sembrada) para acotar.
    const max = Number.isFinite(video.duration)
      ? video.duration
      : (playbackDuration > 0 ? playbackDuration : time);
    const clamped = Math.max(0, Math.min(time, max));
    video.currentTime = clamped;
    setPlaybackTime(clamped);
  }, [playbackDuration]);

  // ── Descargar grabación al dispositivo ────────────────────────────────────
  // El proxyUrl es del mismo origen; pasamos dl=1 para que la API responda con
  // Content-Disposition: attachment (necesario en móvil, donde el atributo
  // `download` del <a> se suele ignorar) y un nombre legible.
  const downloadSegment = useCallback((seg: RecordingSegment) => {
    const d = new Date(seg.startIso);
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    const safeName = cameraName.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40);
    const filename = `${safeName || 'camara'}_${stamp}.mp4`;
    const sep = seg.proxyUrl.includes('?') ? '&' : '?';
    const url = `${seg.proxyUrl}${sep}dl=1&name=${encodeURIComponent(filename)}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [cameraName]);

  // ── Borrar memoria SD ─────────────────────────────────────────────────────
  const clearSD = useCallback(async () => {
    if (!confirm(tRef.current('clearSdConfirm'))) return;
    setClearingSD(true);
    setClearSDResult(null);
    try {
      const res = await fetch(`/api/cameras/${cameraId}/recordings/clear`, { method: 'DELETE' });
      if (res.ok) {
        setClearSDResult('success');
        setSegments([]);
        setEvents([]);
        setMotionEvents([]);
        setMotionActive(false);
        setSoundActive(false);
        setIpWebcamSegs([]);
      } else {
        setClearSDResult('error');
      }
    } catch {
      setClearSDResult('error');
    }
    setClearingSD(false);
    setTimeout(() => setClearSDResult(null), 4000);
  }, [cameraId]);

  // ── Borrar evento individual de BD ────────────────────────────────────────
  const deleteMotionEvent = useCallback(async (eventId: string) => {
    setDeletingEventId(eventId);
    try {
      await fetch(`/api/cameras/${cameraId}/motion-events?eventId=${encodeURIComponent(eventId)}`, {
        method: 'DELETE',
      });
      setMotionEvents((prev) => prev.filter((e) => e.id !== eventId));
    } catch {
      // ignore
    } finally {
      setDeletingEventId(null);
    }
  }, [cameraId]);

  // ── Montar ────────────────────────────────────────────────────────────────
  useEffect(() => {
    initLiveStream();
    // Cerrar la pestaña o salir de la página no desmonta el componente.
    window.addEventListener('pagehide', closeHlsBuffer);
    return () => {
      window.removeEventListener('pagehide', closeHlsBuffer);
      reportLiveAbandon('Se cerró el directo');
      closePC();
      closeHlsBuffer();
    };
  }, [initLiveStream, closePC, closeHlsBuffer, reportLiveAbandon]);

  // ── Fotogramas presentados (fuente de verdad de streamReady) ──────────────
  // Tanto WebRTC como HLS usan el mismo <video>. El directo solo cuenta como
  // listo cuando se presentan al menos 2 fotogramas nuevos desde que empezó el
  // intento: ni el tamaño del vídeo, ni la llegada del track, ni un <video> sin
  // pausar valen (con el HLS de go2rtc todo eso se cumplía con la imagen
  // congelada). También cancela los watchdogs de fallback/error.
  useEffect(() => {
    if (isTablet) return; // tablet usa <img> con su propio onLoad
    const video = videoRef.current;
    if (!video) return;
    let stopped = false;

    const markReady = () => {
      setStreamReady(true);
      framesSeenRef.current = true;
      hlsRetriesRef.current = 0;
      if (webrtcWatchdogRef.current) {
        clearTimeout(webrtcWatchdogRef.current);
        webrtcWatchdogRef.current = null;
      }
      if (hlsWatchdogRef.current) {
        clearTimeout(hlsWatchdogRef.current);
        hlsWatchdogRef.current = null;
      }
      const mode = liveModeRef.current;
      // Primera imagen de un directo: queda en el registro cuánto tardó, por qué
      // vía y, en HLS, cuánto va por detrás del tiempo real (de las horas de los
      // segmentos), para poder comparar casa / fuera sin preguntar.
      if (liveStartRef.current !== null) {
        const ms = Math.round(performance.now() - liveStartRef.current);
        const playingDate = mode === 'hls' ? hlsRef.current?.playingDate : null;
        const delayS = playingDate ? Math.round((Date.now() - playingDate.getTime()) / 100) / 10 : undefined;
        reportCameraIssue(cameraId, {
          level: 'info',
          stage: 'player',
          message: `Directo con imagen por ${mode === 'hls' ? 'HLS' : 'WebRTC'} en ${(ms / 1000).toFixed(1)} s${delayS !== undefined ? `, ${delayS.toFixed(1)} s por detrás del tiempo real` : ''}${hlsRetriesRef.current ? ` (tras ${hlsRetriesRef.current} reintentos HLS)` : ''}`,
          detail: { ms, mode, audio: hasAudioRef.current, hlsRetries: hlsRetriesRef.current, ...(delayS !== undefined && { delayS }) },
        });
        liveStartRef.current = null;
      }
      if (mode === 'webrtc') {
        rememberWebrtcResult(false);
        // WebRTC ya da imagen: el buffer HLS que se calentó por si acaso sobra.
        closeHlsBuffer();
      }
    };

    const onNewFrames = (n: number) => {
      presentedFramesRef.current += n;
      lastFrameAtRef.current = performance.now();
      if (!isLiveRef.current || framesSeenRef.current) return;
      if (presentedFramesRef.current - attemptFramesBaseRef.current >= 2) markReady();
    };

    type FrameCallbackVideo = HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    const v = video as FrameCallbackVideo;
    const hasFrameCallback = typeof v.requestVideoFrameCallback === 'function';
    let handle: number | null = null;
    const onVideoFrame = () => {
      handle = null;
      if (stopped) return;
      onNewFrames(1);
      handle = v.requestVideoFrameCallback?.(onVideoFrame) ?? null;
    };
    if (hasFrameCallback) handle = v.requestVideoFrameCallback?.(onVideoFrame) ?? null;

    // Sin requestVideoFrameCallback: fotogramas decodificados, cada 500 ms (el
    // contador vuelve a 0 al cambiar de fuente). Con él, se rearma por si un
    // cambio de fuente hubiera dejado la petición colgada.
    let lastTotal = -1;
    const poll = setInterval(() => {
      if (hasFrameCallback) {
        if (!video.paused && performance.now() - lastFrameAtRef.current > 2000) {
          if (handle !== null) v.cancelVideoFrameCallback?.(handle);
          handle = v.requestVideoFrameCallback?.(onVideoFrame) ?? null;
        }
        return;
      }
      const total = video.getVideoPlaybackQuality?.().totalVideoFrames;
      if (total === undefined) return;
      if (lastTotal >= 0 && total > lastTotal) onNewFrames(total - lastTotal);
      lastTotal = total;
    }, hasFrameCallback ? 1000 : 500);

    return () => {
      stopped = true;
      clearInterval(poll);
      if (handle !== null) v.cancelVideoFrameCallback?.(handle);
    };
  }, [isTablet, cameraId, closeHlsBuffer]);

  // ── Vigilante de congelación ──────────────────────────────────────────────
  // Un directo que ya tenía imagen y lleva 6 s sin fotogramas nuevos (sin que
  // el usuario lo haya pausado y con la página visible) está congelado: se
  // registra y se reconecta. HLS abre un reproductor nuevo (a la tercera se
  // muestra el error); WebRTC pasa a HLS.
  useEffect(() => {
    if (isTablet) return;
    const FREEZE_MS = 6_000;
    // En segundo plano no se pintan fotogramas: al volver, cuenta desde cero.
    const onVisibility = () => {
      if (document.visibilityState === 'visible') lastFrameAtRef.current = performance.now();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const timer = setInterval(() => {
      const video = videoRef.current;
      if (!video || !framesSeenRef.current || !isLiveRef.current || userPausedRef.current) return;
      if (document.visibilityState !== 'visible') return;
      const idleMs = performance.now() - lastFrameAtRef.current;
      if (idleMs < FREEZE_MS) return;

      const mode = liveModeRef.current;
      freezeCountRef.current++;
      const giveUp = mode === 'hls' && freezeCountRef.current >= 3;
      reportCameraIssue(cameraId, {
        level: 'warn',
        stage: 'player',
        message: `Directo congelado: ${(idleMs / 1000).toFixed(0)} s sin fotogramas nuevos por ${mode === 'hls' ? 'HLS' : 'WebRTC'}${giveUp ? ' — se muestra error al usuario' : ' — se reconecta'}`,
        detail: { idleMs: Math.round(idleMs), mode, freezes: freezeCountRef.current, ...videoSnapshot(video) },
      });
      closePC();
      framesSeenRef.current = false;
      setStreamReady(false);
      if (giveUp) {
        liveStartRef.current = null;
        setErrorType('other');
        setStreamError(tRef.current('connectionError'));
        return;
      }
      liveStartRef.current = performance.now();
      lastFrameAtRef.current = performance.now();
      hlsRetriesRef.current = 0;
      startHlsStream();
    }, 1000);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isTablet, cameraId, closePC, startHlsStream]);

  // ── Cargar snapshot de fondo al montar ────────────────────────────────────
  useEffect(() => {
    const img = new Image();
    const url = `/api/cameras/${cameraId}/snapshot?t=${Date.now()}`;
    img.onload = () => setSnapshotUrl(url);
    img.onerror = () => setSnapshotUrl(null);
    img.src = url;
  }, [cameraId]);

  // ── Cargar segmentos de grabación ─────────────────────────────────────────
  useEffect(() => {
    const ctrl = new AbortController();
    setSegments([]);
    setEvents([]);
    setMotionEvents([]);
    setMotionActive(false);
    setSoundActive(false);
    setIpWebcamSegs([]);
    setLoadingRecordings(true);
    setRecordingsError(null);
    setRecordingsPartial(false);

    type RecordingsResponse = {
      segments: RecordingSegment[];
      events: RecordingEvent[];
      unreachable?: boolean;
      partial?: boolean;
      failedHours?: string[];
    };

    // Un fallo pasajero (la cámara ocupada, un 524 del túnel, la red del móvil)
    // se reintenta una vez sola antes de dar el listado por perdido. Antes
    // `r.json()` sobre una respuesta de error lanzaba y la lista se quedaba
    // vacía, indistinguible de "no hay grabaciones".
    let lastKind: 'unreachable' | 'failed' = 'failed';
    const load = async (attempt: number): Promise<RecordingsResponse | null> => {
      const t0 = Date.now();
      let problem: { status?: number; message: string };
      lastKind = 'failed';
      try {
        const r = await fetch(`/api/cameras/${cameraId}/recordings?date=${selectedDate}`, {
          signal: ctrl.signal,
        });
        if (r.ok) {
          const data = (await r.json()) as RecordingsResponse;
          if (!data.unreachable) return data;
          lastKind = 'unreachable';
          problem = { message: 'El servidor no pudo contactar con la cámara' };
        } else {
          problem = {
            status: r.status,
            message: r.status === 524
              ? 'Cloudflare cortó la petición por tiempo (524)'
              : `Respuesta HTTP ${r.status}`,
          };
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        problem = { message: `Error de red: ${(err as Error).message}` };
      }
      const retry = attempt === 0;
      reportCameraIssue(cameraId, {
        level: retry ? 'warn' : 'error',
        stage: 'recordings',
        httpStatus: problem.status,
        message: `Listado de grabaciones: ${problem.message}${retry ? ' — reintentando' : ''}`,
        detail: { date: selectedDate, elapsedMs: Date.now() - t0 },
      });
      if (!retry) return null;
      await new Promise((res) => setTimeout(res, 2500));
      if (ctrl.signal.aborted) throw new DOMException('aborted', 'AbortError');
      return load(1);
    };

    load(0)
      .then((result) => {
        // Sin listado de la SD, las detecciones guardadas en BD siguen
        // cargándose abajo: no dependen de la cámara.
        if (!result) setRecordingsError(lastKind);
        const data: RecordingsResponse = result ?? { segments: [], events: [] };
        const segs = data.segments ?? [];
        const evts = data.events ?? [];
        setSegments(segs);
        setEvents(evts);
        setRecordingsPartial(!!data.partial);
        setLoadingRecordings(false);
        if (isTablet) {
          // Tablet: cargar eventos BD + grabaciones IP Webcam solo si no hay grabaciones SD
          if (segs.length === 0) {
            Promise.all([
              fetch(`/api/cameras/${cameraId}/motion-events?date=${selectedDate}`, { signal: ctrl.signal })
                .then((r) => r.ok ? r.json() : { events: [] })
                .catch(() => ({ events: [] })),
              fetch(`/api/cameras/${cameraId}/ipwebcam-recordings?date=${selectedDate}`, { signal: ctrl.signal })
                .then((r) => r.ok ? r.json() : { segments: [] })
                .catch(() => ({ segments: [] })),
            ]).then(([evtData, recData]: [{ events: MotionEventEntry[] }, { segments: (RecordingSegment & { mtimeMs: number })[] }]) => {
              setMotionEvents(evtData.events ?? []);
              const apiSegs = recData.segments ?? [];
              setIpWebcamSegs(apiSegs);
              if (apiSegs.length > 0) setSegments(apiSegs);
            }).catch(() => undefined);
          }
        } else {
          // Cámara normal: cargar siempre eventos de BD (independientemente de si hay grabaciones SD)
          fetch(`/api/cameras/${cameraId}/motion-events?date=${selectedDate}`, { signal: ctrl.signal })
            .then((r) => r.ok ? r.json() : { events: [] })
            .then((evtData: { events: MotionEventEntry[] }) => setMotionEvents(evtData.events ?? []))
            .catch(() => undefined);
        }
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== 'AbortError') {
          setLoadingRecordings(false);
        }
      });
    return () => ctrl.abort();
  }, [cameraId, selectedDate, recordingsReload]);

  // ── Auto-reproducir el segmento más cercano al initialTimestamp ───────────
  useEffect(() => {
    if (!initialTimestamp || autoPlayedRef.current || segments.length === 0) return;
    const targetMs = new Date(initialTimestamp).getTime();
    let bestSeg: RecordingSegment | null = null;
    let bestIdx = -1;
    let bestDiff = Infinity;
    segments.forEach((seg, i) => {
      const segStart = new Date(seg.startIso).getTime();
      const segEnd = segStart + seg.durationSec * 1000;
      // Preferir el segmento que contiene el timestamp (con tolerancia de 60s)
      if (targetMs >= segStart - 60_000 && targetMs <= segEnd + 60_000) {
        const diff = Math.abs(targetMs - segStart);
        if (diff < bestDiff) { bestDiff = diff; bestSeg = seg; bestIdx = i; }
      }
    });
    if (!bestSeg) {
      // Fallback: segmento más cercano por tiempo de inicio
      segments.forEach((seg, i) => {
        const diff = Math.abs(new Date(seg.startIso).getTime() - targetMs);
        if (diff < bestDiff) { bestDiff = diff; bestSeg = seg; bestIdx = i; }
      });
    }
    if (bestSeg) {
      autoPlayedRef.current = true;
      playSegment(bestSeg, bestIdx);
    }
  }, [segments, initialTimestamp, playSegment]);

  // ── Polling de movimiento en vivo (para cámaras sin SD, ej. tablet) ───────
  // Sólo activo si no hay segmentos grabados y se está viendo el día de hoy
  useEffect(() => {
    if (segments.length > 0 || selectedDate !== todayStr()) return;

    let cancelled = false;

    async function poll() {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/cameras/${cameraId}/motion-poll`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          motionActive: boolean;
          soundActive: boolean;
          newEvents: MotionEventEntry[];
        };
        if (!cancelled) {
          setMotionActive(data.motionActive);
          setSoundActive(data.soundActive);
          if (data.newEvents.length > 0) {
            setMotionEvents((prev) => {
              const existingKeys = new Set(prev.map((e) => `${e.occurredAt}-${e.type}`));
              const fresh = data.newEvents.filter((e) => !existingKeys.has(`${e.occurredAt}-${e.type}`));
              return fresh.length > 0 ? [...prev, ...fresh] : prev;
            });
          }
        }
      } catch {
        // red unavailable, ignore
      }
    }

    poll();
    const interval = setInterval(poll, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [cameraId, segments.length, selectedDate]);

  // ── Controles de volumen ──────────────────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = muted ? 0 : volume;
    video.muted = muted;
    // Cuando el usuario desmutea (gesto), re-intentar play si estaba pausado
    if (!muted && video.paused && (video.srcObject || video.src)) {
      video.play().catch(() => undefined);
    }
  }, [volume, muted]);

  // ── Progreso de carga del stream ─────────────────────────────────────────
  useEffect(() => {
    if (streamReady) {
      setLoadingProgress(100);
      return;
    }
    if (streamError) return;
    setLoadingProgress(0);
    const id = setInterval(() => {
      setLoadingProgress((p) => {
        if (p >= 95) return p;
        return p + Math.max(0.3, (95 - p) / 12);
      });
    }, 100);
    return () => clearInterval(id);
  }, [streamReady, streamError]);

  // ── Pantalla completa ─────────────────────────────────────────────────────
  const exitFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      // unlock() lanza si nunca se llegó a bloquear — ignorar
      try { (screen.orientation as unknown as { unlock?: () => void }).unlock?.(); } catch { /* ignore */ }
      document.exitFullscreen().catch(() => undefined);
    }
    setPseudoFullscreen(false);
    setCssRotate(false);
  }, []);

  const enterFullscreen = useCallback(async () => {
    const el = containerRef.current;
    const isPortrait = window.matchMedia('(orientation: portrait)').matches;
    if (el?.requestFullscreen) {
      try {
        await el.requestFullscreen();
        // Forzar apaisado en móvil (falla silenciosamente en escritorio, donde
        // lock() no está permitido/disponible — el fullscreen normal ya vale)
        try {
          await (screen.orientation as unknown as {
            lock?: (o: string) => Promise<void>;
          }).lock?.('landscape');
        } catch { /* escritorio o lock no soportado */ }
        return;
      } catch { /* caer al modo pseudo */ }
    }
    // iOS Safari: sin Fullscreen API sobre divs → overlay + rotación CSS
    setPseudoFullscreen(true);
    setCssRotate(isPortrait);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) exitFullscreen();
    else void enterFullscreen();
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

  // Sincronizar estado con la Fullscreen API (el usuario puede salir con ESC,
  // gesto de retroceso, etc. sin pasar por nuestro botón).
  useEffect(() => {
    const onChange = () => {
      const active = !!document.fullscreenElement;
      setNativeFullscreen(active);
      if (!active) {
        try { (screen.orientation as unknown as { unlock?: () => void }).unlock?.(); } catch { /* ignore */ }
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Modo pseudo (iOS): seguir la orientación física del dispositivo.
  //  - Girar a horizontal → quitar la rotación CSS (ya no hace falta).
  //  - Volver a vertical después de estar horizontal → salir de fullscreen
  //    (restaurar el estado original, como pide el gesto natural).
  useEffect(() => {
    if (!pseudoFullscreen) return;
    const mq = window.matchMedia('(orientation: landscape)');
    const onChange = () => {
      if (mq.matches) {
        setCssRotate(false);
      } else if (!cssRotate) {
        exitFullscreen();
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [pseudoFullscreen, cssRotate, exitFullscreen]);

  // ── Cerrar con ESC (o salir de fullscreen si está activo) ────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pseudoFullscreen || document.fullscreenElement) {
        exitFullscreen();
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, pseudoFullscreen, exitFullscreen]);

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('cameraLabel', { name: cameraName })}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm sm:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={containerRef}
        className="relative flex h-full w-full flex-col bg-card shadow-2xl overflow-hidden sm:h-auto sm:max-h-[95dvh] md:max-h-[95vh] sm:max-w-5xl sm:rounded-2xl md:animate-scale-in"
        style={
          pseudoFullscreen
            ? cssRotate
              ? {
                  // Dispositivo en vertical: rotar el contenido 90° para
                  // simular apaisado ocupando toda la pantalla.
                  position: 'fixed',
                  top: 0,
                  left: 0,
                  width: '100dvh',
                  height: '100dvw',
                  maxWidth: 'none',
                  maxHeight: 'none',
                  borderRadius: 0,
                  transform: 'rotate(90deg) translateY(-100%)',
                  transformOrigin: 'top left',
                  zIndex: 60,
                }
              : {
                  position: 'fixed',
                  inset: 0,
                  width: '100dvw',
                  height: '100dvh',
                  maxWidth: 'none',
                  maxHeight: 'none',
                  borderRadius: 0,
                  zIndex: 60,
                }
            : undefined
        }
      >
        {/* ── Cabecera ──────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/60">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-sm">{cameraName}</span>
            {/* Botón DIRECTO siempre visible */}
            <button
              type="button"
              onClick={backToLive}
              disabled={isLive}
              className={[
                'flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all',
                isLive
                  ? 'bg-red-500/15 text-red-400 cursor-default'
                  : 'bg-muted text-muted-foreground hover:bg-red-500/15 hover:text-red-400',
              ].join(' ')}
              title={isLive ? t('watchingLive') : t('backToLive')}
            >
              <Radio className={`size-3 ${isLive ? 'animate-pulse' : ''}`} />
              {t('live')}
              {!isLive && (
                <span className="ml-0.5 size-1.5 rounded-full bg-muted-foreground/40" />
              )}
              {isLive && (
                <span className="ml-0.5 size-1.5 rounded-full bg-red-500 animate-pulse" />
              )}
            </button>
            {!isLive && playingSegment && (
              <span className="text-[11px] text-muted-foreground">
                {t('playing', { time: formatTime(playingSegment.startIso) })}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleFullscreen}
              className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition"
              title={isFullscreen ? t('exitFullscreen') : t('fullscreen')}
            >
              {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition"
              title={tc('close')}
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* ── Cuerpo scrollable ─────────────────────────────────────────── */}
        {/* En móvil el modal ocupa toda la pantalla y el cuerpo hace scroll
            vertical propio; en md+ mantiene el layout de columnas con scroll
            interno por sección (overflow visible como antes). */}
        <div className={`flex flex-col flex-1 min-h-0 ${isFullscreen ? 'overflow-hidden' : 'overflow-y-auto md:overflow-visible'} styled-scrollbar`}>

        {/* ── Área principal: vídeo a la izquierda, eventos a la derecha en lg+ ── */}
        {/* El layout lado-a-lado de escritorio se reserva para lg (≥1024px): las
            tablets en vertical (md, 768-1023px) usan el layout en columna como
            en móvil para no cortar la imagen. */}
        <div className="flex flex-col lg:flex-row flex-1 min-h-0">

        {/* ── Columna izquierda: vídeo + controles + timeline ──────────────── */}
        {/* En móvil/tablet se mantiene fija (shrink-0): la imagen y los controles
            quedan visibles y solo la lista de grabaciones hace scroll. */}
        <div className={`flex flex-col min-h-0 ${isFullscreen ? 'flex-1' : 'shrink-0 lg:flex-1'}`}>

        {/* ── Vídeo ─────────────────────────────────────────────────────── */}
        <div className={`relative bg-muted/80 dark:bg-neutral-900 w-full flex items-center justify-center overflow-hidden ${isFullscreen ? 'flex-1 min-h-0' : 'aspect-video lg:aspect-auto lg:flex-1'}`}>
          {/* Snapshot de fondo — se muestra mientras carga o si hay error */}
          {snapshotUrl && !streamReady && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={snapshotUrl}
              alt=""
              className="absolute inset-0 h-full w-full object-contain blur-[2px] opacity-60"
            />
          )}
          {/* MJPEG stream — tablet live view only */}
          {isTablet && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              ref={imgRef}
              alt=""
              className={`relative h-full w-full object-contain${isLive ? '' : ' hidden'}`}
              onLoad={() => setStreamReady(true)}
              onError={() => {
                setStreamReady(false);
                setStreamError(tRef.current('connectionError'));
                setErrorType('other');
              }}
            />
          )}
          <video
            ref={attachVideoRef}
            onClick={() => {
              // Tap en el vídeo = pausar/reanudar (directo y grabaciones)
              if (streamReady && !streamError) togglePlayback();
            }}
            className={`relative h-full w-full object-contain cursor-pointer${isTablet && isLive ? ' hidden' : ''}`}
            playsInline
            autoPlay
          />

          {/* Indicador de pausa (tap para reanudar) */}
          {streamReady && playbackPaused && !streamError && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="rounded-full bg-black/50 p-4 backdrop-blur-[2px]">
                <Play className="size-8 text-white" />
              </div>
            </div>
          )}

          {/* Overlay de carga */}
          {!streamReady && !streamError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/40 dark:bg-black/40 backdrop-blur-[2px] text-foreground dark:text-white">
              {(() => {
                const radius = 32;
                const circumference = 2 * Math.PI * radius;
                const offset = circumference * (1 - Math.min(loadingProgress, 100) / 100);
                return (
                  <svg width="80" height="80" viewBox="0 0 80 80">
                    <circle
                      cx="40" cy="40" r={radius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="5"
                      opacity={0.15}
                    />
                    <circle
                      cx="40" cy="40" r={radius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={offset}
                      transform="rotate(-90 40 40)"
                      style={{ transition: 'stroke-dashoffset 0.15s ease-out' }}
                    />
                    <text
                      x="40" y="45"
                      textAnchor="middle"
                      fill="currentColor"
                      fontSize="15"
                      fontWeight="600"
                      fontFamily="sans-serif"
                    >
                      {Math.round(loadingProgress)}%
                    </text>
                  </svg>
                );
              })()}
              <p className="text-sm">{t('connecting')}</p>
            </div>
          )}

          {/* Overlay de error */}
          {streamError && (isLive || !isTablet) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-background/60 dark:bg-black/70 backdrop-blur-[2px] px-8 text-center text-foreground dark:text-white">
              <AlertCircle className="size-10 text-red-400 shrink-0" />
              <p className="text-sm max-w-sm">{streamError}</p>

              {/* Formulario para RTSP inline (solo quien puede editar la cámara) */}
              {errorType === 'no_rtsp' && canManage && (
                <div className="w-full max-w-sm space-y-2">
                  {rtspSaved ? (
                    <p className="flex items-center gap-1.5 justify-center text-green-400 text-sm">
                      <Check className="size-4" /> {t('rtspSaved')}
                    </p>
                  ) : showRtspForm ? (
                    <>
                      <input
                        type="url"
                        placeholder="rtsp://192.168.1.x/ch0_0.h264"
                        value={rtspInput}
                        onChange={(e) => setRtspInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && saveRtspAndRetry()}
                        className="w-full rounded-md border border-white/20 bg-white/10 px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-white/50"
                        autoFocus
                      />
                      <button
                        type="button"
                        disabled={!rtspInput || savingRtsp}
                        onClick={saveRtspAndRetry}
                        className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40"
                      >
                        {savingRtsp && <Loader2 className="size-4 animate-spin" />}
                        {t('saveAndConnect')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setRtspInput('rtsp://'); setShowRtspForm(true); }}
                      className="flex items-center gap-2 rounded-md bg-white/10 px-4 py-2 text-sm hover:bg-white/20 transition"
                    >
                      <Settings2 className="size-4" /> {t('configureRtsp')}
                    </button>
                  )}
                </div>
              )}

              {errorType !== 'no_rtsp' && (
                <button
                  type="button"
                  onClick={isLive ? initLiveStream : () => playingSegment && playSegment(playingSegment)}
                  className="rounded-md bg-white/10 px-4 py-1.5 text-sm hover:bg-white/20 transition"
                >
                  {tc('retry')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* ── Controles de reproducción (pausa + saltar a minuto/segundo) ─── */}
        {!isLive && playingSegment && (
          <div className="flex items-center gap-2 px-4 py-2 border-b border-border/60 shrink-0">
            <button
              type="button"
              onClick={() => seekTo(playbackTime - 10)}
              className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition"
              title={t('back10s')}
            >
              <SkipBack className="size-4" />
            </button>
            <button
              type="button"
              onClick={togglePlayback}
              className="rounded-full bg-primary/15 p-2 text-primary hover:bg-primary/25 transition"
              title={playbackPaused ? t('play') : t('pause')}
            >
              {playbackPaused ? <Play className="size-4" /> : <Pause className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => seekTo(playbackTime + 10)}
              className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition"
              title={t('forward10s')}
            >
              <SkipForward className="size-4" />
            </button>
            <span className="w-10 text-right text-[11px] tabular-nums text-muted-foreground">
              {formatClock(playbackTime)}
            </span>
            <input
              type="range"
              min={0}
              max={playbackDuration || 0}
              step={0.1}
              value={Math.min(playbackTime, playbackDuration || 0)}
              onChange={(e) => seekTo(parseFloat(e.target.value))}
              className="flex-1 accent-primary"
              aria-label={t('seek')}
            />
            <span className="w-10 text-[11px] tabular-nums text-muted-foreground">
              {formatClock(playbackDuration)}
            </span>
            <button
              type="button"
              onClick={() => playingSegment && downloadSegment(playingSegment)}
              className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition"
              title={t('download')}
            >
              <Download className="size-4" />
            </button>
          </div>
        )}

        {/* ── Controles de audio ─────────────────────────────────────────── */}
        <div className="flex items-center gap-3 px-4 py-2 border-b border-border/60 flex-wrap gap-y-1">
          <button
            type="button"
            onClick={() => {
              const newMuted = !muted;
              setMuted(newMuted);
              // Controlar directamente via DOM para evitar el bug de React con muted
              const video = videoRef.current;
              if (video) {
                video.muted = newMuted;
                if (!newMuted && video.paused) {
                  video.play().catch(() => undefined);
                }
              }
            }}
            className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition"
            title={muted ? t('unmute') : t('mute')}
          >
            {muted || volume === 0 ? (
              <VolumeX className="size-4" />
            ) : volume < 0.5 ? (
              <Volume1 className="size-4" />
            ) : (
              <Volume2 className="size-4" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              setVolume(v);
              const video = videoRef.current;
              if (video) {
                video.volume = v;
                if (v > 0) {
                  video.muted = false;
                  setMuted(false);
                }
              }
            }}
            className="w-28 accent-primary"
            aria-label={t('volume')}
          />
          <span className="text-xs text-muted-foreground w-8">
            {muted ? '0' : Math.round(volume * 100)}%
          </span>

          {muted && streamReady && hasAudioTrack && (
            <button
              type="button"
              onClick={() => {
                setMuted(false);
                const video = videoRef.current;
                if (video) {
                  video.muted = false;
                  if (video.paused) video.play().catch(() => undefined);
                }
              }}
              className="flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-medium text-primary hover:bg-primary/25 transition animate-pulse"
            >
              <Volume2 className="size-3" /> {t('tapToEnableAudio')}
            </button>
          )}

        </div>

        {/* ── Timeline de grabaciones (oculto en pantalla completa) ──────── */}
        <div className={isFullscreen ? 'hidden' : 'px-4 py-3 space-y-2'}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              {t('recordingHistory')}
            </span>
            <div className="flex items-center gap-2">
              {!isLive && playingSegment && (
                <span className="text-xs text-muted-foreground">
                  {formatTime(playingSegment.startIso)}
                </span>
              )}
              <DatePicker
                value={selectedDate}
                onChange={setSelectedDate}
              />
            </div>
          </div>

          {/* Marcas horarias */}
          <div className="relative h-3 w-full">
            {Array.from({ length: 13 }, (_, i) => i * 2).map((h) => (
              <span
                key={h}
                className="absolute text-[9px] text-muted-foreground/60 -translate-x-1/2 select-none"
                style={{ left: `${(h / 24) * 100}%` }}
              >
                {String(h).padStart(2, '0')}
              </span>
            ))}
          </div>

          {/* Barra de 24h */}
          <div className="relative h-10 w-full rounded-md bg-muted overflow-hidden">
            {/* Líneas de hora (guías verticales) */}
            {Array.from({ length: 24 }, (_, i) => i).map((h) => (
              <div
                key={h}
                className="absolute top-0 bottom-0 w-px bg-border/30 pointer-events-none"
                style={{ left: `${(h / 24) * 100}%` }}
              />
            ))}

            {/* Indicador de tiempo actual */}
            {selectedDate === todayStr() && (
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-red-500 z-20 pointer-events-none"
                style={{ left: `${(isoToMinutes(new Date().toISOString()) / (24 * 60)) * 100}%` }}
              />
            )}

            {/* Eventos agrupados (fondo destacado) */}
            {events.map((evt, i) => {
              const start = isoToMinutes(evt.startIso);
              const duration = evt.durationSec / 60; // en minutos
              const left = (start / (24 * 60)) * 100;
              const width = (duration / (24 * 60)) * 100;

              const isPlayingInEvent =
                !isLive &&
                playingIndex >= evt.firstIndex &&
                playingIndex <= evt.lastIndex;
              const tags = clipTags.get(evt.firstIndex) ?? ['motion'];

              return (
                <button
                  key={`evt-${i}`}
                  type="button"
                  title={`${formatTime(evt.startIso)} – ${formatTime(evt.endIso)} · ${formatDuration(evt.durationSec)} · ${tags.map((tag) => t(tag)).join(', ')}`}
                  onClick={() => { const s = segments[evt.firstIndex]; if (s) playSegment(s, evt.firstIndex); }}
                  style={{ left: `${left}%`, width: `${Math.max(width, 0.5)}%` }}
                  className={[
                    'absolute top-0 bottom-0 z-10 rounded-sm border-y-2 transition-all cursor-pointer',
                    isPlayingInEvent
                      ? 'opacity-100 ring-2 ring-white ring-offset-1 ring-offset-black'
                      : 'opacity-90 [@media(hover:hover)]:hover:opacity-100 [@media(hover:hover)]:hover:scale-y-110',
                    TAG_STYLE[primaryTag(tags)].bar,
                  ].join(' ')}
                />
              );
            })}

            {/* Segmentos individuales (sin evento) como barras más finas */}
            {segments.map((seg, i) => {
              // No dibujar segmentos que ya están cubiertos por un evento
              const inEvent = events.some((e) => i >= e.firstIndex && i <= e.lastIndex);
              if (inEvent) return null;

              const start = isoToMinutes(seg.startIso);
              const width = (seg.durationSec / 60 / (24 * 60)) * 100;
              const left = (start / (24 * 60)) * 100;
              const isPlaying =
                playingSegment?.startIso === seg.startIso && !isLive;

              return (
                <button
                  key={`seg-${i}`}
                  type="button"
                  title={`${formatTime(seg.startIso)}`}
                  onClick={() => playSegment(seg, i)}
                  style={{ left: `${left}%`, width: `${Math.max(width, 0.3)}%` }}
                  className={[
                    'absolute top-1/4 bottom-1/4 transition-opacity rounded-sm',
                    isPlaying
                      ? 'opacity-100 ring-1 ring-white'
                      : 'opacity-60 hover:opacity-100',
                    'bg-primary/40',
                  ].join(' ')}
                />
              );
            })}

            {/* Marcadores de detección (motion events de la BD) */}
            {motionEvents.map((evt, i) => {
              const min = isoToMinutes(evt.occurredAt);
              const left = (min / (24 * 60)) * 100;
              return (
                <div
                  key={`mevt-${i}`}
                  title={`${new Date(evt.occurredAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ${t(evt.type)}`}
                  style={{ left: `${left}%` }}
                  className={`absolute top-0 w-0.5 h-full z-[15] pointer-events-none opacity-70 ${TAG_STYLE[evt.type]?.tick ?? 'bg-yellow-400'}`}
                />
              );
            })}

            {loadingRecordings ? (
              <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                {t('loadingRecordings')}
              </div>
            ) : recordingsError && segments.length === 0 ? (
              <div className="absolute inset-0 z-20 flex items-center justify-center gap-2 text-xs text-destructive">
                <span>
                  {recordingsError === 'unreachable'
                    ? t('recordingsUnreachable')
                    : t('recordingsLoadError')}
                </span>
                <button
                  type="button"
                  onClick={() => setRecordingsReload((n) => n + 1)}
                  className="rounded-md border border-border px-2 py-0.5 text-foreground hover:bg-accent transition"
                >
                  {tc('retry')}
                </button>
              </div>
            ) : segments.length === 0 ? (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
                {t('noRecordingsToday')}
              </div>
            ) : null}
          </div>

          {recordingsPartial && !loadingRecordings && (
            <div className="flex items-center gap-2 text-[11px] text-amber-500">
              <span>{t('recordingsPartial')}</span>
              <button
                type="button"
                onClick={() => setRecordingsReload((n) => n + 1)}
                className="underline underline-offset-2 hover:text-foreground transition"
              >
                {tc('retry')}
              </button>
            </div>
          )}

          {/* Leyenda */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            {DETECTION_TYPES.map((type) => (
              <span key={type} className="flex items-center gap-1.5">
                <span className={`size-2.5 rounded-sm ${TAG_STYLE[type].dot}`} /> {t(type)}
              </span>
            ))}
          </div>
        </div>

        </div>{/* cierre columna izquierda */}

        {/* ── Eventos: clips de la SD cruzados con las detecciones de la cámara ── */}
        {/* Una sola lista: antes las detecciones (sonido, persona, mascota) solo
            se veían si no había NINGÚN clip ese día, así que los sonidos sin
            vídeo no aparecían nunca. Ver camera-events.ts. */}
        {!isFullscreen && (events.length > 0 || (!isTablet && (motionEvents.length > 0 || motionActive || soundActive))) && (
          <CameraEventsPanel
            items={eventItems}
            segments={segments}
            isLive={isLive}
            playingIndex={playingIndex}
            playingProxyUrl={playingSegment?.proxyUrl ?? null}
            motionActive={!isTablet && motionActive}
            soundActive={!isTablet && soundActive}
            deletingEventId={deletingEventId}
            onPlaySegment={playSegment}
            onHideClip={(firstIndex) => setEvents((prev) => prev.filter((ev) => ev.firstIndex !== firstIndex))}
            onDeleteDetection={deleteMotionEvent}
          />
        )}

        {/* ── Grabaciones del tablet (APK / IP Webcam), sin SD ─────────────── */}
        {!isFullscreen && isTablet && events.length === 0 && ipWebcamSegs.length > 0 && (
          <div className="border-t border-border/60 lg:border-t-0 lg:border-l flex flex-col min-h-0 flex-1 lg:flex-none lg:max-h-none lg:w-72">
            <div className="px-4 py-2 shrink-0 flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                {t('detections')}
              </span>
            </div>
            <div className="overflow-y-auto min-h-0 flex-1 styled-scrollbar">
              {/* Grabaciones del tablet (APK) */}
              {ipWebcamSegs.length > 0 && (
                <div className="border-b border-border/30">
                  <div className="px-4 pt-2 pb-1 flex items-center gap-1.5">
                    <Film className="size-3 text-muted-foreground" />
                    <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                      {t('recordingHistory')}
                    </span>
                    <span className="ml-1 text-[10px] text-muted-foreground/60">
                      · {ipWebcamSegs.length}
                    </span>
                  </div>
                  <div className="divide-y divide-border/20">
                    {ipWebcamSegs.map((seg, i) => {
                      const isPlaying = !isLive && playingSegment?.proxyUrl === seg.proxyUrl;
                      return (
                        <div
                          key={i}
                          className={[
                            'flex items-center transition-colors',
                            isPlaying
                              ? 'bg-primary/10'
                              : seg.favorite
                                ? 'bg-amber-400/5 hover:bg-amber-400/10'
                                : 'hover:bg-accent/40',
                          ].join(' ')}
                        >
                          <button
                            type="button"
                            onClick={() => playSegment(seg)}
                            className="flex items-center gap-3 flex-1 min-w-0 px-4 py-2 text-left"
                          >
                            {seg.favorite ? (
                              <Star
                                className="size-3 shrink-0 fill-amber-400 text-amber-400"
                                aria-label={t('favorites')}
                              />
                            ) : (
                              <Film className="size-3 shrink-0 text-muted-foreground/50" />
                            )}
                            <span className="text-xs font-mono">{formatTime(seg.startIso)}</span>
                            <span className="text-[11px] text-muted-foreground/80">
                              {formatDuration(seg.durationSec)}
                            </span>
                            <span className="flex-1" />
                            {isPlaying
                              ? <span className="shrink-0 size-2 rounded-full bg-primary animate-pulse" />
                              : <Play className="size-3 shrink-0 text-muted-foreground/40" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadSegment(seg)}
                            className="shrink-0 px-3 py-2 text-muted-foreground/50 hover:text-foreground transition-colors"
                            title={t('download')}
                            aria-label={t('download')}
                          >
                            <Download className="size-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        </div>{/* cierre área principal */}

        {/* ── Pie: Borrar memoria SD ─────────────────────────────────────── */}
        {!isTablet && !isFullscreen && (
        <div className="flex items-center justify-end gap-2 px-4 py-2 border-t border-border/60 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            {clearSDResult === 'success' && (
              <span className="text-[11px] text-green-500 flex items-center gap-1">
                <Check className="size-3" /> {t('sdCleared')}
              </span>
            )}
            {clearSDResult === 'error' && (
              <span className="text-[11px] text-red-400">
                {t('sdClearError')}
              </span>
            )}
            {canManage && (
            <button
              type="button"
              onClick={clearSD}
              disabled={clearingSD}
              className="flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-400 hover:bg-red-500/20 transition disabled:opacity-50"
              title={t('clearSd')}
            >
              {clearingSD ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <Trash2 className="size-3" />
              )}
              {t('clearSd')}
            </button>
            )}
          </div>
        </div>
        )}

        </div>{/* cierre cuerpo scrollable */}
      </div>
    </div>
  );
}
