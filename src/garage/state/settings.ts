import type { Settings, StorageLike } from './types.ts';
import { isRecord } from './graph.ts';
import { settingsKey } from './save.ts';

export const defaultSettings: Readonly<Settings> = Object.freeze({
  muted: false,
  masterVolume: 0.8,
  musicVolume: 0.6,
  sfxVolume: 0.8,
  lookSensitivity: 1,
  touchLookSensitivity: 1,
  invertY: false,
  pointerLock: false,
  textScale: 1,
  reducedMotion: 'system',
  fov: 90,
  cameraShake: true,
  quality: 'auto',
  hints: true,
  assisted: false,
  haptics: true,
});

const TEXT_SCALES = [1, 1.15, 1.3] as const;

function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function num(v: unknown, d: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : d;
}
function oneOf<T extends string>(v: unknown, options: readonly T[], d: T): T {
  return typeof v === 'string' && (options as readonly string[]).includes(v)
    ? (v as T)
    : d;
}

/** Field by field: anything invalid falls back to its default. Unknown keys are dropped. */
export function validateSettings(raw: unknown): Settings {
  const d = defaultSettings;
  const r = isRecord(raw) ? raw : {};
  const scale = TEXT_SCALES.find((s) => s === r.textScale) ?? d.textScale;
  return {
    muted: bool(r.muted, d.muted),
    masterVolume: num(r.masterVolume, d.masterVolume, 0, 1),
    musicVolume: num(r.musicVolume, d.musicVolume, 0, 1),
    sfxVolume: num(r.sfxVolume, d.sfxVolume, 0, 1),
    lookSensitivity: num(r.lookSensitivity, d.lookSensitivity, 0.25, 3),
    touchLookSensitivity: num(
      r.touchLookSensitivity,
      d.touchLookSensitivity,
      0.25,
      3,
    ),
    invertY: bool(r.invertY, d.invertY),
    pointerLock: bool(r.pointerLock, d.pointerLock),
    textScale: scale,
    reducedMotion: oneOf(
      r.reducedMotion,
      ['system', 'on', 'off'] as const,
      d.reducedMotion,
    ),
    fov: num(r.fov, d.fov, 60, 110),
    cameraShake: bool(r.cameraShake, d.cameraShake),
    quality: oneOf(r.quality, ['auto', 'low', 'high'] as const, d.quality),
    hints: bool(r.hints, d.hints),
    assisted: bool(r.assisted, d.assisted),
    haptics: bool(r.haptics, d.haptics),
  };
}

export function loadSettings(
  storage: StorageLike | null | undefined,
  brandId: string,
): Settings {
  if (!storage) return { ...defaultSettings };
  try {
    const text = storage.getItem(settingsKey(brandId));
    if (!text) return { ...defaultSettings };
    return validateSettings(JSON.parse(text));
  } catch {
    return { ...defaultSettings };
  }
}

/** Returns false when storage refused the write. */
export function saveSettings(
  storage: StorageLike | null | undefined,
  brandId: string,
  s: Settings,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(settingsKey(brandId), JSON.stringify(validateSettings(s)));
    return true;
  } catch {
    return false;
  }
}
