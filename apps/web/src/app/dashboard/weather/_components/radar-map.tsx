'use client';

import 'leaflet/dist/leaflet.css';

import { useEffect, useRef } from 'react';
import L from 'leaflet';

import { useTheme } from '@/components/theme-provider';
import type { RadarFrames } from '@/lib/weather-types';

/**
 * Mapa de Leaflet con el radar de RainViewer sobre el mapa base de
 * OpenStreetMap (sin clave; CARTO, la primera opción, ya exige una).
 * Sólo se carga en el cliente y sólo en esta sección (`next/dynamic` con
 * `ssr: false`), así que ni Leaflet ni su CSS llegan a otras páginas.
 *
 * Todas las capas de radar se crean una vez y se dejan invisibles salvo la del
 * fotograma activo: cambiar de fotograma es cambiar opacidades, sin recargar
 * teselas ni parpadeos.
 */
const RADAR_OPACITY = 0.7;
/** El plan gratuito de RainViewer sirve teselas hasta zoom 7; más allá, Leaflet las amplía. */
const RADAR_NATIVE_ZOOM = 7;

const BASE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
/**
 * OpenStreetMap sólo tiene estilo claro: en tema oscuro se invierte con un
 * filtro, girando el tono para que el agua siga siendo azul.
 */
const DARK_FILTER = 'invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.85) saturate(0.6)';
const applyTheme = (layer: L.TileLayer | null, dark: boolean) => {
  const container = layer?.getContainer();
  if (container) container.style.filter = dark ? DARK_FILTER : '';
};

export default function RadarMap({
  latitude,
  longitude,
  radar,
  frameIndex,
  interactive,
  className,
}: {
  latitude: number;
  longitude: number;
  radar: RadarFrames | null;
  frameIndex: number;
  interactive: boolean;
  className?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const base = useRef<L.TileLayer | null>(null);
  const layers = useRef<L.TileLayer[]>([]);
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme !== 'light';
  // El tema se lee al crear el mapa sin recrearlo cuando cambia: de eso se
  // encarga el efecto de más abajo cambiando sólo el filtro del mapa base.
  const darkRef = useRef(dark);
  useEffect(() => {
    darkRef.current = dark;
  }, [dark]);

  useEffect(() => {
    const node = el.current;
    if (!node) return;

    const m = L.map(node, {
      center: [latitude, longitude],
      zoom: interactive ? 7 : 6,
      minZoom: 4,
      maxZoom: 10,
      zoomControl: interactive,
      dragging: interactive,
      touchZoom: interactive,
      scrollWheelZoom: interactive,
      doubleClickZoom: interactive,
      boxZoom: interactive,
      keyboard: interactive,
      attributionControl: true,
    });
    m.attributionControl.setPrefix(false);

    base.current = L.tileLayer(BASE_URL, {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    applyTheme(base.current, darkRef.current);

    layers.current = (radar?.frames ?? []).map((f) =>
      L.tileLayer(`${radar!.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, {
        opacity: 0,
        maxNativeZoom: RADAR_NATIVE_ZOOM,
        maxZoom: 10,
        zIndex: 10,
        attribution: 'Radar © RainViewer',
      }).addTo(m),
    );

    L.marker([latitude, longitude], {
      icon: L.divIcon({
        className: '',
        html: '<span class="block size-3.5 rounded-full border-2 border-white bg-primary shadow-[0_0_0_4px_hsl(var(--primary)/0.3)]"></span>',
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      }),
      interactive: false,
      keyboard: false,
    }).addTo(m);

    // El contenedor puede cambiar de tamaño (la hoja entra con animación).
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(node);
    map.current = m;

    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
      base.current = null;
      layers.current = [];
    };
  }, [latitude, longitude, radar, interactive]);

  useEffect(() => {
    applyTheme(base.current, dark);
  }, [dark]);

  useEffect(() => {
    layers.current.forEach((layer, i) => layer.setOpacity(i === frameIndex ? RADAR_OPACITY : 0));
  }, [frameIndex, radar]);

  return <div ref={el} className={className} />;
}
