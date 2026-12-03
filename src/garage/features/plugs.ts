/*
 * Spark plugs: two independent cylinders, three committed steps each. Per
 * cylinder: pull the lead (the boot pops off with a small rubber sound), fit
 * the plug socket, turn the worn plug out (ratchet ticks, gloved hand), watch
 * it lift out with a sooty tip, take the matching new plug (a look alike with
 * the wrong thread length is turned away neutrally), turn it in, push the lead
 * back on (snap). Every gesture has a button path and an assisted path that
 * play the same animation. State is committed through ctx.dispatch only when
 * a step is really finished; the look of each cylinder is derived from its
 * committed steps, so a reload in the middle of the task is correct. No gaps,
 * no torque values: the plugs are symbolic.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import { lockReason } from '../state/index.ts';
import type { RunState } from '../state/types.ts';
import {
  approach,
  clamp,
  inRect,
  nearestSnap,
  snapRadiusPx,
} from './oil-math.ts';
import {
  PLUG_GESTURES,
  PLUG_TASK,
  SIDES,
  SPECS,
  classifyPlugPart,
  gestureFor,
  nextKind,
  pickActive,
  plugTray,
  plugVisual,
  sideCount,
  sideDone,
  sideStepRow,
  stepId,
} from './plugs-model.ts';
import type { PlugGesture, PlugKind, PlugPart, Side } from './plugs-model.ts';
import {
  PLUG,
  bootGhostGeometry,
  buildBoot,
  buildPlug,
  buildSocket,
} from './plugs-props.ts';
import { createLiveTube, createPropKit } from './svc-kit.ts';
import { createSvcUi } from './svc-ui.ts';
import type { SvcUi } from './svc-ui.ts';
import { PLUG_ICONS } from './svc-icons.ts';
import { createSession } from './task-kit/session.ts';
import { feedback } from '../feedback/hub.ts';
import { advance, mainButtonPlan } from './task-kit/steps.ts';
import { createView } from './task-kit/view.ts';
import { createHints } from './task-kit/hints.ts';
import { createTurner, turnCfg } from './task-kit/turn.ts';
import { autoTurnSeconds } from './task-kit/motion.ts';
import type { TurnDef } from './task-kit/turn.ts';
import { createFlights, createTray } from './task-kit/tray.ts';
import { createHeldFollow } from './held-follow.ts';
import type { Drag } from './task-kit/tray.ts';
import { swapCoded } from './task-glb.ts';

/** View zoom while working on a plug. */
const ZOOM = 1.4;
/** A whole turn of the plug: one and a half rounds with ticks. */
const TURN_TOTAL = 1.5 * Math.PI * 2;
/** How far the boot must be drawn from the plug before it lets go (metres). */
const POP_DIST = 0.05;
const AXIS_Y = new THREE.Vector3(0, 1, 0);

const TURNS: Partial<Record<PlugGesture, TurnDef>> = {
  unscrew: { cfg: turnCfg(-1, TURN_TOTAL), ticks: 12, hand: true, visualRad: TURN_TOTAL },
  screw_in: { cfg: turnCfg(1, TURN_TOTAL), ticks: 12, hand: true, visualRad: TURN_TOTAL },
};

interface PlugProp {
  root: THREE.Group;
  /** Turns about the plug axis. */
  spin: THREE.Group;
  /** Hidden while the plug sits under its boot. */
  inner: THREE.Group;
}

interface SideProps {
  oldPlug: PlugProp;
  newPlug: PlugProp;
  boot: THREE.Group;
  bootMesh: THREE.Mesh;
  bootGhost: THREE.Group;
  hole: THREE.Mesh;
  lead: ReturnType<typeof createLiveTube>;
  leadMesh: THREE.Mesh;
  coil: THREE.Mesh;
  pick: THREE.Mesh;
}

interface SideAnchor {
  seat: THREE.Vector3;
  out: THREE.Vector3;
  quat: THREE.Quaternion;
  anchor: THREE.Vector3;
  hangPos: THREE.Vector3;
  hangQuat: THREE.Quaternion;
  cam: THREE.Object3D;
}

export const plugsFeature: Feature = (ctx) => {
  const { t, store, config, gsap, audio, bike, camera, picker, scene } = ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  const focusEl = rootEl?.querySelector<HTMLElement>('.cth-focus') ?? null;
  const socketNodes = {
    left: bike.find('socket_plug_l'),
    right: bike.find('socket_plug_r'),
  };
  const bikePlugs = [bike.find('plug_l'), bike.find('plug_r')];
  if (
    !rootEl ||
    !canvas ||
    !focusEl ||
    !socketNodes.left ||
    !socketNodes.right ||
    !bikePlugs[0] ||
    !bikePlugs[1] ||
    !bike.find('cam_plugs')
  )
    return;
  const reduced = () => ctx.reducedMotion();

  // The bike's own plugs are swapped for the props below once the task is touched (see applyLook).
  const wasVisible = bikePlugs.map((n) => n?.visible ?? true);
  /*
   * Chrome plug covers (remodel files). A cover comes off while its side is worked on: its bolts unthread,
   * it slides off along its removal axis, then goes to the tray; refitting plays the same motion backwards.
   * `u` runs 0 (fitted) to 1 (in the tray). Reduced motion snaps (session.run).
   */
  interface CoverRig {
    node: THREE.Object3D;
    pos: THREE.Vector3;
    quat: THREE.Quaternion;
    scale: THREE.Vector3;
    was: boolean;
    /** Rest position and removal direction, world. */
    world: THREE.Vector3;
    dir: THREE.Vector3;
    tray: THREE.Vector3;
    bolts: { node: THREE.Object3D; pos: THREE.Vector3; quat: THREE.Quaternion; dir: THREE.Vector3 }[];
    u: number;
    want: number;
    line: ReturnType<typeof gsap.timeline> | null;
  }
  const removalOf = (n: THREE.Object3D, fb: THREE.Vector3) => {
    const r = n.userData.removal as number[] | undefined;
    if (!r || r.length !== 3) return fb.clone();
    bike.root.updateWorldMatrix(true, false);
    return new THREE.Vector3(r[0], r[1], r[2]).transformDirection(bike.root.matrixWorld);
  };
  const rigOf = (s: Side): CoverRig | null => {
    const node = bike.find(`plug_cover_${s[0]}`);
    if (!node?.parent) return null;
    node.updateWorldMatrix(true, false);
    const out = new THREE.Vector3(s === 'left' ? -1 : 1, 0, 0);
    const dir = removalOf(node, out);
    const inv = node.getWorldQuaternion(new THREE.Quaternion()).invert();
    const bolts = [0, 1, 2, 3]
      .map((i) => bike.find(`plug_cover_${s[0]}_bolt_${i}`))
      .filter((b): b is THREE.Object3D => !!b && b.parent === node)
      .map((b) => ({
        node: b,
        pos: b.position.clone(),
        quat: b.quaternion.clone(),
        dir: removalOf(b, dir).applyQuaternion(inv).normalize(),
      }));
    return {
      node,
      pos: node.position.clone(),
      quat: node.quaternion.clone(),
      scale: node.scale.clone(),
      was: node.visible,
      world: node.getWorldPosition(new THREE.Vector3()),
      dir,
      tray: new THREE.Vector3(),
      bolts,
      u: 0,
      want: 0,
      line: null,
    };
  };
  const rigs: Record<Side, CoverRig | null> = { left: rigOf('left'), right: rigOf('right') };
  const smooth = (k: number) => k * k * (3 - 2 * k);
  const COVER_OFF = 0.06;
  // Cover bolts: one visible turn at the shared played-turn speed (task-kit/motion.ts, about 200 deg/s
  // average; the smoothstep peaks at 1.5 times that). Was three turns in 0.61 s (about 5 rev/s).
  const BOLT_TURN = Math.PI * 2;
  const BOLT_END = 0.6;
  const COVER_S = autoTurnSeconds(0, BOLT_TURN) / BOLT_END;
  const coverW = new THREE.Vector3();
  const coverQ = new THREE.Quaternion();
  const poseCover = (r: CoverRig) => {
    const u = r.u;
    // 0 .. BOLT_END: the bolts unthread (one turn, anticlockwise seen from the head) and back out 14 mm.
    const a = smooth(Math.min(1, u / BOLT_END));
    for (const b of r.bolts) {
      b.node.position.copy(b.pos).addScaledVector(b.dir, 0.014 * a);
      b.node.quaternion.copy(coverQ.setFromAxisAngle(b.dir, a * BOLT_TURN)).multiply(b.quat);
    }
    // BOLT_END .. 0.85: the cover slides off along its axis; 0.85 .. 1: it goes to the tray, shrinking.
    const k = smooth(Math.min(1, Math.max(0, (u - BOLT_END) / (0.85 - BOLT_END))));
    const f = smooth(Math.min(1, Math.max(0, (u - 0.85) / 0.15)));
    coverW.copy(r.world).addScaledVector(r.dir, COVER_OFF * k);
    if (f > 0) coverW.lerp(r.tray, f);
    const parent = r.node.parent;
    if (u <= 0) r.node.position.copy(r.pos);
    else if (parent) {
      parent.updateWorldMatrix(true, false);
      r.node.position.copy(parent.worldToLocal(coverW));
    }
    r.node.quaternion.copy(r.quat);
    r.node.scale.copy(r.scale).multiplyScalar(1 - 0.7 * f);
    r.node.visible = r.was && u < 1;
  };
  ctx.disposer.add(() => {
    bikePlugs.forEach((n, i) => {
      if (n) n.visible = wasVisible[i] ?? true;
    });
    for (const s of SIDES) {
      const r = rigs[s];
      if (!r) continue;
      r.line?.kill();
      r.u = 0;
      poseCover(r);
    }
  });

  /* ---------- anchors (world, metres) ---------- */
  const rootCenter = new THREE.Vector3();
  new THREE.Box3().setFromObject(bike.root).getCenter(rootCenter);
  const anchors = {} as Record<Side, SideAnchor>;
  for (const side of SIDES) {
    const node = socketNodes[side] as THREE.Object3D;
    node.updateWorldMatrix(true, false);
    const seat = node.getWorldPosition(new THREE.Vector3());
    const out = new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0);
    const quat = new THREE.Quaternion().setFromUnitVectors(AXIS_Y, out);
    const zs = side === 'left' ? -1 : 1;
    // The coil sits under the tank edge, outside the tank's box (out 0.06 / up 0.2 was inside it on R3).
    const anchor = seat
      .clone()
      .addScaledVector(out, 0.1)
      .add(new THREE.Vector3(0, 0.17, 0.02 * zs));
    const hangPos = seat
      .clone()
      .addScaledVector(out, 0.075)
      .add(new THREE.Vector3(0, -0.028, 0.02 * zs));
    const hangQuat = new THREE.Quaternion().setFromUnitVectors(
      AXIS_Y,
      out
        .clone()
        .multiplyScalar(0.35)
        .add(new THREE.Vector3(0, 1, 0))
        .normalize(),
    );
    anchors[side] = {
      seat,
      out,
      quat,
      anchor,
      hangPos,
      hangQuat,
      cam: new THREE.Object3D(),
    };
  }

  /* ---------- props ---------- */
  const pk = createPropKit(ctx, 'plug_props');
  const { mk } = pk;
  const makePlug = (o: {
    thread: number;
    soot: boolean;
    name: string;
  }): PlugProp => {
    const root = new THREE.Group();
    root.name = o.name;
    root.visible = false;
    pk.root.add(root);
    const spin = new THREE.Group();
    root.add(spin);
    const built = buildPlug(mk, spin, o);
    // GLB plug (seat at the origin, thread down, terminal up); the look-alike has the longer reach.
    swapCoded(ctx, o.soot ? 't_plug_worn' : 't_plug_new', spin, {
      ink: true,
      name: o.soot ? 'plug_worn_body' : 'plug_new_body',
      scale: [1, o.thread > PLUG.thread ? 1.1 : 1, 1],
    });
    return { root, spin, inner: built.inner };
  };
  const leadMat = pk.std(0x1b1a19, 0.6, 0);
  const sides = {} as Record<Side, SideProps>;
  for (const side of SIDES) {
    const A = anchors[side];
    const oldPlug = makePlug({
      thread: PLUG.thread,
      soot: true,
      name: `plug_old_${side}`,
    });
    const newPlug = makePlug({
      thread: PLUG.thread,
      soot: false,
      name: `plug_new_${side}`,
    });
    const boot = new THREE.Group();
    boot.name = `plug_boot_${side}`;
    pk.root.add(boot);
    let bootMesh = buildBoot(mk, boot);
    const bootGlb = swapCoded(ctx, 't_plug_boot', boot, { ink: true, name: 'plug_boot' });
    if (bootGlb) bootMesh = bootGlb.meshes[0];
    const bootGhost = pk.ghostOf(bootGhostGeometry());
    bootGhost.position.copy(A.seat);
    bootGhost.quaternion.copy(A.quat);
    pk.root.add(bootGhost);
    const hole = new THREE.Mesh(
      pk.geo(new THREE.CylinderGeometry(0.0088, 0.0088, 0.002, 16)),
      pk.std(0x0b0806, 1),
    );
    hole.name = `plug_hole_${side}`;
    hole.position.copy(A.seat).addScaledVector(A.out, 0.0008);
    hole.quaternion.copy(A.quat);
    hole.raycast = () => {};
    pk.root.add(hole);
    const lead = createLiveTube(0.0036);
    const leadMesh = new THREE.Mesh(pk.geo(lead.geometry), leadMat);
    leadMesh.frustumCulled = false;
    leadMesh.raycast = () => {};
    leadMesh.name = `plug_lead_${side}`;
    pk.root.add(leadMesh);
    const coil = new THREE.Mesh(
      pk.geo(new THREE.CylinderGeometry(0.008, 0.009, 0.02, 12)),
      pk.std(0x242220, 0.5, 0.2),
    );
    coil.position.copy(A.anchor);
    coil.raycast = () => {};
    coil.name = `plug_coil_${side}`;
    pk.root.add(coil);
    const pick = new THREE.Mesh(
      ctx.disposer.track(new THREE.BoxGeometry(0.17, 0.17, 0.12)),
      ctx.disposer.track(new THREE.MeshBasicMaterial({ visible: false })),
    );
    pick.name = `plug_pick_${side}`;
    pick.position
      .copy(A.seat)
      .addScaledVector(A.out, 0.06)
      .add(new THREE.Vector3(0, 0.03, 0));
    scene.add(pick);
    ctx.disposer.add(() => pick.removeFromParent());
    sides[side] = {
      oldPlug,
      newPlug,
      boot,
      bootMesh,
      bootGhost,
      hole,
      lead,
      leadMesh,
      coil,
      pick,
    };
  }
  const plugLong = makePlug({
    thread: PLUG.threadLong,
    soot: false,
    name: 'plug_long',
  });
  const makeTool = (wide: boolean, name: string): PlugProp => {
    const root = new THREE.Group();
    root.name = name;
    root.visible = false;
    pk.root.add(root);
    const spin = new THREE.Group();
    root.add(spin);
    const g = buildSocket(mk, spin, wide, `${name}_socket`);
    g.visible = true;
    swapCoded(ctx, wide ? 't_plug_socket_wide' : 't_plug_socket', g, { ink: true, name: `${name}_body` });
    return { root, spin, inner: new THREE.Group() };
  };
  const tool = makeTool(false, 'plug_socket');
  const toolWide = makeTool(true, 'plug_socket_wide');
  const plugHold = new THREE.Vector3();
  void plugHold;

  // Highlight hulls on the boots while the task waits for the player.
  const hulls = SIDES.map((s) => ctx.kit.addHighlight(sides[s].bootMesh));
  const firstMesh = (o: THREE.Object3D): THREE.Mesh | null => {
    let found: THREE.Mesh | null = null;
    o.traverse((c) => {
      if (!found && (c as THREE.Mesh).isMesh) found = c as THREE.Mesh;
    });
    return found;
  };
  // Before the player touches the task the bike shows its own plugs (no extra draw calls); the props take over
  // when the focus view opens or any step is committed.
  const origHulls = bikePlugs.map((n) => {
    const m = n ? firstMesh(n) : null;
    return m ? ctx.kit.addHighlight(m) : null;
  });
  let aimed = false;
  let beacon = false;
  const ownLook = () => live || steps().length > 0;
  const applyLook = () => {
    const own = ownLook();
    pk.root.visible = own;
    bikePlugs.forEach((n, i) => {
      if (n) n.visible = !own && (wasVisible[i] ?? true);
    });
    const st = steps();
    for (const s of SIDES) {
      const r = rigs[s];
      if (!r) continue;
      // Off while this side is the one being worked on, or half done; back on once it is done.
      const want =
        !sideDone(s, st) && ((live && side === s) || sideCount(s, st) > 0) ? 1 : 0;
      if (want === r.want) continue;
      r.want = want;
      moveCover(r, want);
    }
  };
  const moveCover = (r: CoverRig, want: number) => {
    if (r.line) {
      r.line.kill();
      r.line = null;
      session.release();
    }
    // Outside the focus view there is nobody to watch: the cover is simply where it belongs.
    if (!live) {
      r.u = want;
      poseCover(r);
      return;
    }
    r.tray.copy(trayPoint(r.world.clone().addScaledVector(r.dir, COVER_OFF)));
    if (want === 1) audio.play('tick');
    const line = session.tl('finish');
    session.hold();
    line.to(r, {
      u: want,
      duration: 0.25 + COVER_S * Math.abs(want - r.u),
      ease: 'none',
      onUpdate: () => poseCover(r),
    });
    line.eventCallback('onComplete', () => {
      if (r.line !== line) return;
      r.line = null;
      poseCover(r);
      session.release();
      if (want === 0) audio.play('tick');
    });
    r.line = line;
    session.run(line);
  };
  const paintHull = () => {
    const on = aimed || beacon;
    const own = ownLook();
    for (const h of hulls) h.visible = on && own;
    for (const h of origHulls) if (h) h.visible = on && !own;
  };

  /* ---------- state helpers ---------- */
  const steps = (): string[] =>
    (store.getState().steps[PLUG_TASK] as string[] | undefined) ?? [];
  const unlockReason = (): string | null =>
    lockReason(store.getState(), config, PLUG_TASK);
  const refreshBeacon = () => {
    applyLook();
    beacon =
      !live &&
      unlockReason() === null &&
      SIDES.some((s) => !sideDone(s, steps()));
    paintHull();
  };

  /* ---------- session state ---------- */
  let live = false;
  let ui: SvcUi | null = null;
  let side: Side = 'left';
  let substep = 0;
  let chain = false;
  let misses = 0;
  let matchShown = false;
  let toastAt = -99;
  let now = 0;
  let equipped = false;
  let handDeg = 0;
  let handWanted = false;
  let needsSync = false;
  let lastDone = '';
  /** Boot position per side: 0 on the plug, 1 hanging. Only the settled values; drags set the pose directly. */
  const bootU: Record<Side, number> = { left: 0, right: 0 };

  const session = createSession(gsap, reduced);
  const cam = createView(ctx, canvas, focusEl, ZOOM);
  const tl = () => session.tl();
  const run = (line: ReturnType<typeof gsap.timeline>) => session.run(line);
  const flights = createFlights(session, cam, () => ui);
  const toClient = (w: THREE.Vector3) => cam.toClient(w);
  const rectOf = () => cam.rect();
  const snapPx = (k = 1) => snapRadiusPx(rectOf().width, rectOf().height) * k;
  const grabRadius = () =>
    Math.max(64, 0.13 * Math.min(rectOf().width, rectOf().height));
  const trayPoint = flights.trayPoint;
  const A = () => anchors[side];
  const P = () => sides[side];

  /* ---------- poses ---------- */
  const tmpV = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const spinQ = new THREE.Quaternion();
  /** A plug sitting `out01` of its thread out of the head, turned by `spin`. */
  const setPlug = (
    p: PlugProp,
    s: Side,
    out01: number,
    spin: number,
    thread: number = PLUG.thread,
  ) => {
    const a = anchors[s];
    p.root.position.copy(a.seat).addScaledVector(a.out, out01 * thread);
    p.root.quaternion.copy(a.quat);
    p.root.scale.setScalar(1);
    p.spin.rotation.set(0, spin, 0);
    p.inner.visible = out01 > 0.001 || bootAway(s);
  };
  /** The boot is off the seat: the plug under it shows in full. */
  const bootAway = (s: Side): boolean =>
    sides[s].boot.position.distanceToSquared(anchors[s].seat) > 1e-6;
  const refreshInner = (s: Side) => {
    const sp = sides[s];
    const a = anchors[s];
    const away = bootAway(s);
    for (const pl of [sp.oldPlug, sp.newPlug])
      pl.inner.visible =
        away || pl.root.position.distanceToSquared(a.seat) > 1e-6;
  };
  const seatTool = (tp: PlugProp, s: Side, out01: number, spin: number) =>
    setPlug(tp, s, out01, spin);

  /** Lead from the boot end to the coil. */
  const bootEnd = new THREE.Vector3();
  const bootAxis = new THREE.Vector3();
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  const updateLead = (s: Side) => {
    const sp = sides[s];
    const a = anchors[s];
    sp.boot.updateMatrix();
    bootEnd
      .set(0, PLUG.bootTo, 0)
      .applyQuaternion(sp.boot.quaternion)
      .multiplyScalar(sp.boot.scale.x)
      .add(sp.boot.position);
    bootAxis.copy(AXIS_Y).applyQuaternion(sp.boot.quaternion);
    c1.copy(bootEnd).addScaledVector(bootAxis, 0.05);
    c2.copy(a.anchor)
      .addScaledVector(a.out, 0.03)
      .add(tmpV.set(0, -0.07, 0));
    sp.lead.set(bootEnd, c1, c2, a.anchor);
    refreshInner(s);
  };
  /** The boot between the plug (u 0) and its hanging pose (u 1). */
  const setBoot = (s: Side, u: number) => {
    const a = anchors[s];
    const sp = sides[s];
    sp.boot.position.lerpVectors(a.seat, a.hangPos, u);
    sp.boot.quaternion.slerpQuaternions(a.quat, a.hangQuat, u);
    sp.boot.scale.setScalar(1);
    updateLead(s);
  };
  const setBootWorld = (
    s: Side,
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
  ) => {
    const sp = sides[s];
    sp.boot.position.copy(pos);
    sp.boot.quaternion.copy(quat);
    updateLead(s);
  };

  /* ---------- derived visuals ---------- */
  const animating = () =>
    session.busy > 0 || turner.active() || tray.drag() !== null;

  const syncSide = (s: Side) => {
    const st = steps();
    const v = plugVisual(s, st);
    const sp = sides[s];
    bootU[s] = v.bootOn ? 0 : 1;
    setBoot(s, bootU[s]);
    // A finished side with its cover back on: the cover hides the seat, and the prop plug and boot
    // (longer than the model's) would poke about 11 mm through it.
    const r = rigs[s];
    const under = !!r && r.want === 0 && r.u === 0 && sideDone(s, st);
    sp.oldPlug.root.visible = v.oldIn && !under;
    setPlug(sp.oldPlug, s, 0, 0);
    sp.newPlug.root.visible = v.newIn && !under;
    setPlug(sp.newPlug, s, 0, 0);
    sp.boot.visible = !under;
    sp.leadMesh.visible = !under;
    sp.coil.visible = !under;
    sp.hole.visible = !v.oldIn && !v.newIn && !under;
    sp.bootGhost.visible = false;
  };
  const syncBase = () => {
    applyLook();
    if (animating()) {
      needsSync = true;
      return;
    }
    needsSync = false;
    for (const s of SIDES) syncSide(s);
    tool.root.visible = false;
    toolWide.root.visible = false;
    plugLong.root.visible = false;
    turner.reset();
    equipped = false;
    showHand(false);
  };

  /* ---------- gesture table ---------- */
  const kind = (): PlugKind | null => nextKind(side, steps());
  const currentGesture = (): PlugGesture | null =>
    gestureFor(side, steps(), substep);
  const hints = createHints(config.hintSeconds, {
    glow: () => pulseHint(6),
    words: () => {
      const g = currentGesture();
      if (g) ctx.ui.caption(t(`plugs.how.${g}`), 6000);
      pulseHint(6);
    },
    offer: () => ctx.ui.toast(t('plugs.idleAssist')),
    expire: () => {
      ui?.markers[0]?.hint(false);
      refresh();
    },
  });

  const targetFor = (
    g: PlugGesture | null,
  ): { world: THREE.Vector3; turn: boolean; dir: 1 | -1 } | null => {
    if (!g) return null;
    const a = A();
    const def = TURNS[g];
    const dir = def?.cfg.dir ?? 1;
    switch (g) {
      case 'pull_lead':
        return {
          world: a.seat.clone().addScaledVector(a.out, 0.045),
          turn: false,
          dir,
        };
      case 'connect_lead':
        return {
          world: P()
            .boot.position.clone()
            .addScaledVector(
              AXIS_Y.clone().applyQuaternion(P().boot.quaternion),
              0.04,
            ),
          turn: false,
          dir,
        };
      case 'equip':
      case 'place_new':
      case 'unscrew':
      case 'screw_in':
        return {
          world: a.seat.clone().addScaledVector(a.out, 0.03),
          turn: !!def,
          dir,
        };
    }
  };
  /** Where a part would go: used to judge a drop of a part that is not the one needed right now. */
  const seatTarget = () => A().seat.clone().addScaledVector(A().out, 0.03);

  /* ---------- panel and tray ---------- */
  const gestureText = (g: PlugGesture | null, k: PlugKind | null): string => {
    if (!k) return t('plugs.allDone');
    const idx = ['removed', 'replaced', 'lead_connected'].indexOf(k);
    const head = `${t(`plugs.cylinder.${side}`)}. ${t('plugs.stepCount', { n: idx + 1, total: 3 })}: ${t(`steps.${PLUG_TASK}.${stepId(side, k)}`)}`;
    const how = g ? t(`plugs.how.${g}`) : '';
    const assist = ctx.settings().assisted ? ` ${t('plugs.assisted')}` : '';
    return `${head} ${how}${assist}`.trim();
  };

  const askHint = () => {
    const g = currentGesture();
    if (!g) return;
    const level = Math.min(2, store.getState().hintLevel[PLUG_TASK] ?? 0);
    const how = t(`plugs.how.${g}`);
    const msg = level > 0 ? `${how} ${t('plugs.idleAssist')}` : how;
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    store.dispatch({
      type: 'HINT_SHOWN',
      objective: PLUG_TASK,
      level: Math.min(3, level + 1),
    });
    pulseHint(5);
  };

  const mainButton = () => {
    const k = kind();
    const plan = mainButtonPlan(
      SPECS[side],
      steps(),
      substep,
      ctx.settings().assisted,
    );
    if (plan.none || !plan.step || !k) return [];
    const label =
      plan.perGesture && plan.gesture
        ? t(`plugs.gestureDo.${plan.gesture}`)
        : t(`plugs.stepDo.${k}`);
    const out = [
      {
        id: 'do',
        label,
        primary: true,
        soft: session.busy > 0,
        onSelect: doNext,
      },
    ];
    if (ctx.settings().hints)
      out.push({
        id: 'hint',
        label: t('ui.hint'),
        primary: false,
        soft: false,
        onSelect: askHint,
      });
    return out;
  };

  const requiredPart = (g: PlugGesture | null): PlugPart | null =>
    g === 'equip' ? 'socket_plug' : g === 'place_new' ? 'plug_new' : null;

  const rows = () =>
    SIDES.map((s) => ({
      label: t(`plugs.cylinder.${s}`),
      steps: sideStepRow(s, steps()),
    }));
  const cylinders = () =>
    SIDES.map((s) => ({
      side: s,
      label: t(`plugs.cylinder.${s}`),
      count: sideCount(s, steps()),
      total: 3,
      active: s === side,
      done: sideDone(s, steps()),
    }));

  const refresh = () => {
    if (!live || !ui) return;
    const st = steps();
    const k = nextKind(side, st);
    const g = currentGesture();
    ctx.panel.update({
      title: t('plugs.title'),
      instruction: gestureText(g, k),
      // The small card: which cylinder and what to do, without the how-to.
      summary: k ? `${t(`plugs.cylinder.${side}`)}: ${t(`steps.${PLUG_TASK}.${stepId(side, k)}`)}` : undefined,
      steps: mainButton(),
    });
    ui.render({
      parts: plugTray(side, st),
      next: requiredPart(g),
      hint: hints.active(),
      held: tray.held(),
      rows: rows(),
      stepNo: k ? ['removed', 'replaced', 'lead_connected'].indexOf(k) + 1 : 3,
      stepTotal: 3,
    });
    ui.renderCylinders(cylinders());
    ui.compare.show(
      matchShown && k === 'replaced',
      matchShown && k === 'replaced'
        ? {
            oldIcon: PLUG_ICONS.plug_old.icon,
            newIcon: PLUG_ICONS.plug_new.icon,
            oldLabel: t('plugs.part.plug_old'),
            newLabel: t('plugs.part.plug_new'),
            text: t('plugs.match'),
          }
        : undefined,
    );
    armMarker();
    rootEl.dataset.plugSide = side;
    rootEl.dataset.plugKind = k ?? 'done';
    rootEl.dataset.plugGesture = g ?? '';
    rootEl.dataset.plugPos = `${side}:${k ?? 'done'}:${substep}`;
  };

  let target: ReturnType<typeof targetFor> = null;
  const armMarker = () => {
    const g = currentGesture();
    target = targetFor(g);
    const m = ui?.markers[0];
    const sp = P();
    sp.bootGhost.visible = false;
    // The socket and ratchet only stay on the plug for the two turns.
    if (g === 'screw_in') {
      // The same socket goes on again: no second choice to make.
      equipped = true;
      sp.newPlug.root.visible = true;
      showHand(true);
    } else if (g === 'unscrew') {
      showHand(equipped);
    } else if (!turner.active() && !tray.drag()) {
      equipped = false;
      showHand(false);
    }
    if (!live || !target || !g) {
      m?.hide();
      return;
    }
    m?.show(target.turn, target.dir);
    m?.progress(turner.prog[g] ?? 0);
    if (g === 'connect_lead') {
      sp.bootGhost.position.copy(A().seat);
      sp.bootGhost.quaternion.copy(A().quat);
      sp.bootGhost.visible = true;
    }
    if (ui && m) {
      camera.updateMatrixWorld(true);
      const fr = cam.rectOf(ui.fx);
      const p = toClient(target.world);
      m.move(p.x - fr.left, p.y - fr.top);
    }
  };

  /* ---------- sound and pops ---------- */
  const pop = (text: string, w: THREE.Vector3) => {
    const p = toClient(w);
    ui?.pop(text, p.x - 150, p.y - 70);
  };
  const rubberPop = () => {
    audio.playFx('pop', { pitch: 0.55, gain: 1 });
    audio.playFx('slide', { gain: 0.5, pitch: 1.8 });
  };
  const snapClick = () => {
    audio.playFx('cap', { gain: 1, pitch: 1.15 });
    audio.playFx('pop', { pitch: 0.8, gain: 0.5 });
  };

  /* ---------- commit ---------- */
  const commit = (step: string) => {
    const r = ctx.dispatch({ type: 'COMMIT_STEP', task: PLUG_TASK, step });
    substep = 0;
    chain = false;
    hints.touch();
    if (!r.ok) {
      syncBase();
      refresh();
      return false;
    }
    audio.play('confirm');
    lastDone = t(`plugs.done.${step}`);
    ctx.ui.announce(lastDone);
    return true;
  };

  const afterGesture = (g: PlugGesture) => {
    const move = advance(SPECS[side], steps(), substep, g);
    if (move.kind === 'stale') return;
    hints.touch();
    if (move.kind === 'next') {
      substep = move.substep;
      refresh();
      if (chain) queueAuto();
      return;
    }
    // Busy first: the state change below must not repaint the bike before the ending plays.
    session.hold();
    if (!commit(move.step)) {
      session.release();
      return;
    }
    session.release();
    if (session.busy === 0) settle();
  };

  const settle = () => {
    if (!live) return;
    if (needsSync || !animating()) syncBase();
    // This cylinder is finished: the view goes to the other one.
    const next = pickActive(side, steps());
    if (next !== null && next !== side) {
      moveToSide(next, true);
    }
    refresh();
  };

  /* ---------- camera ---------- */
  const placeCams = () => {
    for (const s of SIDES) {
      const a = anchors[s];
      const zs = s === 'left' ? -1 : 1;
      const look = a.seat
        .clone()
        .addScaledVector(a.out, 0.035)
        .add(new THREE.Vector3(0, 0.012, 0));
      const off = a.out
        .clone()
        .multiplyScalar(0.23)
        .add(new THREE.Vector3(0, 0.085, 0.125 * zs));
      // Both sides use this offset. The R3 file's `cam_plugs_r` direction looks down the plug axis
      // through a lead in `engine_sockets` (about 10 cm out): the seat was hidden (reach test).
      const c = cam.anchor(`cam_plug_${s}`, look, off, look);
      a.cam.position.copy(c.position);
      a.cam.quaternion.copy(c.quaternion);
      a.cam.updateMatrixWorld(true);
    }
  };
  const moveToSide = (s: Side, announce = false) => {
    side = s;
    substep = 0;
    chain = false;
    matchShown = false;
    misses = 0;
    equipped = false;
    // The covers follow the side being worked on (settle() synced the look before the side changed).
    applyLook();
    ctx.focus.moveCamera(anchors[s].cam);
    // One message: what happened, and where the view goes next.
    if (announce) ctx.ui.announce(`${lastDone} ${t(`plugs.side.${s}`)}`.trim());
  };
  const switchSide = (s: Side) => {
    if (!live || s === side || animating() || sideDone(s, steps())) return;
    lastDone = '';
    turner.reset();
    showHand(false);
    moveToSide(s, true);
    syncBase();
    refresh();
  };

  /* ---------- rejections ---------- */
  const neutralReject = (msg: string, pulse = true) => {
    feedback().wrong();
    audio.play('tick');
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    chain = false;
    if (pulse) pulseHint(2.6);
    else refresh();
  };
  const pulseHint = (sec: number) => {
    hints.pulse(sec);
    ui?.markers[0]?.hint(true);
    refresh();
  };
  const nudge = (msg: string) => {
    ui?.markers[0]?.nudge();
    if (now - toastAt > 3) {
      toastAt = now;
      ctx.ui.toast(msg);
    }
  };
  const rejectPart = (part: PlugPart) => {
    const v = classifyPlugPart(part, side, steps());
    if (v.kind === 'worn') {
      neutralReject(t('plugs.worn'));
      return;
    }
    if (v.kind === 'wrong_part') {
      misses++;
      // First miss: show the thread to match. Second: point at the right part.
      matchShown = true;
      neutralReject(t('reject.wrong_order'), misses >= 2);
      if (misses >= 2) pulseHint(4);
      return;
    }
    neutralReject(t('plugs.later'));
  };

  /* ---------- hand and tool ---------- */
  const showHand = (on: boolean) => {
    handWanted = on;
    ui?.hand.show(on);
    const g = currentGesture();
    const show = on && (g === 'unscrew' || g === 'screw_in');
    if (!show) {
      if (!tray.drag() && session.busy === 0) tool.root.visible = false;
    } else {
      tool.root.visible = true;
      applyTurn(
        g as PlugGesture,
        turner.prog[g as PlugGesture] ?? (g === 'screw_in' ? 0 : 0),
      );
    }
  };

  /* ---------- turn gestures ---------- */
  const applyTurn = (g: PlugGesture, p: number) => {
    const sp = P();
    if (g === 'unscrew') {
      setPlug(sp.oldPlug, side, p, p * TURN_TOTAL);
      seatTool(tool, side, p, p * TURN_TOTAL);
    } else if (g === 'screw_in') {
      setPlug(sp.newPlug, side, 1 - p, (1 - p) * TURN_TOTAL);
      seatTool(tool, side, 1 - p, (1 - p) * TURN_TOTAL);
    }
  };

  const turner = createTurner<PlugGesture>({
    defs: TURNS,
    session,
    current: currentGesture,
    apply: applyTurn,
    complete: (g) => finishGesture(g),
    tick: () => audio.playFx('ratchet'),
    progressUi: (p) => ui?.markers[0]?.progress(p),
    showHand: (on) => showHand(on),
    equipped: () => equipped,
  });

  /** The worn plug lifts out, turns its tip to the camera so the soot shows, then goes to the tray. */
  const liftShowcase = (done: () => void) => {
    const sp = P();
    const a = A();
    const o = sp.oldPlug.root;
    tool.root.visible = false;
    showHand(false);
    const toCam = camera
      .getWorldPosition(new THREE.Vector3())
      .sub(o.position)
      .normalize();
    const showPos = a.seat
      .clone()
      .addScaledVector(a.out, PLUG.thread + 0.03)
      .addScaledVector(toCam, 0.06)
      .add(new THREE.Vector3(0, 0.05, 0));
    // Tip (local -Y) toward the camera.
    const showQuat = new THREE.Quaternion().setFromUnitVectors(
      AXIS_Y.clone().negate(),
      toCam,
    );
    const line = tl();
    audio.playFx('slide', { gain: 0.7, pitch: 1.3 });
    line.to(o.position, {
      x: a.seat.x + a.out.x * (PLUG.thread + 0.035),
      duration: 0.14,
      ease: 'power2.out',
    });
    line.to(o.position, {
      x: showPos.x,
      y: showPos.y,
      z: showPos.z,
      duration: 0.4,
      ease: 'power2.inOut',
    });
    const q0 = o.quaternion.clone();
    const kq = { k: 0 };
    line.to(
      kq,
      {
        k: 1,
        duration: 0.4,
        ease: 'power2.inOut',
        onUpdate: () => o.quaternion.slerpQuaternions(q0, showQuat, kq.k),
      },
      '<',
    );
    line.to(
      o.scale,
      { x: 2.4, y: 2.4, z: 2.4, duration: 0.4, ease: 'back.out(1.4)' },
      '<',
    );
    line.call(() => ctx.ui.caption(t('plugs.sooty'), 3200));
    line.to(sp.oldPlug.spin.rotation, {
      y: Math.PI * 1.5,
      duration: 1.1,
      ease: 'sine.inOut',
    });
    line.call(() => {
      const to = trayPoint(o.position, 'plug_old');
      gsap.to(o.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: 0.26,
        ease: 'power2.in',
      });
      gsap.to(o.scale, {
        x: 0.3,
        y: 0.3,
        z: 0.3,
        duration: 0.26,
        ease: 'power2.in',
      });
    });
    line.to({}, { duration: 0.28 });
    line.eventCallback('onComplete', () => {
      o.visible = false;
      o.scale.setScalar(1);
      sp.oldPlug.spin.rotation.set(0, 0, 0);
      sp.hole.visible = true;
      ui?.chipPulse('plug_old');
      done();
    });
    run(line);
  };

  /** What happens at the end of each gesture before the step logic moves on. */
  const finishGesture = (g: PlugGesture) => {
    switch (g) {
      case 'unscrew': {
        audio.playFx('clunk', { gain: 0.6, pitch: 1.2 });
        session.hold();
        liftShowcase(() => {
          session.release();
          afterGesture(g);
        });
        break;
      }
      case 'screw_in': {
        const sp = P();
        audio.playFx('clunk', { gain: 0.7, pitch: 1.1 });
        pop(
          t('plugs.pop.click'),
          A().seat.clone().addScaledVector(A().out, 0.03),
        );
        session.hold();
        tool.root.visible = false;
        showHand(false);
        equipped = false;
        const line = tl();
        // Snug: a small dip into the head and a rebound.
        line.to(sp.newPlug.root.position, {
          x: A().seat.x - A().out.x * 0.003,
          duration: 0.06,
          ease: 'power2.out',
        });
        line.to(sp.newPlug.root.position, {
          x: A().seat.x,
          duration: 0.18,
          ease: 'elastic.out(1, 0.4)',
        });
        line.eventCallback('onComplete', () => {
          session.release();
          afterGesture(g);
        });
        run(line);
        break;
      }
      default:
        afterGesture(g);
    }
  };

  /* ---------- boot: pull it off, push it back ---------- */
  const springToHang = (done: () => void) => {
    const sp = P();
    const a = A();
    const from = sp.boot.position.clone();
    const fromQ = sp.boot.quaternion.clone();
    const k = { u: 0 };
    const line = tl();
    line.to(k, {
      u: 1,
      duration: 0.5,
      ease: 'elastic.out(1, 0.45)',
      onUpdate: () => {
        sp.boot.position.lerpVectors(from, a.hangPos, k.u);
        sp.boot.quaternion.slerpQuaternions(
          fromQ,
          a.hangQuat,
          clamp(k.u, 0, 1.2),
        );
        updateLead(side);
      },
    });
    line.eventCallback('onComplete', () => {
      bootU[side] = 1;
      setBoot(side, 1);
      done();
    });
    run(line);
  };
  const popOff = (from: THREE.Vector3, done: () => void) => {
    rubberPop();
    pop(t('plugs.pop.pop'), A().seat.clone().addScaledVector(A().out, 0.06));
    P().boot.position.copy(from);
    springToHang(done);
  };

  const pullLeadAuto = () => {
    const sp = P();
    const a = A();
    session.hold();
    audio.playFx('slide', { gain: 0.4, pitch: 0.7 });
    const stretch = a.seat.clone().addScaledVector(a.out, 0.016);
    const out = a.seat.clone().addScaledVector(a.out, POP_DIST);
    const line = tl();
    // Anticipation: a firm tug draws it taut, then it lets go.
    line.to(sp.boot.position, {
      x: stretch.x,
      duration: 0.16,
      ease: 'power2.out',
      onUpdate: () => updateLead(side),
    });
    line.to(sp.boot.position, {
      x: out.x,
      duration: 0.08,
      ease: 'power3.in',
      onUpdate: () => updateLead(side),
    });
    line.call(() =>
      popOff(sp.boot.position.clone(), () => {
        session.release();
        afterGesture('pull_lead');
      }),
    );
    run(line);
  };

  const connectLeadFrom = (
    fromPos: THREE.Vector3 | null,
    fromQuat: THREE.Quaternion | null,
  ) => {
    const sp = P();
    const a = A();
    session.hold();
    const start = fromPos ?? sp.boot.position.clone();
    const startQ = fromQuat ?? sp.boot.quaternion.clone();
    const hover = a.seat.clone().addScaledVector(a.out, 0.03);
    const k = { u: 0 };
    const line = tl();
    line.to(k, {
      u: 1,
      duration: 0.26,
      ease: 'power2.out',
      onUpdate: () => {
        sp.boot.position.lerpVectors(start, hover, k.u);
        sp.boot.quaternion.slerpQuaternions(startQ, a.quat, k.u);
        updateLead(side);
      },
    });
    line.to(sp.boot.position, {
      x: a.seat.x,
      y: a.seat.y,
      z: a.seat.z,
      duration: 0.09,
      ease: 'power3.in',
      onUpdate: () => updateLead(side),
    });
    line.call(() => {
      snapClick();
      pop(t('plugs.pop.click'), a.seat.clone().addScaledVector(a.out, 0.05));
      sp.bootGhost.visible = false;
    });
    if (!reduced()) {
      line.to(sp.boot.scale, {
        x: 1.06,
        y: 0.94,
        z: 1.06,
        duration: 0.05,
        ease: 'power2.out',
      });
      line.to(sp.boot.scale, {
        x: 1,
        y: 1,
        z: 1,
        duration: 0.22,
        ease: 'elastic.out(1, 0.4)',
      });
    }
    line.eventCallback('onComplete', () => {
      bootU[side] = 0;
      setBoot(side, 0);
      session.release();
      afterGesture('connect_lead');
    });
    run(line);
  };

  /* ---------- socket: put it on ---------- */
  const equipFrom = (from: THREE.Vector3 | null) => {
    const a = A();
    session.hold();
    tool.root.visible = true;
    const hover = a.seat.clone().addScaledVector(a.out, 0.06);
    setPlug(tool, side, 0, 0);
    tool.root.position.copy(from ?? trayPoint(hover, 'socket_plug'));
    tool.root.scale.setScalar(from ? 1 : 0.3);
    audio.playFx('slide', { gain: 0.6 });
    const line = tl();
    line.to(tool.root.position, {
      x: hover.x,
      y: hover.y,
      z: hover.z,
      duration: 0.24,
      ease: 'power2.out',
    });
    line.to(tool.root.scale, { x: 1, y: 1, z: 1, duration: 0.24 }, 0);
    line.to(tool.root.position, {
      x: a.seat.x,
      y: a.seat.y,
      z: a.seat.z,
      duration: 0.1,
      ease: 'power3.in',
    });
    line.call(() => audio.playFx('clunk', { gain: 0.5, pitch: 1.5 }));
    line.eventCallback('onComplete', () => {
      equipped = true;
      session.release();
      afterGesture('equip');
      showHand(true);
    });
    run(line);
  };

  /* ---------- placing the new plug ---------- */
  const placeNewFrom = (from: THREE.Vector3 | null) => {
    const sp = P();
    const a = A();
    session.hold();
    const o = sp.newPlug.root;
    o.visible = true;
    const hover = a.seat.clone().addScaledVector(a.out, PLUG.thread + 0.05);
    setPlug(sp.newPlug, side, 1, TURN_TOTAL);
    o.position.copy(from ?? trayPoint(hover, 'plug_new'));
    sp.newPlug.inner.visible = true;
    o.scale.setScalar(from ? 1 : 0.3);
    audio.playFx('slide', { gain: 0.5 });
    const end = a.seat.clone().addScaledVector(a.out, PLUG.thread);
    const line = tl();
    line.to(o.position, {
      x: hover.x,
      y: hover.y,
      z: hover.z,
      duration: 0.22,
      ease: 'power2.out',
    });
    line.to(o.scale, { x: 1, y: 1, z: 1, duration: 0.22 }, 0);
    line.to(o.position, {
      x: end.x,
      y: end.y,
      z: end.z,
      duration: 0.1,
      ease: 'power3.in',
    });
    line.call(() => audio.playFx('clunk', { gain: 0.4, pitch: 1.6 }));
    line.eventCallback('onComplete', () => {
      session.release();
      afterGesture('place_new');
    });
    run(line);
  };

  /* ---------- drags: tray chips and the boot ---------- */
  type PlugDrag = Drag<PlugPart>;

  const tray = createTray<PlugPart>(session, {
    canStart: () => live,
    begin: (d) => beginTrayDrag(d),
    move: (d, x, y) => moveHeld(d, x, y),
    drop: (d, x, y) => drop(d, x, y),
    tap: (part) => chipTap(part),
    giveBack: (d) => giveBack(d),
    changed: () => refresh(),
  });
  const propFor = (part: PlugPart): PlugProp | null =>
    part === 'socket_plug'
      ? tool
      : part === 'socket_wide'
        ? toolWide
        : part === 'plug_new'
          ? P().newPlug
          : part === 'plug_long'
            ? plugLong
            : null;

  const beginTrayDrag = (d: PlugDrag): boolean => {
    const part = d.part;
    if (part === 'plug_old') {
      rejectPart(part);
      return false;
    }
    const o = propFor(part);
    if (!o) return false;
    tray.setHeld(part);
    d.ref = seatTarget();
    d.obj = o.root;
    gsap.killTweensOf(o.root.position);
    gsap.killTweensOf(o.root.scale);
    const thread = part === 'plug_long' ? PLUG.threadLong : PLUG.thread;
    setPlug(o, side, 0, 0, thread);
    o.inner.visible = true;
    o.root.position.copy(cam.pointerWorld(d.x0, d.y0, d.ref));
    o.root.visible = true;
    refresh();
    return true;
  };

  const heldFollow = createHeldFollow();
  const moveHeld = (d: PlugDrag, x: number, y: number) => {
    const o = d.obj;
    if (!o) return;
    const w = cam.pointerWorld(x, y, d.ref);
    heldFollow(o.position, w);
  };

  const giveBack = (d: PlugDrag) => {
    const o = d.obj;
    if (!o) return;
    flights.backToTray(o, d.part, () => {
      if (d.part === 'plug_new') syncSide(side);
    });
  };

  const nearSeat = (x: number, y: number): boolean => {
    const p = toClient(seatTarget());
    return (
      !p.behind &&
      nearestSnap({ x, y }, [
        { at: { x: p.x, y: p.y }, radius: snapPx(1.5) },
      ]) === 0
    );
  };

  const drop = (d: PlugDrag, x: number, y: number) => {
    const part = d.part;
    const o = d.obj;
    if (!o || !nearSeat(x, y)) {
      giveBack(d);
      return;
    }
    const verdict = classifyPlugPart(part, side, steps());
    const g = currentGesture();
    const fits =
      verdict.kind === 'ok' &&
      ((part === 'socket_plug' && g === 'equip') ||
        (part === 'plug_new' && g === 'place_new'));
    if (fits) {
      if (part === 'socket_plug') equipFrom(o.position.clone());
      else placeNewFrom(o.position.clone());
      return;
    }
    giveBack(d);
    if (verdict.kind === 'ok') {
      neutralReject(
        g === 'pull_lead' ? t('plugs.leadFirst') : t('plugs.later'),
      );
      return;
    }
    rejectPart(part);
  };

  /* ---------- chip tap: the button path ---------- */
  const chipTap = (part: PlugPart) => {
    if (!live || session.busy > 0) return;
    const v = classifyPlugPart(part, side, steps());
    if (v.kind !== 'ok') {
      rejectPart(part);
      return;
    }
    if (ctx.settings().assisted) {
      const g = currentGesture();
      if (g === 'equip' || g === 'place_new') autoGesture(g);
      else
        neutralReject(
          g === 'pull_lead' ? t('plugs.leadFirst') : t('plugs.later'),
        );
    } else autoStep();
  };

  /* ---------- scene drag of the boot ---------- */
  const startBootDrag = (
    mode: 'pull' | 'connect',
    id: number,
    x: number,
    y: number,
  ) => {
    const sp = P();
    const obj = sp.boot;
    const ref = obj.position.clone();
    const w = cam.pointerWorld(x, y, ref);
    gsap.killTweensOf(obj.position);
    tray.adopt({
      kind: mode === 'pull' ? 'boot_pull' : 'boot_connect',
      part: 'plug_new',
      obj,
      pointer: id,
      offset: obj.position.clone().sub(w),
      ref,
      ac: null,
      moved: false,
      x0: x,
      y0: y,
      origin: obj.position.clone(),
    });
    audio.playFx('slide', { gain: 0.3, pitch: 0.8 });
  };
  const bootDragMove = (x: number, y: number) => {
    const d = tray.drag();
    if (!d || !d.obj) return;
    d.moved = true;
    const a = A();
    const w = cam.pointerWorld(x, y, d.ref).add(d.offset);
    heldFollow(d.obj.position, w);
    if (d.kind === 'boot_pull') {
      // The boot comes away from the plug: turn it toward the hanging pose as it goes.
      const dist = d.obj.position.distanceTo(a.seat);
      const u = clamp(dist / POP_DIST, 0, 1);
      d.obj.quaternion.slerpQuaternions(a.quat, a.hangQuat, u * 0.5);
      updateLead(side);
      if (dist >= POP_DIST) {
        tray.release();
        const at = d.obj.position.clone();
        session.hold();
        popOff(at, () => {
          session.release();
          afterGesture('pull_lead');
        });
      }
    } else {
      d.obj.quaternion.slerpQuaternions(
        a.hangQuat,
        a.quat,
        clamp(1 - d.obj.position.distanceTo(a.seat) / 0.1, 0, 1),
      );
      updateLead(side);
    }
  };
  const bootDragUp = (x: number, y: number) => {
    const d = tray.drag();
    if (!d || !d.obj) return;
    tray.release();
    const a = A();
    const sp = P();
    if (d.kind === 'boot_connect') {
      const p = toClient(a.seat.clone().addScaledVector(a.out, 0.03));
      const near = !p.behind && Math.hypot(x - p.x, y - p.y) <= snapPx(1.6);
      if (near) {
        connectLeadFrom(sp.boot.position.clone(), sp.boot.quaternion.clone());
        return;
      }
    }
    // Not far enough, or not over the plug: back where it was in 180 ms.
    session.hold();
    const toPos = d.kind === 'boot_pull' ? a.seat : a.hangPos;
    const toQuat = d.kind === 'boot_pull' ? a.quat : a.hangQuat;
    const from = sp.boot.position.clone();
    const fromQ = sp.boot.quaternion.clone();
    const k = { u: 0 };
    const line = tl();
    line.to(k, {
      u: 1,
      duration: 0.18,
      ease: 'power2.out',
      onUpdate: () => {
        sp.boot.position.lerpVectors(from, toPos, k.u);
        sp.boot.quaternion.slerpQuaternions(fromQ, toQuat, k.u);
        updateLead(side);
      },
    });
    line.eventCallback('onComplete', () => {
      session.release();
      refresh();
    });
    run(line);
  };

  /* ---------- automatic playback (button and assisted) ---------- */
  const queueAuto = () => {
    const line = tl();
    line.call(() => autoGesture(currentGesture()), [], reduced() ? 0 : 0.14);
    run(line);
  };
  const doNext = () => {
    if (!live || session.busy > 0) return;
    if (ctx.settings().assisted) autoGesture(currentGesture());
    else autoStep();
  };
  const autoStep = () => {
    chain = true;
    autoGesture(currentGesture());
  };
  const autoGesture = (g: PlugGesture | null) => {
    if (!g || session.busy > 0 || !live) return;
    hints.touch();
    if (TURNS[g]) {
      turner.auto(g);
      return;
    }
    switch (g) {
      case 'pull_lead':
        pullLeadAuto();
        break;
      case 'equip':
        equipFrom(null);
        break;
      case 'place_new':
        placeNewFrom(null);
        break;
      case 'connect_lead':
        connectLeadFrom(null, null);
        break;
      default:
        break;
    }
  };

  /* ---------- canvas gestures ---------- */
  const otherSide = (): Side => (side === 'left' ? 'right' : 'left');
  const sink = {
    down(x: number, y: number, pointerId: number) {
      if (!live || session.busy > 0 || tray.drag() || turner.active()) return;
      hints.touch();
      // A tap on the plug of the other cylinder moves the view there.
      const o = otherSide();
      if (!sideDone(o, steps())) {
        const po = toClient(
          anchors[o].seat.clone().addScaledVector(anchors[o].out, 0.03),
        );
        if (
          !po.behind &&
          Math.hypot(x - po.x, y - po.y) <= grabRadius() * 0.7
        ) {
          switchSide(o);
          return;
        }
      }
      const g = currentGesture();
      if (!g) return;
      const tw = targetFor(g);
      if (ctx.settings().assisted) {
        if (tw) {
          const p = toClient(tw.world);
          if (Math.hypot(x - p.x, y - p.y) <= grabRadius() * 1.3) {
            autoGesture(g);
            return;
          }
        }
        nudge(t('plugs.nudgeAssist'));
        return;
      }
      const def = TURNS[g];
      if (def && tw) {
        const p = toClient(tw.world);
        if (Math.hypot(x - p.x, y - p.y) <= grabRadius()) {
          turner.grab(g, pointerId, x, y, p.x, p.y);
          return;
        }
        nudge(t('plugs.nudgeTurn'));
        return;
      }
      if (g === 'pull_lead' || g === 'connect_lead') {
        const bootAt = P()
          .boot.position.clone()
          .add(
            AXIS_Y.clone()
              .applyQuaternion(P().boot.quaternion)
              .multiplyScalar(0.045),
          );
        const p = toClient(bootAt);
        if (Math.hypot(x - p.x, y - p.y) <= grabRadius() * 1.3) {
          startBootDrag(
            g === 'pull_lead' ? 'pull' : 'connect',
            pointerId,
            x,
            y,
          );
          return;
        }
        nudge(t('plugs.nudgeBoot'));
        return;
      }
      nudge(t('plugs.nudgeDrag'));
    },
    move(x: number, y: number, _dx: number, _dy: number, pointerId: number) {
      void _dx;
      void _dy;
      const rg = turner.gestureOf();
      if (rg !== null && turner.pointerOf() === pointerId) {
        const w = target?.world ?? targetFor(rg)?.world;
        if (!w) return;
        const p = toClient(w);
        turner.move(pointerId, x, y, p.x, p.y);
      } else {
        const d = tray.drag();
        if (d && d.pointer === pointerId && d.kind !== 'tray')
          bootDragMove(x, y);
      }
    },
    up(x: number, y: number, pointerId: number) {
      const d = tray.drag();
      if (turner.active() && turner.pointerOf() === pointerId)
        turner.release(pointerId);
      else if (d && d.pointer === pointerId && d.kind !== 'tray')
        bootDragUp(x, y);
    },
    cancel() {
      turner.release();
      const d = tray.drag();
      if (d && d.kind !== 'tray') {
        tray.release();
        const a = A();
        const toPos = d.kind === 'boot_pull' ? a.seat : a.hangPos;
        const toQuat = d.kind === 'boot_pull' ? a.quat : a.hangQuat;
        setBootWorld(side, toPos, toQuat);
      }
    },
  };

  /* ---------- flags for tests ---------- */
  let flagKey = '';
  const paintFlags = () => {
    const parts: string[] = [];
    for (const s of SIDES) {
      const sp = sides[s];
      parts.push(
        `${s}[old:${sp.oldPlug.root.visible ? 1 : 0} new:${sp.newPlug.root.visible ? 1 : 0} boot:${bootU[s] > 0.5 ? 'off' : 'on'}]`,
      );
    }
    const key = parts.join(' ') + (tool.root.visible ? ' tool' : '');
    if (key !== flagKey) {
      flagKey = key;
      rootEl.dataset.plugVisual = key;
    }
    const n = String(steps().length);
    if (rootEl.dataset.plugDone !== n) rootEl.dataset.plugDone = n;
    const b = animating() ? '1' : '0';
    if (rootEl.dataset.plugBusy !== b) rootEl.dataset.plugBusy = b;
  };

  /* ---------- frame ---------- */
  let warmFrames = 0;
  const warmStep = () => {
    if (warmFrames > 2) return;
    warmFrames++;
    if (warmFrames === 1) pk.warm(true, () => undefined);
    else if (warmFrames === 2)
      pk.warm(false, () => {
        plugLong.root.visible = false;
        tool.root.visible = false;
        toolWide.root.visible = false;
        for (const s of SIDES) sides[s].bootGhost.visible = false;
        if (!live) syncBase();
      });
  };

  const off = ctx.onFrame((dt, time) => {
    warmStep();
    now = time;
    pk.pulse(reduced() ? 0.5 : 0.5 + 0.5 * Math.sin(time * 5));
    paintFlags();
    if (!live || !ui) return;
    camera.updateMatrixWorld(true);
    cam.beginFrame([ui.fx]);
    cam.applyOffset();
    session.prune();
    hints.tick(dt, !animating() && kind() !== null);
    const fr = cam.rectOf(ui.fx);
    // Marker and hand follow their world anchors through the moving camera.
    const g = currentGesture();
    const tw = g ? targetFor(g) : null;
    if (tw) {
      target = tw;
      const p = toClient(tw.world);
      ui.markers[0]?.move(p.x - fr.left, p.y - fr.top);
      if (handWanted && tray.drag()?.part !== 'socket_plug') {
        const want = g ? turner.strokeDeg(g, turner.prog[g] ?? 0) : 0;
        handDeg = approach(handDeg, want, dt, 24);
        ui.hand.move(p.x - fr.left, p.y - fr.top, handDeg);
      }
    }
    // Where the plug seat is on screen, so a test taps what a player would tap.
    const sp = toClient(seatTarget());
    const seatKey = `${Math.round(sp.x)},${Math.round(sp.y)}`;
    if (rootEl.dataset.plugSeat !== seatKey) rootEl.dataset.plugSeat = seatKey;
    if (needsSync && !animating()) settle();
    cam.endFrame();
  });
  ctx.disposer.add(off);

  /* ---------- focus session ---------- */
  const startSession = () => {
    session.start();
    live = true;
    substep = 0;
    chain = false;
    misses = 0;
    matchShown = false;
    hints.reset();
    equipped = false;
    handWanted = false;
    handDeg = 0;
    turner.reset();
    cam.clear();
    refreshBeacon();
    ui = createSvcUi(ctx, rootEl, session.signal() as AbortSignal, {
      key: 'plugs',
      parts: Object.fromEntries(
        Object.entries(PLUG_ICONS).map(([k, v]) => [
          k,
          {
            icon: v.icon,
            label: t(`plugs.part.${k}`),
            long: t(`plugs.partLong.${k}`),
            worn: k === 'plug_old',
          },
        ]),
      ),
      trayLabel: t('plugs.tray'),
      stepCountLabel: (n, total) => t('plugs.stepCount', { n, total }),
      doneWord: t('plugs.doneWord'),
      markers: 1,
      chipDown: (p, e) => tray.chipDown(p as PlugPart, e),
      chipClick: (p) => chipTap(p as PlugPart),
      onCylinder: (s) => switchSide(s as Side),
    });
    syncBase();
    refresh();
  };

  const endSession = () => {
    if (!live) return;
    live = false;
    turner.release();
    session.end();
    for (const o of [
      tool.root,
      toolWide.root,
      plugLong.root,
      sides.left.newPlug.root,
      sides.right.newPlug.root,
    ]) {
      gsap.killTweensOf(o.position);
      gsap.killTweensOf(o.scale);
    }
    ui?.destroy();
    ui = null;
    cam.clear();
    target = null;
    needsSync = false;
    tool.root.visible = false;
    toolWide.root.visible = false;
    plugLong.root.visible = false;
    syncBase();
    delete rootEl.dataset.plugSide;
    delete rootEl.dataset.plugKind;
    delete rootEl.dataset.plugGesture;
    delete rootEl.dataset.plugPos;
    delete rootEl.dataset.plugSeat;
    refreshBeacon();
  };
  ctx.disposer.add(() => {
    if (live) {
      live = false;
      session.end();
      cam.clear();
    }
  });

  const open = () => {
    placeCams();
    const why = unlockReason();
    const first = pickActive('left', steps()) ?? 'left';
    if (why) {
      // Locked: the view opens and says why, with nothing to do yet.
      const msg = t(why);
      ctx.focus.begin({
        id: PLUG_TASK,
        cam: anchors[first].cam,
        panel: {
          title: t('plugs.title'),
          instruction: msg,
          steps: [],
          help: t('plugs.help'),
          onBack: () => ctx.focus.leave(),
        },
      });
      ctx.ui.announce(msg);
      return;
    }
    side = first;
    ctx.focus.begin({
      id: PLUG_TASK,
      cam: anchors[first].cam,
      panel: {
        title: t('plugs.title'),
        instruction: gestureText(
          gestureFor(first, steps(), 0),
          nextKind(first, steps()),
        ),
        steps: mainButton(),
        help: t('plugs.help'),
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink,
      onRotate() {
        const g = currentGesture();
        if (g && TURNS[g] && !session.busy) autoGesture(g);
      },
      onLeave: endSession,
    });
    if (ctx.focus.current() === PLUG_TASK) startSession();
  };

  /* ---------- picker ---------- */
  const center = anchors.left.seat.clone().lerp(anchors.right.seat, 0.5);
  picker.add({
    id: PLUG_TASK,
    meshes: [
      sides.left.pick,
      sides.right.pick,
      sides.left.bootMesh,
      sides.right.bootMesh,
    ],
    center,
    label: () => t('plugs.poi'),
    setHighlight(on) {
      aimed = on;
      paintHull();
    },
    onInteract: open,
  });

  /* ---------- state ---------- */
  ctx.onState((_s: RunState, e) => {
    if (e?.type === 'HINT_SHOWN' && e.objective === PLUG_TASK && live)
      pulseHint(4);
    if (e?.type === 'RESET') session.killAll();
    const structural = !e || e.type === 'RESET' || e.type === 'COMMIT_STEP';
    if (structural) syncBase();
    refreshBeacon();
    if (live && structural) refresh();
  });
  ctx.disposer.add(() => {
    picker.remove(PLUG_TASK);
  });
  void PLUG_GESTURES;
  void inRect;
  void now;
};
