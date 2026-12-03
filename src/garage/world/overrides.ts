/*
 * Generic override loader for code-built models (the Blender round trip, docs/garage/ASSET-ROUNDTRIP.md).
 *
 * /garage/models/overrides/manifest.json maps the name of a node the game builds in code to a GLB:
 *
 *   { "overrides": { "oil_pan": "oil_pan.glb",
 *                    "oil_ratchet": { "file": "oil_ratchet.glb", "keep": ["head", "grip"] } } }
 *
 * After the features have built their props, applyOverrides() finds each named node and swaps its VISUAL
 * children for the GLB's nodes. The node itself keeps its name, parent, position, rotation and scale, so the
 * code that moves it keeps working. GLB coordinates are the node's LOCAL space (units m, Y up, origin = the node's
 * origin). Pick boxes (material.visible = false) are never touched.
 *
 * `keep` lists child names the task code animates or reads (a cap that spins, a lever that turns). Such a child
 * stays the same object (same transform, same reference in the feature) and only takes the geometry and material
 * of the GLB node with the same name (or its children, for a group). A kept name with no match in the GLB is left
 * as the code built it. With no manifest entries nothing changes: an empty manifest is the shipped state.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { skipReason } from './scene-rules.ts';

export interface OverrideEntry {
  file: string;
  keep: string[];
}
export interface OverridePack {
  entries: Map<string, { entry: OverrideEntry; scene: THREE.Object3D }>;
  failed: string[];
}

export const EMPTY_OVERRIDES = (): OverridePack => ({ entries: new Map(), failed: [] });

/** Accepts `"name": "file.glb"` and `"name": { file, keep }`. Anything malformed is dropped. */
export function parseManifest(json: unknown): Map<string, OverrideEntry> {
  const out = new Map<string, OverrideEntry>();
  const table = (json as { overrides?: Record<string, unknown> } | null)?.overrides;
  if (!table || typeof table !== 'object') return out;
  for (const [name, v] of Object.entries(table)) {
    if (typeof v === 'string' && v) out.set(name, { file: v, keep: [] });
    else if (v && typeof v === 'object') {
      const o = v as { file?: unknown; keep?: unknown };
      if (typeof o.file === 'string' && o.file)
        out.set(name, {
          file: o.file,
          keep: Array.isArray(o.keep) ? o.keep.filter((k): k is string => typeof k === 'string') : [],
        });
    }
  }
  return out;
}

/** Fetch the manifest and the GLBs it names. Never throws: a missing manifest is an empty pack. */
export async function loadOverrides(base: string, signal?: AbortSignal): Promise<OverridePack> {
  const pack = EMPTY_OVERRIDES();
  let manifest: Map<string, OverrideEntry>;
  try {
    const res = await fetch(`${base}models/overrides/manifest.json`, { signal });
    if (!res.ok) return pack;
    manifest = parseManifest(await res.json());
  } catch (err) {
    if (signal?.aborted) throw err;
    return pack;
  }
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  await Promise.all(
    [...manifest].map(async ([name, entry]) => {
      try {
        const gltf = await loader.loadAsync(`${base}models/overrides/${entry.file}`);
        pack.entries.set(name, { entry, scene: unwrapRoot(gltf.scene, name) });
      } catch (err) {
        if (signal?.aborted) throw err;
        pack.failed.push(name);
        console.warn(`[garage] override "${name}" (${entry.file}) failed to load`, err);
      }
    }),
  );
  return pack;
}

/**
 * A remodelled file may carry the root as one wrapper node named like the override target (the per-item GLBs of the
 * scene exporter do). Unwrap it: the wrapper's children become the replacement, its transform baked in.
 */
export function unwrapRoot(scene: THREE.Object3D, name: string): THREE.Object3D {
  if (scene.children.length !== 1 || scene.children[0].name !== name) return scene;
  const wrap = scene.children[0];
  wrap.updateMatrix();
  const out = new THREE.Group();
  for (const g of [...wrap.children]) {
    g.applyMatrix4(wrap.matrix);
    out.add(g);
  }
  return out;
}

const isMesh = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true;

/** Never removed by a swap: pick boxes, ghosts, rings, lights, particles, shader effects (see scene-rules.ts). */
const isHelper = (o: THREE.Object3D): boolean => skipReason(o) !== null;

export interface SwapResult {
  removed: number;
  added: number;
  kept: string[];
}

/**
 * Swap the visual children of `root` for the nodes of `replacement` (see the file header). Mutates both:
 * the replacement's nodes are moved into `root`. Pure three.js, no DOM, so the unit test runs it in Node.
 */
export function swapVisuals(root: THREE.Object3D, replacement: THREE.Object3D, keep: readonly string[]): SwapResult {
  const keepSet = new Set(keep);
  const result: SwapResult = { removed: 0, added: 0, kept: [] };

  // 1. Pair every kept node of the code model with the GLB node of the same name (first match, used once).
  const anchors: [THREE.Object3D, THREE.Object3D][] = [];
  const consumed = new Set<THREE.Object3D>();
  root.traverse((anchor) => {
    if (anchor === root || !keepSet.has(anchor.name)) return;
    const src = replacement.getObjectByName(anchor.name);
    if (!src || src === replacement || consumed.has(src)) return;
    consumed.add(src);
    anchors.push([anchor, src]);
  });
  // Every node that carries a kept name is protected, paired with a GLB node or not (unpaired ones stay as the code built them).
  const anchorSet = new Set<THREE.Object3D>();
  root.traverse((n) => {
    if (n !== root && keepSet.has(n.name)) anchorSet.add(n);
  });
  const hasConsumed = (o: THREE.Object3D): boolean => {
    let hit = false;
    o.traverse((c) => {
      if (consumed.has(c)) hit = true;
    });
    return hit;
  };

  // 2. Strip: remove every visual that is not a helper, not a kept node and not on the way to one.
  const strip = (node: THREE.Object3D): void => {
    for (const ch of [...node.children]) {
      if (isHelper(ch) || anchorSet.has(ch)) continue;
      let onTheWay = false;
      for (const a of anchorSet) if (ch !== a && isAncestor(ch, a)) onTheWay = true;
      if (onTheWay) strip(ch);
      else {
        node.remove(ch);
        result.removed++;
      }
    }
  };
  strip(root);
  // A kept group also drops its own visual children (it keeps nested kept nodes and helpers).
  for (const [anchor, src] of anchors) {
    result.kept.push(anchor.name);
    if (isMesh(anchor) && isMesh(src)) {
      anchor.geometry = src.geometry;
      anchor.material = src.material;
      continue;
    }
    strip(anchor);
    if (isMesh(src) && !isMesh(anchor)) anchor.add(src.clone(false));
    else
      for (const ch of [...src.children]) {
        if (consumed.has(ch) || hasConsumed(ch)) continue; // that one is a kept node elsewhere: it stays the code's object
        anchor.add(ch);
      }
  }

  // 3. The GLB's own remaining nodes become children of the root.
  for (const ch of [...replacement.children]) {
    if (consumed.has(ch) || hasConsumed(ch) || ch.parent !== replacement) continue;
    root.add(ch);
    result.added++;
  }
  root.userData.overridden = true;
  return result;
}

function isAncestor(a: THREE.Object3D, d: THREE.Object3D): boolean {
  for (let p = d.parent; p; p = p.parent) if (p === a) return true;
  return false;
}

/** Apply a loaded pack to the scene. Returns the names that were swapped (for a dev log). */
export function applyOverrides(scene: THREE.Object3D, pack: OverridePack): string[] {
  const done: string[] = [];
  for (const [name, { entry, scene: glb }] of pack.entries) {
    const target = scene.getObjectByName(name);
    if (!target) {
      console.warn(`[garage] override "${name}": no node with that name in the scene`);
      continue;
    }
    swapVisuals(target, glb, entry.keep);
    done.push(name);
  }
  return done;
}

/**
 * Features add some objects to the scene without a name (the wall rack's rails and pegs). Give each a stable
 * name from its position among the unnamed top-level children (`anon_00`, `anon_01`, ...), so the scene exporter
 * and the override manifest can point at it. Stable as long as the build order of the features does not change.
 */
export function nameAnonymousRoots(scene: THREE.Object3D): void {
  let n = 0;
  for (const ch of scene.children) if (!ch.name) ch.name = `anon_${String(n++).padStart(2, '0')}`;
}
