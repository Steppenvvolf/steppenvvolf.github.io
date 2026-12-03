/*
 * 3D props of the oil task: drain pan, the drain fastener, filters (the right
 * one and two look alikes), bottles, ghosts that mark where things go, the
 * oil ribbon with its scrolling noise shader, drips and a splash ring. All
 * geometry and materials are tracked by the feature disposer. Everything is
 * built in world space from the bike's named anchors, so a different bike
 * model with the same node names just works.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FeatureContext } from './api.ts';
import { PAL } from '../world/palette.ts';
import {
  buildBoxFilter,
  buildCanister,
  buildGearBottle,
  buildOilBottle,
  buildPan,
  buildRatchet,
  buildSlimFilter,
} from './oil-models.ts';
import type { ModelKit } from './oil-models.ts';
import { swapCoded } from './task-glb.ts';

const HALF_PI = Math.PI / 2;

/* ---------- tuning, in metres, relative to the bike anchors ---------- */

export const PAN_SIZE = { x: 0.38, y: 0.07, z: 0.26 } as const;
export const FILTER = { r: 0.05, len: 0.104 } as const;
const OIL_COLOR = 0x3a2108;
const OIL_LIGHT = 0xb8731f;

export interface OilAnchors {
  /** The pan when it sits under the engine (floor level, centre). */
  panSpot: THREE.Vector3;
  /** Centre of the drain fastener head when closed. */
  drain: THREE.Vector3;
  /** Where the oil leaves the engine once the fastener is open. */
  drainOutlet: THREE.Vector3;
  /** Mounting face of the filter. The canister extends along `filterOut` from here. */
  filterSocket: THREE.Vector3;
  /** The way the canister comes off (unit): -Z on the old bikes, read from the model's canister on R3. */
  filterOut: THREE.Vector3;
  /** Centre of the filler cap. */
  cap: THREE.Vector3;
  /** The cap's axis, pointing out of the opening (unit): +Y for a top filler, +X for the R3 side filler. */
  capAxis: THREE.Vector3;
  /** Where the bottle neck sits while pouring. */
  neck: THREE.Vector3;
  /** Direction the drain fastener comes out along: `socket_oil_drain` local +Y, or -X (left face) without that node. */
  outward: THREE.Vector3;
}

/** A tapered ribbon of oil with a scrolling noise pattern. Length and reveal are uniforms and scale. */
export interface Stream {
  mesh: THREE.Mesh;
  /** Place the ribbon from `top` to `bottom` (world). */
  span(top: THREE.Vector3, bottom: THREE.Vector3): void;
  /** Width in metres at the top. */
  width(w: number): void;
  /** How much of the ribbon has come out, 0 (nothing) to 1 (reaches the bottom). */
  front(f: number): void;
  /** Cut the top off: 0 whole, 1 gone. The ribbon "detaches" and falls away. */
  tail(f: number): void;
  show(on: boolean): void;
  update(time: number): void;
}

export interface FilterProp {
  group: THREE.Group;
  /** The part that spins with the turning gesture. */
  spin: THREE.Object3D;
  /** Half length along the mounting axis, for tray flights. */
  len: number;
}

export interface BottleProp {
  group: THREE.Group;
  /** Body direction when upright is -Y; the neck opening is the group origin. */
  height: number;
}

export interface OilProps {
  root: THREE.Group;
  anchors: OilAnchors;
  /** Recompute anchors from the bike nodes (call after the bike is placed or replaced). */
  refresh(): void;
  pan: {
    group: THREE.Group;
    ghost: THREE.Group;
    /** Oil level in the pan, 0..1 of its depth. */
    setFill(f: number): void;
  };
  drain: {
    group: THREE.Group;
    /** Loosening state: 0 closed, 1 fully open (the fastener sits out and turned). */
    setOpen(f: number, turnRad: number): void;
    /** Opening of the fastener, 0 closed to 1 open. */
    open(): number;
    ring: THREE.Mesh;
    hole: THREE.Mesh;
    /** Socket and ratchet head seated on the fastener (shown while it turns). */
    tool: THREE.Object3D;
  };
  filters: {
    neu: FilterProp;
    box: FilterProp;
    slim: FilterProp;
    ghost: THREE.Group;
  };
  bottles: { oil: BottleProp; gear: BottleProp; ghost: THREE.Group };
  cap: { ring: THREE.Mesh; hole: THREE.Mesh };
  drainStream: Stream;
  pourStream: Stream;
  drips: {
    /** Start one drop falling from `from` to `to`. Returns when it lands via the callback. */
    drop(from: THREE.Vector3, to: THREE.Vector3, done?: () => void): void;
  };
  splash(at: THREE.Vector3): void;
  /** Gold ghost pulse, 0..1. */
  pulse(v: number): void;
  setTime(t: number): void;
  /** Hide everything that is only a prop (nothing of the bike is touched). */
  hideAll(): void;
  /**
   * Shader warm-up. warm(true) makes every prop drawable (tiny, never culled) so the next
   * render compiles all programs; warm(false) puts everything back and hides the props.
   */
  warm(on: boolean): void;
}

/* ---------- builders ---------- */

const STREAM_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const STREAM_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uFront;
  uniform float uTail;
  uniform float uLen;
  uniform vec3 uDark;
  uniform vec3 uLight;
  varying vec2 vUv;
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  void main() {
    // Distance down the ribbon, 0 at the top. CylinderGeometry has v = 1 at the top.
    float s = 1.0 - vUv.y;
    if (s > uFront || s < uTail) discard;
    float along = s * uLen * 22.0;
    float n = vnoise(vec2(vUv.x * 7.0, along - uTime * 3.4));
    n += 0.5 * vnoise(vec2(vUv.x * 15.0, along * 2.0 - uTime * 5.5));
    n /= 1.5;
    // Three flat steps keep it in the same toon family as the rest of the room.
    float tone = n < 0.38 ? 0.0 : (n < 0.62 ? 0.5 : 1.0);
    // A glossy streak that stays on one side of the tube.
    float streak = smoothstep(0.1, 0.0, abs(fract(vUv.x + 0.02) - 0.28));
    vec3 col = mix(uDark, uLight, tone * 0.45 + streak * 0.55);
    gl_FragColor = vec4(col, 1.0);
  }
`;

function makeStream(ctx: FeatureContext, root: THREE.Object3D): Stream {
  const { disposer } = ctx;
  const geo = disposer.track(
    new THREE.CylinderGeometry(1, 0.55, 1, 10, 8, true).translate(0, -0.5, 0),
  );
  const mat = disposer.track(
    new THREE.ShaderMaterial({
      vertexShader: STREAM_VERT,
      fragmentShader: STREAM_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uFront: { value: 0 },
        uTail: { value: 0 },
        uLen: { value: 0.2 },
        uDark: { value: new THREE.Color(OIL_COLOR) },
        uLight: { value: new THREE.Color(OIL_LIGHT) },
      },
      side: THREE.DoubleSide,
    }),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'oil_stream';
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.raycast = () => {};
  root.add(mesh);
  let w = 0.011;
  let len = 0.2;
  const apply = () => mesh.scale.set(w, len, w);
  return {
    mesh,
    span(top, bottom) {
      mesh.position.copy(top);
      len = Math.max(0.001, top.y - bottom.y);
      mat.uniforms.uLen.value = len;
      apply();
    },
    width(v) {
      w = v;
      apply();
    },
    front(f) {
      mat.uniforms.uFront.value = f;
    },
    tail(f) {
      mat.uniforms.uTail.value = f;
    },
    show(on) {
      mesh.visible = on;
    },
    update(t) {
      mat.uniforms.uTime.value = t;
    },
  };
}

/**
 * Axis and extent of a turned part read from its mesh (world space): 'long' takes the direction of most
 * spread (a canister), 'flat' the direction of least spread (a cap). The axis points away from `away`
 * (the engine), `lo` is the smallest coordinate of the vertices along it, measured from the centre.
 */
export function meshShape(
  node: THREE.Object3D | null,
  away: THREE.Vector3,
  kind: 'long' | 'flat',
): { axis: THREE.Vector3; centre: THREE.Vector3; lo: number } | null {
  const pts: THREE.Vector3[] = [];
  node?.updateWorldMatrix(true, true);
  node?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.isOutline) return;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++)
      pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  });
  if (pts.length < 8) return null;
  const box = new THREE.Box3().setFromPoints(pts);
  const centre = box.getCenter(new THREE.Vector3());
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const p of pts) {
    const dx = p.x - centre.x, dy = p.y - centre.y, dz = p.z - centre.z;
    xx += dx * dx; xy += dx * dy; xz += dx * dz; yy += dy * dy; yz += dy * dz; zz += dz * dz;
  }
  // Power iteration; for the least spread, on (trace * I - C), which has the same axes in reverse order.
  const tr = kind === 'flat' ? xx + yy + zz : 0;
  const sg = kind === 'flat' ? -1 : 1;
  const v = new THREE.Vector3(0.6, 0.7, 0.4).normalize();
  const w = new THREE.Vector3();
  for (let i = 0; i < 64; i++) {
    w.set(
      tr * v.x + sg * (xx * v.x + xy * v.y + xz * v.z),
      tr * v.y + sg * (xy * v.x + yy * v.y + yz * v.z),
      tr * v.z + sg * (xz * v.x + yz * v.y + zz * v.z),
    );
    if (w.lengthSq() < 1e-24) return null;
    v.copy(w).normalize();
  }
  if (v.dot(w.copy(centre).sub(away)) < 0) v.negate();
  let lo = Infinity;
  for (const p of pts) lo = Math.min(lo, w.copy(p).sub(centre).dot(v));
  return { axis: v, centre, lo };
}

export function createOilProps(ctx: FeatureContext): OilProps {
  const { kit, disposer, bike, scene } = ctx;
  const root = new THREE.Group();
  root.name = 'oil_props';
  scene.add(root);
  disposer.add(() => root.removeFromParent());

  const geo = <T extends THREE.BufferGeometry>(g: T): T => disposer.track(g);
  const std = (color: number, rough = 0.6, metal = 0) =>
    kit.toon(color, { roughness: rough, metalness: metal });
  const mesh = (
    parent: THREE.Object3D,
    g: THREE.BufferGeometry,
    m: THREE.Material,
    o: {
      pos?: [number, number, number];
      rot?: [number, number, number];
      ink?: boolean;
      name?: string;
    } = {},
  ) => {
    const x = new THREE.Mesh(geo(g), m);
    if (o.pos) x.position.set(...o.pos);
    if (o.rot) x.rotation.set(...o.rot);
    if (o.name) x.name = o.name;
    x.castShadow = true;
    x.receiveShadow = true;
    x.raycast = () => {};
    parent.add(x);
    if (o.ink) kit.addInk(x, 'prop');
    return x;
  };
  const ghostMat = disposer.track(
    new THREE.MeshBasicMaterial({
      color: PAL.highlight,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    }),
  );
  const edgeMat = disposer.track(
    new THREE.LineBasicMaterial({
      color: PAL.highlight,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    }),
  );
  const ringMat = disposer.track(
    new THREE.MeshBasicMaterial({
      color: PAL.highlight,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const ghostOf = (g: THREE.BufferGeometry): THREE.Group => {
    const grp = new THREE.Group();
    const m = new THREE.Mesh(g, ghostMat);
    m.raycast = () => {};
    const e = new THREE.LineSegments(
      disposer.track(new THREE.EdgesGeometry(g, 30)),
      edgeMat,
    );
    e.renderOrder = 6;
    e.raycast = () => {};
    grp.add(m, e);
    grp.visible = false;
    return grp;
  };

  /* ---------- anchors ---------- */
  const anchors: OilAnchors = {
    panSpot: new THREE.Vector3(),
    drain: new THREE.Vector3(),
    drainOutlet: new THREE.Vector3(),
    filterSocket: new THREE.Vector3(),
    filterOut: new THREE.Vector3(0, 0, -1),
    cap: new THREE.Vector3(),
    capAxis: new THREE.Vector3(0, 1, 0),
    neck: new THREE.Vector3(),
    outward: new THREE.Vector3(-1, 0, 0),
  };
  const worldOf = (name: string, fallback: [number, number, number]) => {
    const n = bike.find(name);
    const v = new THREE.Vector3(...fallback);
    if (n) {
      n.updateWorldMatrix(true, false);
      n.getWorldPosition(v);
    }
    return v;
  };
  const drainSeat = bike.find('socket_oil_drain');
  const seatQ = new THREE.Quaternion();
  type Shape = ReturnType<typeof meshShape>;
  let shapes: { filter: Shape; cap: Shape } | null = null;
  const refresh = () => {
    const proxy = bike.root.userData.proxy === true;
    const pan = worldOf('socket_pan', [0, 0.02, -0.1]);
    anchors.panSpot.set(pan.x - 0.05, pan.y, pan.z);
    if (drainSeat) {
      // The model's seat: origin on the bolt seat, local +Y (Blender +Z) the way the bolt comes out.
      drainSeat.updateWorldMatrix(true, false);
      drainSeat.getWorldPosition(anchors.drain);
      anchors.outward.set(0, 1, 0).applyQuaternion(drainSeat.getWorldQuaternion(seatQ)).normalize();
    } else {
      // Older bikes: the fastener sits on the left face of the crankcase, low and toward the front.
      if (proxy) anchors.drain.set(pan.x - 0.152, pan.y + 0.3, pan.z);
      else anchors.drain.set(pan.x - 0.138, pan.y + 0.17, pan.z - 0.02);
      anchors.outward.set(-1, 0, 0);
    }
    // Where the oil leaves: past the head along the bolt axis; a side bolt also drops a little.
    const down = anchors.outward.y < -0.5;
    anchors.drainOutlet
      .copy(anchors.drain)
      .addScaledVector(anchors.outward, down ? 0.03 : 0.065)
      .add(new THREE.Vector3(0, down ? 0 : -0.012, 0));
    anchors.filterSocket.copy(worldOf('socket_filter', [0, 0.27, -0.19]));
    anchors.filterOut.set(0, 0, -1);
    anchors.cap.copy(worldOf('pivot_oil', [0.1, 0.4, 0.2]));
    anchors.cap.y += proxy ? 0.03 : 0.04;
    anchors.capAxis.set(0, 1, 0);
    // R3 and later: the canister and the cap are read from the model's own meshes (axis and centre),
    // once, at rest (the task moves both parts later).
    if (!shapes) {
      const engineAt = worldOf('crankcase', [0, 0.35, 0.1]);
      shapes = {
        filter: proxy ? null : meshShape(bike.find('oil_filter'), engineAt, 'long'),
        cap: proxy ? null : meshShape(bike.find('oil_cap'), engineAt, 'flat'),
      };
    }
    const filterShape = shapes.filter;
    if (filterShape) {
      anchors.filterOut.copy(filterShape.axis);
      // The mounting face is the engine-side end of the canister.
      anchors.filterSocket.copy(filterShape.centre).addScaledVector(filterShape.axis, filterShape.lo);
    }
    const capShape = shapes.cap;
    if (capShape) {
      anchors.capAxis.copy(capShape.axis);
      anchors.cap.copy(capShape.centre);
    }
    // The bottle neck: above a top filler; out from a side filler and a little above it.
    const side = Math.abs(anchors.capAxis.y) < 0.7;
    anchors.neck
      .copy(anchors.cap)
      .addScaledVector(anchors.capAxis, side ? 0.055 : 0.05)
      .add(new THREE.Vector3(0, side ? 0.045 : 0, 0));
  };
  refresh();

  /* ---------- models (built in oil-models.ts) ---------- */
  const mk: ModelKit = {
    std,
    add: (parent, g, m, o) => mesh(parent, g, m, o),
  };

  /* ---------- pan ---------- */
  const panGroup = new THREE.Group();
  panGroup.name = 'oil_pan';
  panGroup.visible = false;
  root.add(panGroup);
  const panModel = buildPan(mk, panGroup, PAN_SIZE, OIL_COLOR);
  // The GLB pan replaces the coded tray; the oil surface stays coded (it is the animated fill).
  swapCoded(ctx, 't_oil_pan', panGroup, { ink: true, name: 'pan_body' }, [panModel.oil]);
  const panOil = panModel.oil;
  const setPanFill = (f: number) => {
    const v = Math.min(1, Math.max(0, f));
    panOil.visible = v > 0.01;
    panOil.position.set(
      0,
      panModel.fillLo + v * (panModel.fillHi - panModel.fillLo),
      0,
    );
  };
  const panGhost = ghostOf(geo(panModel.ghostGeo));
  root.add(panGhost);

  /* ---------- drain fastener ---------- */
  const drainGroup = new THREE.Group();
  drainGroup.name = 'oil_drain';
  root.add(drainGroup);
  const head = new THREE.Group();
  drainGroup.add(head);
  const brass = std(0xcf9f3c, 0.35, 0.7);
  {
    // Hex head and washer in one mesh (one material, one draw call).
    const hex = new THREE.CylinderGeometry(0.028, 0.028, 0.02, 6)
      .rotateZ(HALF_PI)
      .translate(-0.01, 0, 0);
    const washer = new THREE.CylinderGeometry(0.034, 0.034, 0.006, 20)
      .rotateZ(HALF_PI)
      .translate(0.004, 0, 0);
    const merged = mergeGeometries([hex, washer], false);
    hex.dispose();
    washer.dispose();
    if (merged) mesh(head, merged, brass, { ink: true, name: 'drain_head' });
  }
  swapCoded(ctx, 't_drain_bolt', head, { ink: true, name: 'drain_head' });
  // A small notch so the turning can be seen on a hex head.
  mesh(head, new THREE.BoxGeometry(0.004, 0.006, 0.034), std(0x2a2118, 0.9), {
    pos: [-0.021, 0, 0],
  });
  // The socket and ratchet head ride on the fastener while it is turned (axis +Y turned onto -X).
  const ratchet = buildRatchet(mk, head);
  swapCoded(ctx, 't_ratchet', ratchet.group, { ink: true, name: 'ratchet_head' });
  ratchet.group.rotation.z = HALF_PI;
  const drainHole = mesh(
    drainGroup,
    new THREE.CylinderGeometry(0.02, 0.02, 0.004, 16),
    std(0x0b0806, 1),
    { rot: [0, 0, HALF_PI], pos: [0.0, 0, 0] },
  );
  drainHole.visible = false;
  const drainRing = new THREE.Mesh(
    geo(new THREE.TorusGeometry(0.052, 0.0045, 8, 36)),
    ringMat,
  );
  drainRing.rotation.y = HALF_PI;
  drainRing.renderOrder = 7;
  drainRing.visible = false;
  drainRing.raycast = () => {};
  drainGroup.add(drainRing);
  // The R3 model's own bolt is about 22 mm across; the prop (56 mm hex, 68 mm washer) stands in for it,
  // so at half size it reads as the same part (the socket and the marker ring shrink with it).
  if (drainSeat) drainGroup.scale.setScalar(0.5);
  let drainOpenAmount = 0;
  const setDrainOpen = (f: number, turnRad: number) => {
    // Above 1 is allowed: the fastener pops out a little further before it settles.
    const v = Math.min(1.25, Math.max(0, f));
    drainOpenAmount = Math.min(1, v);
    head.position.x = -0.04 * v;
    head.rotation.x = turnRad;
    drainHole.visible = v > 0.02;
  };

  /* ---------- filters ---------- */
  const filterGroup = (
    name: string,
  ): { group: THREE.Group; spin: THREE.Group } => {
    const group = new THREE.Group();
    group.name = name;
    group.visible = false;
    root.add(group);
    const spin = new THREE.Group();
    group.add(spin);
    return { group, spin };
  };
  const newF = filterGroup('oil_filter_new');
  buildCanister(mk, newF.spin, FILTER.r, FILTER.len, {
    body: 0xdb6a2c,
    band: 0xe9d8b7,
    mark: 0x24201d,
    dark: 0x24201d,
  });
  swapCoded(ctx, 't_filter_new', newF.spin, { ink: true, name: 'filter_new_body' });
  const boxF = filterGroup('oil_filter_box');
  buildBoxFilter(mk, boxF.spin);
  swapCoded(ctx, 't_filter_box', boxF.spin, { ink: true, name: 'filter_box_body' });
  const slimF = filterGroup('oil_filter_slim');
  buildSlimFilter(mk, slimF.spin);
  swapCoded(ctx, 't_filter_slim', slimF.spin, { ink: true, name: 'filter_slim_body' });
  const filterGhost = ghostOf(
    new THREE.CylinderGeometry(FILTER.r, FILTER.r, FILTER.len, 20)
      .rotateX(HALF_PI)
      .translate(0, 0, -FILTER.len / 2),
  );
  root.add(filterGhost);

  /* ---------- bottles ---------- */
  const bottleGroup = (name: string): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    g.visible = false;
    root.add(g);
    return g;
  };
  const oilB = bottleGroup('bottle_oil');
  const oilModel = buildOilBottle(mk, oilB);
  // GLB bottle body (open spout) and flip cap; the cap group is the pivot the pour animates.
  swapCoded(ctx, 't_oil_bottle', oilB, { ink: true, name: 'oil_bottle_body' }, [oilModel.cap]);
  swapCoded(ctx, 't_oil_cap', oilModel.cap, { ink: true, name: 'oil_flip_cap', pos: [0, 0, -0.014] });
  const gearB = bottleGroup('bottle_gear');
  buildGearBottle(mk, gearB);
  swapCoded(ctx, 't_gear_bottle', gearB, { ink: true, name: 'gear_bottle_body' });
  const bottleGhost = ghostOf(geo(oilModel.ghostGeo));
  root.add(bottleGhost);

  /* ---------- filler cap ---------- */
  const capRing = new THREE.Mesh(
    geo(new THREE.TorusGeometry(0.05, 0.0045, 8, 36)),
    ringMat,
  );
  capRing.rotation.x = HALF_PI;
  capRing.renderOrder = 7;
  capRing.visible = false;
  capRing.raycast = () => {};
  root.add(capRing);
  const capHole = new THREE.Mesh(
    geo(new THREE.CylinderGeometry(0.02, 0.02, 0.004, 16)),
    std(0x0b0806, 1),
  );
  capHole.visible = false;
  capHole.raycast = () => {};
  root.add(capHole);

  /* ---------- streams, drips, splash ---------- */
  const drainStream = makeStream(ctx, root);
  const pourStream = makeStream(ctx, root);
  const dropGeo = geo(new THREE.SphereGeometry(0.009, 10, 8));
  const dropMat = std(OIL_LIGHT, 0.2, 0.1);
  const drops: THREE.Mesh[] = [];
  const dropPool = (): THREE.Mesh => {
    const free = drops.find((d) => !d.visible);
    if (free) return free;
    const d = new THREE.Mesh(dropGeo, dropMat);
    d.scale.set(1, 1.5, 1);
    d.visible = false;
    d.raycast = () => {};
    root.add(d);
    drops.push(d);
    return d;
  };
  const splashGeo = geo(new THREE.RingGeometry(0.6, 1, 20).rotateX(-HALF_PI));
  const splashMat = disposer.track(
    new THREE.MeshBasicMaterial({
      color: OIL_LIGHT,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const splashMesh = new THREE.Mesh(splashGeo, splashMat);
  splashMesh.visible = false;
  splashMesh.raycast = () => {};
  root.add(splashMesh);

  const drips: OilProps['drips'] = {
    drop(from, to, done) {
      const d = dropPool();
      d.position.copy(from);
      d.visible = true;
      const o = { k: 0 };
      ctx.gsap.to(o, {
        k: 1,
        duration: 0.2 + from.distanceTo(to) * 1.1,
        ease: 'power2.in',
        onUpdate: () => d.position.lerpVectors(from, to, o.k),
        onComplete: () => {
          d.visible = false;
          done?.();
        },
        onInterrupt: () => {
          d.visible = false;
        },
      });
    },
  };

  const splash = (at: THREE.Vector3) => {
    if (ctx.reducedMotion()) return;
    splashMesh.position.copy(at);
    splashMesh.visible = true;
    const o = { k: 0 };
    ctx.gsap.to(o, {
      k: 1,
      duration: 0.35,
      ease: 'power2.out',
      onUpdate: () => {
        const s = 0.01 + o.k * 0.04;
        splashMesh.scale.set(s, 1, s);
        splashMat.opacity = 0.8 * (1 - o.k);
      },
      onComplete: () => (splashMesh.visible = false),
      onInterrupt: () => (splashMesh.visible = false),
    });
  };

  const warmCulled = new Map<THREE.Object3D, boolean>();

  return {
    root,
    anchors,
    refresh,
    pan: { group: panGroup, ghost: panGhost, setFill: setPanFill },
    drain: {
      group: drainGroup,
      setOpen: setDrainOpen,
      open: () => drainOpenAmount,
      ring: drainRing,
      hole: drainHole,
      tool: ratchet.group,
    },
    filters: {
      neu: { group: newF.group, spin: newF.spin, len: FILTER.len },
      box: { group: boxF.group, spin: boxF.spin, len: 0.1 },
      slim: { group: slimF.group, spin: slimF.spin, len: 0.17 },
      ghost: filterGhost,
    },
    bottles: {
      oil: { group: oilB, height: 0.19 },
      gear: { group: gearB, height: 0.16 },
      ghost: bottleGhost,
    },
    cap: { ring: capRing, hole: capHole },
    drainStream,
    pourStream,
    drips,
    splash,
    pulse(v) {
      ghostMat.opacity = 0.18 + 0.2 * v;
      ringMat.opacity = 0.6 + 0.4 * v;
    },
    setTime(t) {
      drainStream.update(t);
      pourStream.update(t);
    },
    warm(on) {
      if (on) {
        root.traverse((o) => {
          warmCulled.set(o, o.frustumCulled);
          o.frustumCulled = false;
          o.visible = true;
        });
        root.scale.setScalar(1e-4);
      } else {
        root.scale.setScalar(1);
        for (const [o, c] of warmCulled) o.frustumCulled = c;
        warmCulled.clear();
        this.hideAll();
      }
    },
    hideAll() {
      for (const o of [
        panGroup,
        panGhost,
        newF.group,
        boxF.group,
        slimF.group,
        filterGhost,
        oilB,
        gearB,
        bottleGhost,
        drainRing,
        drainHole,
        ratchet.group,
        capRing,
        capHole,
        splashMesh,
        ...drops,
      ])
        o.visible = false;
      drainStream.show(false);
      pourStream.show(false);
    },
  };
}
