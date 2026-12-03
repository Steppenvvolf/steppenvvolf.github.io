/*
 * Task props as GLB files. The files are fetched on the loading screen by world/prop-glb.ts (the same loader
 * and byte table as the packing bench items); this file only turns a decoded scene into a prop: materials are
 * cloned (reflection map like the bike, flat shadows, no pick), every geometry, material and texture goes
 * through the feature disposer, and the meshes come back so the caller can add the ink outline or a highlight
 * hull. A missing file returns null: the caller keeps its coded model.
 */
import * as THREE from 'three';
import type { FeatureContext } from './api.ts';
import { propScene } from '../world/prop-glb.ts';

/** The reflection map the bike already carries (null before the bike exists). */
export function sceneEnvMap(scene: THREE.Scene): THREE.Texture | null {
  let env: THREE.Texture | null = null;
  scene.traverse((o) => {
    if (env) return;
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const std = mat as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial && std.envMap) {
        env = std.envMap;
        return;
      }
    }
  });
  return env;
}

export interface GlbPart {
  root: THREE.Object3D;
  meshes: THREE.Mesh[];
}

export interface GlbPartOptions {
  /** Ink outline on every mesh (the art pass reaches it through the kit). */
  ink?: boolean;
  /** Name of the first mesh (gameplay and tests look meshes up by name). */
  name?: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  /** Uniform scale, or per axis. */
  scale?: number | [number, number, number];
  /** Material tint (multiplied into the base colour of every material clone). */
  tint?: number;
}

/** True when the file of this id decoded (so a feature can skip its coded geometry). */
export const hasGlb = (id: string): boolean => propScene(id) !== undefined;

/** Put a clone of the GLB `id` under `parent`. Null when the file is not there. */
export function glbPart(
  ctx: FeatureContext,
  id: string,
  parent: THREE.Object3D,
  o: GlbPartOptions = {},
): GlbPart | null {
  const src = propScene(id);
  if (!src) return null;
  const root = src.clone(true);
  const meshes: THREE.Mesh[] = [];
  const done = new Map<THREE.Material, THREE.Material>();
  const env = sceneEnvMap(ctx.scene);
  root.traverse((n) => {
    const m = n as THREE.Mesh;
    if (!m.isMesh) return;
    ctx.disposer.track(m.geometry);
    const swap = (old: THREE.Material): THREE.Material => {
      let c = done.get(old);
      if (c) return c;
      c = ctx.disposer.track(old.clone());
      const std = c as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        std.envMap = env;
        std.envMapIntensity = std.metalness > 0.5 ? 0.7 : 0.35;
        if (o.tint !== undefined) std.color.multiply(new THREE.Color(o.tint));
        const seen = new Set<THREE.Texture>();
        for (const v of Object.values(std)) {
          const t = v as THREE.Texture | null;
          if (t && t.isTexture && !seen.has(t)) {
            seen.add(t);
            ctx.disposer.track(t);
          }
        }
      }
      done.set(old, c);
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    m.castShadow = false;
    m.receiveShadow = false;
    m.raycast = () => {};
    meshes.push(m);
  });
  if (!meshes.length) return null;
  if (o.name) meshes[0].name = o.name;
  if (o.pos) root.position.set(...o.pos);
  if (o.rot) root.rotation.set(...o.rot);
  if (o.scale !== undefined) {
    if (typeof o.scale === 'number') root.scale.setScalar(o.scale);
    else root.scale.set(...o.scale);
  }
  parent.add(root);
  if (o.ink) for (const m of meshes) ctx.kit.addInk(m, 'prop');
  return { root, meshes };
}

/**
 * Replace the coded children of `host` with the GLB `id` (children listed in `keep` stay: moving gauges,
 * fluid discs, marks the gameplay reads). Returns null, with the coded model untouched, when the file is missing.
 * The coded geometry was tracked by the disposer when it was built, so removing it leaks nothing.
 */
export function swapCoded(
  ctx: FeatureContext,
  id: string,
  host: THREE.Object3D,
  o: GlbPartOptions = {},
  keep: readonly THREE.Object3D[] = [],
): GlbPart | null {
  if (!hasGlb(id)) return null;
  const old = host.children.filter((c) => !keep.includes(c));
  const part = glbPart(ctx, id, host, o);
  if (!part) return null;
  for (const c of old) c.removeFromParent();
  return part;
}
