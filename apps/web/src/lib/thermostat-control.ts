import 'server-only';

import { callHaService, getRawEntityState } from './ha';

/**
 * Enciende o apaga una entidad de clima con una orden explícita. Lanza si HA la
 * rechaza. La comparten la sección de Calefacción y el modo «Fuera de casa».
 */
export async function setClimatePower(entityId: string, on: boolean): Promise<void> {
  if (!on) {
    try {
      await callHaService('climate', 'set_hvac_mode', entityId, { hvac_mode: 'off' });
    } catch {
      await callHaService('climate', 'turn_off', entityId);
    }
    return;
  }

  const raw = await getRawEntityState(entityId);
  const modesRaw = raw?.attributes?.hvac_modes;
  const hvacModes = Array.isArray(modesRaw)
    ? modesRaw.filter((m): m is string => typeof m === 'string')
    : [];
  // 'heat' antes que nada: en los termostatos Tuya 'auto' es el programa
  // semanal interno del aparato, que sube y baja la consigna a sus horas
  // sin pasar por la app. Encender nunca debe activarlo.
  const onMode = hvacModes.includes('heat')
    ? 'heat'
    : (hvacModes.find((m) => m !== 'off' && m !== 'auto') ?? 'heat');

  try {
    await callHaService('climate', 'set_hvac_mode', entityId, { hvac_mode: onMode });
  } catch {
    await callHaService('climate', 'turn_on', entityId);
  }
}
