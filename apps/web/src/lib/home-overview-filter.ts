/**
 * Recorta el resumen del hogar a las secciones que puede abrir quien mira.
 *
 * La lectura de aparatos (`getHouseOverview`) se cachea por hogar y es la misma
 * para todos sus miembros; esto se aplica después, por usuario. Lógica pura: la
 * usan el layout (fondo y puntos del menú) y la portada (grupos y titular).
 */

import type { HouseOverview } from './home-pulse-types.ts';
import type { HouseholdSection } from './household-sections.ts';

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Number((values.reduce((sum, t) => sum + t, 0) / values.length).toFixed(1));
}

export function filterOverview(
  overview: HouseOverview,
  allowed: ReadonlySet<HouseholdSection>,
): HouseOverview {
  const climate = overview.climate.filter((c) =>
    c.kind === 'heat' ? allowed.has('heating') : allowed.has('ac'),
  );
  // La temperatura interior es la media de los aparatos de clima: si alguno
  // queda fuera, se recalcula con los que sí se ven para no filtrar su lectura.
  const indoorTemperature =
    climate.length === overview.climate.length
      ? overview.indoorTemperature
      : average(
          climate
            .map((c) => c.current)
            .filter((t): t is number => typeof t === 'number' && Number.isFinite(t)),
        );

  return {
    lights: allowed.has('lights') ? overview.lights : [],
    climate,
    cameras: allowed.has('cameras') ? overview.cameras : [],
    vacuums: allowed.has('vacuum') ? overview.vacuums : [],
    indoorTemperature,
  };
}
