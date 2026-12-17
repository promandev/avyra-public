'use server';

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { eq, and, or } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';

import { auth } from '@/lib/auth';
import { ADMIN_EMAIL, verifyCameraManage } from '@/lib/camera-access';
import {
  checkCameraUrl,
  HTTP_CAMERA_SCHEMES,
  restoreMaskedPassword,
  STREAM_CAMERA_SCHEMES,
  type CameraUrlScheme,
} from '@/lib/camera-url-guard';
import { decrypt, encrypt } from '@/lib/crypto';
import { getActiveHouseholdId, requireRole } from '@/lib/household';
import { getDb, devices, cameras, tabletAgents } from '@pradomotica/db';
import { isSectionDenied, sectionForbiddenMessage } from '@/lib/section-access';

const getSchema = async () => {
  const t = await getTranslations('cameras');
  return z.object({
    name: z.string().min(1).max(80),
    model: z.string().max(80).optional(),
    // Snapshot URL is optional; when provided must be HTTP/HTTPS (not RTSP)
    snapshotUrl: z.union([
      z.string().url(t('invalidSnapshotUrl')).refine(
        (u) => u.startsWith('http://') || u.startsWith('https://'),
        { message: t('invalidSnapshotUrl') },
      ),
      z.literal(''),
    ]).optional(),
    rtspUrl: z.string().url(t('invalidRtspUrl')).optional().or(z.literal('')),
    // Nombre del stream en go2rtc: sin su sintaxis (`#`, `:`, `/`, espacios…).
    go2rtcStreamId: z
      .string()
      .regex(STREAM_ID_RE, t('streamIdInvalid'))
      .optional()
      .or(z.literal('')),
  });
};

const STREAM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

type Translate = Awaited<ReturnType<typeof getTranslations<'cameras'>>>;

/**
 * Lo que llega del formulario → lo que se guarda. Primero vuelve a poner la
 * contraseña guardada donde viene la máscara (solo si la cámara sigue en el
 * mismo sitio), luego pasa la URL por la lista de permitidas y guarda su forma
 * normalizada.
 */
function prepareCameraUrl(
  submitted: string | undefined,
  stored: string | null,
  schemes: readonly CameraUrlScheme[],
  t: Translate,
): { ok: true; url: string | null } | { ok: false; error: string } {
  if (!submitted) return { ok: true, url: null };
  const restored = restoreMaskedPassword(submitted, stored);
  if (!restored.ok) return { ok: false, error: t('reenterPassword') };
  const checked = checkCameraUrl(restored.url, { schemes });
  if (!checked.ok) return { ok: false, error: t('urlNotAllowed') };
  return { ok: true, url: checked.url };
}

/**
 * ¿Usa ya otra cámara este nombre de stream? Cuenta también los ids de
 * dispositivo, que es el nombre que usa una cámara sin stream propio. En todos
 * los hogares: go2rtc es uno solo.
 */
async function isStreamIdTaken(streamId: string, ownDeviceId: string | null): Promise<boolean> {
  const rows = await getDb()
    .select({ deviceId: cameras.deviceId })
    .from(cameras)
    .where(or(eq(cameras.go2rtcStreamId, streamId), eq(cameras.deviceId, streamId)));
  return rows.some((r) => r.deviceId !== ownDeviceId);
}

function decryptOrNull(enc: string | null): string | null {
  if (!enc) return null;
  try {
    return decrypt(enc);
  } catch {
    return null;
  }
}

function newId() {
  const ts = Date.now();
  const tsHex = ts.toString(16).padStart(12, '0');
  const rand = randomBytes(10).toString('hex');
  return `${tsHex.slice(0, 8)}-${tsHex.slice(8, 12)}-7${rand.slice(0, 3)}-${rand.slice(3, 7)}-${rand.slice(7, 19)}`;
}

/** Derive the camera HTTP base URL (protocol + host) from the snapshot URL. */
function deriveBaseHttpUrl(snapshotUrl: string): string | null {
  try {
    const u = new URL(snapshotUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

export type AddCameraState = { error?: string; success?: boolean };

export async function addCamera(
  _prev: AddCameraState,
  formData: FormData,
): Promise<AddCameraState> {
  if (await isSectionDenied('cameras')) return { error: await sectionForbiddenMessage() };
  const tc = await getTranslations('common');
  const t = await getTranslations('cameras');
  const session = await auth();
  if (!session?.user?.id) return { error: tc('notAuthenticated') };
  if (!(await requireRole(session.user.id))) return { error: tc('forbidden') };

  const raw = {
    name: formData.get('name'),
    model: formData.get('model') || undefined,
    snapshotUrl: formData.get('snapshotUrl'),
    rtspUrl: formData.get('rtspUrl') || undefined,
    go2rtcStreamId: formData.get('go2rtcStreamId') || undefined,
  };

  const schema = await getSchema();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    return { error: first ?? tc('invalidData') };
  }
  const data = parsed.data;

  const snapshot = prepareCameraUrl(data.snapshotUrl, null, HTTP_CAMERA_SCHEMES, t);
  if (!snapshot.ok) return { error: snapshot.error };
  const rtsp = prepareCameraUrl(data.rtspUrl, null, STREAM_CAMERA_SCHEMES, t);
  if (!rtsp.ok) return { error: rtsp.error };
  if (data.go2rtcStreamId && (await isStreamIdTaken(data.go2rtcStreamId, null))) {
    return { error: t('streamIdTaken') };
  }

  const householdId = await getActiveHouseholdId(session.user.id);
  if (!householdId) return { error: tc('noHomeConfigured') };

  const db = getDb();
  const deviceId = newId();
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx.insert(devices).values({
      id: deviceId,
      householdId,
      type: 'camera',
      name: data.name,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });

    const sdBaseUrl = snapshot.url ? deriveBaseHttpUrl(snapshot.url) : null;
    await tx.insert(cameras).values({
      deviceId,
      model: data.model ?? null,
      snapshotUrlEnc: snapshot.url ? encrypt(snapshot.url) : null,
      rtspUrlEnc: rtsp.url ? encrypt(rtsp.url) : null,
      sdHttpUrlEnc: sdBaseUrl ? encrypt(sdBaseUrl) : null,
      go2rtcStreamId: data.go2rtcStreamId ?? null,
    });
  });

  revalidatePath('/dashboard/cameras');
  return { success: true };
}

export async function deleteCamera(deviceId: string): Promise<{ error?: string }> {
  if (await isSectionDenied('cameras')) return { error: await sectionForbiddenMessage() };
  const tc = await getTranslations('common');
  const session = await auth();
  if (!session?.user?.id) return { error: tc('notAuthenticated') };
  if (!(await verifyCameraManage(deviceId, session.user.id))) return { error: tc('forbidden') };

  const householdId = await getActiveHouseholdId(session.user.id);
  if (!householdId) return { error: tc('noHomeConfigured') };

  const db = getDb();
  const [device] = await db
    .select({ id: devices.id })
    .from(devices)
    .where(and(eq(devices.id, deviceId), eq(devices.householdId, householdId)))
    .limit(1);

  if (!device) return { error: tc('invalidData') };

  await db.delete(devices).where(eq(devices.id, deviceId));
  revalidatePath('/dashboard/cameras');
  return {};
}

export type EditCameraState = { error?: string; success?: boolean };

export async function editCamera(
  deviceId: string,
  _prev: EditCameraState,
  formData: FormData,
): Promise<EditCameraState> {
  if (await isSectionDenied('cameras')) return { error: await sectionForbiddenMessage() };
  const tc = await getTranslations('common');
  const t = await getTranslations('cameras');
  const session = await auth();
  if (!session?.user?.id) return { error: tc('notAuthenticated') };

  const raw = {
    name: formData.get('name'),
    model: formData.get('model') || undefined,
    snapshotUrl: formData.get('snapshotUrl'),
    rtspUrl: formData.get('rtspUrl') || undefined,
    go2rtcStreamId: formData.get('go2rtcStreamId') || undefined,
  };

  const schema = await getSchema();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    return { error: first ?? tc('invalidData') };
  }
  const data = parsed.data;

  const householdId = await getActiveHouseholdId(session.user.id);
  if (!householdId) return { error: tc('noHomeConfigured') };

  const db = getDb();
  const [device] = await db
    .select({
      id: devices.id,
      snapshotUrlEnc: cameras.snapshotUrlEnc,
      rtspUrlEnc: cameras.rtspUrlEnc,
    })
    .from(devices)
    .innerJoin(cameras, eq(cameras.deviceId, devices.id))
    .where(and(eq(devices.id, deviceId), eq(devices.householdId, householdId)))
    .limit(1);
  if (!device) return { error: t('cameraNotFound') };
  if (!(await verifyCameraManage(deviceId, session.user.id))) return { error: tc('forbidden') };

  const snapshot = prepareCameraUrl(
    data.snapshotUrl,
    decryptOrNull(device.snapshotUrlEnc),
    HTTP_CAMERA_SCHEMES,
    t,
  );
  if (!snapshot.ok) return { error: snapshot.error };
  const rtsp = prepareCameraUrl(data.rtspUrl, decryptOrNull(device.rtspUrlEnc), STREAM_CAMERA_SCHEMES, t);
  if (!rtsp.ok) return { error: rtsp.error };
  if (data.go2rtcStreamId && (await isStreamIdTaken(data.go2rtcStreamId, deviceId))) {
    return { error: t('streamIdTaken') };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(devices)
      .set({ name: data.name, updatedAt: new Date() })
      .where(eq(devices.id, deviceId));
    const sdBaseUrl = snapshot.url ? deriveBaseHttpUrl(snapshot.url) : null;
    await tx
      .update(cameras)
      .set({
        model: data.model ?? null,
        snapshotUrlEnc: snapshot.url ? encrypt(snapshot.url) : null,
        rtspUrlEnc: rtsp.url ? encrypt(rtsp.url) : null,
        sdHttpUrlEnc: sdBaseUrl ? encrypt(sdBaseUrl) : null,
        go2rtcStreamId: data.go2rtcStreamId ?? null,
      })
      .where(eq(cameras.deviceId, deviceId));
  });

  revalidatePath('/dashboard/cameras');
  return { success: true };
}

export async function updateCameraRtsp(
  deviceId: string,
  rtspUrl: string,
): Promise<{ error?: string }> {
  if (await isSectionDenied('cameras')) return { error: await sectionForbiddenMessage() };
  const tc = await getTranslations('common');
  const t = await getTranslations('cameras');
  const session = await auth();
  if (!session?.user?.id) return { error: tc('notAuthenticated') };

  try {
    if (new URL(rtspUrl).protocol !== 'rtsp:') return { error: t('rtspMustStartWith') };
  } catch {
    return { error: t('invalidRtspUrl') };
  }
  const checked = checkCameraUrl(rtspUrl, { schemes: ['rtsp:'] });
  if (!checked.ok) return { error: t('urlNotAllowed') };
  if (!(await verifyCameraManage(deviceId, session.user.id))) return { error: tc('forbidden') };

  const householdId = await getActiveHouseholdId(session.user.id);
  if (!householdId) return { error: tc('noHomeConfigured') };

  const db = getDb();
  const [device] = await db
    .select({ id: devices.id })
    .from(devices)
    .where(and(eq(devices.id, deviceId), eq(devices.householdId, householdId)))
    .limit(1);
  if (!device) return { error: t('cameraNotFound') };

  await db
    .update(cameras)
    .set({ rtspUrlEnc: encrypt(checked.url) })
    .where(eq(cameras.deviceId, deviceId));

  return {};
}

// ── Tablet camera ─────────────────────────────────────────────────────────────

export type AddTabletCameraState = { error?: string; success?: boolean; deviceId?: string };

const tabletSchema = z.object({
  name: z.string().min(1).max(80),
});

export async function addTabletCamera(
  _prev: AddTabletCameraState,
  formData: FormData,
): Promise<AddTabletCameraState> {
  if (await isSectionDenied('cameras')) return { error: await sectionForbiddenMessage() };
  const tc = await getTranslations('common');
  const session = await auth();
  if (!session?.user?.id) return { error: tc('notAuthenticated') };
  if (session.user.email !== ADMIN_EMAIL) return { error: tc('notAuthenticated') };

  const parsed = tabletSchema.safeParse({ name: formData.get('name') });
  if (!parsed.success) {
    const first = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
    return { error: first ?? tc('invalidData') };
  }

  const householdId = await getActiveHouseholdId(session.user.id);
  if (!householdId) return { error: tc('noHomeConfigured') };

  const db = getDb();
  const deviceId = newId();
  const now = new Date();
  // Stream ID legible: tablet-<random 6 chars>
  const streamId = `tablet-${deviceId.slice(0, 8)}`;

  await db.transaction(async (tx) => {
    await tx.insert(devices).values({
      id: deviceId,
      householdId,
      type: 'camera',
      name: parsed.data.name,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });

    await tx.insert(cameras).values({
      deviceId,
      model: 'Tablet',
      snapshotUrlEnc: null,
      rtspUrlEnc: null,
      sdHttpUrlEnc: null,
      go2rtcStreamId: streamId,
    });

    const pairingSecret = randomBytes(32).toString('hex');
    await tx.insert(tabletAgents).values({
      deviceId,
      pairingSecretEnc: encrypt(pairingSecret),
      status: 'unpaired',
    });
  });

  revalidatePath('/dashboard/cameras');
  return { success: true, deviceId };
}

// ── Verificación de acceso a cámara especial ──────────────────────────────────

export async function verifyTabletAccess(
  username: string,
  password: string,
): Promise<{ ok: boolean }> {
  if (await isSectionDenied('cameras')) return { ok: false };
  const { env } = await import('@/lib/env');
  const expectedUser = env.TABLET_ACCESS_USER ?? '';
  const expectedPass = env.TABLET_ACCESS_PASSWORD ?? '';
  if (!expectedUser || !expectedPass) return { ok: false };
  // Resúmenes SHA-256 de ambos lados: misma longitud siempre, y la comparación
  // no termina antes según cuánto se haya acertado.
  const userOk = timingSafeEqual(sha256(username), sha256(expectedUser));
  const passOk = timingSafeEqual(sha256(password), sha256(expectedPass));
  return { ok: userOk && passOk };
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}
