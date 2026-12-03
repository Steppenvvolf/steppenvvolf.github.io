/*
 * Props of the packing task, built in code: the eighteen items laid out on the
 * packing bench (each a pick target with its own highlight), the five fictional
 * bottles and the flask on the memory shelf, and the fill meshes that show on
 * the bike's saddlebags and rack. Low poly with small bevels, merged per
 * material, colours taken from the item icons. No labels with real brands.
 *
 * Each item prefers its GLB (world/prop-glb.ts, fetched on the loading screen): modelled at real
 * size, origin at the middle of the footprint on the floor, front facing -x. The coded builders
 * below are the fallback when a file did not load.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BOTTLE_IDS, FLASK_LIQUID, LABELS, layoutSlots } from './bottles-model.ts';
import type { FeatureContext } from './api.ts';
import { lathe } from './oil-models.ts';
import { PAL } from '../world/palette.ts';
import { propScene } from '../world/prop-glb.ts';

const HALF_PI = Math.PI / 2;

type V3 = [number, number, number];

/** Surface the items rest on (top of the packing bench). */
export const BENCH_Y = 0.9;
/** Items are drawn a little larger than life so they read from across the room. */
const BENCH_SCALE = 1.3;

export interface ItemProp {
  id: string;
  group: THREE.Group;
  /** Invisible, generous pick volume. */
  hit: THREE.Mesh;
  /** Where it rests on the bench (world). */
  home: THREE.Vector3;
  setHighlight(on: boolean): void;
  /** World position of the middle of the item, for projection. */
  center(out: THREE.Vector3): THREE.Vector3;
  /** Liquid tint for the flask (0 = empty). */
  setLiquid?(color: number | null): void;
}

/**
 * One model under construction. Parts keep their own colour as vertex colours and are merged into
 * at most three meshes per model (matte, glossy, metal): a handful of draw calls for the whole bench.
 */
class Parts {
  private by = new Map<'matte' | 'gloss' | 'metal', THREE.BufferGeometry[]>();
  constructor(
    private owner: { mats: Record<'matte' | 'gloss' | 'metal', THREE.Material> },
    readonly group: THREE.Group,
  ) {}
  private put(
    g: THREE.BufferGeometry,
    color: number,
    pos: V3,
    rot: V3,
    o: { rough?: number; metal?: number; emissive?: number; scale?: V3 },
  ) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...pos),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
      new THREE.Vector3(...(o.scale ?? [1, 1, 1])),
    );
    g.applyMatrix4(m);
    const flat = g.index ? g.toNonIndexed() : g;
    if (flat !== g) g.dispose();
    for (const k of Object.keys(flat.attributes)) if (k !== 'position' && k !== 'normal') flat.deleteAttribute(k);
    const col = new THREE.Color(color);
    if (o.emissive) col.set(o.emissive);
    const n = flat.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = col.r;
      arr[i * 3 + 1] = col.g;
      arr[i * 3 + 2] = col.b;
    }
    flat.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    const bucket = (o.metal ?? 0) >= 0.3 ? 'metal' : (o.rough ?? 1) <= 0.4 ? 'gloss' : 'matte';
    let list = this.by.get(bucket);
    if (!list) this.by.set(bucket, (list = []));
    list.push(flat);
  }
  box(
    color: number,
    size: V3,
    pos: V3,
    rot: V3 = [0, 0, 0],
    o: { r?: number; rough?: number; metal?: number; emissive?: number } = {},
  ) {
    const r = Math.min(o.r ?? 0.006, Math.min(...size) / 2 - 1e-4);
    this.put(new RoundedBoxGeometry(size[0], size[1], size[2], 2, r), color, pos, rot, o);
  }
  cyl(
    color: number,
    rt: number,
    rb: number,
    h: number,
    pos: V3,
    rot: V3 = [0, 0, 0],
    o: { seg?: number; rough?: number; metal?: number; scale?: V3; emissive?: number } = {},
  ) {
    this.put(new THREE.CylinderGeometry(rt, rb, h, o.seg ?? 14), color, pos, rot, o);
  }
  sph(
    color: number,
    r: number,
    pos: V3,
    o: { scale?: V3; rough?: number; metal?: number; seg?: number } = {},
  ) {
    this.put(new THREE.SphereGeometry(r, o.seg ?? 10, 8), color, pos, [0, 0, 0], o);
  }
  torus(
    color: number,
    r: number,
    tube: number,
    pos: V3,
    rot: V3 = [0, 0, 0],
    o: { rough?: number; metal?: number; scale?: V3; arc?: number } = {},
  ) {
    this.put(new THREE.TorusGeometry(r, tube, 5, 18, o.arc ?? Math.PI * 2), color, pos, rot, o);
  }
  geo(g: THREE.BufferGeometry, color: number, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], o: { rough?: number; metal?: number } = {}, scale?: V3) {
    this.put(g, color, pos, rot, { ...o, scale });
  }
  /** Merge per bucket and add the meshes (no raycast, no shadow). */
  finish(track: <T extends THREE.BufferGeometry>(g: T) => T): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [bucket, geos] of this.by) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(track(merged), this.owner.mats[bucket]);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.raycast = () => {};
      this.group.add(mesh);
      out.push(mesh);
    }
    this.by.clear();
    return out;
  }
}

/** The three vertex coloured materials shared by every prop of the task. */
function propMaterials(ctx: FeatureContext) {
  const mk = <T extends THREE.Material>(m: T) => ctx.disposer.track(m);
  return {
    matte: mk(new THREE.MeshLambertMaterial({ vertexColors: true })),
    gloss: mk(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.05 })),
    metal: mk(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.85 })),
  };
}

/** The reflection map the bike already carries (props get the same look treatment). Null before the bike exists. */
function sceneEnvMap(scene: THREE.Scene): THREE.Texture | null {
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

/**
 * Put a clone of the item's GLB under `parent`. Geometry stays shared with the decoded scene, materials
 * are cloned (reflection map, flat shadows, no pick) and every geometry, material and texture goes
 * through the disposer. Returns the meshes (at most three per item), or null when there is no GLB.
 */
function instantiateGlb(
  ctx: FeatureContext,
  id: string,
  parent: THREE.Object3D,
  env: THREE.Texture | null,
): THREE.Mesh[] | null {
  const src = propScene(id);
  if (!src) return null;
  const root = src.clone(true);
  const meshes: THREE.Mesh[] = [];
  const done = new Map<THREE.Material, THREE.Material>();
  const texes = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    ctx.disposer.track(m.geometry);
    const swap = (old: THREE.Material): THREE.Material => {
      let n = done.get(old);
      if (n) return n;
      n = ctx.disposer.track(old.clone());
      const std = n as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        std.envMap = env;
        std.envMapIntensity = std.metalness > 0.5 ? 0.7 : 0.35;
        // A lens material named so in the file glows like the coded flashlight did.
        if (old.name === 'lens') {
          std.emissive.setHex(0xffdc70);
          std.emissiveIntensity = 0.9;
        }
        for (const v of Object.values(std)) {
          const t = v as THREE.Texture | null;
          if (t && t.isTexture && !texes.has(t)) {
            texes.add(t);
            ctx.disposer.track(t);
          }
        }
      }
      done.set(old, n);
      return n;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    m.castShadow = false;
    m.receiveShadow = false;
    m.raycast = () => {};
    meshes.push(m);
  });
  if (!meshes.length) return null;
  parent.add(root);
  return meshes;
}

/**
 * Where the front (-x) surface of a model sits inside a window of the item, in `group` space:
 * the smallest x of the vertices with y in [yLo, yHi] and |z| below `halfZ`. The flask strips ride on it.
 */
function frontFaceX(meshes: THREE.Mesh[], group: THREE.Object3D, yLo: number, yHi: number, halfZ: number): number | null {
  let best = Infinity;
  const v = new THREE.Vector3();
  const rel = new THREE.Matrix4();
  for (const m of meshes) {
    rel.identity();
    for (let o: THREE.Object3D | null = m; o && o !== group; o = o.parent) rel.premultiply(o.matrix);
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel);
      if (v.y >= yLo && v.y <= yHi && Math.abs(v.z) <= halfZ && v.x < best) best = v.x;
    }
  }
  return Number.isFinite(best) ? best : null;
}

const C = {
  black: 0x1a1a1c,
  flame: PAL.flameOrange,
  flame2: 0xf2ca46,
  chrome: PAL.chromeCool,
  steel: 0xa2a8ac,
  cream: PAL.cream,
  red: PAL.oxideRed,
  deepRed: 0x93282a,
  leather: 0x6a4630,
  leatherDark: PAL.leather,
  canvas: 0x806a42,
  olive: PAL.olive,
  mustard: 0xc29a2c,
  amber: PAL.amber,
  blue: 0x5b86a8,
  paleBlue: 0x8db0c8,
  tan: 0xb89a68,
  brass: 0xc79a3c,
};

type Builder = (p: Parts) => void;

/** Item models. Origin at the middle of the footprint on the bench, y up. Front faces -x (toward the player). */
const MODELS: Record<string, Builder> = {
  helmet(p) {
    // Shell as a lathe, open at the bottom.
    p.geo(
      lathe(
        [
          [0.128, 0.0],
          [0.142, 0.05],
          [0.135, 0.12],
          [0.1, 0.19],
          [0.045, 0.225],
          [0.0, 0.232],
          [0.0, 0.222],
          [0.042, 0.216],
          [0.094, 0.183],
          [0.126, 0.118],
          [0.132, 0.05],
          [0.12, 0.0],
        ],
        18,
      ),
      0x34343c,
      [0, 0, 0],
      [0, 0, 0],
      { rough: 0.35, metal: 0.1 },
    );
    p.torus(C.chrome, 0.131, 0.007, [0, 0.004, 0], [HALF_PI, 0, 0], { metal: 0.9, rough: 0.25 });
    // Visor opening: dark glass band on the front, trim above.
    p.box(0x25343c, [0.03, 0.062, 0.15], [-0.128, 0.105, 0], [0, 0, -0.1], { r: 0.012, rough: 0.15, metal: 0.4 });
    p.box(C.chrome, [0.012, 0.01, 0.17], [-0.137, 0.14, 0], [0, 0, -0.1], { metal: 0.8, rough: 0.3 });
    // Flame decals on both sides, from the icon: orange tongues with a gold core, laid on the shell.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const zz = side * 0.146;
        const yy = 0.05 + i * 0.038;
        const len = 0.16 - i * 0.02;
        p.geo(new THREE.ConeGeometry(0.03 - i * 0.004, len, 6), 0xf0742a, [0.02 - len * 0.5 + 0.03, yy, zz], [0, 0, HALF_PI + 0.12 * (i - 1)], { rough: 0.5 }, [1, 1, 0.22]);
        p.geo(new THREE.ConeGeometry(0.014, len * 0.6, 5), 0xffd23c, [0.02 - len * 0.35 + 0.03, yy, zz * 1.03], [0, 0, HALF_PI + 0.12 * (i - 1)], { rough: 0.5 }, [1, 1, 0.22]);
      }
      p.sph(C.chrome, 0.007, [0.04, 0.17, side * 0.09], { seg: 6 });
      p.sph(C.chrome, 0.007, [0.075, 0.09, side * 0.128], { seg: 6 });
    }
    // Chin strap.
    p.box(C.leatherDark, [0.012, 0.07, 0.012], [-0.07, -0.02, 0.1], [0, 0, 0.2], { r: 0.003 });
    p.box(C.leatherDark, [0.012, 0.07, 0.012], [-0.07, -0.02, -0.1], [0, 0, 0.2], { r: 0.003 });
  },
  gloves(p) {
    for (const s of [-1, 1]) {
      const z0 = s * 0.055;
      const rot: V3 = [0, s * 0.18, 0];
      const place = (x: number, y: number, z: number): V3 => [x, y, z0 + z];
      void rot;
      // Palm and back, knuckle guard, cuff.
      p.box(C.leather, [0.085, 0.022, 0.075], place(0, 0.016, 0), [0, 0, 0], { r: 0.008, rough: 0.8 });
      p.box(C.leatherDark, [0.03, 0.012, 0.07], place(-0.05, 0.03, 0), [0, 0, 0], { r: 0.005 });
      p.box(C.flame, [0.012, 0.006, 0.06], place(-0.045, 0.039, 0), [0, 0, 0], { r: 0.002 });
      p.cyl(C.leatherDark, 0.04, 0.036, 0.05, place(0.075, 0.025, 0), [0, 0, HALF_PI], { seg: 10, scale: [1, 1, 0.8] });
      p.box(C.steel, [0.008, 0.012, 0.05], place(0.1, 0.03, 0), [0, 0, 0], { metal: 0.8, rough: 0.3, r: 0.002 });
      // Four fingers toward -x, a thumb to the side.
      for (let f = 0; f < 4; f++) {
        const zf = (f - 1.5) * 0.019;
        const len = 0.06 - Math.abs(f - 1.5) * 0.004;
        p.cyl(C.leather, 0.0085, 0.0075, len, place(-0.085 - len / 2 + 0.01, 0.016, zf), [0, 0, HALF_PI], { seg: 7 });
      }
      p.cyl(C.leather, 0.009, 0.008, 0.045, place(-0.03, 0.016, -s * 0.052), [0, -s * 0.6, HALF_PI], { seg: 7 });
    }
  },
  water(p) {
    p.cyl(C.paleBlue, 0.04, 0.04, 0.17, [0, 0.095, 0], [0, 0, 0], { rough: 0.2, seg: 16 });
    p.cyl(C.paleBlue, 0.04, 0.02, 0.03, [0, 0.195, 0], [0, 0, 0], { rough: 0.2, seg: 16 });
    p.cyl(C.cream, 0.0415, 0.0415, 0.06, [0, 0.09, 0], [0, 0, 0], { seg: 16 });
    p.cyl(C.blue, 0.0415, 0.0415, 0.014, [0, 0.075, 0], [0, 0, 0], { seg: 16 });
    p.cyl(C.blue, 0.024, 0.024, 0.032, [0, 0.226, 0], [0, 0, 0], { seg: 10 });
    p.cyl(C.black, 0.025, 0.025, 0.006, [0, 0.244, 0], [0, 0, 0], { seg: 10 });
    p.cyl(0x7aa0ba, 0.036, 0.036, 0.1, [0, 0.085, 0], [0, 0, 0], { rough: 0.2, seg: 16, scale: [0.94, 1, 0.94] });
  },
  extra_water(p) {
    // Flat canteen with a strap loop.
    p.box(C.blue, [0.06, 0.15, 0.115], [0, 0.082, 0], [0, 0, 0], { r: 0.02, rough: 0.45 });
    p.box(C.cream, [0.064, 0.05, 0.08], [0, 0.08, 0], [0, 0, 0], { r: 0.004 });
    p.cyl(C.steel, 0.018, 0.018, 0.03, [0, 0.17, 0.02], [0, 0, 0], { metal: 0.8, rough: 0.3 });
    p.cyl(C.black, 0.02, 0.02, 0.01, [0, 0.19, 0.02], [0, 0, 0], {});
    p.torus(C.leatherDark, 0.025, 0.004, [0, 0.168, -0.02], [0, HALF_PI, 0], { scale: [1, 1.4, 1] });
  },
  first_aid(p) {
    p.box(C.red, [0.115, 0.075, 0.2], [0, 0.04, 0], [0, 0, 0], { r: 0.014, rough: 0.55 });
    p.box(C.deepRed, [0.12, 0.02, 0.205], [0, 0.058, 0], [0, 0, 0], { r: 0.006 });
    p.box(C.cream, [0.008, 0.075, 0.016], [-0.058, 0.04, 0], [0, 0, 0], { r: 0.002 });
    p.box(C.cream, [0.008, 0.016, 0.075], [-0.058, 0.04, 0], [0, 0, 0], { r: 0.002 });
    p.box(C.cream, [0.07, 0.006, 0.02], [0, 0.082, 0], [0, 0, 0], { r: 0.002 });
    p.box(C.cream, [0.02, 0.006, 0.07], [0, 0.082, 0], [0, 0, 0], { r: 0.002 });
    p.box(C.chrome, [0.012, 0.016, 0.03], [-0.058, 0.062, 0.06], [0, 0, 0], { metal: 0.8, rough: 0.3, r: 0.002 });
    p.box(C.black, [0.03, 0.01, 0.07], [0, 0.088, 0], [0, 0, 0], { r: 0.004 });
  },
  tool_roll(p) {
    p.cyl(C.leather, 0.042, 0.042, 0.2, [0, 0.045, 0], [HALF_PI, 0, 0], { seg: 14, rough: 0.8 });
    p.cyl(C.leatherDark, 0.043, 0.043, 0.016, [0, 0.045, 0.05], [HALF_PI, 0, 0], { seg: 14 });
    p.cyl(C.leatherDark, 0.043, 0.043, 0.016, [0, 0.045, -0.05], [HALF_PI, 0, 0], { seg: 14 });
    p.box(C.brass, [0.012, 0.016, 0.016], [-0.044, 0.052, 0.05], [0, 0, 0], { metal: 0.8, rough: 0.3, r: 0.002 });
    for (const z of [-0.07, 0, 0.07]) p.cyl(C.chrome, 0.009, 0.009, 0.05, [0, 0.045, z + 0.005], [0, 0, HALF_PI], { metal: 0.9, rough: 0.3, seg: 6 });
    p.cyl(C.cream, 0.043, 0.043, 0.002, [0, 0.045, 0.101], [HALF_PI, 0, 0], { seg: 14 });
  },
  map_journal(p) {
    // Folded map with the red route, and the journal on top.
    p.box(C.cream, [0.17, 0.014, 0.22], [0, 0.008, 0], [0, 0.1, 0], { r: 0.003 });
    p.box(0xe4c98c, [0.02, 0.016, 0.22], [0.035, 0.008, 0], [0, 0.1, 0], { r: 0.002 });
    p.box(C.red, [0.008, 0.002, 0.12], [-0.03, 0.017, 0.01], [0, 0.5, 0], { r: 0.001 });
    p.box(C.leather, [0.1, 0.026, 0.14], [0, 0.034, 0], [0, -0.15, 0], { r: 0.006, rough: 0.8 });
    p.box(C.leatherDark, [0.012, 0.028, 0.14], [0.05, 0.034, 0.007], [0, -0.15, 0], { r: 0.002 });
    p.box(C.brass, [0.014, 0.004, 0.05], [-0.01, 0.049, 0], [0, -0.15, 0], { metal: 0.7, rough: 0.35, r: 0.001 });
    p.box(C.cream, [0.092, 0.006, 0.13], [0, 0.029, 0], [0, -0.15, 0], { r: 0.001 });
  },
  food(p) {
    for (const [x, z, c] of [
      [0, -0.045, C.red],
      [0, 0.045, C.amber],
    ] as const) {
      p.cyl(C.steel, 0.036, 0.036, 0.09, [x, 0.045, z], [0, 0, 0], { metal: 0.7, rough: 0.35, seg: 14 });
      p.cyl(c, 0.0375, 0.0375, 0.05, [x, 0.045, z], [0, 0, 0], { seg: 14 });
      p.cyl(C.cream, 0.0385, 0.0385, 0.012, [x, 0.048, z], [0, 0, 0], { seg: 14 });
      p.torus(C.chrome, 0.03, 0.003, [x, 0.092, z], [HALF_PI, 0, 0], { metal: 0.9, rough: 0.3 });
    }
    // A wrapped bar leaning on the cans.
    p.box(C.tan, [0.03, 0.02, 0.1], [0.06, 0.012, 0], [0, 0, 0], { r: 0.005 });
    p.box(C.red, [0.032, 0.012, 0.03], [0.06, 0.016, 0], [0, 0, 0], { r: 0.002 });
  },
  rain_layer(p) {
    // Folded rain jacket: mustard slab, a collar roll and a zipper.
    p.box(C.mustard, [0.17, 0.07, 0.24], [0, 0.038, 0], [0, 0.08, 0], { r: 0.018, rough: 0.9 });
    p.box(0xa77f20, [0.17, 0.016, 0.24], [0, 0.07, 0], [0, 0.08, 0], { r: 0.006 });
    p.cyl(0xa77f20, 0.026, 0.026, 0.12, [-0.055, 0.058, -0.03], [HALF_PI, 0, 0.1], { seg: 8 });
    p.box(C.black, [0.008, 0.074, 0.13], [-0.005, 0.043, 0.04], [0, 0.08, 0], { r: 0.002 });
    p.sph(C.cream, 0.008, [-0.07, 0.07, 0.09], { seg: 6 });
    p.sph(C.cream, 0.008, [-0.07, 0.07, 0.04], { seg: 6 });
  },
  bedroll(p) {
    const L = 0.34;
    p.cyl(C.deepRed, 0.07, 0.07, L, [0, 0.07, 0], [HALF_PI, 0, 0], { seg: 16, rough: 0.9 });
    p.cyl(0x6e1c20, 0.05, 0.05, L + 0.004, [0, 0.07, 0], [HALF_PI, 0, 0], { seg: 16, rough: 0.9 });
    p.cyl(0xb55a48, 0.071, 0.071, 0.004, [0, 0.07, L / 2], [HALF_PI, 0, 0], { seg: 16 });
    p.cyl(0x6e1c20, 0.035, 0.035, 0.005, [0, 0.07, L / 2 + 0.002], [HALF_PI, 0, 0], { seg: 12 });
    for (const z of [-0.09, 0.09]) {
      p.cyl(C.black, 0.0725, 0.0725, 0.026, [0, 0.07, z], [HALF_PI, 0, 0], { seg: 16 });
      p.box(C.chrome, [0.016, 0.022, 0.03], [-0.076, 0.07, z], [0, 0, 0], { metal: 0.9, rough: 0.25, r: 0.003 });
    }
  },
  flashlight(p) {
    p.cyl(C.black, 0.02, 0.02, 0.13, [0, 0.025, 0], [0, 0, HALF_PI], { seg: 12 });
    p.cyl(C.chrome, 0.033, 0.021, 0.04, [-0.08, 0.03, 0], [0, 0, HALF_PI], { metal: 0.9, rough: 0.25, seg: 14 });
    p.cyl(0xfff0b0, 0.028, 0.028, 0.004, [-0.1, 0.03, 0], [0, 0, HALF_PI], { seg: 14, emissive: 0xffdc70 });
    p.cyl(C.red, 0.0215, 0.0215, 0.02, [0.07, 0.025, 0], [0, 0, HALF_PI], { seg: 12 });
    p.box(C.red, [0.016, 0.006, 0.01], [0, 0.047, 0], [0, 0, 0], { r: 0.002 });
  },
  compass(p) {
    p.cyl(C.brass, 0.045, 0.047, 0.016, [0, 0.009, 0], [0, 0, 0], { metal: 0.8, rough: 0.3, seg: 18 });
    p.cyl(C.cream, 0.036, 0.036, 0.004, [0, 0.0185, 0], [0, 0, 0], { seg: 18 });
    p.box(C.red, [0.004, 0.003, 0.034], [0, 0.022, 0], [0, 0.6, 0], { r: 0.001 });
    p.box(C.black, [0.004, 0.003, 0.03], [0, 0.0215, 0], [0, 0.6 + Math.PI, 0], { r: 0.001 });
    p.cyl(C.brass, 0.008, 0.008, 0.014, [0.048, 0.016, -0.03], [0, 0, 0], { metal: 0.8, seg: 8 });
  },
  multitool(p) {
    for (const z of [-0.012, 0.012]) {
      p.box(C.steel, [0.1, 0.01, 0.016], [0, 0.007, z], [0, z * 4, 0], { metal: 0.8, rough: 0.3, r: 0.002 });
    }
    p.box(C.red, [0.06, 0.016, 0.02], [0.03, 0.018, -0.012], [0, -0.05, 0], { r: 0.005 });
    p.box(C.red, [0.06, 0.016, 0.02], [0.03, 0.018, 0.012], [0, 0.05, 0], { r: 0.005 });
    p.box(C.chrome, [0.03, 0.01, 0.012], [-0.06, 0.012, 0], [0, 0, 0], { metal: 0.9, rough: 0.25, r: 0.002 });
  },
  camp_pot(p) {
    p.geo(
      lathe(
        [
          [0.0, 0.0],
          [0.07, 0.0],
          [0.078, 0.012],
          [0.078, 0.095],
          [0.083, 0.1],
          [0.083, 0.104],
          [0.07, 0.102],
          [0.07, 0.015],
          [0.0, 0.012],
        ],
        18,
      ),
      C.steel,
      [0, 0, 0],
      [0, 0, 0],
      { metal: 0.8, rough: 0.35 },
    );
    p.cyl(C.chrome, 0.082, 0.082, 0.012, [0, 0.108, 0], [0, 0, 0], { metal: 0.9, rough: 0.3, seg: 18 });
    p.cyl(C.black, 0.012, 0.012, 0.014, [0, 0.12, 0], [0, 0, 0], { seg: 8 });
    p.torus(C.black, 0.07, 0.004, [0, 0.1, 0], [0, 0, 0], { arc: Math.PI, scale: [1, 1, 1] });
    p.box(C.black, [0.04, 0.008, 0.012], [0.09, 0.07, 0], [0, 0, 0.1], { r: 0.003 });
  },
  flask(p) {
    p.box(C.steel, [0.05, 0.11, 0.08], [0, 0.065, 0], [0, 0, 0], { r: 0.02, metal: 0.8, rough: 0.3 });
    p.box(C.brass, [0.054, 0.016, 0.084], [0, 0.03, 0], [0, 0, 0], { r: 0.005, metal: 0.8, rough: 0.35 });
    p.cyl(C.chrome, 0.017, 0.019, 0.025, [0, 0.133, 0], [0, 0, 0], { metal: 0.9, rough: 0.25, seg: 10 });
    p.cyl(C.black, 0.019, 0.019, 0.012, [0, 0.15, 0], [0, 0, 0], { seg: 10 });
    p.cyl(C.red, 0.016, 0.016, 0.003, [-0.0255, 0.08, 0], [0, 0, HALF_PI], { seg: 12, scale: [1, 1, 0.8] });
  },
  coffee(p) {
    p.cyl(C.steel, 0.036, 0.036, 0.09, [0, 0.045, 0], [0, 0, 0], { metal: 0.7, rough: 0.35, seg: 14 });
    p.cyl(0x7a4a22, 0.0375, 0.0375, 0.052, [0, 0.045, 0], [0, 0, 0], { seg: 14 });
    p.cyl(C.amber, 0.0385, 0.0385, 0.01, [0, 0.062, 0], [0, 0, 0], { seg: 14 });
    p.cyl(C.cream, 0.0385, 0.0385, 0.008, [0, 0.03, 0], [0, 0, 0], { seg: 14 });
    p.torus(C.chrome, 0.03, 0.003, [0, 0.092, 0], [HALF_PI, 0, 0], { metal: 0.9, rough: 0.3 });
  },
  book(p) {
    p.box(C.leather, [0.115, 0.03, 0.17], [0, 0.017, 0], [0, 0.12, 0], { r: 0.007, rough: 0.85 });
    p.box(C.leatherDark, [0.012, 0.032, 0.17], [0.054, 0.017, 0.006], [0, 0.12, 0], { r: 0.002 });
    p.box(C.cream, [0.104, 0.022, 0.16], [-0.004, 0.017, 0], [0, 0.12, 0], { r: 0.001 });
    p.box(C.cream, [0.108, 0.004, 0.164], [-0.004, 0.034, 0], [0, 0.12, 0], { r: 0.001 });
    p.box(C.brass, [0.05, 0.003, 0.012], [-0.015, 0.0345, 0.02], [0, 0.12, 0], { metal: 0.7, rough: 0.4, r: 0.001 });
  },
  patch(p) {
    p.cyl(C.tan, 0.04, 0.04, 0.008, [0, 0.006, 0], [0, 0, 0], { seg: 16 });
    p.torus(C.red, 0.033, 0.003, [0, 0.0115, 0], [HALF_PI, 0, 0], {});
    p.cyl(C.black, 0.012, 0.012, 0.002, [0, 0.0105, 0], [0, 0, 0], { seg: 8 });
    p.geo(new THREE.ConeGeometry(0.02, 0.026, 3), C.leatherDark, [0, 0.0125, 0], [0, 0.4, 0], {});
  },
};

/** Where each item rests on the bench, as (x depth from the wall side, z along the bench). Tuned against the bench screenshot. */
export const BENCH_SLOTS: Record<string, [number, number, number]> = {
  bedroll: [4.7, 0.98, 0.3],
  rain_layer: [4.7, 1.38, 0.2],
  tool_roll: [4.72, 1.7, 0.4],
  first_aid: [4.7, 2.04, 0.2],
  camp_pot: [4.7, 2.36, 0.4],
  helmet: [4.38, 1.0, 0.1],
  gloves: [4.35, 1.4, 0.2],
  water: [4.4, 1.72, 0.1],
  extra_water: [4.4, 2.0, 0.1],
  food: [4.38, 2.3, 0.1],
  map_journal: [4.08, 1.0, 0.6],
  book: [4.06, 1.31, 0.6],
  flashlight: [4.1, 1.62, 0.5],
  compass: [4.12, 1.9, 0.3],
  multitool: [4.1, 2.1, 0.4],
  flask: [4.1, 2.3, 0.4],
  coffee: [4.15, 2.5, 0.4],
  patch: [4.3, 2.55, 0.4],
};

export interface PackProps {
  root: THREE.Group;
  items: Map<string, ItemProp>;
  /** Show or hide every prop for the shader warm-up frame. */
  list(): ItemProp[];
}

/** Items sit slightly above the bench top; the bench height comes from the room. */
export function createItemProps(ctx: FeatureContext, benchY: number): PackProps {
  const { kit, disposer, scene } = ctx;
  const root = new THREE.Group();
  root.name = 'pack_props';
  scene.add(root);
  disposer.add(() => root.removeFromParent());
  const track = <T extends THREE.BufferGeometry>(g: T) => disposer.track(g);
  const hitMat = disposer.track(
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
  );
  const items = new Map<string, ItemProp>();
  const mats = propMaterials(ctx);
  const env = sceneEnvMap(scene);
  for (const [id, build] of Object.entries(MODELS)) {
    const slot = BENCH_SLOTS[id] ?? [4.4, 1.6, 0.1];
    const group = new THREE.Group();
    group.name = `pack_item_${id}`;
    const body = new THREE.Group();
    body.scale.setScalar(BENCH_SCALE);
    group.add(body);
    let meshes = instantiateGlb(ctx, id, body, env);
    if (!meshes) {
      const parts = new Parts({ mats }, body);
      build(parts);
      meshes = parts.finish(track);
    }
    const glbItem = !meshes.some((m) => m.material === mats.matte || m.material === mats.gloss || m.material === mats.metal);
    const box = new THREE.Box3().setFromObject(group);
    const size = box.getSize(new THREE.Vector3());
    const mid = box.getCenter(new THREE.Vector3());
    // Pick volume: the bounding box grown to a comfortable size.
    const hw = Math.max(size.x + 0.05, 0.13);
    const hh = Math.max(size.y + 0.04, 0.1);
    const hd = Math.max(size.z + 0.05, 0.13);
    const hit = new THREE.Mesh(track(new THREE.BoxGeometry(hw, hh, hd)), hitMat);
    hit.position.copy(mid);
    hit.name = `pack_hit_${id}`;
    group.add(hit);
    const hulls = meshes.map((m) => kit.addHighlight(m));
    for (const m of meshes) kit.addInk(m, 'prop');
    group.position.set(slot[0], benchY, slot[1]);
    group.rotation.y = id === 'helmet' ? -1.25 : slot[2] - 0.5 + (id.length % 3) * 0.12;
    root.add(group);
    const home = new THREE.Vector3(slot[0], benchY, slot[1]);
    const prop: ItemProp = {
      id,
      group,
      hit,
      home,
      setHighlight(on) {
        for (const h of hulls) h.visible = on;
      },
      center(out) {
        return out.copy(mid).applyMatrix4(group.matrixWorld);
      },
    };
    if (id === 'flask') {
      // A fill strip on the front face: shows what the flask holds.
      const lm = disposer.track(new THREE.MeshBasicMaterial({ color: 0xc77a22 }));
      const strip = new THREE.Mesh(track(new THREE.BoxGeometry(0.004, 0.07, 0.014)), lm);
      // Flush with the real front face when the model is a GLB (the coded flask kept its old spot).
      const face = glbItem ? frontFaceX(meshes, group, 0.04, 0.11, 0.012) : null;
      strip.position.set(face !== null ? face - 0.0015 : -0.0262, 0.075, 0);
      strip.raycast = () => {};
      strip.visible = false;
      group.add(strip);
      prop.setLiquid = (c) => {
        strip.visible = c !== null;
        if (c !== null) lm.color.setHex(c);
      };
    }
    items.set(id, prop);
  }
  return { root, items, list: () => [...items.values()] };
}

/* ---------- memory shelf: bottles, flask station ---------- */

export interface BottleSpec {
  id: string;
  glass: number;
  label: number;
  accent: number;
  liquid: number;
}

/** The flask chooser offers the nine shelf bottles (see bottles-model.ts). Stand-in pour models, one per drink. */
export const BOTTLES: readonly BottleSpec[] = BOTTLE_IDS.map((id) => ({
  id,
  glass: FLASK_LIQUID[id],
  label: LABELS[id].bg,
  accent: LABELS[id].accent,
  liquid: FLASK_LIQUID[id],
}));

export const WATER_LIQUID = 0x7fb2d4;

export interface BottleProp {
  id: string;
  group: THREE.Group;
  hit: THREE.Mesh;
  spec: BottleSpec;
  home: THREE.Vector3;
  setHighlight(on: boolean): void;
  /** Local point of the neck mouth (for the pour). */
  neck: THREE.Vector3;
}

export interface FlaskStation {
  root: THREE.Group;
  bottles: Map<string, BottleProp>;
  flask: THREE.Group;
  /** Rises with the fill, 0..1, drawn through the flask's window strip. */
  setLevel(v: number, color: number | null): void;
  stream: THREE.Mesh;
  streamMat: THREE.MeshBasicMaterial;
  /** Mouth of the flask, world. */
  flaskMouth(out: THREE.Vector3): THREE.Vector3;
  flaskHit: THREE.Mesh;
  setFlaskHighlight(on: boolean): void;
  list(): THREE.Object3D[];
}

export function createFlaskStation(
  ctx: FeatureContext,
  at: { x: number; y: number; z: number },
): FlaskStation {
  const { kit, disposer, scene } = ctx;
  const root = new THREE.Group();
  root.name = 'flask_station';
  root.position.set(at.x, at.y, at.z);
  scene.add(root);
  disposer.add(() => root.removeFromParent());
  const track = <T extends THREE.BufferGeometry>(g: T) => disposer.track(g);
  const hitMat = disposer.track(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  const bottles = new Map<string, BottleProp>();
  const mats = propMaterials(ctx);
  const realSlots = new Map(layoutSlots().map((sl) => [sl.id as string, sl]));
  const all: BottleSpec[] = [...BOTTLES, { id: 'water', glass: 0x9cc4dc, label: 0xe9d8b7, accent: 0x5b86a8, liquid: WATER_LIQUID }];
  all.forEach((spec, i) => {
    const group = new THREE.Group();
    group.name = `bottle_${spec.id}`;
    const p = new Parts({ mats }, group);
    const rough = spec.id === 'water' ? 0.15 : 0.2;
    p.geo(
      lathe(
        [
          [0.0, 0.0],
          [0.036, 0.0],
          [0.04, 0.008],
          [0.04, 0.13],
          [0.034, 0.17],
          [0.014, 0.19],
          [0.014, 0.23],
          [0.017, 0.236],
          [0.017, 0.245],
          [0.0, 0.245],
        ],
        14,
      ),
      spec.glass,
      [0, 0, 0],
      [0, 0, 0],
      { rough },
    );
    p.cyl(spec.label, 0.0415, 0.0415, 0.065, [0, 0.07, 0], [0, 0, 0], { seg: 14 });
    p.cyl(spec.accent, 0.0425, 0.0425, 0.012, [0, 0.092, 0], [0, 0, 0], { seg: 14 });
    p.cyl(spec.accent, 0.0425, 0.0425, 0.008, [0, 0.05, 0], [0, 0, 0], { seg: 14 });
    p.cyl(spec.accent, 0.019, 0.017, 0.022, [0, 0.252, 0], [0, 0, 0], { seg: 10 });
    const meshes = p.finish(track);
    const hit = new THREE.Mesh(track(new THREE.BoxGeometry(0.11, 0.3, 0.11)), hitMat);
    hit.position.y = 0.14;
    group.add(hit);
    const hulls = meshes.map((m) => kit.addHighlight(m));
    for (const m of meshes) kit.addInk(m, 'prop');
    // Each stand-in starts from the real bottle's spot on the shelf; water keeps its own place and stays visible.
    const slot = realSlots.get(spec.id);
    const home = slot
      ? new THREE.Vector3(slot.x - at.x, slot.y - at.y, slot.z - at.z)
      : new THREE.Vector3(0.12, 0, 0.16);
    group.position.copy(home);
    group.visible = !slot;
    root.add(group);
    bottles.set(spec.id, {
      id: spec.id,
      group,
      hit,
      spec,
      home,
      neck: new THREE.Vector3(0, 0.26, 0),
      setHighlight(on) {
        for (const h of hulls) h.visible = on;
      },
    });
  });
  // The flask, standing in front: steel body, a window strip for the fill.
  const flask = new THREE.Group();
  flask.name = 'flask_display';
  let fm: THREE.Mesh[] | null = null;
  const fbody = new THREE.Group();
  fbody.scale.setScalar(1.2);
  flask.add(fbody);
  fm = instantiateGlb(ctx, 'flask', fbody, sceneEnvMap(scene));
  const flaskFace = fm ? frontFaceX(fm, flask, 0.05, 0.12, 0.012) : null;
  if (!fm) {
    const fp = new Parts({ mats }, flask);
    fp.box(C.steel, [0.06, 0.13, 0.095], [0, 0.075, 0], [0, 0, 0], { r: 0.022, metal: 0.8, rough: 0.3 });
    fp.box(C.brass, [0.064, 0.018, 0.099], [0, 0.034, 0], [0, 0, 0], { r: 0.005, metal: 0.8, rough: 0.35 });
    fp.cyl(C.chrome, 0.02, 0.022, 0.03, [0, 0.157, 0], [0, 0, 0], { metal: 0.9, rough: 0.25, seg: 10 });
    fp.cyl(C.black, 0.022, 0.022, 0.014, [0, 0.178, 0], [0, 0, 0], { seg: 10 });
    fm = fp.finish(track);
  }
  // Fill window on the front face (faces -x).
  const levelMat = disposer.track(
    new THREE.MeshBasicMaterial({ color: 0x444444, transparent: true, opacity: 0.95 }),
  );
  const slotMat = disposer.track(new THREE.MeshBasicMaterial({ color: 0x15130f }));
  const slot = new THREE.Mesh(track(new THREE.BoxGeometry(0.004, 0.09, 0.016)), slotMat);
  slot.position.set(flaskFace !== null ? flaskFace - 0.0015 : -0.0305, 0.085, 0);
  slot.raycast = () => {};
  const levelGeo = track(new THREE.BoxGeometry(0.005, 0.088, 0.014));
  levelGeo.translate(0, 0.044, 0);
  const level = new THREE.Mesh(levelGeo, levelMat);
  level.position.set(flaskFace !== null ? flaskFace - 0.0028 : -0.0318, 0.041, 0);
  level.scale.y = 0.001;
  level.raycast = () => {};
  level.visible = false;
  flask.add(slot, level);
  const flaskHit = new THREE.Mesh(track(new THREE.BoxGeometry(0.15, 0.24, 0.16)), hitMat);
  flaskHit.position.y = 0.1;
  flask.add(flaskHit);
  const flaskHulls = fm.map((m) => kit.addHighlight(m));
  for (const m of fm) kit.addInk(m, 'prop');
  flask.position.set(-0.1, 0, 0);
  root.add(flask);

  const streamMat = disposer.track(
    new THREE.MeshBasicMaterial({ color: 0xc77a22, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  const streamGeo = track(new THREE.CylinderGeometry(0.0055, 0.0055, 1, 6, 1, true));
  streamGeo.translate(0, -0.5, 0);
  const stream = new THREE.Mesh(streamGeo, streamMat);
  stream.visible = false;
  stream.raycast = () => {};
  stream.frustumCulled = false;
  root.add(stream);

  return {
    root,
    bottles,
    flask,
    stream,
    streamMat,
    flaskHit,
    setLevel(v, color) {
      level.visible = v > 0.01 && color !== null;
      level.scale.y = Math.max(0.001, v);
      if (color !== null) levelMat.color.setHex(color);
    },
    flaskMouth(out) {
      return out.set(0, 0.19, 0).applyMatrix4(flask.matrixWorld);
    },
    setFlaskHighlight(on) {
      for (const h of flaskHulls) h.visible = on;
    },
    list: () => [...[...bottles.values()].map((b) => b.hit), flaskHit],
  };
}

/* ---------- fills on the bike ---------- */

export interface BikeFill {
  /** Rebuild the visible fill from the packed map. `pop` ids get a small settle animation. */
  sync(
    packed: Record<string, { zone: string; x: number; y: number; rotation: 0 | 90 }>,
    installed: readonly string[],
    secured: boolean,
    dims: Record<string, { w: number; h: number }>,
    pop: readonly string[],
  ): void;
  /** Strap tension 0..1 for the pull gesture. */
  setStrap(v: number): void;
  strapAnchor(out: THREE.Vector3): THREE.Vector3;
}

/** Cells of one bag (the 4 x 3 grid). A full bag swells by BAG_SWELL of its size. */
const BAG_CELLS = 12;
/** Outward, up and along: a closed soft bag mostly bulges away from the bike. */
const BAG_SWELL = { x: 0.07, y: 0.03, z: 0.02 } as const;

/** Fill 0..1 of one bag zone: occupied cells over the bag's cells. Pure. */
export function bagFill(
  packed: Record<string, { zone: string }>,
  dims: Record<string, { w: number; h: number }>,
  zone: string,
  cells = BAG_CELLS,
): number {
  let used = 0;
  for (const [id, p] of Object.entries(packed)) {
    if (p.zone !== zone) continue;
    const d = dims[id];
    used += d ? d.w * d.h : 1;
  }
  return Math.min(1, used / cells);
}

export function createBikeFill(ctx: FeatureContext): BikeFill | null {
  const { bike, kit, disposer, gsap } = ctx;
  const rackSocket = bike.find('socket_rear_rack');
  if (!rackSocket) return null;
  const track = <T extends THREE.BufferGeometry>(g: T) => disposer.track(g);
  // Packed items sit INSIDE the closed bags: a bag shows its load as a small swell of the bag itself.
  const bags = (['left', 'right'] as const).flatMap((zone) => {
    const node = bike.find(zone === 'left' ? 'bag_l' : 'bag_r');
    return node ? [{ zone, node, rest: node.scale.clone(), k: -1 }] : [];
  });
  disposer.add(() => {
    for (const b of bags) {
      gsap.killTweensOf(b.node.scale);
      b.node.scale.copy(b.rest);
    }
  });
  const holder = new THREE.Group();
  rackSocket.add(holder);
  disposer.add(() => holder.removeFromParent());
  // Rack: bedroll bundle with two straps and buckles, centred on the rack's top (its bounds in socket space).
  const rackNode = bike.find('rear_rack');
  if (rackNode) {
    rackSocket.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rackNode, true);
    if (!box.isEmpty()) {
      const inv = new THREE.Matrix4().copy(rackSocket.matrixWorld).invert();
      box.applyMatrix4(inv);
      // The bundle's roll axis is 0.1 above its origin and the roll radius is 0.075: it rests on the top rails.
      holder.position.set((box.min.x + box.max.x) / 2, box.max.y + 0.075 - 0.1, (box.min.z + box.max.z) / 2);
    }
  }
  const bundle = new THREE.Group();
  bundle.visible = false;
  holder.add(bundle);
  const rollGeo = track(new THREE.CylinderGeometry(0.075, 0.075, 0.3, 16));
  rollGeo.rotateZ(HALF_PI);
  const roll = new THREE.Mesh(rollGeo, kit.toon(0x93282a, { roughness: 0.9 }));
  roll.position.set(0, 0.1, 0);
  roll.raycast = () => {};
  const endGeo = track(new THREE.CircleGeometry(0.072, 16));
  endGeo.rotateY(HALF_PI);
  const endMat = kit.toon(0xb55a48, { side: THREE.DoubleSide });
  const endL = new THREE.Mesh(endGeo, endMat);
  endL.position.set(-0.151, 0.1, 0);
  const endR = new THREE.Mesh(endGeo, endMat);
  endR.position.set(0.151, 0.1, 0);
  endL.raycast = endR.raycast = () => {};
  const strapGeo = track(new THREE.CylinderGeometry(0.081, 0.081, 0.03, 16));
  strapGeo.rotateZ(HALF_PI);
  const strapMat = kit.toon(0x1a1a1c, { roughness: 0.8 });
  const buckleGeo = track(new RoundedBoxGeometry(0.03, 0.026, 0.02, 2, 0.004));
  const buckleMat = kit.toon(PAL.chromeCool, { roughness: 0.25, metalness: 1 });
  const straps: THREE.Mesh[] = [];
  const buckles: THREE.Mesh[] = [];
  for (const x of [-0.11, 0.11]) {
    const s = new THREE.Mesh(strapGeo, strapMat);
    s.position.set(x, 0.1, 0);
    s.raycast = () => {};
    straps.push(s);
    const b = new THREE.Mesh(buckleGeo, buckleMat);
    b.position.set(x, 0.1 + 0.085, 0);
    b.raycast = () => {};
    buckles.push(b);
    bundle.add(s, b);
  }
  bundle.add(roll, endL, endR);
  bundle.position.set(0, 0.0, 0);
  let tension = 0;
  const applyStrap = (v: number) => {
    tension = v;
    const r = 1 - 0.05 * v;
    for (const s of straps) s.scale.set(1, r, r);
    roll.scale.set(1, 1 - 0.06 * v, 1 - 0.04 * v);
    for (const b of buckles) b.position.y = 0.1 + 0.085 - 0.014 * v;
  };
  const strapActive = new THREE.Color(PAL.highlight);
  const strapBase = new THREE.Color(0x1a1a1c);
  const flash = () => {
    const m = strapMat as THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
    const o = { v: 1 };
    m.color.copy(strapActive);
    gsap.to(o, { v: 0, duration: 0.6, ease: 'power2.out', onUpdate: () => m.color.copy(strapBase).lerp(strapActive, o.v) });
  };
  let wasSecured = false;

  return {
    sync(packed, installed, secured, dims, pop) {
      for (const b of bags) {
        const k = bagFill(packed, dims, b.zone);
        if (k === b.k) continue;
        const first = b.k < 0;
        b.k = k;
        const to = {
          x: b.rest.x * (1 + BAG_SWELL.x * k),
          y: b.rest.y * (1 + BAG_SWELL.y * k),
          z: b.rest.z * (1 + BAG_SWELL.z * k),
        };
        gsap.killTweensOf(b.node.scale);
        if (first || ctx.reducedMotion()) {
          b.node.scale.set(to.x, to.y, to.z);
          continue;
        }
        // An item just went in: a soft settle; an item came out: the bag eases back.
        const settled = pop.some((id) => packed[id]?.zone === b.zone);
        gsap.to(b.node.scale, {
          ...to,
          duration: settled ? 0.45 : 0.35,
          ease: settled ? 'back.out(1.6)' : 'power2.out',
        });
      }
      const onRack = Object.keys(packed).some((id) => packed[id]!.zone === 'rack') && installed.includes('rear_rack');
      const wasShown = bundle.visible;
      bundle.visible = onRack;
      if (onRack && !wasShown && !ctx.reducedMotion()) {
        gsap.fromTo(bundle.scale, { y: 0.55, x: 1.05, z: 1.05 }, { x: 1, y: 1, z: 1, duration: 0.5, ease: 'elastic.out(1, 0.4)' });
      }
      const target = secured ? 1 : 0;
      if (secured !== wasSecured) {
        wasSecured = secured;
        if (secured && !ctx.reducedMotion()) {
          const o = { v: tension };
          gsap.to(o, { v: 1, duration: 0.3, ease: 'power3.in', onUpdate: () => applyStrap(o.v), onComplete: flash });
        } else applyStrap(target);
      } else if (!secured) applyStrap(0);
    },
    setStrap(v) {
      applyStrap(v);
    },
    strapAnchor(out) {
      return buckles[1]!.getWorldPosition(out);
    },
  };
}
