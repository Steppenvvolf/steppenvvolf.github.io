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

export const BIKE_GLB_BYTES = 605428;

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
]);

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

  // Only the big forms cast the key's shadow: every caster is a draw call in the shadow pass.
  for (const m of solids) m.castShadow = false;
  for (const name of SHADOW_CASTERS) {
    const n = named.get(name);
    const mesh = n ? firstMesh(n) : null;
    if (mesh) mesh.castShadow = true;
  }

  // Ink on the hero silhouette only.
  for (const name of INK) {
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

/** glTF extras end up in userData next to the loader's own `name` entry. */
const hasExtras = (o: THREE.Object3D) =>
  Object.keys(o.userData).some((k) => k !== 'name');

/** Low tier only: hide the tiny trim listed at build time. */
export function setLowDetail(root: THREE.Object3D, low: boolean): void {
  const list = root.userData.lowDetail as THREE.Object3D[] | undefined;
  if (list) for (const o of list) o.visible = !low;
}
