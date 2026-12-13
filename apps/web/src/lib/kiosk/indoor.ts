import 'server-only';

import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { devices, getDb } from '@pradomotica/db';
import { getClimateEntityStates } from '../ha';
import type { HomeView } from './view';
import { indoorSummary } from './weather-logic';

/** La temperatura de casa, sin cargar el resto del inventario. */
export async function loadIndoor(householdId: string): Promise<HomeView | null> {
  const rows = await getDb()
    .select({ name: devices.name, haEntityId: devices.haEntityId })
    .from(devices)
    .where(
      and(
        eq(devices.householdId, householdId),
        eq(devices.enabled, true),
        inArray(devices.type, ['thermostat', 'ac']),
        isNotNull(devices.haEntityId),
      ),
    )
    .orderBy(asc(devices.name));
  const states = await getClimateEntityStates(rows.map((r) => r.haEntityId!));
  return indoorSummary(rows.map((r) => ({ name: r.name, temperature: states[r.haEntityId!]?.currentTemperature ?? null })));
}
