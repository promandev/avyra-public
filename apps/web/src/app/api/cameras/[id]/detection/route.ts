/**
 * Niveles de detección de una cámara yi-hack.
 *
 * GET /api/cameras/[id]/detection → valores actuales, leídos de la cámara
 * PUT /api/cameras/[id]/detection → { soundEnabled?, soundThreshold?, motionSensitivity? }
 */
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { getDb, cameras, devices } from '@pradomotica/db';
import { auth } from '@/lib/auth';
import { TABLET_CAMERA_MODEL, verifyCameraAccess, verifyCameraManage } from '@/lib/camera-access';
import {
  cameraHttpBase,
  parseDetectionPatch,
  readDetection,
  writeDetection,
  type DetectionResult,
} from '@/lib/camera-detection';
import { decrypt } from '@/lib/crypto';

type Context = { params: Promise<{ id: string }> };

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

/** La raíz HTTP de la cámara, o la respuesta de error si no se puede usar. */
async function resolveCamera(id: string): Promise<string | NextResponse> {
  const session = await auth();
  if (!session?.user?.id) return fail('unauthorized', 401);
  if (!(await verifyCameraAccess(id, session.user.id))) return fail('not_found', 404);
  if (!(await verifyCameraManage(id, session.user.id))) return fail('forbidden', 403);

  const [row] = await getDb()
    .select({
      model: cameras.model,
      sdHttpUrlEnc: cameras.sdHttpUrlEnc,
      snapshotUrlEnc: cameras.snapshotUrlEnc,
      rtspUrlEnc: cameras.rtspUrlEnc,
      enabled: devices.enabled,
    })
    .from(cameras)
    .innerJoin(devices, eq(cameras.deviceId, devices.id))
    .where(eq(cameras.deviceId, id))
    .limit(1);
  if (!row || !row.enabled || row.model === TABLET_CAMERA_MODEL) return fail('not_found', 404);

  const encUrl = row.sdHttpUrlEnc ?? row.snapshotUrlEnc ?? row.rtspUrlEnc;
  if (!encUrl) return fail('unsupported', 422);
  let base: string | null = null;
  try {
    base = cameraHttpBase(decrypt(encUrl));
  } catch {
    // URL cifrada con otra clave: se trata como inservible.
  }
  return base ?? fail('unsupported', 422);
}

function respond(result: DetectionResult) {
  if (result.ok) return NextResponse.json(result.settings);
  return fail(result.error, result.error === 'unsupported' ? 422 : 502);
}

export async function GET(_req: NextRequest, { params }: Context) {
  const camera = await resolveCamera((await params).id);
  return typeof camera === 'string' ? respond(await readDetection(camera)) : camera;
}

export async function PUT(req: NextRequest, { params }: Context) {
  const camera = await resolveCamera((await params).id);
  if (typeof camera !== 'string') return camera;
  const patch = parseDetectionPatch(await req.json().catch(() => null));
  if (!patch) return fail('invalid', 400);
  return respond(await writeDetection(camera, patch));
}
