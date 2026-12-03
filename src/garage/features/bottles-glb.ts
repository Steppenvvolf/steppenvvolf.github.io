/*
 * The nine shelf bottles as one GLB (/garage/models/props/bottles/bottles.glb). Each drink is a node
 * `bottle_<id>` whose origin is the centre of its base (y up, front facing +Z, metres), with four
 * children: `<id>_glass`, `<id>_liquid`, `<id>_cap` and `<id>_label` (a strip with 0..1 uvs; the node
 * extras `lw` and `lh` hold its size in metres). Materials in the file are placeholders: the
 * code gives the glass, the liquid, the cap and the label their real look. The file is fetched when the
 * shelf is built; until it arrives, or if it fails, the coded bottles stay on the shelf.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const BOTTLE_GLB_PATH = 'models/props/bottles/bottles.glb';

export type BottlePart = 'glass' | 'liquid' | 'cap' | 'label';

let model: THREE.Group | undefined;
let pending: Promise<THREE.Group | null> | undefined;
const waiters = new Set<(g: THREE.Group) => void>();

/** Fetch and decode the file once. Resolves null on any failure (callers keep the coded bottles). */
export function loadBottleModel(base: string, signal?: AbortSignal): Promise<THREE.Group | null> {
  if (model) return Promise.resolve(model);
  pending ??= (async () => {
    try {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync(`${base}${BOTTLE_GLB_PATH}`);
      if (signal?.aborted) return null;
      model = gltf.scene;
      model.userData.glbSource = `prop:${BOTTLE_GLB_PATH.replace(/^.*models\/props\//, '')}`;
      for (const w of waiters) w(model);
      waiters.clear();
      return model;
    } catch {
      pending = undefined;
      return null;
    }
  })();
  return pending;
}

/** The decoded bottle scene, or undefined until it has loaded. Clone nodes, never move the originals. */
export const getBottleModel = (): THREE.Group | undefined => model;

/** Call `cb` once the model is there (at once when it already is). Returns an unsubscribe. */
export function onBottleModel(cb: (g: THREE.Group) => void): () => void {
  if (model) {
    cb(model);
    return () => {};
  }
  waiters.add(cb);
  return () => waiters.delete(cb);
}

/** The node of one bottle in the decoded scene (origin at the base centre). */
export const bottleNode = (g: THREE.Object3D, id: string): THREE.Object3D | undefined =>
  g.getObjectByName(`bottle_${id}`);

/** The mesh of one part of a bottle node. */
export function bottlePart(node: THREE.Object3D, id: string, part: BottlePart): THREE.Mesh | undefined {
  const m = node.getObjectByName(`${id}_${part}`);
  return m && (m as THREE.Mesh).isMesh ? (m as THREE.Mesh) : undefined;
}
