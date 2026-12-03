/*
 * 3D props of the final drive check, modelled in code: a stylized inspection
 * panel on the rear drive housing (hinged cover, a level window with a marked
 * band, a fill port, a status lamp), the work lamp you hold across the
 * housing, a gear oil bottle and an engine oil bottle with clearly different
 * silhouettes, a port ring that marks where the container goes, bubbles that
 * rise in the window while it fills, and a few sparkles for the "found it"
 * moment. All of it is built in world space from the bike's named anchors and
 * goes through the feature disposer and the shared kit materials. No real
 * measurements: the window is a picture with a band on it.
 */
import * as THREE from 'three';
import type { FeatureContext } from './api.ts';
import { PAL } from '../world/palette.ts';
import { FD_BAND } from './finaldrive-model.ts';
import type { FdPart } from './finaldrive-model.ts';
import { createPropKit, cyl, lathe, merge, rbox, ring } from './s2-geo.ts';
import { glbPart, swapCoded } from './task-glb.ts';

const HALF_PI = Math.PI / 2;
const RAD = Math.PI / 180;

/** Plate size in metres (y tall, z along the bike) and the window inside it. */
const PLATE = { y: 0.17, z: 0.2, t: 0.012 } as const;
const WIN = { y: 0.1, z: 0.044, cy: -0.006, cz: -0.053 } as const;
const PORT = { cy: -0.024, cz: 0.054 } as const;
const COVER_OPEN_DEG = 96;

export interface FdAnchors {
  /** World centre of the housing's outer face. */
  face: THREE.Vector3;
  /** -1 when the housing is on the bike's left (outward is -X), +1 on the right. */
  side: -1 | 1;
  /** World point of a rig point (x outward, y up, z along the bike). */
  at(out: number, y: number, z: number, into?: THREE.Vector3): THREE.Vector3;
  window: THREE.Vector3;
  port: THREE.Vector3;
  /** Where a bottle neck rests while it pours into the port. */
  neck: THREE.Vector3;
  /** Half extent of the housing along the bike, for the lamp sweep. */
  halfZ: number;
}

export interface BottleProp {
  group: THREE.Group;
  /** Height of the body below the neck opening (the group origin). */
  len: number;
}

export interface FdProps {
  anchors: FdAnchors;
  refresh(): void;
  plate: {
    group: THREE.Group;
    /** 0 closed .. 1 open. */
    setOpen(u: number): void;
    open(): number;
    /** Level in the window, 0..1 of the window height. */
    setLevel(l: number): void;
    level(): number;
    /** Status lamp: low (amber) or ok (green). */
    setLamp(ok: boolean): void;
    /** The fill port highlight ring. */
    port: { show(on: boolean): void; pulse(v: number): void };
    /** The window highlight frame. */
    windowGlow: { show(on: boolean): void; pulse(v: number): void };
  };
  lamp: {
    group: THREE.Group;
    /** Aim the lamp (world position already set) at the housing. */
    aim(): void;
    beam(on: boolean, strength?: number): void;
    /** The warm strip on the housing; z is a world z. */
    strip(on: boolean, z?: number, strength?: number): void;
  };
  bottles: Record<'bottle_gear' | 'bottle_engine', BottleProp>;
  /** Pose of a bottle docked at the port, and tilt of its body (radians). */
  dock(part: 'bottle_gear' | 'bottle_engine', tilt: number): void;
  bubbles(time: number, on: boolean): void;
  /** A burst of small stars over the housing. 0 resets. */
  sparkle(u: number): void;
  partGroup(p: FdPart): THREE.Group;
  setTime(t: number): void;
  hideAll(): void;
  /** Shader warm up: show every transient prop tiny for a frame. */
  warm(on: boolean): void;
  /** Bike root that carries the plate, for tests that need its state. */
  plateVisual(): { open: number; level: number };
}

export function createFdProps(ctx: FeatureContext): FdProps {
  const { bike, scene } = ctx;
  const k = createPropKit(ctx);

  /* ---------- anchors ---------- */
  const anchors: FdAnchors = {
    face: new THREE.Vector3(),
    side: -1,
    window: new THREE.Vector3(),
    port: new THREE.Vector3(),
    neck: new THREE.Vector3(),
    halfZ: 0.09,
    at(out, y, z, into = new THREE.Vector3()) {
      // `out` is metres outward from the face, whichever side the housing is on.
      return into.set(
        anchors.face.x + anchors.side * out,
        anchors.face.y + y,
        anchors.face.z + z,
      );
    },
  };
  const worldOf = (name: string, fb: [number, number, number]) => {
    const n = bike.find(name);
    const v = new THREE.Vector3(...fb);
    if (n) {
      n.updateWorldMatrix(true, false);
      n.getWorldPosition(v);
    }
    return v;
  };
  const refresh = () => {
    const proxy = bike.root.userData.proxy === true;
    const a = worldOf('anchor_final_drive', [0.15, 0.34, 0.85]);
    const c = worldOf('cam_final_drive', [-1.05, 0.55, 1.15]);
    anchors.side = c.x - a.x < 0 ? -1 : 1;
    anchors.face.set(a.x + anchors.side * (proxy ? 0.05 : 0.057), a.y, a.z);
    anchors.halfZ = proxy ? 0.1 : 0.09;
    anchors.at(0.02, WIN.cy, WIN.cz, anchors.window);
    anchors.at(0.03, PORT.cy, PORT.cz, anchors.port);
    anchors.at(0.05, PORT.cy + 0.02, PORT.cz, anchors.neck);
  };
  refresh();

  /* ---------- the plate, a permanent part of the bike ---------- */
  const rig = new THREE.Group();
  rig.name = 'fd_plate';
  // Local x points outward from the housing. A housing on the right is the mirror image.
  const placeRig = () => {
    const p = bike.root.worldToLocal(anchors.face.clone());
    rig.position.copy(p);
    rig.scale.set(-anchors.side, 1, 1);
  };
  placeRig();
  bike.root.add(rig);
  ctx.disposer.add(() => rig.removeFromParent());

  const steel = k.std(0xa4adb5, 0.5, 0.15);
  const chrome = k.std(PAL.chromeCool, 0.3, 0.7);
  const dark = k.std(0x0d0c0c, 0.9);
  const cream = k.std(PAL.cream, 0.7);
  const green = k.std(0x4f9a52, 0.6);
  const amber = k.std(PAL.amber, 0.4);
  const coverMat = k.std(0xcbd2d8, 0.5, 0.05);
  const decal = k.std(PAL.amber, 0.5);
  const lampMat = k.track(
    new THREE.MeshBasicMaterial({ color: PAL.flameOrange }),
  );

  // base plate with screws
  const screws: THREE.BufferGeometry[] = [];
  for (const sy of [-1, 1])
    for (const sz of [-1, 1])
      screws.push(
        cyl(0.007, 0.007, 0.006, 'x', [
          -PLATE.t - 0.001,
          sy * (PLATE.y / 2 - 0.013),
          sz * (PLATE.z / 2 - 0.013),
        ]),
      );
  k.add(
    rig,
    rbox(PLATE.t, PLATE.y, PLATE.z, 0.005, [-PLATE.t / 2, 0, 0]),
    steel,
    { ink: true, name: 'fd_base' },
  );
  k.add(rig, merge(screws), chrome, { name: 'fd_screws' });
  // GLB plate (flange with bolts) replaces the coded base and screws; outward is -X, thickness PLATE.t.
  swapCoded(ctx, 't_fd_plate', rig, { ink: true, name: 'fd_base' });

  // window: dark recess, band strip, fluid, ticks, glass
  const winG = new THREE.Group();
  winG.position.set(-PLATE.t - 0.001, WIN.cy, WIN.cz);
  rig.add(winG);
  k.add(winG, rbox(0.006, WIN.y + 0.012, WIN.z + 0.012, 0.004), dark, {
    name: 'fd_win_frame',
  });
  const bandY0 = -WIN.y / 2 + FD_BAND.lo * WIN.y;
  const bandY1 = -WIN.y / 2 + FD_BAND.hi * WIN.y;
  k.add(
    winG,
    rbox(0.003, bandY1 - bandY0, WIN.z, 0.001, [
      -0.0035,
      (bandY0 + bandY1) / 2,
      0,
    ]),
    green,
    { name: 'fd_band' },
  );
  const fluidGeo = rbox(0.004, 1, WIN.z * 0.8, 0.0015);
  fluidGeo.translate(0, 0.5, 0);
  const fluid = k.add(winG, fluidGeo, amber, {
    pos: [-0.0055, -WIN.y / 2, 0],
    name: 'fd_fluid',
  });
  fluid.scale.y = 0.001;
  const tickGeos: THREE.BufferGeometry[] = [];
  for (const v of [FD_BAND.lo, FD_BAND.hi])
    tickGeos.push(
      rbox(0.004, 0.004, WIN.z + 0.014, 0.001, [
        -0.006,
        -WIN.y / 2 + v * WIN.y,
        0,
      ]),
    );
  for (let i = 1; i < 5; i++)
    tickGeos.push(
      rbox(0.003, 0.0022, WIN.z * 0.35, 0.0008, [
        -0.0055,
        -WIN.y / 2 + (i / 5) * WIN.y,
        WIN.z / 2 - WIN.z * 0.12,
      ]),
    );
  k.add(winG, merge(tickGeos), cream, { name: 'fd_ticks' });
  const glass = k.add(
    winG,
    rbox(0.002, WIN.y, WIN.z, 0.003, [-0.0085, 0, 0]),
    k.track(
      new THREE.MeshBasicMaterial({
        color: 0xcfe8ff,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      }),
    ),
    { name: 'fd_glass' },
  );
  glass.renderOrder = 3;
  // window glow frame (hint)
  const winGlowMat = k.glowMat(PAL.highlight, 0);
  const winGlow = k.add(
    winG,
    merge([
      rbox(0.002, 0.004, WIN.z + 0.018, 0.001, [-0.011, WIN.y / 2 + 0.008, 0]),
      rbox(0.002, 0.004, WIN.z + 0.018, 0.001, [-0.011, -WIN.y / 2 - 0.008, 0]),
      rbox(0.002, WIN.y + 0.02, 0.004, 0.001, [-0.011, 0, WIN.z / 2 + 0.008]),
      rbox(0.002, WIN.y + 0.02, 0.004, 0.001, [-0.011, 0, -WIN.z / 2 - 0.008]),
    ]),
    winGlowMat,
    { name: 'fd_win_glow' },
  );
  winGlow.visible = false;

  // status lamp above the window, port stub, port ring
  const lampDot = k.add(rig, new THREE.SphereGeometry(0.0065, 12, 8), lampMat, {
    pos: [-PLATE.t - 0.003, PLATE.y / 2 - 0.016, WIN.cz],
    name: 'fd_lamp',
  });
  void lampDot;
  k.add(
    rig,
    lathe([
      [0, 0],
      [0.017, 0],
      [0.017, 0.006],
      [0.0125, 0.007],
      [0.0125, 0.02],
      [0.0095, 0.021],
      [0.0095, 0.007],
      [0, 0.007],
    ]),
    steel,
    {
      pos: [-PLATE.t, PORT.cy, PORT.cz],
      rot: [0, 0, HALF_PI],
      ink: true,
      name: 'fd_port',
    },
  );
  const portRingMat = k.glowMat(PAL.highlight, 0);
  const portRing = k.add(
    rig,
    ring(0.024, 0.0022, 'x', [-PLATE.t - 0.024, PORT.cy, PORT.cz]),
    portRingMat,
    { name: 'fd_port_ring' },
  );
  portRing.visible = false;

  // hinged cover
  const hinge = new THREE.Group();
  hinge.position.set(-PLATE.t - 0.005, PLATE.y / 2, 0);
  rig.add(hinge);
  const coverG = merge([
    rbox(0.008, PLATE.y, PLATE.z, 0.005, [0, -PLATE.y / 2, 0]),
    // grip bar and a little hatch icon
    rbox(0.006, 0.012, 0.05, 0.003, [-0.007, -PLATE.y + 0.02, 0]),
  ]);
  k.add(hinge, coverG, coverMat, { ink: true, name: 'fd_cover' });
  // GLB cover plate, origin on the hinge axis, hanging down (-Y).
  swapCoded(ctx, 't_fd_cover', hinge, { ink: true, name: 'fd_cover' });
  k.add(hinge, cyl(0.006, 0.006, PLATE.z * 0.92, 'z', [0, 0.004, 0]), chrome, {
    name: 'fd_cover_trim',
  });
  // A drop and two bars: the sign for a fluid check.
  k.add(
    hinge,
    merge([
      cyl(0.026, 0.026, 0.004, 'x', [-0.0055, -PLATE.y * 0.42, 0]),
      rbox(0.004, 0.012, 0.09, 0.003, [-0.0055, -PLATE.y * 0.72, 0]),
    ]),
    decal,
    { name: 'fd_cover_decal' },
  );
  k.add(
    hinge,
    rbox(0.005, 0.016, 0.006, 0.002, [-0.0075, -PLATE.y * 0.42, 0]),
    dark,
  );
  let openU = 0;
  let levelV = 0;

  const bubbleMat = k.glowMat(0xffe7a3, 0.75);
  const bubbleGeo = new THREE.SphereGeometry(0.0022, 8, 6);
  k.track(bubbleGeo);
  const bubbles: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const b = new THREE.Mesh(bubbleGeo, bubbleMat);
    b.visible = false;
    b.raycast = () => {};
    winG.add(b);
    bubbles.push(b);
  }

  const plate: FdProps['plate'] = {
    group: rig,
    setOpen(u) {
      openU = Math.min(1, Math.max(0, u));
      hinge.rotation.z = -openU * COVER_OPEN_DEG * RAD;
    },
    open: () => openU,
    setLevel(l) {
      levelV = Math.min(1, Math.max(0, l));
      fluid.scale.y = Math.max(0.001, levelV * WIN.y);
    },
    level: () => levelV,
    setLamp(ok) {
      lampMat.color.setHex(ok ? 0x6fd16c : PAL.flameOrange);
    },
    port: {
      show(on) {
        portRing.visible = on;
        if (!on) portRingMat.opacity = 0;
      },
      pulse(v) {
        portRingMat.opacity = 0.35 + 0.55 * v;
      },
    },
    windowGlow: {
      show(on) {
        winGlow.visible = on;
        if (!on) winGlowMat.opacity = 0;
      },
      pulse(v) {
        winGlowMat.opacity = 0.3 + 0.6 * v;
      },
    },
  };
  plate.setLamp(false);
  plate.setLevel(0.16);

  /* ---------- the work lamp ---------- */
  const lampG = new THREE.Group();
  lampG.name = 'fd_work_lamp';
  lampG.visible = false;
  scene.add(lampG);
  ctx.disposer.add(() => lampG.removeFromParent());
  {
    const body = k.std(0x2c2f33, 0.55, 0.4);
    const rubber = k.std(0x181716, 0.9);
    const yellow = k.std(PAL.amber, 0.5, 0.1);
    const bulb = k.track(new THREE.MeshBasicMaterial({ color: 0xfff1c4 }));
    // handle along -Z, head at the origin looking along +Z
    k.add(lampG, cyl(0.011, 0.013, 0.12, 'z', [0, 0, -0.1]), rubber, {
      name: 'lamp_handle',
    });
    k.add(lampG, cyl(0.014, 0.014, 0.012, 'z', [0, 0, -0.04]), yellow);
    k.add(
      lampG,
      lathe([
        [0, -0.012],
        [0.03, -0.012],
        [0.045, 0.012],
        [0.047, 0.03],
        [0.04, 0.03],
        [0.038, 0.014],
        [0.026, -0.004],
        [0, -0.004],
      ]).rotateX(HALF_PI),
      body,
      { ink: true, name: 'lamp_shell' },
    );
    k.add(
      lampG,
      merge([
        ring(0.046, 0.0016, 'z', [0, 0, 0.03]),
        ring(0.038, 0.0016, 'z', [0, 0, 0.018]),
        ring(0.03, 0.0016, 'z', [0, 0, 0.006]),
        rbox(0.0035, 0.092, 0.0035, 0.001, [0, 0, 0.03]),
        rbox(0.092, 0.0035, 0.0035, 0.001, [0, 0, 0.03]),
      ]),
      chrome,
      { name: 'lamp_cage' },
    );
    k.add(lampG, new THREE.SphereGeometry(0.02, 14, 10), bulb, {
      pos: [0, 0, 0.012],
      name: 'lamp_bulb',
    });
    // hook
    k.add(
      lampG,
      new THREE.TorusGeometry(0.014, 0.0028, 6, 14, Math.PI * 1.4),
      chrome,
      {
        pos: [0, 0.058, -0.16],
        rot: [HALF_PI, 0, 0],
      },
    );
  }
  const beamMat = k.glowMat(0xffe29a, 0);
  const beamG = new THREE.CylinderGeometry(0.1, 0.006, 0.34, 20, 1, true);
  beamG.rotateX(-HALF_PI);
  beamG.translate(0, 0, 0.17 + 0.02);
  const beam = k.add(lampG, beamG, beamMat, { name: 'lamp_beam' });
  beam.visible = false;
  beam.renderOrder = 4;
  // GLB lamp body; the emissive bulb and the beam cone stay coded.
  swapCoded(
    ctx,
    't_work_lamp',
    lampG,
    { ink: true, name: 'lamp_shell' },
    lampG.children.filter((c) => c.name === 'lamp_bulb' || c.name === 'lamp_beam'),
  );

  const stripMat = k.glowMat(0xffe29a, 0);
  const strip = new THREE.Mesh(
    k.track(new THREE.PlaneGeometry(0.06, PLATE.y * 1.35)),
    stripMat,
  );
  strip.raycast = () => {};
  strip.visible = false;
  strip.renderOrder = 5;
  scene.add(strip);
  ctx.disposer.add(() => strip.removeFromParent());

  const tmpDir = new THREE.Vector3();
  const lamp: FdProps['lamp'] = {
    group: lampG,
    aim() {
      tmpDir.copy(anchors.face).sub(lampG.position).normalize();
      lampG.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tmpDir);
    },
    beam(on, s = 1) {
      beam.visible = on;
      beamMat.opacity = on ? 0.13 * s : 0;
    },
    strip(on, z, s = 1) {
      strip.visible = on;
      if (!on) {
        stripMat.opacity = 0;
        return;
      }
      stripMat.opacity = 0.42 * s;
      const cz = Math.min(
        anchors.face.z + anchors.halfZ + 0.01,
        Math.max(anchors.face.z - anchors.halfZ - 0.01, z ?? anchors.face.z),
      );
      strip.position.set(
        anchors.face.x + anchors.side * 0.004,
        anchors.face.y,
        cz,
      );
      strip.rotation.set(0, -anchors.side * HALF_PI, 0);
    },
  };

  /* ---------- bottles: gear oil (squat, handle, grey green) and engine oil (slim, amber) ---------- */
  const bottle = (kind: 'gear' | 'engine'): BottleProp => {
    const g = new THREE.Group();
    g.name = `fd_bottle_${kind}`;
    g.visible = false;
    scene.add(g);
    ctx.disposer.add(() => g.removeFromParent());
    if (kind === 'gear') {
      const bodyMat = k.std(0x4d5a52, 0.55, 0.05);
      const capMat = k.std(PAL.oxideRed, 0.5);
      const label = k.std(PAL.cream, 0.7);
      const stripe = k.std(PAL.flameOrange, 0.6);
      k.add(
        g,
        lathe([
          [0, -0.002],
          [0.01, -0.002],
          [0.012, -0.022],
          [0.034, -0.036],
          [0.038, -0.05],
          [0.038, -0.11],
          [0.034, -0.124],
          [0, -0.126],
        ]),
        bodyMat,
        { ink: true, name: 'gear_body' },
      );
      k.add(
        g,
        lathe([
          [0, 0.014],
          [0.013, 0.014],
          [0.013, 0.004],
          [0.0105, -0.012],
          [0, -0.012],
        ]),
        capMat,
        { name: 'gear_cap' },
      );
      k.add(
        g,
        lathe([
          [0.0384, -0.06],
          [0.0384, -0.098],
          [0.0374, -0.098],
          [0.0374, -0.06],
        ]),
        label,
        {
          name: 'gear_label',
        },
      );
      k.add(
        g,
        lathe([
          [0.0388, -0.086],
          [0.0388, -0.092],
          [0.0378, -0.092],
          [0.0378, -0.086],
        ]),
        stripe,
      );
      // handle loop on the shoulder
      k.add(
        g,
        new THREE.TorusGeometry(0.026, 0.0045, 8, 18, Math.PI),
        k.std(0x3c4640, 0.6),
        {
          pos: [0, -0.046, 0],
          rot: [0, HALF_PI, HALF_PI],
          name: 'gear_handle',
        },
      );
      // GLB gear jug (neck opening at the origin), scaled to this bottle's body length.
      swapCoded(ctx, 't_gear_bottle', g, { ink: true, name: 'gear_body', scale: 0.126 / 0.158 });
      return { group: g, len: 0.126 };
    }
    const bodyMat = k.std(0xd0a23a, 0.5, 0.05);
    const capMat = k.std(0x1f1e1d, 0.5);
    const label = k.std(PAL.cream, 0.7);
    const stripe = k.std(0x2a6d5e, 0.6);
    k.add(
      g,
      lathe([
        [0, -0.002],
        [0.009, -0.002],
        [0.011, -0.02],
        [0.026, -0.04],
        [0.03, -0.06],
        [0.03, -0.15],
        [0.026, -0.16],
        [0, -0.162],
      ]),
      bodyMat,
      { ink: true, name: 'engine_body' },
    );
    k.add(
      g,
      lathe([
        [0, 0.02],
        [0.0105, 0.02],
        [0.0105, 0.008],
        [0.009, -0.01],
        [0, -0.01],
      ]),
      capMat,
      { name: 'engine_cap' },
    );
    k.add(
      g,
      lathe([
        [0.0304, -0.08],
        [0.0304, -0.134],
        [0.0294, -0.134],
        [0.0294, -0.08],
      ]),
      label,
      {
        name: 'engine_label',
      },
    );
    k.add(
      g,
      lathe([
        [0.0308, -0.1],
        [0.0308, -0.108],
        [0.0298, -0.108],
        [0.0298, -0.1],
      ]),
      stripe,
    );
    // GLB oil bottle with its fixed cap, slimmer than the pour bottle so the two read as different.
    if (swapCoded(ctx, 't_oil_bottle', g, { ink: true, name: 'engine_body', scale: [0.8, 1.0, 0.8] })) {
      glbPart(ctx, 't_oil_cap', g, { ink: true, name: 'engine_cap', pos: [0, 0.006, 0], scale: [0.8, 1, 0.8] });
    }
    return { group: g, len: 0.162 };
  };
  const bottles = {
    bottle_gear: bottle('gear'),
    bottle_engine: bottle('engine'),
  };

  const sparkMat = k.track(
    new THREE.SpriteMaterial({
      map: k.glowTex(),
      color: 0xfff0b0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const sparks: THREE.Sprite[] = [];
  const sparkSpots: [number, number, number][] = [
    [0.012, 0.075, -0.07],
    [0.012, -0.06, 0.06],
    [0.012, 0.02, 0.085],
    [0.012, -0.08, -0.05],
  ];
  for (const [o, y, z] of sparkSpots) {
    const s = new THREE.Sprite(sparkMat);
    s.visible = false;
    s.raycast = () => {};
    s.userData.rig = [o, y, z];
    scene.add(s);
    ctx.disposer.add(() => s.removeFromParent());
    sparks.push(s);
  }

  const dock: FdProps['dock'] = (part, tilt) => {
    const b = bottles[part];
    b.group.position.copy(anchors.neck);
    b.group.rotation.set(0, 0, anchors.side * tilt);
  };

  const transients = (): THREE.Object3D[] => [
    lampG,
    strip,
    bottles.bottle_gear.group,
    bottles.bottle_engine.group,
    ...sparks,
  ];

  const warmCulled = new Map<THREE.Object3D, boolean>();
  const props: FdProps = {
    anchors,
    refresh() {
      refresh();
      placeRig();
    },
    plate,
    lamp,
    bottles,
    dock,
    bubbles(time, on) {
      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i] as THREE.Mesh;
        b.visible = on;
        if (!on) continue;
        const ph = (time * 0.9 + i * 0.37) % 1;
        const top = Math.max(0.01, levelV * WIN.y);
        b.position.set(
          -0.0075,
          -WIN.y / 2 + ph * top,
          Math.sin(time * 3 + i * 1.7) * WIN.z * 0.28,
        );
        b.scale.setScalar(0.6 + 0.6 * (1 - ph));
      }
    },
    sparkle(u) {
      if (u <= 0 || u >= 1) {
        for (const s of sparks) s.visible = false;
        sparkMat.opacity = 0;
        return;
      }
      sparkMat.opacity = Math.sin(u * Math.PI);
      sparks.forEach((s, i) => {
        s.visible = true;
        const r = s.userData.rig as [number, number, number];
        anchors.at(r[0] + 0.01, r[1], r[2], s.position);
        const sc =
          0.03 + 0.05 * Math.sin(Math.min(1, u * 1.3 + i * 0.06) * Math.PI);
        s.scale.setScalar(sc);
      });
    },
    partGroup(p) {
      return p === 'lamp' ? lampG : bottles[p].group;
    },
    setTime() {},
    hideAll() {
      lampG.visible = false;
      beam.visible = false;
      strip.visible = false;
      bottles.bottle_gear.group.visible = false;
      bottles.bottle_engine.group.visible = false;
      props.sparkle(0);
      for (const b of bubbles) b.visible = false;
      plate.port.show(false);
      plate.windowGlow.show(false);
    },
    warm(on) {
      if (on) {
        for (const o of transients()) {
          warmCulled.set(o, o.frustumCulled);
          o.frustumCulled = false;
          o.visible = true;
          o.scale.setScalar(0.001);
          o.position.copy(anchors.face);
        }
        beam.visible = true;
        for (const b of bubbles) b.visible = true;
        sparkMat.opacity = 0.01;
      } else {
        for (const [o, c] of warmCulled) {
          o.frustumCulled = c;
          o.scale.setScalar(1);
        }
        warmCulled.clear();
        props.hideAll();
      }
    },
    plateVisual: () => ({ open: openU, level: levelV }),
  };
  return props;
}
