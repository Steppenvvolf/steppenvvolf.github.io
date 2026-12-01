/*
 * 3D props of the oil task: drain pan, the drain fastener, filters (the right
 * one and two look alikes), bottles, ghosts that mark where things go, the
 * oil ribbon with its scrolling noise shader, drips and a splash ring. All
 * geometry and materials are tracked by the feature disposer. Everything is
 * built in world space from the bike's named anchors, so a different bike
 * model with the same node names just works.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FeatureContext } from './api.ts';
import { PAL } from '../world/palette.ts';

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
  /** Mounting face of the filter. The canister extends toward -Z from here. */
  filterSocket: THREE.Vector3;
  /** Centre of the filler cap. */
  cap: THREE.Vector3;
  /** Where the bottle neck sits while pouring. */
  neck: THREE.Vector3;
  /** Direction pointing out of the drain, toward the camera side (-X). */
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
    cap: new THREE.Vector3(),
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
  const refresh = () => {
    const proxy = bike.root.userData.proxy === true;
    const pan = worldOf('socket_pan', [0, 0.02, -0.1]);
    anchors.panSpot.set(pan.x - 0.05, pan.y, pan.z);
    // The fastener sits on the left face of the crankcase, low and toward the front.
    if (proxy) anchors.drain.set(pan.x - 0.152, pan.y + 0.3, pan.z);
    else anchors.drain.set(pan.x - 0.138, pan.y + 0.17, pan.z - 0.02);
    anchors.drainOutlet
      .copy(anchors.drain)
      .add(new THREE.Vector3(-0.065, -0.012, 0));
    anchors.filterSocket.copy(worldOf('socket_filter', [0, 0.27, -0.19]));
    anchors.cap.copy(worldOf('pivot_oil', [0.1, 0.4, 0.2]));
    anchors.cap.y += proxy ? 0.03 : 0.04;
    anchors.neck.copy(anchors.cap).add(new THREE.Vector3(0, 0.05, 0));
  };
  refresh();

  /* ---------- pan ---------- */
  const panGroup = new THREE.Group();
  panGroup.name = 'oil_pan';
  panGroup.visible = false;
  root.add(panGroup);
  {
    const { x, y, z } = PAN_SIZE;
    const t = 0.014;
    const parts: THREE.BufferGeometry[] = [
      new THREE.BoxGeometry(x, t, z).translate(0, t / 2, 0),
      new THREE.BoxGeometry(x, y, t).translate(0, y / 2, z / 2 - t / 2),
      new THREE.BoxGeometry(x, y, t).translate(0, y / 2, -z / 2 + t / 2),
      new THREE.BoxGeometry(t, y, z - 2 * t).translate(x / 2 - t / 2, y / 2, 0),
      new THREE.BoxGeometry(t, y, z - 2 * t).translate(
        -x / 2 + t / 2,
        y / 2,
        0,
      ),
    ];
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (merged)
      mesh(panGroup, merged, std(0x4d5a63, 0.5, 0.45), {
        ink: true,
        name: 'pan_body',
      });
    // A rim lip and a carry handle make the silhouette read as a pan from any angle.
    mesh(
      panGroup,
      new THREE.BoxGeometry(0.1, 0.012, 0.03),
      std(0x2f3a41, 0.6, 0.3),
      { pos: [0, y - 0.006, -z / 2 - 0.012], ink: true },
    );
  }
  const oilMat = std(OIL_COLOR, 0.25, 0.1);
  const panOil = mesh(
    panGroup,
    new THREE.BoxGeometry(PAN_SIZE.x - 0.04, 0.004, PAN_SIZE.z - 0.04),
    oilMat,
    { name: 'pan_oil' },
  );
  panOil.castShadow = false;
  panOil.visible = false;
  const setPanFill = (f: number) => {
    const v = Math.min(1, Math.max(0, f));
    panOil.visible = v > 0.01;
    panOil.position.set(0, 0.014 + v * (PAN_SIZE.y - 0.03), 0);
  };
  const panGhost = ghostOf(
    new THREE.BoxGeometry(PAN_SIZE.x, PAN_SIZE.y, PAN_SIZE.z).translate(
      0,
      PAN_SIZE.y / 2,
      0,
    ),
  );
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
  // A small notch so the turning can be seen on a hex head.
  mesh(head, new THREE.BoxGeometry(0.004, 0.006, 0.034), std(0x2a2118, 0.9), {
    pos: [-0.021, 0, 0],
  });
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
  let drainOpenAmount = 0;
  const setDrainOpen = (f: number, turnRad: number) => {
    const v = Math.min(1, Math.max(0, f));
    drainOpenAmount = v;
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
  {
    const { r, len } = FILTER;
    const body = std(0xdb6a2c, 0.45, 0.15);
    const dark = std(0x24201d, 0.7, 0.2);
    const cream = std(0xe9d8b7, 0.7);
    mesh(newF.spin, new THREE.CylinderGeometry(r, r, len, 24), body, {
      rot: [HALF_PI, 0, 0],
      pos: [0, 0, -len / 2],
      ink: true,
    });
    mesh(
      newF.spin,
      new THREE.CylinderGeometry(r + 0.004, r + 0.004, 0.012, 24),
      dark,
      { rot: [HALF_PI, 0, 0], pos: [0, 0, -0.006] },
    );
    mesh(
      newF.spin,
      new THREE.CylinderGeometry(r * 0.7, r * 0.82, 0.014, 24),
      body,
      { rot: [HALF_PI, 0, 0], pos: [0, 0, -len - 0.005] },
    );
    // Stripe plus a grip tab: the stripe shows the spin.
    mesh(
      newF.spin,
      new THREE.CylinderGeometry(r + 0.001, r + 0.001, 0.018, 24),
      cream,
      { rot: [HALF_PI, 0, 0], pos: [0, 0, -len * 0.62] },
    );
    mesh(newF.spin, new THREE.BoxGeometry(0.012, 0.012, 0.03), dark, {
      pos: [0, r + 0.004, -len * 0.3],
    });
  }
  const boxF = filterGroup('oil_filter_box');
  {
    mesh(
      boxF.spin,
      new RoundedBoxGeometry(0.092, 0.092, 0.1, 2, 0.012),
      std(0x55583d, 0.6, 0.1),
      { pos: [0, 0, -0.05], ink: true },
    );
    mesh(
      boxF.spin,
      new THREE.BoxGeometry(0.1, 0.1, 0.012),
      std(0x24201d, 0.7),
      { pos: [0, 0, -0.006] },
    );
    mesh(
      boxF.spin,
      new THREE.BoxGeometry(0.04, 0.012, 0.03),
      std(0xe9d8b7, 0.7),
      { pos: [0, 0.047, -0.07] },
    );
  }
  const slimF = filterGroup('oil_filter_slim');
  {
    mesh(
      slimF.spin,
      new THREE.CylinderGeometry(0.028, 0.028, 0.17, 6),
      std(0x4c6a7a, 0.45, 0.2),
      { rot: [HALF_PI, 0, 0], pos: [0, 0, -0.085], ink: true },
    );
    mesh(
      slimF.spin,
      new THREE.CylinderGeometry(0.036, 0.036, 0.012, 6),
      std(0x24201d, 0.7),
      { rot: [HALF_PI, 0, 0], pos: [0, 0, -0.006] },
    );
    mesh(
      slimF.spin,
      new THREE.CylinderGeometry(0.02, 0.02, 0.02, 6),
      std(0xcf9f3c, 0.4, 0.6),
      { rot: [HALF_PI, 0, 0], pos: [0, 0, -0.18] },
    );
  }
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
  {
    const body = std(0xd9a449, 0.35, 0.1);
    mesh(oilB, new THREE.CylinderGeometry(0.04, 0.042, 0.15, 20), body, {
      pos: [0, -0.115, 0],
      ink: true,
    });
    mesh(oilB, new THREE.CylinderGeometry(0.018, 0.04, 0.03, 20), body, {
      pos: [0, -0.025, 0],
      ink: true,
    });
    mesh(oilB, new THREE.CylinderGeometry(0.016, 0.016, 0.032, 14), body, {
      pos: [0, 0.016, 0],
    });
    mesh(
      oilB,
      new THREE.CylinderGeometry(0.02, 0.02, 0.014, 14),
      std(0x24201d, 0.6),
      { pos: [0, 0.036, 0] },
    );
    mesh(
      oilB,
      new THREE.CylinderGeometry(0.0425, 0.0425, 0.07, 20),
      std(0xe9d8b7, 0.7),
      { pos: [0, -0.115, 0] },
    );
    mesh(
      oilB,
      new THREE.CylinderGeometry(0.0432, 0.0432, 0.016, 20),
      std(0xb64230, 0.6),
      { pos: [0, -0.115, 0] },
    );
  }
  const gearB = bottleGroup('bottle_gear');
  {
    const body = std(0x4c6a7a, 0.4, 0.15);
    mesh(gearB, new RoundedBoxGeometry(0.1, 0.13, 0.06, 2, 0.014), body, {
      pos: [0, -0.095, 0],
      ink: true,
    });
    mesh(gearB, new THREE.CylinderGeometry(0.016, 0.02, 0.03, 14), body, {
      pos: [0, -0.015, 0.012],
    });
    mesh(
      gearB,
      new THREE.CylinderGeometry(0.02, 0.02, 0.014, 14),
      std(0x24201d, 0.6),
      { pos: [0, 0.006, 0.012] },
    );
    mesh(
      gearB,
      new THREE.TorusGeometry(0.022, 0.006, 8, 16, Math.PI * 1.4),
      std(0x2f3a41, 0.6),
      { pos: [0.03, -0.03, -0.012], rot: [0, 0, 0.5] },
    );
    mesh(gearB, new THREE.BoxGeometry(0.072, 0.05, 0.062), std(0xe9d8b7, 0.7), {
      pos: [0, -0.105, 0],
    });
  }
  const bottleGhost = ghostOf(
    new THREE.CylinderGeometry(0.04, 0.042, 0.18, 16).translate(0, -0.1, 0),
  );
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
