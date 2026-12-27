/**
 * Niveles que admite el firmware de las cámaras yi-hack. Aparte de
 * `camera-detection.ts` porque el diálogo del navegador también los usa y aquel
 * arrastra el cliente HTTP de Node.
 */

/** Umbral de ruido en dB: cuanto más bajo, con menos ruido salta. */
export const SOUND_THRESHOLDS = [30, 35, 40, 45, 50, 60, 70, 80, 90] as const;
export type SoundThreshold = (typeof SOUND_THRESHOLDS)[number];

export const MOTION_LEVELS = ['low', 'medium', 'high'] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];

/** A qué reacciona la cámara: cualquier movimiento, o lo que clasifica su IA. */
export type DetectionMode = 'motion' | 'human' | 'animal' | 'vehicle';

export interface DetectionSettings {
  soundEnabled: boolean;
  /** `null` si la cámara tiene un valor que no es de la lista. */
  soundThreshold: SoundThreshold | null;
  motionSensitivity: MotionLevel | null;
  modes: DetectionMode[];
}

export interface DetectionPatch {
  soundEnabled?: boolean;
  soundThreshold?: SoundThreshold;
  motionSensitivity?: MotionLevel;
}
