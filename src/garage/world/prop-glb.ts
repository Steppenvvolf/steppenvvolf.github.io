/*
 * Packing bench props as GLB files (one per item, /garage/models/props/<id>.glb). They are fetched
 * and decoded during the loading screen next to the bike and the room; a file that fails to load is
 * simply absent and the feature falls back to the coded model of that item. The decoded scenes wait
 * in a small registry that pack-props.ts reads when the packing feature is built.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/** Item ids that have a GLB, with the file size in bytes (loading progress is counted from these). */
export const PROP_GLB_BYTES: Readonly<Record<string, number>> = {
  helmet: 187860,
  gloves: 140956,
  water: 92352,
  extra_water: 113936,
  first_aid: 116456,
  tool_roll: 137580,
  map_journal: 125300,
  food: 113816,
  rain_layer: 118260,
  bedroll: 122452,
  flashlight: 110524,
  compass: 119900,
  multitool: 147504,
  camp_pot: 131052,
  coffee: 101956,
  book: 101024,
  patch: 119300,
  flask: 105868,
  // Task props and the tool cart (B4R, Smart Mesh P2); ids match the GLB file names.
  t_oil_pan: 63504,
  t_drain_bolt: 42980,
  t_ratchet: 55348,
  t_filter_new: 66088,
  t_filter_box: 49924,
  t_filter_slim: 59232,
  t_rag: 53156,
  t_oil_bottle: 54660,
  t_gear_bottle: 38008,
  t_oil_cap: 18244,
  t_funnel: 26508,
  t_plug_new: 73832,
  t_plug_worn: 78636,
  t_plug_boot: 34400,
  t_valve: 17436,
  // Hard-surface props modelled by script (no mesh import), b4r/hard.py, procedural materials baked to 3 textures.
  t_latch_base: 23268,
  t_latch_lever: 20008,
  t_plug_socket: 67596,
  t_plug_socket_wide: 68716,
  t_air_new: 112604,
  t_air_old: 100420,
  t_fd_plate: 42516,
  t_fd_cover: 41452,
  // Mesh props with a local retopo and bake (gauge, wash gun, work lamp, tool cart).
  t_gauge: 119300,
  t_wash_gun: 130840,
  t_work_lamp: 397276,
  t_cart: 355332,
  // Ball corner (docs/garage/BALLS-PLAN.md): two balls baked from the downloaded models, hoop, wall holder, goal decal.
  ball_basket: 354180,
  ball_soccer: 76568,
  ball_holder: 18828,
  ball_hoop: 51076,
  ball_goal: 130688,
};

export const PROP_GLB_TOTAL_BYTES = Object.values(PROP_GLB_BYTES).reduce((n, b) => n + b, 0);

export type PropScenes = Map<string, THREE.Group>;

let registry: PropScenes = new Map();

/** Replace the registry (called once per game start with what the loading screen fetched). */
export function setPropScenes(scenes: PropScenes): void {
  registry = scenes;
}

/** The decoded scene of an item, or undefined when its file did not load. Callers clone it. */
export function propScene(id: string): THREE.Group | undefined {
  return registry.get(id);
}

async function loadOne(
  url: string,
  expected: number,
  onBytes: (n: number) => void,
  signal?: AbortSignal,
): Promise<THREE.Group> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  let data: ArrayBuffer;
  let counted = 0;
  const count = (n: number) => {
    // Never count past the size in the register: the total must stay a true upper bound.
    const room = Math.max(0, expected - counted);
    const add = Math.min(n, room);
    counted += add;
    if (add) onBytes(add);
  };
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      count(value.length);
    }
    const all = new Uint8Array(got);
    let at = 0;
    for (const c of chunks) {
      all.set(c, at);
      at += c.length;
    }
    data = all.buffer;
  } else {
    data = await res.arrayBuffer();
    count(data.byteLength);
  }
  count(Math.max(0, expected - counted));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(data, url.slice(0, url.lastIndexOf('/') + 1));
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return gltf.scene;
}

/**
 * Fetch every prop GLB in parallel. `onBytes` gets the bytes just received. Failures are collected
 * (never thrown): the feature uses its coded model for those ids.
 */
export async function loadPropScenes(
  base: string,
  onBytes: (n: number) => void,
  signal?: AbortSignal,
): Promise<{ scenes: PropScenes; failed: string[] }> {
  const scenes: PropScenes = new Map();
  const failed: string[] = [];
  await Promise.all(
    Object.entries(PROP_GLB_BYTES).map(async ([id, bytes]) => {
      let counted = 0;
      const tally = (n: number) => {
        counted += n;
        onBytes(n);
      };
      try {
        const scene = await loadOne(`${base}models/props/${id}.glb`, bytes, tally, signal);
        // Round trip: the dev scene exporter (dev/scene-export.ts) reads this to name the source file of a prop.
        scene.userData.glbSource = `prop:${id}.glb`;
        scenes.set(id, scene);
      } catch (err) {
        if (signal?.aborted) throw err;
        failed.push(id);
        onBytes(Math.max(0, bytes - counted));
      }
    }),
  );
  return { scenes, failed };
}

/** Free the GPU side of decoded scenes that were never handed to a feature. */
export function disposePropScenes(scenes: PropScenes): void {
  for (const scene of scenes.values()) {
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        for (const v of Object.values(mat)) if ((v as THREE.Texture | undefined)?.isTexture) (v as THREE.Texture).dispose();
        mat.dispose();
      }
    });
  }
}
