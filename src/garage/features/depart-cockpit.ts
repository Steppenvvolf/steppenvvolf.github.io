/*
 * What the rider sees and touches from the saddle: gloved hands on the grips
 * (built in code from simple leather shapes), a readable dial with its warning
 * lamps and needle, the key, the run switch and starter on the right bar, the
 * door remote on the left one, and the side stand. Everything hangs off bike
 * nodes by name, so it rides along with the bars and the chassis.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FeatureContext } from './api.ts';
import { createMirrorReflectors } from '../world/mirror-reflectors.ts';
import { loadRideHands, type RideHand } from './depart-hands-glb.ts';
import { bladeOf, readGrips, turnBlade } from './grip-axis.ts';
import { twistGrip } from '../world/bike-glb.ts';

export type LampId = 'left' | 'neutral' | 'beam' | 'oil' | 'right';

export interface Cockpit {
  /** Gloves, dial and switches appear with the rider and leave with them. */
  setSeated(on: boolean): void;
  /** The windscreen clears for a rider who looks through it. */
  setScreenClear(on: boolean): void;
  /** Hands coming up onto the grips: 0 still at the rider's side, 1 gripping. */
  setReach(p: number): void;
  /** Side stand: 0 down, 1 folded. */
  setStand(p: number): void;
  /** Key barrel: 0 off, 1 on. */
  setKey(p: number): void;
  /** Backlight of the dial, 0..1. */
  setBacklight(v: number): void;
  setLamp(id: LampId, on: boolean): void;
  /** Needle, 0 at rest .. 1 full scale. */
  setNeedle(v: number): void;
  /** Run switch rocker: 0 off, 1 run. */
  setRun(p: number): void;
  /** Starter button travel, 0..1. */
  setStarter(p: number): void;
  /** Right wrist roll, 0 closed .. 1 open. */
  setThrottle(p: number): void;
  /** Left fingers on the clutch, 0 relaxed .. 1 pulled. */
  setClutch(p: number): void;
  /** Left thumb on the door remote, 0..1. */
  setRemote(p: number): void;
  /** Headlight lens glow, 0..1. */
  setHeadlight(v: number): void;
  /** Idle shiver of bars and mirrors. `amount` 0..1, `time` in seconds. */
  shiver(amount: number, time: number): void;
  /** Steering angle in radians (positive turns right). */
  setSteer(a: number): void;
  /** Wheel roll for a distance travelled in metres. */
  setRoll(distance: number): void;
  reset(): void;
}

const DIAL_TILT = 0.41;
const SWEEP = (270 * Math.PI) / 180;
/** Full scale of the bike's speedometer (the model's dial reads 0 to 220 km/h over SWEEP). */
export const DIAL_KMH = 220;
/** Steering lock: at 30 degrees the upper triple clamp meets the tank. */
const LOCK = (25 * Math.PI) / 180;
/** Steering head axis in bike space: raked back toward the rider. */
const RAKE = new THREE.Vector3(0, Math.cos(0.56), Math.sin(0.56));

export function createCockpit(ctx: FeatureContext): Cockpit {
  const { bike, disposer, kit } = ctx;
  const steering = bike.node('steering');
  const chassis = bike.node('chassis');
  const wheelF = bike.node('wheel_front');
  const wheelR = bike.node('wheel_rear');
  const mirrors = bike.find('mirrors');
  const steerRest = steering.quaternion.clone();
  const steerRestInv = steerRest.clone().invert();
  // A bike file with `steering` on the stem axis says so (local turn axis); otherwise the node is upright and turns
  // about the rake.
  const sa = steering.userData.steer_axis as unknown;
  const steerAxis =
    Array.isArray(sa) && sa.length === 3
      ? new THREE.Vector3().fromArray(sa as number[]).normalize()
      : RAKE;
  const wheelFRestPos = wheelF.position.clone();
  const wheelFRestQ = wheelF.quaternion.clone();
  // A front wheel beside `steering` (same parent, as in the remodel files) is turned with the fork here, so the
  // discs stay in the calipers; it still spins about its own axle. A wheel inside `steering` follows by itself.
  const wheelSteers = wheelF.parent === steering.parent;
  const mirrorRest = mirrors?.rotation.clone() ?? null;
  const wheelRRestX = wheelR.rotation.x;
  const clutchBlade = bladeOf(bike.find('lever_blade_l'));
  disposer.add(() => {
    if (clutchBlade) turnBlade(clutchBlade, 0);
    // The ride turns the bars and rolls both wheels: the garage gets them back exactly as loaded.
    steering.quaternion.copy(steerRest);
    wheelF.position.copy(wheelFRestPos);
    wheelF.quaternion.copy(wheelFRestQ);
    wheelR.rotation.x = wheelRRestX;
  });
  // Live rear-view mirrors, only while seated (they redraw the scene). Null on a bike without mirror glass.
  let mirrorView: ReturnType<typeof createMirrorReflectors> = null;

  const std = (
    color: number,
    roughness: number,
    metalness = 0,
    emissive = 0x000000,
  ) =>
    disposer.track(
      new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive }),
    );
  // Rider leather is matte on purpose: under the pendant a glossy black reads as tan.
  const matte = (color: number, side: THREE.Side = THREE.FrontSide) =>
    disposer.track(new THREE.MeshLambertMaterial({ color, side }));
  const leather = matte(0x1a130e);
  const tan = matte(0x2e2218);
  const sleeveMat = matte(0x080808);
  const dark = std(0x1a1816, 0.5, 0.2);
  const chrome = std(0xd9dde2, 0.22, 0.9);
  const redMat = std(0xb83525, 0.45, 0, 0x000000);
  const amber = std(0xf2ca46, 0.5, 0, 0x000000);

  const part = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    name: string,
    ink = false,
  ) => {
    const m = new THREE.Mesh(disposer.track(geo), mat);
    m.name = name;
    m.castShadow = false;
    m.receiveShadow = false;
    m.raycast = () => {};
    parent.add(m);
    if (ink) kit.addInk(m, 'prop');
    return m;
  };
  const merged = (list: THREE.BufferGeometry[]) => {
    const g = mergeGeometries(list, false) as THREE.BufferGeometry;
    for (const x of list) x.dispose();
    return g;
  };
  const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) =>
    g.translate(x, y, z);

  /* ---------- rider: everything below hides until the player is seated ---------- */
  const barKit = new THREE.Group();
  barKit.name = 'depart_bar_kit';
  barKit.visible = false;
  // Upright inside a raked steering node, so the hands are built as on an upright bar.
  barKit.quaternion.copy(steerRestInv);
  steering.add(barKit);
  const dashKit = new THREE.Group();
  dashKit.name = 'depart_dash_kit';
  dashKit.visible = false;
  chassis.add(dashKit);

  // Where the grips sit in steering space (from the bike file: `grips`, 0.47 m to each end).
  const grips = bike.find('grips');
  // The grip ends are read from geometry so the hands sit on the real grips: from the `grips` mesh when the
  // bike file has one, otherwise from the bars inside `steering_parts`. A `grips` node that cannot be read
  // (not a mesh, or an odd shape) keeps the node position below.
  const read = readGrips(steering, grips ?? bike.find('steering_parts'));
  const gy = grips?.position.y ?? 0.263;
  const gz = grips?.position.z ?? 0.352;
  const gx = 0.4;
  const spot = (side: 1 | -1) => {
    // Steering space -> the upright bar kit.
    const p = (
      read
        ? new THREE.Vector3(read[side].x, read[side].y, read[side].z)
        : new THREE.Vector3(side * gx, gy, gz)
    ).applyQuaternion(steerRest);
    return {
      x: p.x,
      y: p.y,
      z: p.z,
      // Swept bars: each grip has its own axis (outward); the hands are built around +X and turned onto it.
      axis: (read
        ? read[side].axis.clone()
        : new THREE.Vector3(side, 0, 0)
      ).applyQuaternion(steerRest),
    };
  };
  const spotL = spot(-1);
  const spotR = spot(1);

  /** One gloved hand around a grip, built with the grip along local X. `side` -1 left, +1 right. */
  const hand = (side: 1 | -1) => {
    const root = new THREE.Group();
    root.name = side < 0 ? 'depart_hand_l' : 'depart_hand_r';
    const at0 = side < 0 ? spotL : spotR;
    root.position.set(at0.x, at0.y, at0.z);
    // Local +X along the grip, pointing right on both sides (the grip axis points outward).
    root.quaternion.setFromUnitVectors(
      new THREE.Vector3(1, 0, 0),
      at0.axis.clone().multiplyScalar(side),
    );
    barKit.add(root);
    const wrist = new THREE.Group();
    root.add(wrist);
    const fingers = new THREE.Group();
    wrist.add(fingers);

    // Fingers: four arcs over the top of the grip and down the front.
    const fingerGeos: THREE.BufferGeometry[] = [];
    const padGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.0235;
      const r = 0.0275 - Math.abs(i - 1.4) * 0.0012;
      const arc = new THREE.TorusGeometry(r, 0.0108, 7, 12, Math.PI * 1.22);
      arc.rotateY(Math.PI / 2);
      // Start at the knuckle (up and back), wrap forward and under.
      arc.rotateX(-0.55);
      fingerGeos.push(at(arc, x, 0, 0));
      const pad = new THREE.SphereGeometry(0.0118, 8, 6);
      pad.scale(0.95, 0.5, 1.15);
      pad.rotateX(0.5);
      padGeos.push(at(pad, x, 0.0345, 0.012));
    }
    part(fingers, merged(fingerGeos), leather, 'depart_fingers', true);
    part(fingers, merged(padGeos), tan, 'depart_knuckles');

    // Back of the hand: from the knuckles back to the wrist.
    const back = new THREE.SphereGeometry(0.05, 12, 8);
    back.scale(0.98, 0.36, 1.0);
    back.rotateX(0.42);
    at(back, 0, 0.022, 0.05);
    const thumb = new THREE.CapsuleGeometry(0.0125, 0.045, 4, 8);
    thumb.rotateZ(Math.PI / 2);
    thumb.rotateY(side * 0.5);
    thumb.rotateX(0.25);
    at(thumb, -side * 0.052, -0.004, 0.026);
    part(wrist, merged([back, thumb]), leather, 'depart_palm', true);
    // A stitched strap across the back.
    const strap = new THREE.BoxGeometry(0.086, 0.006, 0.02);
    strap.rotateX(0.42);
    at(strap, 0, 0.034, 0.073);
    part(wrist, strap, tan, 'depart_strap');

    // Gauntlet and sleeve stay with the arm while the wrist rolls.
    const arm = new THREE.Group();
    root.add(arm);
    const dir = new THREE.Vector3(-side * 0.1, -0.2, 0.42).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir,
    );
    const cuff = new THREE.CylinderGeometry(0.046, 0.038, 0.085, 14, 1, true);
    cuff.translate(0, 0.0425, 0);
    cuff.applyQuaternion(q);
    at(cuff, 0, 0.012, 0.082);
    part(arm, cuff, tan, 'depart_cuff', true).material = tanDouble();
    const sleeve = new THREE.CylinderGeometry(0.052, 0.041, 0.4, 14, 1, false);
    sleeve.translate(0, 0.2, 0);
    sleeve.applyQuaternion(q);
    const from = dir
      .clone()
      .multiplyScalar(0.06)
      .add(new THREE.Vector3(0, 0.012, 0.082));
    at(sleeve, from.x, from.y, from.z);
    part(arm, sleeve, sleeveMat, 'depart_sleeve', true);
    return { root, wrist, fingers };
  };
  let tanDbl: THREE.MeshLambertMaterial | null = null;
  function tanDouble() {
    tanDbl ??= matte(0x2e2218, THREE.DoubleSide);
    return tanDbl;
  }
  const left = hand(-1);
  const right = hand(1);

  // Model hands (ride-hands.glb) replace the coded ones once the file is in; until then, and when it
  // fails to load, the coded hands above are what the rider sees.
  let rideL: RideHand | null = null;
  let rideR: RideHand | null = null;
  // The model's fist is a little wider than the grip stub: sit it a centimetre inboard.
  const MODEL_INSET = 0.012;
  const abort = new AbortController();
  disposer.add(() => abort.abort());
  void loadRideHands(
    ctx.assetBaseUrl,
    ctx.scene,
    disposer,
    kit,
    (fn) => {
      ctx.onFrame(fn);
    },
    abort.signal,
  ).then((hands) => {
    if (!hands || disposer.disposed) return;
    for (const [side, h, coded] of [
      [-1, hands.left, left],
      [1, hands.right, right],
    ] as const) {
      for (const c of coded.root.children) c.visible = false;
      h.group.position.x = -side * MODEL_INSET;
      coded.root.add(h.group);
    }
    rideL = hands.left;
    rideR = hands.right;
    // Re-apply what the rider is doing right now to the new hands.
    api.setThrottle(throttle);
    api.setClutch(clutch);
    api.setRemote(remoteP);
  });
  let throttle = 0;
  let clutch = 0;
  let remoteP = 0;

  // Right bar: switch pod with the red run rocker and the starter button.
  const pod = new THREE.Group();
  // Inboard of the hand along the grip axis (bars may sweep back).
  pod.position
    .set(spotR.x, spotR.y + 0.004, spotR.z + 0.002)
    .addScaledVector(spotR.axis, -0.095);
  barKit.add(pod);
  part(
    pod,
    new THREE.BoxGeometry(0.046, 0.04, 0.046),
    dark,
    'depart_pod_r',
    true,
  );
  const rocker = part(
    pod,
    new THREE.BoxGeometry(0.022, 0.008, 0.018),
    redMat,
    'depart_run',
  );
  rocker.position.set(0, 0.022, 0.012);
  const starter = part(
    pod,
    new THREE.CylinderGeometry(0.008, 0.008, 0.008, 12),
    amber,
    'depart_starter',
  );
  starter.rotation.x = Math.PI / 2;
  starter.position.set(0.004, 0.0, 0.026);

  // Left bar: the door remote, clipped where the thumb reaches it.
  const remote = new THREE.Group();
  remote.position
    .set(spotL.x, spotL.y + 0.012, spotL.z + 0.004)
    .addScaledVector(spotL.axis, -0.1);
  remote.rotation.x = 0.5;
  barKit.add(remote);
  part(
    remote,
    new THREE.BoxGeometry(0.04, 0.016, 0.056),
    dark,
    'depart_remote',
    true,
  );
  const remoteBtn = part(
    remote,
    new THREE.CylinderGeometry(0.0085, 0.0085, 0.006, 12),
    redMat.clone(),
    'depart_remote_btn',
  );
  disposer.track(remoteBtn.material as THREE.Material);
  remoteBtn.position.set(0, 0.01, -0.008);
  const led = part(
    remote,
    new THREE.SphereGeometry(0.0032, 6, 5),
    disposer.track(new THREE.MeshBasicMaterial({ color: 0x3a0d08 })),
    'depart_remote_led',
  );
  led.position.set(0, 0.009, 0.017);

  /* ---------- dial ---------- */
  const speedo = bike.find('speedo');
  const dialAt = new THREE.Vector3(0, 0.973, -0.315);
  // In chassis space: the speedo may hang under a service cover (cover_console), not under the chassis.
  if (speedo) chassis.worldToLocal(speedo.getWorldPosition(dialAt));
  // The bike's own needle (on the dial axis, local +Y out of the face, rest = 0) reads the speed; the coded dial then
  // keeps only the warning lamps, in the gap under the scale. Without it the coded dial draws the whole gauge.
  const needleNode = bike.find('speedo_needle');
  const needleRest = needleNode?.quaternion.clone() ?? null;
  const qNeedle = new THREE.Quaternion();
  const NEEDLE_AXIS = new THREE.Vector3(0, 1, 0);
  const dial = new THREE.Group();
  if (needleNode) {
    chassis.updateWorldMatrix(true, false);
    needleNode.updateWorldMatrix(true, false);
    const q = chassis
      .getWorldQuaternion(new THREE.Quaternion())
      .invert()
      .multiply(needleNode.getWorldQuaternion(new THREE.Quaternion()));
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    // Face top = forward (-Z) laid on the face; canvas top maps to local -Z.
    const z = new THREE.Vector3(0, 0, -1).addScaledVector(n, n.z).normalize().negate();
    const x = new THREE.Vector3().crossVectors(n, z);
    dial.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n, z));
    // 0.35 mm off the face: over the raised scale (0.25 mm), under the needle (0 to 1 mm).
    chassis
      .worldToLocal(needleNode.getWorldPosition(dial.position))
      .addScaledVector(n, 0.00035);
    disposer.add(() => {
      if (needleRest) needleNode.quaternion.copy(needleRest);
    });
  } else {
    dial.position.set(dialAt.x, dialAt.y + 0.0185, dialAt.z + 0.0092);
    dial.rotation.x = DIAL_TILT;
  }
  dashKit.add(dial);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g2 = canvas.getContext('2d');
  const face = disposer.track(new THREE.CanvasTexture(canvas));
  face.colorSpace = THREE.SRGBColorSpace;
  face.anisotropy = 8;
  const faceMat = disposer.track(
    new THREE.MeshBasicMaterial({
      map: face,
      transparent: !!needleNode,
      depthWrite: !needleNode,
    }),
  );
  // The model's dial face is 34 mm in radius.
  const faceGeo = new THREE.CircleGeometry(needleNode ? 0.034 : 0.0415, 40);
  faceGeo.rotateX(-Math.PI / 2);
  part(dial, faceGeo, faceMat, 'depart_dial');
  const needlePivot = new THREE.Group();
  needlePivot.position.y = 0.0014;
  needlePivot.visible = !needleNode;
  dial.add(needlePivot);
  const needleGeo = new THREE.BoxGeometry(0.0022, 0.0008, 0.032);
  needleGeo.translate(0, 0, -0.011);
  part(
    needlePivot,
    needleGeo,
    disposer.track(new THREE.MeshBasicMaterial({ color: 0xe8482f })),
    'depart_needle',
  );
  part(
    needlePivot,
    new THREE.CylinderGeometry(0.0042, 0.0042, 0.002, 12),
    dark,
    'depart_needle_cap',
  );

  const lamps: Record<LampId, boolean> = {
    left: false,
    neutral: false,
    beam: false,
    oil: false,
    right: false,
  };
  let backlight = 0;
  let dirty = true;
  const LAMPS: readonly { id: LampId; x: number; on: string; glyph: string }[] =
    [
      { id: 'left', x: 72, on: '#46e06a', glyph: '◀' },
      { id: 'neutral', x: 100, on: '#46e06a', glyph: 'N' },
      { id: 'beam', x: 128, on: '#5aa8ff', glyph: '≡' },
      { id: 'oil', x: 156, on: '#ff4a36', glyph: '●' },
      { id: 'right', x: 184, on: '#46e06a', glyph: '▶' },
    ];
  const paintDial = () => {
    if (!g2) return;
    dirty = false;
    const k = 0.3 + 0.7 * backlight;
    const ink = (v: number) =>
      `rgb(${Math.round(240 * v)} ${Math.round(231 * v)} ${Math.round(213 * v)})`;
    if (needleNode) {
      g2.clearRect(0, 0, 256, 256);
      paintLamps();
      return;
    }
    g2.fillStyle = '#0b0a09';
    g2.fillRect(0, 0, 256, 256);
    g2.save();
    g2.translate(128, 128);
    g2.fillStyle = backlight > 0.05 ? '#171310' : '#0f0e0d';
    g2.beginPath();
    g2.arc(0, 0, 124, 0, Math.PI * 2);
    g2.fill();
    g2.strokeStyle = ink(k);
    g2.fillStyle = ink(k);
    g2.textAlign = 'center';
    g2.textBaseline = 'middle';
    // 0 to DIAL_KMH km/h over 270 degrees, starting bottom left: the scale the needle is fed
    // (setNeedle gets km/h / DIAL_KMH). It read 0 to 120 MPH before, so 24 km/h showed as 13 MPH.
    // A tick every 10 km/h, a number every 40, and the last mark numbered too.
    const ticks = DIAL_KMH / 10;
    for (let i = 0; i <= ticks; i++) {
      const a = Math.PI * 0.75 + (i / ticks) * SWEEP;
      const major = i % 4 === 0 || i === ticks;
      g2.lineWidth = major ? 5 : 2;
      g2.beginPath();
      g2.moveTo(
        Math.cos(a) * (major ? 96 : 104),
        Math.sin(a) * (major ? 96 : 104),
      );
      g2.lineTo(Math.cos(a) * 116, Math.sin(a) * 116);
      g2.stroke();
      // 200 is left unnumbered: it would touch 220.
      if ((major && ticks - i >= 4) || i === ticks) {
        g2.font = i >= 10 ? '700 18px system-ui, sans-serif' : '700 21px system-ui, sans-serif';
        g2.fillText(String(i * 10), Math.cos(a) * 76, Math.sin(a) * 76);
      }
    }
    g2.font = '600 13px system-ui, sans-serif';
    g2.fillText('KM/H', 0, -34);
    g2.restore();
    paintLamps();
  };
  /** Warning lamps along the bottom of the face. On the model's dial (68 mm across, 3.76 px a mm) they sit 25 mm under
   * the hub, 6.2 mm apart: clear of the 0 and 220 marks. */
  function paintLamps() {
    if (!g2) return;
    const y = needleNode ? 222 : 190;
    const r = needleNode ? 9.8 : 11.5;
    g2.textAlign = 'center';
    g2.textBaseline = 'middle';
    LAMPS.forEach((l, i) => {
      const x = needleNode ? 128 + (i - 2) * 23.3 : l.x;
      const on = lamps[l.id];
      g2.fillStyle = on ? l.on : '#2a2622';
      if (on) {
        g2.shadowColor = l.on;
        g2.shadowBlur = needleNode ? 10 : 14;
      }
      g2.beginPath();
      g2.arc(x, y, r, 0, Math.PI * 2);
      g2.fill();
      g2.shadowBlur = 0;
      g2.fillStyle = on ? '#07140a' : '#4a443d';
      g2.font = `800 ${needleNode ? 12 : 14}px system-ui, sans-serif`;
      g2.fillText(l.glyph, x, y + 1);
    });
    face.needsUpdate = true;
  }
  paintDial();

  // Key barrel on the console behind the dial.
  const keyBase = new THREE.Group();
  keyBase.position.set(dialAt.x, dialAt.y - 0.004, dialAt.z + 0.083);
  keyBase.rotation.x = DIAL_TILT;
  dashKit.add(keyBase);
  part(
    keyBase,
    new THREE.CylinderGeometry(0.0125, 0.0145, 0.012, 16),
    chrome,
    'depart_key_barrel',
  );
  const key = new THREE.Group();
  key.position.y = 0.006;
  keyBase.add(key);
  const keyHead = new THREE.BoxGeometry(0.02, 0.022, 0.0045);
  keyHead.translate(0, 0.013, 0);
  part(key, keyHead, dark, 'depart_key', true);
  const fob = new THREE.BoxGeometry(0.011, 0.03, 0.003);
  fob.translate(0.012, 0.006, 0.004);
  fob.rotateZ(-0.5);
  part(key, fob, tan, 'depart_key_fob');

  /* ---------- side stand ---------- */
  // The file carries its stand folded away under the boards, so the leg the bike rests on is built here:
  // hinge under the left floorboard, foot out on the floor, a return spring. It folds back along the frame.
  const standPivot = new THREE.Group();
  standPivot.name = 'depart_stand';
  standPivot.position.set(-0.2, 0.215, 0.1);
  chassis.add(standPivot);
  const HINGE = new THREE.Vector3(0, 0, 0);
  const FOOT = new THREE.Vector3(-0.2, -0.2, 0.15);
  const legLen = FOOT.length();
  const legGeo = new THREE.CylinderGeometry(0.0105, 0.0125, legLen, 10);
  legGeo.translate(0, -legLen / 2, 0);
  const padGeo = new THREE.BoxGeometry(0.03, 0.01, 0.062);
  padGeo.translate(-0.006, -legLen - 0.002, 0.01);
  const lugGeo = new THREE.SphereGeometry(0.017, 10, 8);
  part(
    standPivot,
    merged([legGeo, padGeo, lugGeo]),
    dark,
    'depart_stand_leg',
    true,
  );
  const springGeo = new THREE.CylinderGeometry(0.0045, 0.0045, legLen * 0.5, 6);
  springGeo.translate(0.014, -legLen * 0.3, 0.004);
  part(standPivot, springGeo, chrome, 'depart_stand_spring');
  const down = new THREE.Vector3(0, -1, 0);
  const qDown = new THREE.Quaternion().setFromUnitVectors(
    down,
    FOOT.clone().sub(HINGE).normalize(),
  );
  const qUp = new THREE.Quaternion().setFromUnitVectors(
    down,
    new THREE.Vector3(-0.1, -0.06, 1).normalize(),
  );
  standPivot.quaternion.copy(qDown);

  /* ---------- headlight ---------- */
  const lens = bike.find('headlight_lens') as THREE.Mesh | null;
  let lensMat: THREE.MeshStandardMaterial | null = null;
  let lensOrig: THREE.Material | THREE.Material[] | null = null;
  if (lens?.isMesh && !Array.isArray(lens.material)) {
    const src = lens.material as THREE.MeshStandardMaterial;
    if (src.isMeshStandardMaterial) {
      lensOrig = lens.material;
      lensMat = disposer.track(src.clone());
      lensMat.emissive = new THREE.Color(1, 0.86, 0.62);
      lensMat.emissiveIntensity = 0;
      lens.material = lensMat;
      disposer.add(() => {
        if (lensOrig) lens.material = lensOrig;
      });
    }
  }

  /* ---------- windscreen: from the saddle the rider looks through it, so it clears while seated ---------- */
  const screens: {
    mesh: THREE.Mesh;
    rest: THREE.Material;
    clear: THREE.Material;
  }[] = [];
  const screenRoot = bike.find('windscreen');
  screenRoot?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || m.userData.isOutline) return;
    const src = m.material as THREE.MeshStandardMaterial;
    if (!src.transparent) return;
    const clear = disposer.track(src.clone());
    clear.opacity = Math.min(src.opacity, 0.1);
    clear.color.multiplyScalar(0.25);
    clear.envMapIntensity = (src.envMapIntensity ?? 1) * 0.3;
    clear.depthWrite = false;
    screens.push({ mesh: m, rest: src, clear });
  });
  disposer.add(() => {
    for (const s of screens) s.mesh.material = s.rest;
    if (screenRoot) screenRoot.visible = true;
  });

  const qSteer = new THREE.Quaternion();
  let steer = 0;
  let wobble = 0;
  const qTurn = new THREE.Quaternion();
  const qSpin = new THREE.Quaternion();
  const AXLE = new THREE.Vector3(1, 0, 0);
  let rollF = 0;
  const placeFront = () => {
    qSpin.setFromAxisAngle(AXLE, rollF);
    if (!wheelSteers) {
      wheelF.quaternion.copy(wheelFRestQ).multiply(qSpin);
      return;
    }
    // The steer as a turn in the parent's space, about the steering pivot.
    qTurn.copy(steering.quaternion).multiply(steerRestInv);
    wheelF.position
      .copy(wheelFRestPos)
      .sub(steering.position)
      .applyQuaternion(qTurn)
      .add(steering.position);
    wheelF.quaternion.copy(qTurn).multiply(wheelFRestQ).multiply(qSpin);
  };
  const applySteer = () => {
    const a = Math.max(-LOCK, Math.min(LOCK, steer + wobble));
    qSteer.setFromAxisAngle(steerAxis, -a);
    steering.quaternion.copy(steerRest).multiply(qSteer);
    placeFront();
  };

  let reach = 1;
  let press = 0;
  const placeHands = () => {
    const back = 1 - reach;
    left.root.position.set(
      spotL.x - back * 0.03,
      spotL.y - back * 0.09,
      spotL.z + back * 0.2,
    );
    right.root.position.set(
      spotR.x + back * 0.03,
      spotR.y - back * 0.09,
      spotR.z + back * 0.2 - press,
    );
  };

  mirrorView = createMirrorReflectors({
    bike: bike.root,
    tier: () => ctx.tier(),
    hide: () => [barKit, dashKit],
    disposer,
  });

  const api: Cockpit = {
    setSeated(on) {
      mirrorView?.setActive(on);
      barKit.visible = on;
      dashKit.visible = on;
      if (on && dirty) paintDial();
    },
    setStand(p) {
      // Past 0 and 1 on purpose: the push against the spring and the rebound off the stop.
      standPivot.quaternion.slerpQuaternions(
        qDown,
        qUp,
        Math.min(1.1, Math.max(-0.2, p)),
      );
    },
    setKey(p) {
      key.rotation.y = -p * 1.05;
    },
    setBacklight(v) {
      const next = Math.min(1, Math.max(0, v));
      if (Math.abs(next - backlight) < 0.02 && next !== 0 && next !== 1) return;
      if (next === backlight) return;
      backlight = next;
      dirty = true;
      if (dashKit.visible) paintDial();
    },
    setLamp(id, on) {
      if (lamps[id] === on) return;
      lamps[id] = on;
      dirty = true;
      if (dashKit.visible) paintDial();
    },
    setNeedle(v) {
      const p = Math.min(1, Math.max(0, v));
      needlePivot.rotation.y = Math.PI * 0.75 - p * SWEEP;
      // The model's needle turns clockwise from 0 about its own +Y.
      if (needleNode && needleRest)
        needleNode.quaternion
          .copy(needleRest)
          .multiply(qNeedle.setFromAxisAngle(NEEDLE_AXIS, -p * SWEEP));
    },
    setRun(p) {
      rocker.rotation.x = -0.35 + p * 0.7;
      (rocker.material as THREE.MeshStandardMaterial).emissive.setRGB(
        0.5 * p,
        0.05 * p,
        0.03 * p,
      );
    },
    setStarter(p) {
      starter.position.z = 0.026 - p * 0.004;
      press = p * 0.003;
      placeHands();
    },
    setReach(p) {
      reach = p;
      placeHands();
    },
    setScreenClear(on) {
      for (const s of screens) s.mesh.material = on ? s.clear : s.rest;
      // Seen from behind, even the cleared sheet still draws a pale second disc over the painted sun
      // (two suns in the ride-out). The rider looks through it, so it is not drawn at all while seated.
      if (screenRoot) screenRoot.visible = !on;
    },
    setThrottle(p) {
      throttle = p;
      right.wrist.rotation.x = p * 0.46;
      // The bike's own right grip turns with the wrist (R3: on its own axis inside the grips mesh).
      twistGrip(grips, p * 0.46);
      rideR?.setTwist(p);
    },
    setClutch(p) {
      clutch = p;
      // The bike's own clutch blade follows the fingers (R3 models: each blade on its own pivot).
      if (clutchBlade) turnBlade(clutchBlade, p);
      left.fingers.rotation.x = -p * 0.5;
      left.fingers.position.z = -p * 0.012;
      rideL?.setClutch(p);
    },
    setRemote(p) {
      remoteP = p;
      remoteBtn.position.y = 0.01 - p * 0.0035;
      left.wrist.rotation.z = p * 0.12;
      if (rideL) rideL.group.rotation.z = p * 0.12;
      (led.material as THREE.MeshBasicMaterial).color.setRGB(
        0.23 + p * 0.77,
        0.05 + p * 0.25,
        0.03,
      );
    },
    setHeadlight(v) {
      if (lensMat) lensMat.emissiveIntensity = v * 2.6;
    },
    shiver(amount, time) {
      // Two cylinders, uneven beat: a slow lump with a faster buzz on top.
      const beat = Math.sin(time * 47) * 0.6 + Math.sin(time * 94 + 1.3) * 0.4;
      wobble = amount * 0.0035 * beat;
      applySteer();
      if (mirrors && mirrorRest) {
        mirrors.rotation.x =
          mirrorRest.x + amount * 0.008 * Math.sin(time * 61 + 0.4);
        mirrors.rotation.z =
          mirrorRest.z + amount * 0.006 * Math.sin(time * 83);
      }
    },
    setSteer(a) {
      steer = a;
      applySteer();
    },
    setRoll(distance) {
      rollF = -distance / 0.32;
      placeFront();
      wheelR.rotation.x = wheelRRestX - distance / 0.335;
    },
    reset() {
      api.setSeated(false);
      api.setScreenClear(false);
      api.setStand(0);
      api.setKey(0);
      for (const l of LAMPS) lamps[l.id] = false;
      backlight = 0;
      dirty = true;
      api.setNeedle(0);
      api.setRun(0);
      api.setStarter(0);
      api.setReach(1);
      api.setThrottle(0);
      api.setClutch(0);
      api.setRemote(0);
      api.setHeadlight(0);
      steer = 0;
      wobble = 0;
      steering.quaternion.copy(steerRest);
      if (mirrors && mirrorRest) mirrors.rotation.copy(mirrorRest);
      rollF = 0;
      // Exactly the loaded pose (placeFront through the steer turn leaves float dust).
      wheelF.position.copy(wheelFRestPos);
      wheelF.quaternion.copy(wheelFRestQ);
      wheelR.rotation.x = wheelRRestX;
      twistGrip(grips, 0);
    },
  };
  api.reset();
  return api;
}
