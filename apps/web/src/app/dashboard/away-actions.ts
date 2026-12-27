'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';

import { auth } from '@/lib/auth';
import { endAway, saveAwaySettings, startAway } from '@/lib/away-mode';
import { awaySettingsSchema } from '@/lib/away-mode-logic';
import { getActiveHouseholdId, requireRole } from '@/lib/household';

export type AwayActionResult = { error?: string };

/** El hogar sale de la sesión, y sólo propietario y administradores lo cambian. */
async function run(work: (householdId: string, userId: string) => Promise<void>): Promise<AwayActionResult> {
  const tc = await getTranslations('common');
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { error: tc('notAuthenticated') };
  if (!(await requireRole(userId))) return { error: tc('forbidden') };
  const householdId = await getActiveHouseholdId(userId);
  if (!householdId) return { error: tc('noHomeConfigured') };
  try {
    await work(householdId, userId);
  } catch (err) {
    console.error('[away] Action failed:', err instanceof Error ? err.message : err);
    return { error: (await getTranslations('dashboard.away'))('failed') };
  }
  // La barra lateral también lo enseña.
  revalidatePath('/dashboard', 'layout');
  return {};
}

export async function startAwayMode(raw: unknown): Promise<AwayActionResult> {
  const settings = awaySettingsSchema.safeParse(raw);
  if (!settings.success) return { error: (await getTranslations('common'))('invalidData') };
  return run((householdId, userId) => startAway(householdId, userId, settings.data));
}

export async function updateAwaySettings(raw: unknown): Promise<AwayActionResult> {
  const settings = awaySettingsSchema.safeParse(raw);
  if (!settings.success) return { error: (await getTranslations('common'))('invalidData') };
  return run((householdId, userId) => saveAwaySettings(householdId, userId, settings.data));
}

export async function endAwayMode(): Promise<AwayActionResult> {
  return run(endAway);
}
