/*
 * What counts as "not a model" in the garage scene: lights, cameras, ink and highlight hulls, pick boxes,
 * ghosts and beacon rings, particles, shader effects, occluders. One rule set, two users:
 *  - dev/scene-export.ts leaves these out of garage-scene.glb and the per-item GLBs;
 *  - world/overrides.ts never removes them when it swaps the visual children of a code-built node.
 * Pure three.js, no DOM.
 */
import * as THREE from 'three';

const SKIP_NAME = /(^|_)(pick|ghost|collider|beacon|halo|ring|pool)(_|$)/i;

const matsOf = (m: THREE.Mesh): THREE.Material[] => (Array.isArray(m.material) ? m.material : [m.material]);

/** A reason string when `o` is not part of the remodellable model, else null. */
export function skipReason(o: THREE.Object3D): string | null {
  const any = o as THREE.Object3D & Record<string, unknown>;
  if (any.isLight) return 'light';
  if (any.isCamera) return 'camera';
  if (any.isPoints) return 'points';
  if (any.isSprite) return 'sprite';
  if (any.isLine) return 'line';
  if (any.isSkeletonHelper) return 'helper';
  if (o.userData.isOutline) return 'outline';
  if (o.userData.isOverlay) return 'overlay';
  const hit = o.name ? SKIP_NAME.exec(o.name) : null;
  if (hit) return `named-${hit[2].toLowerCase()}`;
  if (any.isMesh) {
    const mats = matsOf(o as THREE.Mesh);
    if (mats.every((m) => m.visible === false)) return 'invisible-pick';
    if (mats.some((m) => (m as THREE.ShaderMaterial).isShaderMaterial)) return 'shader';
    if (mats.every((m) => m.name.startsWith('occ'))) return 'occluder';
    if (mats.every((m) => m.transparent && m.opacity === 0)) return 'invisible-pick';
    // Ghost silhouettes, beacon rings and glows: flat, transparent, never writing depth, no texture.
    if (
      mats.every((m) => {
        const b = m as THREE.MeshBasicMaterial;
        return b.isMeshBasicMaterial && m.transparent && !m.depthWrite && !b.map;
      })
    )
      return 'ghost-like';
  }
  return null;
}
