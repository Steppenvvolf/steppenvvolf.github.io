/*
 * Node reach test (audit 2026-12-03): for each task step on the R3 bike, from that step's camera,
 * the part the player works on must be
 *   - first under a ray from the eye (the part or a child, not something in front of it),
 *   - inside the picture (1280x720, with the focus panel along the bottom),
 *   - at least 24 px across,
 * and the points parts snap to (sockets) must not sit inside the bike.
 *
 * Both files are built the way the game builds them (buildBikeFromGltf, low detail on the LOD1 file,
 * near detail from the step camera). The cameras repeat the features' own formulas (look, offset,
 * zoom); when a feature changes its camera, change the row here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseGlbHeadless } from './glb-headless.ts';
import { buildBikeFromGltf, setLowDetail, setNearDetail } from './bike-glb.ts';
import { createMaterialKit } from './materials.ts';
import { Disposer } from '../core/disposal.ts';
import { meshShape, PAN_SIZE } from '../features/oil-props.ts';

const W = 1280;
const H = 720;
/** The focus panel: a strip along the bottom at this size (the view offset lifts the subject by half). */
const PANEL = 180;
/** Task framing: vertical field of view at 16:9. */
const FOV = 68;
const MIN_PX = 24;

type Bike = ReturnType<typeof buildBikeFromGltf>['handle'];

interface Row {
  /** Feature and step, for the message. */
  id: string;
  /** Eye and look point (world). */
  cam: (b: Bike) => { eye: THREE.Vector3; look: THREE.Vector3; zoom: number };
  /** Parts that must be reached (node names), or points (sockets) checked for room around them. */
  targets?: string[];
  sockets?: string[];
  /** A socket sits on a surface by design: it is tested this far out along the part's way out (world). */
  out?: Record<string, [number, number, number]>;
  /** Points the player must see (a seat with its part out): unblocked from the eye and in frame. */
  spots?: (b: Bike) => Record<string, THREE.Vector3>;
  /** Lamp glows (drawn without a depth test): in frame only. */
  glows?: (b: Bike) => Record<string, THREE.Vector3>;
  /** Parts already off at this step (removed covers, parts the feature swaps for a prop). */
  hide?: string[];
}

const world = (b: Bike, name: string) => {
  const n = b.find(name);
  assert.ok(n, `missing node ${name}`);
  n.updateWorldMatrix(true, false);
  return n.getWorldPosition(new THREE.Vector3());
};
const targetOf = (b: Bike, name: string) => {
  const n = b.find(name)!;
  const t = n.userData.target as number[];
  return b.root.localToWorld(new THREE.Vector3(t[0], t[1], t[2]));
};
/** A feature camera that takes the bike's own camera direction at its own distance. */
const along = (b: Bike, node: string, look: THREE.Vector3, dist: number) => {
  const d = world(b, node).sub(targetOf(b, node)).setLength(dist);
  return look.clone().add(d);
};

/* ---------- camera formulas (mirrors of the features) ---------- */
const airCam = (b: Bike) => {
  // air.ts placeCam, top mode: look at the element's box centre, from cam_air's direction at |VIEW_OFFSET|.
  const look = new THREE.Box3().setFromObject(b.find('air_filter')!).getCenter(new THREE.Vector3());
  const eye = along(b, 'cam_air', look, new THREE.Vector3(0.34, 0.1, -0.24).length());
  return { eye, look, zoom: 1.35 };
};
const oilAnchors = (b: Bike) => {
  const engine = world(b, 'crankcase');
  const f = meshShape(b.find('oil_filter'), engine, 'long')!;
  const c = meshShape(b.find('oil_cap'), engine, 'flat')!;
  const pan = world(b, 'socket_pan');
  return {
    drain: world(b, 'socket_oil_drain'),
    panSpot: new THREE.Vector3(pan.x - 0.05, pan.y, pan.z),
    filterSocket: f.centre.clone().addScaledVector(f.axis, f.lo),
    cap: c.centre,
  };
};
const oilSide = (b: Bike) => {
  const A = oilAnchors(b);
  const look = A.drain.clone().add(A.panSpot).add(A.filterSocket).multiplyScalar(1 / 3);
  return { eye: look.clone().add(new THREE.Vector3(-0.95, 0.26, -0.3)), look, zoom: 1.4 };
};
const oilDrain = (b: Bike) => {
  const A = oilAnchors(b);
  const look = A.drain.clone().lerp(A.panSpot, 0.25);
  const off = world(b, 'cam_oil_drain').sub(targetOf(b, 'cam_oil_drain'));
  const flat = new THREE.Vector3(off.x, 0, off.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), (-50 * Math.PI) / 180);
  flat.setLength(0.45);
  off.set(flat.x, off.y, flat.z);
  off.y = Math.max(off.y, A.panSpot.y + PAN_SIZE.y + 0.04 - look.y);
  return { eye: look.clone().add(off), look, zoom: 1.4 };
};
const oilCap = (b: Bike) => {
  const A = oilAnchors(b);
  return {
    eye: A.cap.clone().add(new THREE.Vector3(0.64, 0.24, -0.3)),
    look: new THREE.Vector3(A.cap.x, A.cap.y - 0.02, A.cap.z),
    zoom: 1.4,
  };
};
const plugCam = (side: 'l' | 'r') => (b: Bike) => {
  // plugs.ts placeCams.
  const seat = world(b, `socket_plug_${side}`);
  const out = new THREE.Vector3(side === 'l' ? -1 : 1, 0, 0);
  const zs = side === 'l' ? -1 : 1;
  const look = seat.clone().addScaledVector(out, 0.035).add(new THREE.Vector3(0, 0.012, 0));
  const off = out.clone().multiplyScalar(0.23).add(new THREE.Vector3(0, 0.085, 0.125 * zs));
  return { eye: look.clone().add(off), look, zoom: 1.4 };
};
const fdCam = (b: Bike) => {
  // finaldrive.ts placeCam + finaldrive-props anchors.face.
  const a = world(b, 'anchor_final_drive');
  const side = Math.sign(a.x) || -1;
  const face = new THREE.Vector3(a.x + side * 0.057, a.y, a.z);
  return { eye: face.clone().add(new THREE.Vector3(side * 0.46, 0.1, 0.09)), look: face, zoom: 1.3 };
};
const safetySide = () => {
  const mid = new THREE.Vector3(0, 0.62, 0.15);
  return { eye: mid.clone().add(new THREE.Vector3(-1.95, 0.5, 0.1)), look: mid, zoom: 1 };
};
const safetyWheel = (b: Bike) => {
  const wf = world(b, 'wheel_front');
  return {
    eye: wf.clone().add(new THREE.Vector3(0, -0.02, 0.05)).add(new THREE.Vector3(-0.92, 0.12, 0.28)),
    look: wf.clone().add(new THREE.Vector3(0, -0.04, 0.05)),
    zoom: 1,
  };
};
const ownCam = (node: string, zoom = 1) => (b: Bike) => ({ eye: world(b, node), look: targetOf(b, node), zoom });

const ROWS: Row[] = [
  { id: 'air: undo the console screws', cam: airCam, targets: ['console_screw_l', 'console_screw_r'] },
  { id: 'air: lift the console cover', cam: airCam, targets: ['cover_console'], hide: ['console_screw_l', 'console_screw_r'] },
  { id: 'air: the element under it', cam: airCam, targets: ['air_filter'], hide: ['cover_console'], sockets: ['socket_air'] },
  {
    id: 'oil: drain bolt seat',
    cam: oilDrain,
    // The seat is a hole in the sump on LOD0 (the bolt fills it): seen from the drain view, not tested for inside.
    sockets: ['socket_pan'],
    spots: (b) => ({ 'drain seat': world(b, 'socket_oil_drain').add(new THREE.Vector3(0, -0.003, 0)) }),
    hide: ['oil_drain_bolt'],
  },
  { id: 'oil: old filter', cam: oilSide, targets: ['oil_filter'], hide: ['oil_drain_bolt'] },
  { id: 'oil: filter seat', cam: oilSide, sockets: ['socket_filter'], hide: ['oil_drain_bolt', 'oil_filter'] },
  { id: 'oil: filler cap', cam: oilCap, targets: ['oil_cap'], hide: ['oil_drain_bolt'] },
  { id: 'plugs: left cover', cam: plugCam('l'), targets: ['plug_cover_l'] },
  {
    id: 'plugs: left seat',
    cam: plugCam('l'),
    sockets: ['socket_plug_l'],
    out: { socket_plug_l: [-0.003, 0, 0] },
    spots: (b) => ({ seat: world(b, 'socket_plug_l').add(new THREE.Vector3(-0.003, 0, 0)) }),
    hide: ['plug_cover_l', 'plug_l'],
  },
  { id: 'plugs: right cover', cam: plugCam('r'), targets: ['plug_cover_r'] },
  {
    id: 'plugs: right seat',
    cam: plugCam('r'),
    sockets: ['socket_plug_r'],
    out: { socket_plug_r: [0.003, 0, 0] },
    spots: (b) => ({ seat: world(b, 'socket_plug_r').add(new THREE.Vector3(0.003, 0, 0)) }),
    hide: ['plug_cover_r', 'plug_r'],
  },
  { id: 'final drive: panel', cam: fdCam, targets: ['final_drive'] },
  {
    // The lights check marks each lamp with a glow just in front of it (safety-props A.head, A.tail).
    id: 'safety (side): lamp glows',
    cam: safetySide,
    glows: (b) => ({
      head: (() => {
        const hb = new THREE.Box3().setFromObject(b.find('headlight_lens')!);
        return hb.getCenter(new THREE.Vector3()).setZ(hb.min.z - 0.03);
      })(),
      tail: (() => {
        const tb = new THREE.Box3().setFromObject(b.find('tail_light')!);
        return tb.getCenter(new THREE.Vector3()).setZ(tb.max.z + 0.02);
      })(),
    }),
  },
  { id: 'safety (wheel): front tyre and calipers', cam: safetyWheel, targets: ['wheel_front_tyre', 'brake_calipers_front'] },
  { id: 'safety (cockpit): levers and grips', cam: ownCam('cam_cockpit'), targets: ['lever_blade_l', 'lever_blade_r', 'grips', 'mirrors'] },
  { id: 'ride: speedo from the saddle', cam: ownCam('cam_cockpit'), targets: ['speedo'] },
  { id: 'wash: front', cam: ownCam('cam_wash_front'), targets: ['wash_front_fender'] },
  { id: 'wash: left', cam: ownCam('cam_wash_left'), targets: ['wash_left_body', 'wash_tank'] },
  { id: 'wash: right', cam: ownCam('cam_wash_right'), targets: ['wash_right_body'] },
  { id: 'wash: rear', cam: ownCam('cam_wash_rear'), targets: ['wash_rear_fender'] },
  {
    id: 'equip: accessory sockets clear of the bike',
    cam: safetySide,
    sockets: ['socket_bag_l', 'socket_bag_r', 'socket_rear_rack', 'socket_crash_bar', 'socket_support_l', 'socket_support_r'],
  },
];

/* ---------- geometry checks ---------- */
const deepVisible = (o: THREE.Object3D, root: THREE.Object3D) => {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) {
    if (!n.visible) return false;
    if (n === root) break;
  }
  const m = o as THREE.Mesh;
  return !m.isMesh || (!Array.isArray(m.material) && m.material.visible) || Array.isArray(m.material);
};
const solids = (root: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.isOutline && deepVisible(m, root)) out.push(m);
  });
  return out;
};
const meshesOf = (n: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  n.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.isOutline) out.push(m);
  });
  return out;
};
const pointsOf = (n: THREE.Object3D, max: number) => {
  const pts: THREE.Vector3[] = [];
  const all: THREE.Vector3[] = [];
  for (const m of meshesOf(n)) {
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) all.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  }
  const step = Math.max(1, Math.floor(all.length / max));
  for (let i = 0; i < all.length; i += step) pts.push(all[i]);
  return { pts, all };
};

const camera = (eye: THREE.Vector3, look: THREE.Vector3) => {
  const c = new THREE.PerspectiveCamera(FOV, W / H, 0.02, 50);
  c.position.copy(eye);
  c.lookAt(look);
  c.updateMatrixWorld(true);
  return c;
};
/** Screen pixels with the focus view's zoom and panel offset (view.ts place()). */
const toPx = (c: THREE.PerspectiveCamera, zoom: number, p: THREE.Vector3) => {
  const n = p.clone().project(c);
  const fw = W * zoom;
  const fh = H * zoom;
  return {
    x: (n.x * 0.5 + 0.5) * fw - (fw - W) / 2,
    y: (-n.y * 0.5 + 0.5) * fh - ((fh - H) / 2 + PANEL / 2),
    front: n.z > -1 && n.z < 1,
  };
};

const rc = new THREE.Raycaster();
const firstHit = (eye: THREE.Vector3, to: THREE.Vector3, list: THREE.Mesh[]) => {
  rc.set(eye, to.clone().sub(eye).normalize());
  rc.near = 0;
  rc.far = eye.distanceTo(to) + 0.5;
  return rc.intersectObjects(list, false)[0] ?? null;
};
/** Inside the bike: most of six axis rays from the point cross the bike's surfaces an odd number of times. */
const DIRS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
].map((d) => new THREE.Vector3(...d));
const insideVotes = (p: THREE.Vector3, list: THREE.Mesh[]) => {
  let odd = 0;
  for (const d of DIRS) {
    rc.set(p, d);
    rc.near = 0.001;
    rc.far = 5;
    if (rc.intersectObjects(list, false).length % 2 === 1) odd++;
  }
  return odd;
};

/**
 * Art findings the code cannot settle (export side), listed so the test still guards everything else.
 * LOD1: the decimated left cylinder head closes over the plug seat about 3 cm out, so the lower part
 * of the task's plug sits inside it on the low tier (audit 2026-12-03, for the art pass).
 */
const KNOWN: Record<string, string[]> = {
  'bike-lod1.glb': ['plugs: left seat: socket_plug_l sits inside the bike (4/6 rays)'],
};

const FILES = [
  { file: 'bike.glb', tier: 'high' as const },
  { file: 'bike-lod1.glb', tier: 'low' as const },
];
const MODELS = new URL('../../../public/garage/models/', import.meta.url);

for (const { file, tier } of FILES) {
  test(`reach: every task part on ${file} (${tier} tier) is visible, in frame and big enough`, async () => {
    const gltf = await parseGlbHeadless(readFileSync(new URL(file, MODELS)));
    const d = new Disposer();
    const kit = createMaterialKit(d);
    const bike = buildBikeFromGltf(gltf, kit, d).handle;
    setLowDetail(bike.root, tier === 'low');
    bike.root.updateMatrixWorld(true);
    const problems: string[] = [];
    for (const row of ROWS) {
      const { eye, look, zoom } = row.cam(bike);
      const cam = camera(eye, look);
      setNearDetail(bike.root, eye);
      const hidden = (row.hide ?? []).map((n) => bike.find(n)).filter((n): n is THREE.Object3D => !!n);
      const was = hidden.map((n) => n.visible);
      for (const n of hidden) n.visible = false;
      const list = solids(bike.root);
      for (const name of row.targets ?? []) {
        const node = bike.find(name);
        if (!node) {
          problems.push(`${row.id}: ${name} missing`);
          continue;
        }
        const mine = new Set(meshesOf(node));
        if (![...mine].some((m) => deepVisible(m, bike.root))) {
          problems.push(`${row.id}: ${name} is not drawn`);
          continue;
        }
        const { pts, all } = pointsOf(node, 24);
        const centre = new THREE.Box3().setFromPoints(all).getCenter(new THREE.Vector3());
        const samples = [centre, ...pts.map((p) => p.clone().lerp(centre, 0.03))];
        const seen = samples.some((s) => {
          const h = firstHit(eye, s, list);
          return !!h && mine.has(h.object as THREE.Mesh);
        });
        if (!seen) {
          const h = firstHit(eye, centre, list);
          problems.push(`${row.id}: ${name} hidden behind ${h?.object.name || h?.object.parent?.name || 'nothing'}`);
        }
        const px = all.map((p) => toPx(cam, zoom, p));
        const c = toPx(cam, zoom, centre);
        if (!c.front || c.x < 0 || c.x > W || c.y < 0 || c.y > H - PANEL)
          problems.push(`${row.id}: ${name} out of frame at ${c.x.toFixed(0)},${c.y.toFixed(0)}`);
        const xs = px.map((p) => p.x);
        const ys = px.map((p) => p.y);
        const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        if (size < MIN_PX) problems.push(`${row.id}: ${name} only ${size.toFixed(1)} px`);
      }
      for (const [name, p] of Object.entries(row.spots?.(bike) ?? {})) {
        const h = firstHit(eye, p, list);
        if (h && h.distance < eye.distanceTo(p) - 0.01)
          problems.push(`${row.id}: ${name} glow hidden behind ${h.object.name || h.object.parent?.name}`);
        const c = toPx(cam, zoom, p);
        if (!c.front || c.x < 0 || c.x > W || c.y < 0 || c.y > H - PANEL)
          problems.push(`${row.id}: ${name} out of frame at ${c.x.toFixed(0)},${c.y.toFixed(0)}`);
      }
      for (const [name, p] of Object.entries(row.glows?.(bike) ?? {})) {
        const c = toPx(cam, zoom, p);
        if (!c.front || c.x < 0 || c.x > W || c.y < 0 || c.y > H - PANEL)
          problems.push(`${row.id}: ${name} out of frame at ${c.x.toFixed(0)},${c.y.toFixed(0)}`);
      }
      for (const name of row.sockets ?? []) {
        const o = row.out?.[name];
        const p = world(bike, name).add(new THREE.Vector3(...(o ?? [0, 0, 0])));
        const votes = insideVotes(p, list);
        if (votes >= 4) problems.push(`${row.id}: ${name} sits inside the bike (${votes}/6 rays)`);
        const c = toPx(cam, zoom, p);
        if (row.targets === undefined && row.id.startsWith('equip') === false && (!c.front || c.x < 0 || c.x > W || c.y < 0 || c.y > H - PANEL))
          problems.push(`${row.id}: ${name} out of frame at ${c.x.toFixed(0)},${c.y.toFixed(0)}`);
      }
      hidden.forEach((n, i) => (n.visible = was[i] ?? true));
    }
    d.disposeAll();
    const known = KNOWN[file] ?? [];
    for (const k of known) if (problems.includes(k)) console.log(`known (${file}): ${k}`);
    assert.deepEqual(
      problems.filter((p) => !known.includes(p)),
      [],
    );
  });
}
