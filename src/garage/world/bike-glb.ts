/*
 * The bike from /garage/models/bike.glb (Blender export, meshopt + webp +
 * quantisation + clearcoat). Builds the same BikeHandle the procedural proxy
 * returns, so features never know the difference. Loading is separate from
 * building: the GLB is fetched and decoded during the loading screen, then
 * turned into a handle synchronously once the renderer exists.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../core/disposal.ts';
import type { MaterialKit } from './materials.ts';
import { WASH_ZONES, requiredBikeNodes, validateNodes } from './anchors.ts';
import type { ProtectedTag, WashZoneId } from './anchors.ts';
import type {
  BikeHandle,
  BikeRegion,
  BikeRegionId,
  ProtectedPart,
} from './bike.ts';
import type { RunState } from '../state/types.ts';
import { disposeGltf } from './room-glb.ts';
import { principalAxis } from '../features/grip-axis.ts';

export const BIKE_GLB_BYTES = 933952;
/** bike-lod1.glb: same nodes, fewer triangles, a 1024 atlas. Downloaded instead on the low tier. */
export const BIKE_LOD1_GLB_BYTES = 441240;

/**
 * Fetch and decode the GLB. `onProgress` gets 0..1 (bytes received while the
 * download runs). The fetch stops with `signal`; a result that arrives after
 * the abort is disposed and the promise rejects.
 */
export async function loadBikeGltf(
  url: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<GLTF> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  const total = Number(res.headers.get('content-length')) || BIKE_GLB_BYTES;
  let data: ArrayBuffer;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(Math.min(0.99, got / total));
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
  }
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const base = url.slice(0, url.lastIndexOf('/') + 1);
  const gltf = await loader.parseAsync(data, base);
  if (signal?.aborted) {
    disposeGltf(gltf);
    throw new DOMException('Aborted', 'AbortError');
  }
  return gltf;
}

/** Override the GLB leather by name: near black, a soft sheen, the studs (chrome) keep their shine. */
function blackLeather(
  old: THREE.Material,
  shared: Map<THREE.Material, THREE.Material>,
): THREE.Material {
  const known = shared.get(old);
  if (known) return known;
  // Physical so the specular can be turned down: a warm pendant on glossy dark leather reads brown.
  const mat = new THREE.MeshPhysicalMaterial({
    name: old.name,
    color: new THREE.Color().setRGB(0.012, 0.011, 0.012),
    roughness: 0.55,
    metalness: 0,
    specularIntensity: 0.05,
    side: old.side,
  });
  mat.userData.leatherBlack = true;
  shared.set(old, mat);
  old.dispose();
  return mat;
}

/**
 * Same textures as the shared atlas material, with the specular of the leather turned down
 * (the studs are metal in the atlas, so they keep their shine).
 */
function atlasLeather(src: THREE.MeshStandardMaterial): THREE.Material {
  const mat = new THREE.MeshPhysicalMaterial({
    name: src.name,
    color: src.color,
    map: src.map,
    normalMap: src.normalMap,
    normalScale: src.normalScale,
    roughnessMap: src.roughnessMap,
    metalnessMap: src.metalnessMap,
    aoMap: src.aoMap,
    aoMapIntensity: src.aoMapIntensity,
    roughness: src.roughness,
    metalness: src.metalness,
    specularIntensity: 0.25,
    side: src.side,
  });
  return mat;
}

/**
 * The mirror head is one mesh on the shared atlas, so its face is a patch of flat grey in that atlas.
 * The triangles that look at the rider (up in the head, not the stem) move to a second draw group
 * with a dark, glossy, metal material; the environment map is added by applyBikeReflections.
 * Returns false when no face is found (the mesh then stays as it came).
 */
function splitMirrorFace(
  mesh: THREE.Mesh,
  root: THREE.Object3D,
  glass: THREE.Material,
): boolean {
  const geo = mesh.geometry;
  const idx = geo.index;
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  if (!idx || !pos || !nor) return false;
  const toBike = new THREE.Matrix4()
    .copy(root.matrixWorld)
    .invert()
    .multiply(mesh.matrixWorld);
  const nm = new THREE.Matrix3().getNormalMatrix(toBike);
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const v = new THREE.Vector3();
  const face: number[] = [];
  const rest: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    c.set(0, 0, 0);
    n.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      const i = idx.getX(t + k);
      c.add(v.fromBufferAttribute(pos, i).applyMatrix4(toBike));
      n.add(v.fromBufferAttribute(nor, i));
    }
    c.multiplyScalar(1 / 3);
    n.applyMatrix3(nm).normalize();
    // Bike space: the rider sits at +Z. The head starts above the stem top (1.17 m).
    if (n.z > FACE_NZ && c.y > FACE_MIN_Y)
      face.push(idx.getX(t), idx.getX(t + 1), idx.getX(t + 2));
    else rest.push(idx.getX(t), idx.getX(t + 1), idx.getX(t + 2));
  }
  if (face.length === 0) return false;
  const all = new Uint32Array(rest.length + face.length);
  all.set(rest, 0);
  all.set(face, rest.length);
  geo.setIndex(new THREE.BufferAttribute(all, 1));
  geo.clearGroups();
  geo.addGroup(0, rest.length, 0);
  geo.addGroup(rest.length, face.length, 1);
  mesh.material = [mesh.material as THREE.Material, glass];
  return true;
}

/** Dark, glossy, reflective: a mirror. The room map (applyBikeReflections) gives it something to show. */
function mirrorGlass(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    name: 'mirror_glass',
    // A metal reflects tinted by its colour: near black colour = black mirror. Light steel grey shows the room.
    color: new THREE.Color().setRGB(0.55, 0.58, 0.62),
    metalness: 1,
    roughness: 0.03,
  });
  mat.userData.mirrorGlass = true;
  return mat;
}

/**
 * The grips mesh is an 8 sided prism with flat normals, which reads as a block next to the round bars.
 * Rebuild it as a smooth round lathe that follows the same rings (position along the axis and radius),
 * one grip at a time about that grip's own axis (the R3 bars sweep back 16 and drop 6 degrees, so a
 * lathe about X would sit 15 mm off the bar). The mesh keeps its node and its material. The right grip's
 * vertices and axis are kept in `userData.gripTwist`, so twistGrip() can turn the throttle on its axis
 * without a node of its own (no extra draw call).
 */
interface GripTwist {
  start: number;
  count: number;
  axis: THREE.Vector3;
  centre: THREE.Vector3;
  pos: Float32Array;
  nor: Float32Array;
  angle: number;
}

function roundGrips(mesh: THREE.Mesh, disposer: Disposer): void {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const uvA = geo.getAttribute('uv');
  if (!pos || pos.count < 16) return;
  // A quantised file scales the mesh node: work in metres, write the result back in the node's units.
  const unit = Math.abs(mesh.scale.x) > 1e-9 ? Math.abs(mesh.scale.x) : 1;
  // One colour for the whole grip: the atlas uv most of its vertices share (rubber), not the seams.
  const votes = new Map<string, { n: number; u: number; w: number }>();
  for (let i = 0; uvA && i < pos.count; i++) {
    const u = uvA.getX(i);
    const w = uvA.getY(i);
    const key = `${Math.round(u * 20)}|${Math.round(w * 20)}`;
    const e = votes.get(key);
    if (e) {
      e.n++;
      e.u += u;
      e.w += w;
    } else votes.set(key, { n: 1, u, w });
  }
  let top = { n: 0, u: 0, w: 0 };
  for (const e of votes.values()) if (e.n > top.n) top = e;
  const rubber: [number, number] = top.n ? [top.u / top.n, top.w / top.n] : [0, 0];
  const SEG = 24;
  const STATIONS = 14;
  const P: number[] = [];
  const N: number[] = [];
  const U: number[] = [];
  const I: number[] = [];
  const add = (p: THREE.Vector3, n: THREE.Vector3) => {
    P.push(p.x / unit, p.y / unit, p.z / unit);
    N.push(n.x, n.y, n.z);
    U.push(rubber[0], rubber[1]);
  };
  const mean = (ps: THREE.Vector3[]) =>
    ps.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(ps.length);
  let twist: Omit<GripTwist, 'pos' | 'nor' | 'angle'> | null = null;
  const vp = new THREE.Vector3();
  const vn = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (const side of [-1, 1] as const) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i).multiplyScalar(unit);
      if (Math.sign(v.x) === side) pts.push(v);
    }
    if (pts.length < 8) return;
    // Axis: principal axis of the grip, then refit on its two end rings (their centres sit on the axis).
    let axis = principalAxis(pts, side);
    let c = mean(pts);
    const along = (p: THREE.Vector3) => d.copy(p).sub(c).dot(axis);
    for (let pass = 0; pass < 3; pass++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of pts) {
        const t = along(p);
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
      }
      const outer = pts.filter((p) => along(p) > hi - 0.008);
      const inner = pts.filter((p) => along(p) < lo + 0.008);
      if (outer.length < 3 || inner.length < 3) break;
      const a = mean(outer);
      const b = mean(inner);
      const dir = a.clone().sub(b).normalize();
      if (!(dir.x * side > 0)) break;
      axis = dir;
      c = a.add(b).multiplyScalar(0.5);
    }
    // Lathe frame: e1 as close to up as the axis allows, e2 completes it.
    const e1 = new THREE.Vector3(0, 1, 0).addScaledVector(axis, -axis.y).normalize();
    const e2 = new THREE.Vector3().crossVectors(axis, e1).normalize();
    let tLo = Infinity;
    let tHi = -Infinity;
    let rMax = 0;
    const tr = pts.map((p) => {
      d.copy(p).sub(c);
      const t = d.dot(axis);
      const r = d.addScaledVector(axis, -t).length();
      tLo = Math.min(tLo, t);
      tHi = Math.max(tHi, t);
      rMax = Math.max(rMax, r);
      return { t, r };
    });
    const len = tHi - tLo;
    if (!(len > 1e-4) || !(rMax > 1e-5)) return;
    // Profile: the largest radius in each of STATIONS equal slabs along the axis (a decimated or swept
    // source has no clean rings), gaps filled from the neighbours.
    const rad = new Array<number>(STATIONS + 1).fill(0);
    for (const { t, r } of tr) {
      const k = Math.round(((t - tLo) / len) * STATIONS);
      rad[k] = Math.max(rad[k] as number, r);
    }
    for (let k = 0; k <= STATIONS; k++) {
      if ((rad[k] as number) > rMax * 0.25) continue;
      let lo = k - 1;
      let hi = k + 1;
      while (lo >= 0 && (rad[lo] as number) <= rMax * 0.25) lo--;
      while (hi <= STATIONS && (rad[hi] as number) <= rMax * 0.25) hi++;
      const a = lo >= 0 ? (rad[lo] as number) : null;
      const b = hi <= STATIONS ? (rad[hi] as number) : null;
      rad[k] = a !== null && b !== null ? a + ((b - a) * (k - lo)) / (hi - lo) : (a ?? b ?? rMax);
    }
    const runs = [rad.map((r, k) => ({ x: tLo + (k / STATIONS) * len, r }))];
    const first = P.length / 3;
    for (const run of runs) {
      if (run.length < 2) continue;
      const base0 = P.length / 3;
      for (let k = 0; k < run.length; k++) {
        const b = run[k] as { x: number; r: number };
        const a = run[Math.max(0, k - 1)] as { x: number; r: number };
        const cc = run[Math.min(run.length - 1, k + 1)] as { x: number; r: number };
        const slope = (cc.r - a.r) / Math.max(1e-6, cc.x - a.x);
        const l = Math.hypot(1, slope);
        for (let j = 0; j < SEG; j++) {
          const th = (j / SEG) * Math.PI * 2;
          const cs = Math.cos(th);
          const sn = Math.sin(th);
          // Six soft ribs: a round grip has nothing to show a twist, so the ribs catch the light as it turns.
          const rr = b.r * (1 + 0.12 * Math.cos(th * 6));
          vp.copy(c)
            .addScaledVector(axis, b.x)
            .addScaledVector(e1, rr * cs)
            .addScaledVector(e2, rr * sn);
          vn.copy(axis)
            .multiplyScalar(-slope / l)
            .addScaledVector(e1, cs / l)
            .addScaledVector(e2, sn / l);
          add(vp, vn);
        }
      }
      for (let k = 0; k < run.length - 1; k++) {
        // Rings that share a station are a step in the profile: no band between them.
        if (Math.abs((run[k + 1] as { x: number }).x - (run[k] as { x: number }).x) < 1e-6)
          continue;
        for (let j = 0; j < SEG; j++) {
          const j2 = (j + 1) % SEG;
          const a = base0 + k * SEG + j;
          const b = base0 + k * SEG + j2;
          const cc = base0 + (k + 1) * SEG + j;
          const dd = base0 + (k + 1) * SEG + j2;
          I.push(a, b, cc, b, dd, cc);
        }
      }
      // Flat caps at both ends.
      for (const end of [0, run.length - 1]) {
        const b = run[end] as { x: number; r: number };
        const dir = end === 0 ? -1 : 1;
        const base = P.length / 3;
        vn.copy(axis).multiplyScalar(dir);
        add(vp.copy(c).addScaledVector(axis, b.x), vn);
        for (let j = 0; j < SEG; j++) {
          const th = (j / SEG) * Math.PI * 2;
          vp.copy(c)
            .addScaledVector(axis, b.x)
            .addScaledVector(e1, b.r * Math.cos(th))
            .addScaledVector(e2, b.r * Math.sin(th));
          add(vp, vn);
        }
        // The ring runs counter clockwise seen from +axis (e1 x e2 = axis): wind each cap to face its end.
        for (let j = 0; j < SEG; j++) {
          const j2 = (j + 1) % SEG;
          if (dir > 0) I.push(base, base + 1 + j, base + 1 + j2);
          else I.push(base, base + 1 + j2, base + 1 + j);
        }
      }
    }
    if (side === 1)
      twist = {
        start: first,
        count: P.length / 3 - first,
        axis: axis.clone(),
        centre: c.clone().divideScalar(unit),
      };
  }
  if (I.length === 0) return;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  if (uvA) out.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  out.setIndex(I);
  // Smooth normals over the shared ring vertices (the ribs and the profile get soft shading).
  out.computeVertexNormals();
  out.computeBoundingSphere();
  if (twist && twist.count > 0) {
    const pa = out.getAttribute('position') as THREE.BufferAttribute;
    const na = out.getAttribute('normal') as THREE.BufferAttribute;
    pa.setUsage(THREE.DynamicDrawUsage);
    na.setUsage(THREE.DynamicDrawUsage);
    const t: GripTwist = {
      ...twist,
      pos: (pa.array as Float32Array).slice(twist.start * 3, (twist.start + twist.count) * 3),
      nor: (na.array as Float32Array).slice(twist.start * 3, (twist.start + twist.count) * 3),
      angle: 0,
    };
    mesh.userData.gripTwist = t;
  }
  mesh.geometry = out;
  disposer.track(out);
  geo.dispose();
}

const twistQ = new THREE.Quaternion();
const twistV = new THREE.Vector3();

/**
 * Turn the right (throttle) grip of a rebuilt `grips` mesh by `rad` about its own axis (positive rolls the
 * top toward the rider), from its rest shape. Returns false when the mesh has no twist data (old file,
 * proxy bike): the caller then keeps its own fallback.
 */
export function twistGrip(node: THREE.Object3D | null | undefined, rad: number): boolean {
  const mesh = node as THREE.Mesh | null | undefined;
  const tw = mesh?.userData.gripTwist as GripTwist | undefined;
  if (!mesh || !tw) return false;
  if (Math.abs(tw.angle - rad) < 1e-5) return true;
  tw.angle = rad;
  twistQ.setFromAxisAngle(tw.axis, rad);
  const pa = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const na = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < tw.count; i++) {
    twistV.fromArray(tw.pos, i * 3).sub(tw.centre).applyQuaternion(twistQ).add(tw.centre);
    pa.setXYZ(tw.start + i, twistV.x, twistV.y, twistV.z);
    twistV.fromArray(tw.nor, i * 3).applyQuaternion(twistQ);
    na.setXYZ(tw.start + i, twistV.x, twistV.y, twistV.z);
  }
  pa.needsUpdate = true;
  na.needsUpdate = true;
  return true;
}

/** Socket empty -> the INSTALL objective that makes the accessory appear. */
const ACCESSORY_OBJECTIVE: Record<string, string> = {
  socket_crash_bar: 'crash_bar',
  socket_support_l: 'support_left',
  socket_support_r: 'support_right',
  socket_bag_l: 'bag_left',
  socket_bag_r: 'bag_right',
  socket_rear_rack: 'rear_rack',
};

/** Hero silhouette parts that get an ink outline. Kept short: every hull is a draw call. */
const INK = new Set([
  'wash_tank',
  'wash_front_fender',
  'wash_rear_fender',
  'wheel_front_tyre',
  'wheel_rear_tyre',
  'seat',
  'exhaust_upper',
  'exhaust_lower',
  'bag_l',
  'bag_r',
  'rear_rack',
  'crash_bar',
]);

/** Mirror face: looks at the rider (+Z in bike space) and sits above the stem. */
const FACE_NZ = 0.9;
const FACE_MIN_Y = 1.17;

const LOW_KEEP = new Set([
  'oil_filter',
  'oil_cap',
  'air_cover',
  'air_filter',
  'plug_l',
  'plug_r',
  'final_drive',
  'headlight_lens',
  'tail_light',
  'windscreen',
  // Service parts the tasks turn, lift or squeeze (R3 bike): small, but the player works on them.
  'cover_console',
  'oil_drain_bolt',
  'plug_cover_l',
  'plug_cover_r',
  'levers',
  'grips',
  'speedo',
]);

/**
 * Near only, both tiers: fasteners a few pixels wide from the walk-around, and parts closed in under a
 * cover (the plugs, the air element). Each is a draw call that buys nothing until the camera is close.
 * They keep raycasting (the material is hidden, not the node), and features still set `.visible`.
 */
const NEAR_ONLY = new Set([
  'console_screw_l',
  'console_screw_r',
  'speedo_needle',
  'oil_drain_bolt',
  'plug_cover_l_bolt_0',
  'plug_cover_l_bolt_1',
  'plug_cover_l_bolt_2',
  'plug_cover_l_bolt_3',
  'plug_cover_r_bolt_0',
  'plug_cover_r_bolt_1',
  'plug_cover_r_bolt_2',
  'plug_cover_r_bolt_3',
]);
/** Closed in when the named cover exists (R3): near only too. */
const NEAR_UNDER: Record<string, string> = {
  plug_l: 'plug_cover_l',
  plug_r: 'plug_cover_r',
  air_filter: 'cover_console',
};
/** Low tier: the small service parts (kept off the low-detail list for the tasks) are near only as well. */
const LOW_NEAR = new Set(['cover_console', 'plug_cover_l', 'plug_cover_r', 'levers', 'grips', 'speedo']);
/** Camera distance from the bike's centre under which near-only parts draw (metres). */
export const NEAR_DETAIL_M = 1.9;

interface NearDetail {
  /** Hidden from afar on both tiers. */
  always: THREE.Material[];
  /** Hidden from afar on the low tier only. */
  low: THREE.Material[];
  centre: THREE.Vector3;
}

/** INK parts that never move apart (same rigid parent): one hull each group. */
const INK_SHARED: readonly (readonly string[])[] = [
  ['wash_tank', 'wash_rear_fender'],
  ['exhaust_upper', 'exhaust_lower'],
];

const CORE_INK = new Set([
  'wash_tank',
  'wash_front_fender',
  'wash_rear_fender',
  'wheel_front_tyre',
  'wheel_rear_tyre',
]);

const SHADOW_CASTERS = [
  'wash_tank',
  'wash_front_fender',
  'wash_rear_fender',
  'seat',
];

const REGION_MESHES: Record<BikeRegionId, readonly string[]> = {
  engine: [
    'crankcase',
    'cylinder_front',
    'cylinder_rear',
    'engine_covers',
    'intake',
    'air_cover',
  ],
  final_drive: ['final_drive'],
  running_gear: [
    'wheel_front_tyre',
    'wheel_rear_tyre',
    'wheel_front_rim',
    'wheel_rear_rim',
    'brake_disc_front_l',
    'brake_disc_front_r',
    'brake_drum_rear',
  ],
};

const firstMesh = (o: THREE.Object3D): THREE.Mesh | null => {
  if ((o as THREE.Mesh).isMesh) return o as THREE.Mesh;
  let found: THREE.Mesh | null = null;
  o.traverse((c) => {
    if (!found && (c as THREE.Mesh).isMesh) found = c as THREE.Mesh;
  });
  return found;
};

export interface BikeGlbResult {
  handle: BikeHandle;
  /** Bounding box in bike space, for orientation checks. */
  bounds: THREE.Box3;
  triangles: number;
}

/** Build the handle. Never throws for a broken contract: the caller inspects `handle.report`. */
export function buildBikeFromGltf(
  gltf: GLTF,
  kit: MaterialKit,
  disposer: Disposer,
): BikeGlbResult {
  const root = (gltf.scene.getObjectByName('bike') ??
    gltf.scene) as THREE.Group;
  root.removeFromParent();
  root.name = 'bike';

  const protectedParts: ProtectedPart[] = [];
  const solids: THREE.Mesh[] = [];
  const named = new Map<string, THREE.Object3D>();
  const accessories: { node: THREE.Object3D; objective: string }[] = [];
  let triangles = 0;
  const leather = new Map<THREE.Material, THREE.Material>();

  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (o.name) named.set(o.name, o);
    const tag = o.userData.protected as ProtectedTag | undefined;
    if (tag) protectedParts.push({ tag, object: o });
    const socket = o.userData.accessory as string | undefined;
    if (socket && ACCESSORY_OBJECTIVE[socket])
      accessories.push({ node: o, objective: ACCESSORY_OBJECTIVE[socket] });
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    solids.push(m);
    disposer.track(m.geometry);
    // The saddle leather is black in the concept and on the real bike (the file ships it dark brown).
    if (!Array.isArray(m.material) && m.material.name === 'leather_dark_brown')
      m.material = blackLeather(m.material, leather);
    // A saddle that is baked into the shared atlas gets its own copy of that material for the same reason.
    else if (m.name === 'seat' && !Array.isArray(m.material))
      m.material = atlasLeather(m.material as THREE.MeshStandardMaterial);
    else if (m.name === 'mirrors' && !Array.isArray(m.material))
      splitMirrorFace(m, root, mirrorGlass());
    else if (m.name === 'grips' && !Array.isArray(m.material))
      roundGrips(m, disposer);
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      disposer.track(mat);
      const std = mat as THREE.MeshStandardMaterial;
      for (const k of [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'aoMap',
        'emissiveMap',
      ] as const) {
        const tex = std[k];
        if (tex) disposer.track(tex);
      }
    }
    const idx = m.geometry.index;
    triangles +=
      (idx ? idx.count : m.geometry.getAttribute('position').count) / 3;
    // Transparent glass and lenses must not hide what is behind them from the picker.
    if (mats.some((x) => x.transparent)) m.castShadow = false;
  });

  clearPlugWells(root, named, disposer);

  // Only the big forms cast the key's shadow: every caster is a draw call in the shadow pass.
  for (const m of solids) m.castShadow = false;
  for (const name of SHADOW_CASTERS) {
    const n = named.get(name);
    const mesh = n ? firstMesh(n) : null;
    if (mesh) mesh.castShadow = true;
  }

  // Ink on the hero silhouette only. Static neighbours under one parent share one hull (one draw call):
  // the hull sits on an undrawn carrier mesh that holds their merged shapes.
  const inked = new Set<string>();
  for (const names of INK_SHARED) {
    const meshes = names
      .map((n) => (named.get(n) ? firstMesh(named.get(n)!) : null))
      .filter((m): m is THREE.Mesh => !!m && !(m.material as THREE.Material).transparent);
    const parent = meshes[0]?.parent;
    if (meshes.length !== names.length || !parent || meshes.some((m) => m.parent !== parent)) continue;
    const parts = meshes.map((m) => {
      m.updateMatrix();
      return bakedCopy(m.geometry, m.matrix);
    });
    const merged = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    if (!merged) continue;
    const carrier = new THREE.Mesh(
      disposer.track(merged),
      disposer.track(new THREE.MeshBasicMaterial({ visible: false })),
    );
    carrier.name = `ink_${names.join('_')}`;
    carrier.raycast = () => {};
    carrier.castShadow = false;
    carrier.receiveShadow = false;
    parent.add(carrier);
    kit.addInk(carrier, names.every((n) => CORE_INK.has(n)) ? 'bike' : 'prop');
    for (const n of names) inked.add(n);
  }
  for (const name of INK) {
    if (inked.has(name)) continue;
    const mesh = named.get(name) ? firstMesh(named.get(name)!) : null;
    if (mesh && !(mesh.material as THREE.Material).transparent)
      kit.addInk(mesh, CORE_INK.has(name) ? 'bike' : 'prop');
  }

  mergeDecor(root, named, solids, protectedParts, disposer, [
    ...INK,
    ...SHADOW_CASTERS,
  ]);

  const wash = {} as Record<WashZoneId, THREE.Mesh>;
  for (const zone of WASH_ZONES) {
    const node = named.get(`wash_${zone}`);
    const mesh = node ? firstMesh(node) : null;
    if (mesh) {
      mesh.userData.washZone = zone;
      wash[zone] = mesh;
    }
  }

  const regions = {} as Record<BikeRegionId, BikeRegion>;
  for (const id of Object.keys(REGION_MESHES) as BikeRegionId[]) {
    const hulls: THREE.Mesh[] = [];
    for (const name of REGION_MESHES[id]) {
      const n = named.get(name);
      const mesh = n ? firstMesh(n) : null;
      if (mesh) hulls.push(kit.addHighlight(mesh));
    }
    regions[id] = {
      id,
      setHighlight(on) {
        for (const h of hulls) h.visible = on;
      },
    };
  }

  // Accessories: hidden until their INSTALL objective is done. A hidden mesh
  // must not block the picker either (raycasts ignore .visible by default).
  const deepVisible = (o: THREE.Object3D | null): boolean => {
    for (let n = o; n && n !== root.parent; n = n.parent)
      if (!n.visible) return false;
    return true;
  };
  for (const { node } of accessories) {
    node.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh || m.userData.isOutline) return;
      const base = THREE.Mesh.prototype.raycast;
      m.raycast = function (rc, hits) {
        if (deepVisible(this)) base.call(this, rc, hits);
      };
    });
    node.visible = false;
  }
  root.userData.accessories = accessories;

  // Low tier: tiny trim that costs a draw call but is invisible at a glance (indicators, hubs,
  // studs, perches). Contract parts, regions, wash zones and accessories are never in this list.
  const small: THREE.Object3D[] = [];
  const bx = new THREE.Box3();
  const sz = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.isOutline) return;
    for (let n: THREE.Object3D | null = m; n && n !== root; n = n.parent)
      if (
        LOW_KEEP.has(n.name) ||
        n.userData.accessory ||
        n.userData.washZone ||
        // Hiding a protected part would leave the wash ring warning over nothing (raycasts ignore .visible).
        typeof n.userData.protected === 'string'
      )
        return;
    bx.setFromObject(m).getSize(sz);
    if (Math.max(sz.x, sz.y, sz.z) < 0.2) small.push(m);
  });
  root.userData.lowDetail = small;

  // Near-only parts get their own copy of each material, so hiding it hides only them.
  const nearOf = (o: THREE.Object3D): 'always' | 'low' | null => {
    let low = false;
    for (let n: THREE.Object3D | null = o; n && n !== root; n = n.parent) {
      if (NEAR_ONLY.has(n.name)) return 'always';
      const cover = NEAR_UNDER[n.name];
      if (cover && named.has(cover)) return 'always';
      if (LOW_NEAR.has(n.name)) low = true;
    }
    return low ? 'low' : null;
  };
  const near: NearDetail = {
    always: [],
    low: [],
    centre: root.worldToLocal(new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3())),
  };
  const nearCopies = { always: new Map<THREE.Material, THREE.Material>(), low: new Map<THREE.Material, THREE.Material>() };
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.isOutline || Array.isArray(m.material)) return;
    const kind = nearOf(m);
    if (!kind) return;
    let copy = nearCopies[kind].get(m.material);
    if (!copy) {
      copy = disposer.track(m.material.clone());
      nearCopies[kind].set(m.material, copy);
      near[kind].push(copy);
    }
    m.material = copy;
  });
  root.userData.nearDetail = near;

  const find = (name: string) =>
    named.get(name) ?? (name === 'bike' ? root : null);
  const report = validateNodes(
    requiredBikeNodes(),
    (n) => find(n) !== null,
    new Set(protectedParts.map((p) => p.tag)),
  );
  for (const zone of WASH_ZONES)
    if (!wash[zone] && !report.missing.includes(`wash_${zone}`))
      report.missing.push(`wash_${zone}`);
  report.ok = report.missing.length === 0 && report.untagged.length === 0;

  const handle: BikeHandle = {
    root,
    node(name) {
      const o = find(name);
      if (!o) throw new Error(`Bike node "${name}" is missing`);
      return o;
    },
    find,
    washZone: (zone) => wash[zone],
    washZones: WASH_ZONES,
    protectedParts,
    regions,
    solids,
    report,
  };
  const bounds = new THREE.Box3().setFromObject(root);
  return { handle, bounds, triangles };
}

/**
 * Show each touring accessory once its INSTALL objective is done. Derived from
 * state only (reload, restart and RESET all come out right). No-op for a bike
 * without accessory nodes (the procedural proxy).
 */
export function syncAccessories(root: THREE.Object3D, state: RunState): void {
  const list = root.userData.accessories as
    { node: THREE.Object3D; objective: string }[] | undefined;
  if (!list) return;
  for (const { node, objective } of list)
    node.visible = state.installed.includes(objective);
}

/** Float copy of a (possibly quantised) geometry, baked into `matrix`, with a fixed attribute set. */
function bakedCopy(
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [
    ['position', 3],
    ['normal', 3],
    ['uv', 2],
  ] as const) {
    const src = geo.getAttribute(name);
    const f = new Float32Array(geo.getAttribute('position').count * size);
    if (src)
      for (let i = 0; i < src.count; i++) {
        f[i * size] = src.getX(i);
        f[i * size + 1] = src.getY(i);
        if (size === 3) f[i * size + 2] = src.getZ(i);
      }
    out.setAttribute(name, new THREE.BufferAttribute(f, size));
  }
  if (geo.index) out.setIndex(geo.index.clone());
  out.applyMatrix4(matrix);
  return out;
}

/**
 * Draw call budget: plain decorative meshes that share a parent and a
 * material are merged into one mesh. Anything with a name the game or the
 * art keeps (contract parts, extras, ink, shadow, regions, glass) stays.
 */
function mergeDecor(
  root: THREE.Object3D,
  named: Map<string, THREE.Object3D>,
  solids: THREE.Mesh[],
  protectedParts: ProtectedPart[],
  disposer: Disposer,
  keepNames: readonly string[],
): void {
  const keep = new Set<string>([
    ...keepNames,
    ...Object.values(REGION_MESHES).flat(),
    'oil_filter',
    'oil_cap',
    'air_cover',
    'air_filter',
    'plug_l',
    'plug_r',
    'final_drive',
    // Looked up by name by the dry and ride-out features. A bike with one shared atlas material
    // would otherwise fold them into a merged mesh and lose the names.
    'headlight_lens',
    'tail_light',
    'speedo',
    // Service parts the tasks lift or hide (air: console cover; oil: drain bolt; plugs: plug covers).
    'cover_console',
    'oil_drain_bolt',
    'plug_cover_l',
    'plug_cover_r',
    // Moved by the safety check and the ride-out (throttle twist, lever squeeze, mirror shiver).
    'grips',
    'levers',
    'mirrors',
    // Picked by name: the saddle is the ride-out's sit target.
    'seat',
  ]);
  const rigid = new Set([
    'bike',
    'chassis',
    'steering',
    'engine',
    'wheel_front',
    'wheel_rear',
  ]);
  const groups = new Map<string, THREE.Mesh[]>();
  const tags = new Map<THREE.Mesh, string>();
  const frame = new Map<THREE.Mesh, THREE.Object3D>();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.isOutline) return;
    if (Array.isArray(m.material) || m.material.transparent) return;
    if (m.name.startsWith('wash_') || m.children.length > 0) return;
    let tag = '';
    let container: THREE.Object3D | null = null;
    for (let n: THREE.Object3D | null = m; n; n = n.parent) {
      if (keep.has(n.name) || n.userData.accessory || n.userData.washZone)
        return;
      if (!tag && typeof n.userData.protected === 'string')
        tag = n.userData.protected;
      if (n !== m && rigid.has(n.name)) {
        container = n;
        break;
      }
    }
    if (!container) return;
    tags.set(m, tag);
    frame.set(m, container);
    const key = `${container.id}:${m.material.id}:${tag}`;
    const list = groups.get(key);
    if (list) list.push(m);
    else groups.set(key, [m]);
  });
  const inv = new THREE.Matrix4();
  const mat = new THREE.Matrix4();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const container = frame.get(list[0])!;
    inv.copy(container.matrixWorld).invert();
    const parts = list.map((m) =>
      bakedCopy(m.geometry, mat.multiplyMatrices(inv, m.matrixWorld)),
    );
    const merged = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    if (!merged) continue;
    disposer.track(merged);
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.name = `merged_${list[0].name}`;
    mesh.receiveShadow = true;
    const tag = tags.get(list[0]) ?? '';
    if (tag) {
      mesh.userData.protected = tag;
      protectedParts.push({ tag: tag as ProtectedTag, object: mesh });
    }
    container.add(mesh);
    for (const m of list) {
      m.removeFromParent();
      named.delete(m.name);
      const i = solids.indexOf(m);
      if (i >= 0) solids.splice(i, 1);
    }
    solids.push(mesh);
  }
}

/**
 * R3 LOD0 ships a plug and boot shape inside `engine_sockets` on each plug axis (about 1 cm round,
 * 2 to 7 cm out from the seat), under the plug covers. With a cover off it stays put while the plugs
 * task pulls its own boot and plug: the boot "does not come off". The covers hide that space and the
 * task's props fill it, so those triangles go at load (any engine mesh but the plugs and the covers).
 */
function clearPlugWells(
  root: THREE.Object3D,
  named: Map<string, THREE.Object3D>,
  disposer: Disposer,
): void {
  const engine = named.get('engine');
  if (!engine) return;
  root.updateMatrixWorld(true);
  const wells: { seat: THREE.Vector3; sx: number }[] = [];
  for (const s of ['l', 'r'] as const) {
    const seat = named.get(`socket_plug_${s}`);
    if (!seat || !named.get(`plug_cover_${s}`)) continue;
    const at = seat.getWorldPosition(new THREE.Vector3());
    wells.push({ seat: at, sx: Math.sign(at.x) || (s === 'l' ? -1 : 1) });
  }
  if (!wells.length) return;
  const skip = (o: THREE.Object3D) => {
    for (let n: THREE.Object3D | null = o; n && n !== engine; n = n.parent)
      if (/^plug_(l|r)$|^plug_cover_/.test(n.name)) return true;
    return false;
  };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  engine.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.isOutline || skip(m) || !m.geometry.index) return;
    // A multi-material mesh keeps its groups intact: leave it alone.
    if (m.geometry.groups.length > 1) return;
    const pos = m.geometry.getAttribute('position');
    const idx = m.geometry.index;
    const keep: number[] = [];
    let dropped = 0;
    for (let t = 0; t < idx.count; t += 3) {
      a.fromBufferAttribute(pos, idx.getX(t)).applyMatrix4(m.matrixWorld);
      b.fromBufferAttribute(pos, idx.getX(t + 1)).applyMatrix4(m.matrixWorld);
      c.fromBufferAttribute(pos, idx.getX(t + 2)).applyMatrix4(m.matrixWorld);
      a.add(b).add(c).divideScalar(3);
      const inWell = wells.some(
        (w) =>
          (a.x - w.seat.x) * w.sx > 0.015 &&
          (a.x - w.seat.x) * w.sx < 0.095 &&
          Math.hypot(a.y - w.seat.y, a.z - w.seat.z) < 0.016,
      );
      if (inWell) dropped++;
      else keep.push(idx.getX(t), idx.getX(t + 1), idx.getX(t + 2));
    }
    if (!dropped) return;
    const g = m.geometry.clone();
    g.setIndex(keep);
    g.clearGroups();
    disposer.track(g);
    m.geometry = g;
  });
}

/** glTF extras end up in userData next to the loader's own `name` entry. */
const hasExtras = (o: THREE.Object3D) =>
  Object.keys(o.userData).some((k) => k !== 'name');

/** Low tier only: hide the tiny trim listed at build time. */
export function setLowDetail(root: THREE.Object3D, low: boolean): void {
  const list = root.userData.lowDetail as THREE.Object3D[] | undefined;
  if (list) for (const o of list) o.visible = !low;
  root.userData.lowOn = low;
}

const nearAt = new THREE.Vector3();
/**
 * Once a frame, with the camera's world position: near-only parts draw when the camera is within
 * NEAR_DETAIL_M of the bike (every task view, the saddle, a close walk-up), not from across the room.
 */
export function setNearDetail(root: THREE.Object3D, eye: THREE.Vector3): void {
  const nd = root.userData.nearDetail as NearDetail | undefined;
  if (!nd) return;
  const close = eye.distanceTo(root.localToWorld(nearAt.copy(nd.centre))) < NEAR_DETAIL_M;
  for (const m of nd.always) m.visible = close;
  const low = root.userData.lowOn === true;
  for (const m of nd.low) m.visible = close || !low;
}
