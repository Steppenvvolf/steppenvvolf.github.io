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
  const mirrorRest = mirrors?.rotation.clone() ?? null;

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
  steering.add(barKit);
  const dashKit = new THREE.Group();
  dashKit.name = 'depart_dash_kit';
  dashKit.visible = false;
  chassis.add(dashKit);

  // Where the grips sit in steering space (from the bike file: `grips`, 0.47 m to each end).
  const grips = bike.find('grips');
  const gy = grips?.position.y ?? 0.263;
  const gz = grips?.position.z ?? 0.352;
  const gx = 0.4;

  /** One gloved hand around a grip whose axis is X. `side` -1 left, +1 right. */
  const hand = (side: 1 | -1) => {
    const root = new THREE.Group();
    root.name = side < 0 ? 'depart_hand_l' : 'depart_hand_r';
    root.position.set(side * gx, gy, gz);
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

  // Right bar: switch pod with the red run rocker and the starter button.
  const pod = new THREE.Group();
  pod.position.set(0.305, gy + 0.004, gz + 0.002);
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
  remote.position.set(-0.3, gy + 0.012, gz + 0.004);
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
  if (speedo) dialAt.copy(speedo.position);
  const dial = new THREE.Group();
  dial.position.set(dialAt.x, dialAt.y + 0.0185, dialAt.z + 0.0092);
  dial.rotation.x = DIAL_TILT;
  dashKit.add(dial);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g2 = canvas.getContext('2d');
  const face = disposer.track(new THREE.CanvasTexture(canvas));
  face.colorSpace = THREE.SRGBColorSpace;
  face.anisotropy = 8;
  const faceMat = disposer.track(new THREE.MeshBasicMaterial({ map: face }));
  const faceGeo = new THREE.CircleGeometry(0.0415, 40);
  faceGeo.rotateX(-Math.PI / 2);
  part(dial, faceGeo, faceMat, 'depart_dial');
  const needlePivot = new THREE.Group();
  needlePivot.position.y = 0.0014;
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
    // 0 to 120 over 270 degrees, starting bottom left.
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI * 0.75 + (i / 24) * SWEEP;
      const major = i % 4 === 0;
      g2.lineWidth = major ? 5 : 2;
      g2.beginPath();
      g2.moveTo(
        Math.cos(a) * (major ? 96 : 104),
        Math.sin(a) * (major ? 96 : 104),
      );
      g2.lineTo(Math.cos(a) * 116, Math.sin(a) * 116);
      g2.stroke();
      if (major) {
        g2.font = '700 21px system-ui, sans-serif';
        g2.fillText(String(i * 5), Math.cos(a) * 76, Math.sin(a) * 76);
      }
    }
    g2.font = '600 13px system-ui, sans-serif';
    g2.fillText('MPH', 0, -34);
    g2.restore();
    // Warning lamps along the bottom of the face.
    g2.textAlign = 'center';
    g2.textBaseline = 'middle';
    for (const l of LAMPS) {
      const on = lamps[l.id];
      g2.fillStyle = on ? l.on : '#2a2622';
      if (on) {
        g2.shadowColor = l.on;
        g2.shadowBlur = 14;
      }
      g2.beginPath();
      g2.arc(l.x, 190, 11.5, 0, Math.PI * 2);
      g2.fill();
      g2.shadowBlur = 0;
      g2.fillStyle = on ? '#07140a' : '#4a443d';
      g2.font = '800 14px system-ui, sans-serif';
      g2.fillText(l.glyph, l.x, 191);
    }
    face.needsUpdate = true;
  };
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
  bike.find('windscreen')?.traverse((o) => {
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
  });

  const qSteer = new THREE.Quaternion();
  let steer = 0;
  let wobble = 0;
  const applySteer = () => {
    qSteer.setFromAxisAngle(RAKE, -(steer + wobble));
    steering.quaternion.copy(steerRest).multiply(qSteer);
  };

  let reach = 1;
  let press = 0;
  const placeHands = () => {
    const back = 1 - reach;
    left.root.position.set(
      -gx - back * 0.03,
      gy - back * 0.09,
      gz + back * 0.2,
    );
    right.root.position.set(
      gx + back * 0.03,
      gy - back * 0.09,
      gz + back * 0.2 - press,
    );
  };

  const api: Cockpit = {
    setSeated(on) {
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
      needlePivot.rotation.y =
        Math.PI * 0.75 - Math.min(1, Math.max(0, v)) * SWEEP;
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
    },
    setThrottle(p) {
      right.wrist.rotation.x = p * 0.46;
    },
    setClutch(p) {
      left.fingers.rotation.x = -p * 0.5;
      left.fingers.position.z = -p * 0.012;
    },
    setRemote(p) {
      remoteBtn.position.y = 0.01 - p * 0.0035;
      left.wrist.rotation.z = p * 0.12;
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
      wheelF.rotation.x = -distance / 0.32;
      wheelR.rotation.x = -distance / 0.335;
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
      wheelF.rotation.x = 0;
      wheelR.rotation.x = 0;
    },
  };
  api.reset();
  return api;
}
