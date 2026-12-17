/**
 * Validación de lo que envía la hoja "Secciones". Aparte de
 * `household-sections.ts` para que el cliente no arrastre zod al importar la
 * lista de secciones.
 */

import { z } from 'zod';
import { HOUSEHOLD_SECTIONS } from './household-sections.ts';

/**
 * Lo que llega de la hoja "Secciones": las que quedan marcadas. Sólo claves
 * conocidas y sin repetir; el servidor guarda el complemento.
 */
export const viewerSectionsInput = z.object({
  householdId: z.string().min(1).max(64),
  userId: z.string().min(1).max(64),
  allowed: z
    .array(z.enum(HOUSEHOLD_SECTIONS))
    .max(HOUSEHOLD_SECTIONS.length)
    .refine((list) => new Set(list).size === list.length, 'duplicated'),
});

export type ViewerSectionsInput = z.infer<typeof viewerSectionsInput>;
