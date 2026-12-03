/*
 * Material registry: named looks (chrome, polished alloy, painted clearcoat, glass, rubber, leather,
 * emissive lamp) with allowed ranges, applied by material name. It does not create materials and never
 * changes the material class (no program swaps): it clamps and tunes what the GLB already carries, so a
 * remodelled bike exported from Blender (KHR_materials_clearcoat / sheen / ior / specular) keeps its authored
 * values inside sane limits and only gets the reflection strength and the cheap-glass rules of this game.
 * Pure data plus one apply function; the tests need no WebGL.
 */
import * as THREE from 'three';

export type PresetId =
  | 'chrome'
  | 'alloy'
  | 'paint'
  | 'glass'
  | 'rubber'
  | 'leather'
  | 'lamp'
  | 'atlas';

type Range = readonly [number, number];

export interface MaterialPreset {
  /** envMapIntensity. */
  env: number;
  /** Allowed ranges. The authored value is kept when inside, clamped when outside. */
  roughness?: Range;
  metalness?: Range;
  clearcoat?: Range;
  clearcoatRoughness?: Range;
  specularIntensity?: Range;
  /** Cloth lobe, physical materials on the high tier only. */
  sheen?: { amount: number; roughness: number; color: number };
  /** Glass: blended, never writes depth, never uses the transmission pass (a second full scene render). */
  cheapGlass?: boolean;
}

export const PRESETS: Record<PresetId, MaterialPreset> = {
  chrome: { env: 1.25, roughness: [0.02, 0.22], metalness: [0.9, 1] },
  alloy: { env: 0.95, roughness: [0.18, 0.42], metalness: [0.85, 1] },
  paint: {
    env: 0.7,
    roughness: [0.2, 0.55],
    clearcoat: [0.7, 1],
    clearcoatRoughness: [0.04, 0.14],
  },
  glass: {
    env: 1.3,
    roughness: [0, 0.08],
    metalness: [0, 0],
    specularIntensity: [1, 1],
    cheapGlass: true,
  },
  rubber: { env: 0.15, roughness: [0.85, 1], metalness: [0, 0.05] },
  leather: {
    env: 0.12,
    roughness: [0.45, 0.8],
    metalness: [0, 0],
    specularIntensity: [0.05, 0.3],
    sheen: { amount: 0.5, roughness: 0.5, color: 0x3a342e },
  },
  lamp: { env: 0 },
  // The bike atlas bakes metal and rough regions into maps: keep it as it was.
  atlas: { env: 0.55 },
};

const RULES: [RegExp, PresetId][] = [
  [/chrome|mirror|stud|bolt|exhaust|pipe/i, 'chrome'],
  [/glass|windscreen|windshield|lens|visor/i, 'glass'],
  [/paint|tank|fender|fairing/i, 'paint'],
  [/rubber|tyre|tire|grip/i, 'rubber'],
  [/leather|saddle|seat/i, 'leather'],
  [/lamp|emissive|bulb/i, 'lamp'],
  [/alloy|aluminium|aluminum|steel|engine|polished/i, 'alloy'],
  [/atlas/i, 'atlas'],
];

/** Preset for a material by name (and the userData tags the bike code sets). null = leave untouched. */
export function classifyMaterial(
  name: string,
  userData: Record<string, unknown> = {},
): PresetId | null {
  if (userData.mirrorGlass) return 'chrome';
  if (userData.leatherBlack) return 'leather';
  for (const [re, id] of RULES) if (re.test(name)) return id;
  return null;
}

export function clampTo(v: number, r: Range): number {
  return Math.min(r[1], Math.max(r[0], v));
}

export interface ApplyOptions {
  /** Low tier skips the cloth lobe (extra shader work per pixel). */
  tier?: 'low' | 'high';
  /** Overrides the preset env strength (the scene dial, e.g. 0.55 on the bike atlas). */
  env?: number;
}

/**
 * Tune one material. Only touches properties the material class has; a plain
 * MeshStandardMaterial is never turned into a physical one.
 */
export function applyPreset(
  mat: THREE.MeshStandardMaterial,
  id: PresetId,
  opts: ApplyOptions = {},
): void {
  const p = PRESETS[id];
  mat.envMapIntensity = opts.env ?? p.env;
  if (id !== 'atlas') {
    if (p.roughness) mat.roughness = clampTo(mat.roughness, p.roughness);
    if (p.metalness) mat.metalness = clampTo(mat.metalness, p.metalness);
  }
  const phys = mat as THREE.MeshPhysicalMaterial;
  if (phys.isMeshPhysicalMaterial) {
    if (p.clearcoat) phys.clearcoat = clampTo(phys.clearcoat, p.clearcoat);
    if (p.clearcoatRoughness && phys.clearcoat > 0)
      phys.clearcoatRoughness = clampTo(
        phys.clearcoatRoughness,
        p.clearcoatRoughness,
      );
    if (p.specularIntensity)
      phys.specularIntensity = clampTo(
        phys.specularIntensity,
        p.specularIntensity,
      );
    if (p.sheen && opts.tier !== 'low') {
      phys.sheen = p.sheen.amount;
      phys.sheenRoughness = p.sheen.roughness;
      phys.sheenColor.setHex(p.sheen.color);
    }
    if (p.cheapGlass) phys.transmission = 0;
  }
  if (p.cheapGlass) {
    mat.transparent = true;
    mat.depthWrite = false;
  }
  mat.needsUpdate = true;
}

export type ToneMappingName = 'aces' | 'agx' | 'neutral';

const TONE: Record<ToneMappingName, THREE.ToneMapping> = {
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
};

/** `?tm=aces|agx|neutral` for A/B by hand; anything else is the shipped default. */
export function toneMappingFor(
  query: string | null | undefined,
  fallback: ToneMappingName = 'aces',
): THREE.ToneMapping {
  const k = (query ?? '').toLowerCase();
  return TONE[(k in TONE ? k : fallback) as ToneMappingName];
}
