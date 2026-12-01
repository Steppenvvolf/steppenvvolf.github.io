/*
 * 3D props and anchors of the safety walk around: a tire gauge with a swinging
 * needle and a green zone, a valve on the front wheel, soft glows for the
 * brake light, headlight, passing lamps and indicators, and small motions for
 * the levers and the throttle grip. Everything is built from the bike's named
 * nodes (falling back to the real VL1500 proxy numbers when a node is merged
 * away), goes through the feature disposer and uses the shared kit materials.
 * No real pressures: the gauge face has a green zone and tick marks only.
 */
import * as THREE from 'three';
import type { FeatureContext } from './api.ts';
import { PAL } from '../world/palette.ts';
import { GAUGE_ZONE, GAUGE_SWEEP_DEG, needleDeg } from './safety-model.ts';
import { createPropKit, cyl, lathe, merge, rbox } from './s2-geo.ts';

const RAD = Math.PI / 180;

export interface SafetyAnchors {
  valve: THREE.Vector3;
  wheelFront: THREE.Vector3;
  brakeLever: THREE.Vector3;
  clutchLever: THREE.Vector3;
  gripRight: THREE.Vector3;
  gripLeft: THREE.Vector3;
  horn: THREE.Vector3;
  key: THREE.Vector3;
  pads: THREE.Vector3;
  mirrorL: THREE.Vector3;
  mirrorR: THREE.Vector3;
  head: THREE.Vector3;
  passL: THREE.Vector3;
  passR: THREE.Vector3;
  indFL: THREE.Vector3;
  indFR: THREE.Vector3;
  indRL: THREE.Vector3;
  indRR: THREE.Vector3;
  tail: THREE.Vector3;
  /** Middle of the bike for the side view. */
  middle: THREE.Vector3;
}

export interface Glow {
  /** 0..1 */
  set(u: number): void;
  get(): number;
}

export interface SafetyProps {
  anchors: SafetyAnchors;
  refresh(): void;
  gauge: {
    group: THREE.Group;
    setNeedle(v: number): void;
    needle(): number;
  };
  valve: THREE.Group;
  glow: {
    head: Glow;
    pass: Glow;
    ind: Glow;
    brake: Glow;
  };
  /** Squeeze of the brake and clutch levers, 0..1. */
  lever(u: number): void;
  /** Throttle twist, 0..1. */
  throttle(u: number): void;
  /** Whether the levers and grips resolve as nodes on this bike. */
  hasNodes(): { levers: boolean; grips: boolean };
  hideAll(): void;
  warm(on: boolean): void;
  /** Reset every motion and glow to rest. */
  rest(): void;
}

export function createSafetyProps(ctx: FeatureContext): SafetyProps {
  const { bike, scene } = ctx;
  const k = createPropKit(ctx);

  /* ---------- anchors ---------- */
  const mk = () => new THREE.Vector3();
  const A: SafetyAnchors = {
    valve: mk(),
    wheelFront: mk(),
    brakeLever: mk(),
    clutchLever: mk(),
    gripRight: mk(),
    gripLeft: mk(),
    horn: mk(),
    key: mk(),
    pads: mk(),
    mirrorL: mk(),
    mirrorR: mk(),
    head: mk(),
    passL: mk(),
    passR: mk(),
    indFL: mk(),
    indFR: mk(),
    indRL: mk(),
    indRR: mk(),
    tail: mk(),
    middle: mk(),
  };
  const box = new THREE.Box3();
  const worldOf = (
    name: string,
    fb: [number, number, number],
    into: THREE.Vector3,
  ) => {
    const n = bike.find(name);
    into.set(...fb);
    if (n) {
      n.updateWorldMatrix(true, false);
      n.getWorldPosition(into);
    }
    return into;
  };
  /** World bounding box of a node, or a box built from the fallback numbers. */
  const boxOf = (
    name: string,
    fb: [number, number, number, number, number, number],
  ): THREE.Box3 => {
    const n = bike.find(name);
    if (n) {
      n.updateWorldMatrix(true, true);
      box.setFromObject(n);
      if (!box.isEmpty()) return box.clone();
    }
    return new THREE.Box3(
      new THREE.Vector3(fb[0], fb[1], fb[2]),
      new THREE.Vector3(fb[3], fb[4], fb[5]),
    );
  };
  const refresh = () => {
    bike.root.updateMatrixWorld(true);
    const wf = worldOf('wheel_front', [0, 0.32, -0.85], A.wheelFront);
    A.valve.set(wf.x - 0.072, wf.y - 0.165, wf.z + 0.1);
    const levers = boxOf('levers', [-0.47, 0.99, -0.34, 0.47, 1.03, -0.3]);
    const lc = levers.getCenter(new THREE.Vector3());
    A.brakeLever.set(levers.max.x - 0.3, lc.y - 0.04, lc.z);
    A.clutchLever.set(levers.min.x + 0.3, lc.y - 0.04, lc.z);
    const grips = boxOf('grips', [-0.47, 1.03, -0.16, 0.47, 1.07, -0.13]);
    const gc = grips.getCenter(new THREE.Vector3());
    A.gripRight.set(grips.max.x - 0.07, gc.y, gc.z);
    A.gripLeft.set(grips.min.x + 0.07, gc.y, gc.z);
    A.horn.set(grips.min.x + 0.15, gc.y + 0.03, gc.z);
    const tc = worldOf('tank_console', [0, 0.915, -0.1], mk());
    A.key.set(tc.x, tc.y + 0.03, tc.z);
    worldOf('brake_caliper_front_l', [-0.099, 0.29, -0.757], A.pads);
    A.pads.x -= 0.03;
    const mirrors = boxOf('mirrors', [-0.47, 1.09, -0.23, 0.47, 1.2, -0.13]);
    const mc = mirrors.getCenter(new THREE.Vector3());
    A.mirrorL.set(mirrors.min.x + 0.04, mc.y, mc.z);
    A.mirrorR.set(mirrors.max.x - 0.04, mc.y, mc.z);
    const hl = worldOf('headlight_lens', [0, 0.879, -0.708], mk());
    A.head.set(hl.x, hl.y, hl.z - 0.03);
    const lb = worldOf('light_bar', [0, 0.779, -0.652], mk());
    A.passL.set(lb.x - 0.17, lb.y, lb.z - 0.04);
    A.passR.set(lb.x + 0.17, lb.y, lb.z - 0.04);
    worldOf('indicator_front_l', [-0.159, 0.745, -0.67], A.indFL);
    worldOf('indicator_front_r', [0.159, 0.745, -0.67], A.indFR);
    worldOf('indicator_rear_l', [-0.185, 0.385, 1.325], A.indRL);
    worldOf('indicator_rear_r', [0.185, 0.385, 1.325], A.indRR);
    worldOf('tail_light', [0, 0.409, 1.357], A.tail);
    A.tail.z += 0.03;
    A.middle.set(0, 0.62, 0.15);
  };
  refresh();

  /* ---------- the valve on the front wheel ---------- */
  const chrome = k.std(PAL.chromeCool, 0.3, 0.7);
  const valve = new THREE.Group();
  valve.name = 's2_valve';
  scene.add(valve);
  ctx.disposer.add(() => valve.removeFromParent());
  k.add(
    valve,
    merge([
      cyl(0.0075, 0.0075, 0.012, 'x', [0.006, 0, 0]),
      cyl(0.0042, 0.0042, 0.03, 'x', [-0.012, 0, 0]),
      cyl(0.0058, 0.0058, 0.008, 'x', [-0.03, 0, 0]),
    ]),
    chrome,
    { name: 's2_valve_stem' },
  );
  const placeValve = () => valve.position.copy(A.valve);
  placeValve();

  /* ---------- the tire gauge: nozzle at the origin pointing -Z, dial face toward +Z ---------- */
  const gaugeG = new THREE.Group();
  gaugeG.name = 's2_gauge';
  gaugeG.visible = false;
  scene.add(gaugeG);
  ctx.disposer.add(() => gaugeG.removeFromParent());
  const caseMat = k.std(0xb6402e, 0.45, 0.2);
  const dialFace = k.std(0xf1ead8, 0.7);
  const greenZone = k.track(new THREE.MeshBasicMaterial({ color: 0x4fa653 }));
  const ink = k.track(new THREE.MeshBasicMaterial({ color: 0x15130f }));
  const needleMat = k.track(new THREE.MeshBasicMaterial({ color: 0xd8372b }));
  // nozzle, stem, case
  k.add(
    gaugeG,
    merge([
      cyl(0.0055, 0.0075, 0.02, 'z', [0, 0, 0.006]),
      cyl(0.011, 0.011, 0.012, 'z', [0, 0, 0.02]),
      cyl(0.007, 0.007, 0.05, 'z', [0, 0, 0.05]),
    ]),
    chrome,
    { ink: true, name: 'gauge_stem' },
  );
  k.add(
    gaugeG,
    lathe([
      [0, 0],
      [0.036, 0],
      [0.043, 0.008],
      [0.043, 0.026],
      [0.036, 0.03],
      [0, 0.03],
    ]).rotateX(Math.PI / 2),
    caseMat,
    { pos: [0, 0, 0.06], ink: true, name: 'gauge_case' },
  );
  const faceZ = 0.0905;
  k.add(gaugeG, new THREE.CircleGeometry(0.034, 36), dialFace, {
    pos: [0, 0, faceZ],
    name: 'gauge_face',
  });
  // green zone arc and tick marks, drawn on the face
  const ringA = (-GAUGE_SWEEP_DEG / 2 + GAUGE_ZONE.lo * GAUGE_SWEEP_DEG) * RAD;
  const ringB = (-GAUGE_SWEEP_DEG / 2 + GAUGE_ZONE.hi * GAUGE_SWEEP_DEG) * RAD;
  // angle 0 points up (+Y); RingGeometry angles run from +X, so shift by 90 degrees.
  k.add(
    gaugeG,
    new THREE.RingGeometry(
      0.0225,
      0.031,
      24,
      1,
      Math.PI / 2 - ringB,
      ringB - ringA,
    ),
    greenZone,
    { pos: [0, 0, faceZ + 0.0004], name: 'gauge_green' },
  );
  const ticks: THREE.BufferGeometry[] = [];
  for (let i = 0; i <= 8; i++) {
    const a = (-GAUGE_SWEEP_DEG / 2 + (i / 8) * GAUGE_SWEEP_DEG) * RAD;
    const g = rbox(0.0016, i % 2 ? 0.004 : 0.007, 0.0004, 0.0004);
    g.translate(0, 0.0295 - (i % 2 ? 0.002 : 0.0035), 0);
    g.rotateZ(-a);
    ticks.push(g);
  }
  k.add(gaugeG, merge(ticks), ink, {
    pos: [0, 0, faceZ + 0.0007],
    name: 'gauge_ticks',
  });
  const needleHolder = new THREE.Group();
  needleHolder.position.set(0, 0, faceZ + 0.0012);
  gaugeG.add(needleHolder);
  k.add(
    needleHolder,
    merge([
      rbox(0.003, 0.03, 0.0008, 0.001, [0, 0.012, 0]),
      cyl(0.0035, 0.0035, 0.002, 'z'),
    ]),
    needleMat,
    { name: 'gauge_needle' },
  );
  let needleV = 0;
  const setNeedle = (v: number) => {
    needleV = v;
    needleHolder.rotation.z = -needleDeg(v) * RAD;
  };
  setNeedle(0);

  /* ---------- glows: soft sprites, additive, drawn over the bike ---------- */
  const mkGlow = (
    color: number,
    spots: THREE.Vector3[],
    size: number,
  ): Glow => {
    const mat = k.track(
      new THREE.SpriteMaterial({
        map: k.glowTex(),
        color,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const sprites = spots.map(() => {
      const s = new THREE.Sprite(mat);
      s.visible = false;
      s.renderOrder = 20;
      s.raycast = () => {};
      scene.add(s);
      ctx.disposer.add(() => s.removeFromParent());
      return s;
    });
    let u = 0;
    return {
      set(v) {
        u = Math.min(1, Math.max(0, v));
        mat.opacity = u;
        sprites.forEach((s, i) => {
          s.visible = u > 0.01;
          if (!s.visible) return;
          s.position.copy(spots[i] as THREE.Vector3);
          s.scale.setScalar(size * (0.7 + 0.5 * u));
        });
      },
      get: () => u,
    };
  };
  // The spot arrays are read on every set(), so a refresh just rewrites the vectors in place.
  const glow = {
    head: mkGlow(0xfff2c8, [A.head], 0.34),
    pass: mkGlow(0xfff2c8, [A.passL, A.passR], 0.2),
    ind: mkGlow(0xffa31f, [A.indFL, A.indFR, A.indRL, A.indRR], 0.16),
    brake: mkGlow(0xff2a1c, [A.tail], 0.3),
  };

  /* ---------- small motions on the bike's own nodes ---------- */
  const leversNode = bike.find('levers');
  const gripsNode = bike.find('grips');
  const leversQ = leversNode?.quaternion.clone();
  const gripsQ = gripsNode?.quaternion.clone();
  const qx = new THREE.Quaternion();
  const AX = new THREE.Vector3(1, 0, 0);
  const lever = (u: number) => {
    if (!leversNode || !leversQ) return;
    qx.setFromAxisAngle(AX, -0.26 * u);
    leversNode.quaternion.copy(leversQ).multiply(qx);
  };
  const throttle = (u: number) => {
    if (!gripsNode || !gripsQ) return;
    qx.setFromAxisAngle(AX, 0.7 * u);
    gripsNode.quaternion.copy(gripsQ).multiply(qx);
  };
  ctx.disposer.add(() => {
    if (leversNode && leversQ) leversNode.quaternion.copy(leversQ);
    if (gripsNode && gripsQ) gripsNode.quaternion.copy(gripsQ);
  });

  const transients = (): THREE.Object3D[] => [gaugeG, valve];
  const warmCulled = new Map<THREE.Object3D, boolean>();
  const props: SafetyProps = {
    anchors: A,
    refresh() {
      refresh();
      placeValve();
    },
    gauge: { group: gaugeG, setNeedle, needle: () => needleV },
    valve,
    glow,
    lever,
    throttle,
    hasNodes: () => ({ levers: !!leversNode, grips: !!gripsNode }),
    hideAll() {
      gaugeG.visible = false;
      valve.visible = false;
    },
    rest() {
      lever(0);
      throttle(0);
      glow.head.set(0);
      glow.pass.set(0);
      glow.ind.set(0);
      glow.brake.set(0);
      setNeedle(0);
    },
    warm(on) {
      if (on) {
        for (const o of transients()) {
          warmCulled.set(o, o.frustumCulled);
          o.frustumCulled = false;
          o.visible = true;
        }
        gaugeG.scale.setScalar(0.001);
        gaugeG.position.copy(A.valve);
        for (const g of Object.values(glow)) g.set(0.02);
      } else {
        for (const [o, c] of warmCulled) o.frustumCulled = c;
        warmCulled.clear();
        gaugeG.scale.setScalar(1);
        props.rest();
        props.hideAll();
      }
    },
  };
  valve.visible = false;
  return props;
}
