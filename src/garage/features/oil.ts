/*
 * Oil and filter: the hero puzzle. Eight committed steps in strict order,
 * each made of one or more gestures (drag a part from the tray, circle a
 * fastener, hold to pour). Every gesture has a button path and an assisted
 * path that play the same animation. State is committed through ctx.dispatch
 * only when a step is really finished; the look of the bike is derived from
 * the committed steps, so a reload in the middle of the task is correct.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import { lockReason, nextObjective } from '../state/index.ts';
import type { RunState } from '../state/types.ts';
import {
  OIL_STOP,
  clamp,
  nearestSnap,
  pourStep,
  snapRadiusPx,
  turnMove,
  approach,
  inRect,
} from './oil-math.ts';
import {
  GESTURES,
  OIL_SPEC,
  OIL_STEPS,
  OIL_TASK,
  cameraFor,
  classifyChip,
  nextOilStep,
  stepIndex,
  stepRow,
  trayParts,
  visualFor,
} from './oil-model.ts';
import type { CameraView, GestureId, OilStep, PartId } from './oil-model.ts';
import { PAN_SIZE, createOilProps } from './oil-props.ts';
import type { FilterProp } from './oil-props.ts';
import { createOilUi } from './oil-ui.ts';
import { feedback } from '../feedback/hub.ts';
import type { OilUi } from './oil-ui.ts';
import { createSession } from './task-kit/session.ts';
import { advance, mainButtonPlan } from './task-kit/steps.ts';
import { createView } from './task-kit/view.ts';
import { createHints } from './task-kit/hints.ts';
import { createTurner, turnCfg } from './task-kit/turn.ts';
import { createHeldFollow } from './held-follow.ts';
import type { TurnDef } from './task-kit/turn.ts';
import { createFlights, createTray } from './task-kit/tray.ts';
import type { Drag } from './task-kit/tray.ts';

const DRAIN_TOTAL = 1.5 * Math.PI;
const POUR_RATE = 0.34;
const POUR_RATE_AUTO = 0.5;
/** View zoom while working on the engine. */
const ZOOM = 1.4;
/** Side view: camera offset from the middle of the work places (metres), and where it looks. */
const SIDE_OFFSET = new THREE.Vector3(-0.95, 0.26, -0.3);
const SIDE_LOOK_DZ = 0.0;
const SIDE_LOOK_DY = 0.0;
/** Drain view: the model camera's direction turned this far about the vertical (see placeDrainCam). */
const DRAIN_YAW = (-50 * Math.PI) / 180;

/** Counter clockwise (dir -1) opens or removes, clockwise (dir 1) closes or tightens. */
const TURNS: Partial<Record<GestureId, TurnDef>> = {
  turn_drain_open: { cfg: turnCfg(-1, DRAIN_TOTAL), ticks: 9, hand: true, visualRad: DRAIN_TOTAL },
  unscrew_old: { cfg: turnCfg(-1, DRAIN_TOTAL), ticks: 9, hand: true, visualRad: DRAIN_TOTAL },
  turn_new: { cfg: turnCfg(1, 1.25 * Math.PI), ticks: 8, hand: false, visualRad: 1.25 * Math.PI },
  turn_drain_close: { cfg: turnCfg(1, DRAIN_TOTAL), ticks: 9, hand: true, visualRad: DRAIN_TOTAL },
  // The cap turns one to one with the gesture (setCapOpen: u * PI).
  open_cap: { cfg: turnCfg(-1, Math.PI), ticks: 6, hand: false, visualRad: Math.PI },
  turn_cap_close: { cfg: turnCfg(1, Math.PI), ticks: 6, hand: false, visualRad: Math.PI },
};

interface SavedNode {
  node: THREE.Object3D;
  parent: THREE.Object3D;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  visible: boolean;
}

export const oilFeature: Feature = (ctx) => {
  const { t, store, config, gsap, audio, bike, camera, picker, scene } = ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  const focusEl = rootEl?.querySelector<HTMLElement>('.cth-focus') ?? null;
  const filterNode = bike.find('oil_filter');
  const capNode = bike.find('oil_cap');
  const camSide = bike.find('cam_oil');
  if (
    !rootEl ||
    !canvas ||
    !focusEl ||
    !filterNode ||
    !capNode ||
    !camSide ||
    !bike.find('socket_filter') ||
    !bike.find('pivot_oil') ||
    !bike.find('socket_pan')
  )
    return;
  // The model's own drain bolt: the fastener prop replaces it (it turns and comes out).
  const modelDrain = bike.find('oil_drain_bolt');
  if (modelDrain) {
    const was = modelDrain.visible;
    modelDrain.visible = false;
    ctx.disposer.add(() => {
      modelDrain.visible = was;
    });
  }

  const props = createOilProps(ctx);
  const A = props.anchors;
  const reduced = () => ctx.reducedMotion();

  /* ---------- state helpers ---------- */
  const steps = (): string[] =>
    (store.getState().steps[OIL_TASK] as string[] | undefined) ?? [];
  const nextStep = (): OilStep | null => nextOilStep(steps());
  const unlockReason = (): string | null =>
    lockReason(store.getState(), config, OIL_TASK);

  /* ---------- saved bike nodes ---------- */
  const save = (node: THREE.Object3D): SavedNode => ({
    node,
    parent: node.parent as THREE.Object3D,
    pos: node.position.clone(),
    quat: node.quaternion.clone(),
    scale: node.scale.clone(),
    visible: node.visible,
  });
  const restore = (s: SavedNode) => {
    if (s.node.parent !== s.parent) s.parent.add(s.node);
    s.node.position.copy(s.pos);
    s.node.quaternion.copy(s.quat);
    s.node.scale.copy(s.scale);
    s.node.visible = s.visible;
  };
  const savedFilter = save(filterNode);
  const savedCap = save(capNode);
  ctx.disposer.add(() => {
    restore(savedFilter);
    restore(savedCap);
  });

  // A grip tab on the old canister makes the unscrewing readable on a plain cylinder.
  {
    const k = 1 / Math.max(1e-4, savedFilter.scale.x);
    const mat = ctx.kit.toon(0x24201d, { roughness: 0.7 });
    const tab = new THREE.Mesh(
      ctx.disposer.track(
        new THREE.BoxGeometry(0.012 * k, 0.014 * k, 0.034 * k),
      ),
      mat,
    );
    tab.name = 'oil_filter_tab';
    tab.raycast = () => {};
    // On the canister's side wall, along its axis (A.filterOut), on the side that faces the camera's way in.
    const box = new THREE.Box3().setFromObject(filterNode);
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const out = A.filterOut;
    const side = new THREE.Vector3(-1, 0.4, 0).addScaledVector(out, -out.dot(new THREE.Vector3(-1, 0.4, 0))).normalize();
    // Radius: the box seen across the axis (a canister's wall), less a little so the tab sits on the wall.
    const across = Math.min(size.x, size.y, size.z) * 0.5;
    const w = centre.clone().addScaledVector(side, across + 0.002).addScaledVector(out, 0.012);
    filterNode.updateWorldMatrix(true, false);
    tab.position.copy(filterNode.worldToLocal(w));
    const pq = filterNode.getWorldQuaternion(new THREE.Quaternion()).invert();
    tab.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), out.clone().applyQuaternion(pq));
    filterNode.add(tab);
    ctx.disposer.add(() => tab.removeFromParent());
  }

  /* ---------- beacon and picking ---------- */
  const pickMat = ctx.disposer.track(
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  const pickMesh = new THREE.Mesh(
    ctx.disposer.track(new THREE.BoxGeometry(0.4, 0.34, 0.62)),
    pickMat,
  );
  pickMesh.name = 'oil_pick';
  pickMesh.position.copy(A.filterSocket).lerp(A.cap, 0.5);
  scene.add(pickMesh);
  ctx.disposer.add(() => pickMesh.removeFromParent());
  const hullHost = (filterNode as THREE.Mesh).isMesh
    ? (filterNode as THREE.Mesh)
    : (filterNode.getObjectByProperty('isMesh', true) as
        THREE.Mesh | undefined);
  const hull = hullHost ? ctx.kit.addHighlight(hullHost) : null;
  let aimed = false;
  let beacon = false;
  const paintHull = () => {
    if (hull) hull.visible = aimed || beacon;
  };
  const refreshBeacon = () => {
    beacon = !live && unlockReason() === null && nextStep() !== null;
    paintHull();
  };

  /* ---------- session state ---------- */
  let live = false;
  let ui: OilUi | null = null;
  let substep = 0;
  let chain = false;
  let misses = 0;
  let matchShown = false;
  let toastAt = -99;
  let now = 0;
  let view: CameraView = 'side';
  let equipped = false;
  let handDeg = 0;
  let handWanted = false;
  let target: { world: THREE.Vector3; turn: boolean; dir: 1 | -1 } | null =
    null;
  let afterLog = false;
  let needsSync = false;

  const session = createSession(gsap, reduced);
  const cam = createView(ctx, canvas, focusEl, ZOOM);
  const tl = () => session.tl();
  const run = (line: ReturnType<typeof gsap.timeline>) => session.run(line);
  /** Weight on landing: a short squash against the contact axis, then a springy rebound to rest. */
  const impact = (obj: THREE.Object3D, amp: number, axis: 'y' | 'z' = 'y') => {
    if (reduced()) return;
    const squash =
      axis === 'y'
        ? { x: 1 + amp * 0.5, y: 1 - amp, z: 1 + amp * 0.5 }
        : { x: 1 + amp * 0.5, y: 1 + amp * 0.5, z: 1 - amp };
    const line = tl();
    line.to(obj.scale, { ...squash, duration: 0.05, ease: 'power2.out' });
    line.to(obj.scale, {
      x: 1,
      y: 1,
      z: 1,
      duration: 0.24,
      ease: 'elastic.out(1, 0.4)',
    });
  };

  /* pour */
  const pour = {
    level: 0,
    holding: false,
    auto: false,
    tilt: 0,
    streaming: false,
    docked: false,
    glugAt: 0,
    trickleAt: 0,
    done: false,
  };

  /* ---------- geometry helpers ---------- */
  const rectOf = () => cam.rect();
  const toClient = (w: THREE.Vector3) => cam.toClient(w);
  const pointerWorld = (cx: number, cy: number, ref: THREE.Vector3) =>
    cam.pointerWorld(cx, cy, ref);
  const snapPx = (k = 1) => snapRadiusPx(rectOf().width, rectOf().height) * k;
  const flights = createFlights(session, cam, () => ui);
  const trayPoint = flights.trayPoint;
  const heldFollow = createHeldFollow();

  /* ---------- bike part visuals (all pure functions of a number) ---------- */
  const filterAxisSpin = new THREE.Quaternion();
  const AXIS_Z = new THREE.Vector3(0, 0, 1);
  const NEG_Z = new THREE.Vector3(0, 0, -1);
  const NEG_X = new THREE.Vector3(-1, 0, 0);
  const localDir = new THREE.Vector3();
  const parentQ = new THREE.Quaternion();
  /** A world direction in the frame of `n`'s parent (the parts sit under rotated sockets on some files). */
  const inParent = (n: THREE.Object3D, dir: THREE.Vector3) => {
    localDir.copy(dir);
    if (n.parent) localDir.applyQuaternion(n.parent.getWorldQuaternion(parentQ).invert());
    return localDir.normalize();
  };
  /** The new canister is built along -Z from its mounting face: this turns that onto the model's axis. */
  const filterQ = () => new THREE.Quaternion().setFromUnitVectors(NEG_Z, A.filterOut);
  /** A point `d` metres out from the filter's mounting face along its axis. */
  const atFilter = (d: number, out = new THREE.Vector3()) =>
    out.copy(A.filterSocket).addScaledVector(A.filterOut, d);
  /** Unscrewing: spin about the canister axis and slide it out along that axis. p 0 (on) to 1 (loose). */
  const setOldFilterPose = (p: number) => {
    const n = filterNode;
    if (n.parent !== savedFilter.parent) return;
    const ax = inParent(n, A.filterOut);
    // Anticlockwise seen from the free end, one to one with the turn (DRAIN_TOTAL).
    filterAxisSpin.setFromAxisAngle(ax, p * DRAIN_TOTAL);
    n.quaternion.copy(filterAxisSpin).multiply(savedFilter.quat);
    n.position.copy(savedFilter.pos).addScaledVector(ax, 0.03 * p);
  };
  const setDrain = (open: number, turn: number) => {
    props.drain.group.position.copy(A.drain);
    // The fastener is built along local -X: turn that onto the seat's way out.
    props.drain.group.quaternion.setFromUnitVectors(NEG_X, A.outward);
    props.drain.setOpen(open, turn);
  };
  const capQ = new THREE.Quaternion();
  const capQ2 = new THREE.Quaternion();
  const capAx = new THREE.Vector3();
  const capTilt = new THREE.Vector3();
  const capAside = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const smooth01 = (k: number) => k * k * (3 - 2 * k);
  /**
   * u 0 closed .. 1 open and lying beside the opening. The cap turns one to one with the gesture (half a
   * turn, the turn's total) about its own axis (A.capAxis: up on a top filler, out of the side cover on
   * R3) and backs out as it turns; over the last 30 percent it also moves aside and tips over.
   */
  const setCapOpen = (u: number) => {
    const n = capNode;
    if (n.parent !== savedCap.parent) return;
    const v = clamp(u, 0, 1);
    const slide = smooth01(clamp((v - 0.7) / 0.3, 0, 1));
    capAx.copy(inParent(n, A.capAxis));
    // Aside: across the axis, toward the ground for a side filler, toward +X for a top one.
    const side = Math.abs(A.capAxis.y) < 0.7;
    capAside.copy(side ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(1, 0, 0));
    capAside.addScaledVector(A.capAxis, -capAside.dot(A.capAxis)).normalize();
    capTilt.crossVectors(A.capAxis, side ? UP : new THREE.Vector3(0, 0, 1)).normalize();
    n.position.copy(savedCap.pos)
      .addScaledVector(capAx, 0.028 * Math.min(1, v / 0.7) + (side ? 0.03 : -0.01) * slide)
      .addScaledVector(inParent(n, capAside).clone(), 0.07 * slide);
    capQ
      .setFromAxisAngle(capAx, v * Math.PI)
      .premultiply(capQ2.setFromAxisAngle(inParent(n, capTilt), -1.35 * slide));
    n.quaternion.copy(capQ).multiply(savedCap.quat);
    props.cap.hole.position.copy(A.cap);
    props.cap.hole.quaternion.setFromUnitVectors(UP, A.capAxis);
    props.cap.hole.visible = v > 0.45;
  };
  const filterOf = (p: PartId): FilterProp | null =>
    p === 'filter_new'
      ? props.filters.neu
      : p === 'filter_box'
        ? props.filters.box
        : p === 'filter_slim'
          ? props.filters.slim
          : null;
  const bottleOf = (p: PartId) =>
    p === 'bottle_oil'
      ? props.bottles.oil
      : p === 'bottle_gear'
        ? props.bottles.gear
        : null;

  const DOWN = new THREE.Vector3(0, -1, 0);
  /** Bottle with the opening at `at`, leaning `deg` degrees toward the screen right. */
  const setBottle = (b: THREE.Object3D, at: THREE.Vector3, deg: number) => {
    const a = (deg * Math.PI) / 180;
    // The body leans away from the engine, to the left of the screen, so it never hides the filler.
    const d = cam.camRight().multiplyScalar(-Math.sin(a));
    d.y -= Math.cos(a);
    b.position.copy(at);
    b.quaternion.setFromUnitVectors(DOWN, d.normalize());
    b.visible = true;
  };

  /* ---------- derived visuals ---------- */
  const animating = () =>
    session.busy > 0 || turner.active() || tray.drag() !== null || pour.holding;
  const syncBase = () => {
    if (animating()) {
      needsSync = true;
      return;
    }
    needsSync = false;
    props.refresh();
    // The prop stands in for the model's drain bolt (a tier switch may have shown it again).
    if (modelDrain) modelDrain.visible = false;
    const v = visualFor(steps());
    // Old canister: on the engine, or gone.
    restore(savedFilter);
    filterNode.visible = v.oldFilterOn && savedFilter.visible;
    // New canister.
    const nf = props.filters.neu;
    nf.group.visible = v.newFilterOn;
    nf.group.position.copy(A.filterSocket);
    nf.group.quaternion.copy(filterQ());
    nf.group.scale.setScalar(1);
    nf.spin.rotation.set(0, 0, 0);
    // Pan.
    props.pan.group.visible = v.panPlaced;
    props.pan.group.position.copy(A.panSpot);
    props.pan.group.quaternion.identity();
    props.pan.group.scale.setScalar(1);
    props.pan.setFill(v.panFill);
    // Fastener and cap.
    setDrain(v.drainOpen ? 1 : 0, v.drainOpen ? -DRAIN_TOTAL : 0);
    restore(savedCap);
    setCapOpen(v.capOpen ? 1 : 0);
    // Transients.
    props.filters.box.group.visible = false;
    props.filters.slim.group.visible = false;
    props.bottles.oil.group.visible = false;
    props.bottles.gear.group.visible = false;
    props.drainStream.show(false);
    props.pourStream.show(false);
    turner.reset();
    pour.level = 0;
    pour.holding = false;
    pour.auto = false;
    pour.docked = false;
    pour.done = false;
    ui?.setLevel(v.level);
  };

  /* ---------- gesture table ---------- */
  const currentGesture = (): GestureId | null => {
    const s = nextStep();
    return s ? (GESTURES[s][substep] ?? null) : null;
  };
  const hints = createHints(config.hintSeconds, {
    glow: () => pulseHint(6),
    words: () => {
      const g = currentGesture();
      if (g) ctx.ui.caption(t(`oil.how.${g}`), 6000);
      pulseHint(6);
    },
    offer: () => ctx.ui.toast(t('oil.idleAssist')),
    expire: () => {
      ui?.marker.hint(false);
      refresh();
    },
  });

  const worldTarget = (
    g: GestureId | null,
  ): {
    world: THREE.Vector3;
    turn: boolean;
    dir: 1 | -1;
  } | null => {
    if (!g) return null;
    const def = TURNS[g];
    const dir = def?.cfg.dir ?? 1;
    const f = A.filterSocket;
    switch (g) {
      case 'place_pan':
        return {
          world: A.panSpot.clone().setY(A.panSpot.y + 0.04),
          turn: false,
          dir,
        };
      case 'return_pan':
        return {
          world: A.panSpot.clone().setY(A.panSpot.y + 0.05),
          turn: false,
          dir,
        };
      case 'turn_drain_open':
      case 'turn_drain_close':
        return {
          world: A.drain.clone().addScaledVector(A.outward, 0.03),
          turn: true,
          dir,
        };
      case 'unscrew_old':
        return {
          world: f.clone().add(new THREE.Vector3(0, 0, -0.08)),
          turn: true,
          dir,
        };
      case 'lift_old':
        return {
          world: f.clone().add(new THREE.Vector3(0, 0, -0.11)),
          turn: false,
          dir,
        };
      case 'place_new':
        return {
          world: f.clone().add(new THREE.Vector3(0, 0, -0.06)),
          turn: false,
          dir,
        };
      case 'turn_new':
        return {
          world: f.clone().add(new THREE.Vector3(0, 0, -0.1)),
          turn: true,
          dir,
        };
      case 'open_cap':
      case 'turn_cap_close':
        return {
          world: A.cap.clone().addScaledVector(A.capAxis, 0.02),
          turn: true,
          dir,
        };
      case 'place_bottle':
        return {
          world: A.neck.clone(),
          turn: false,
          dir,
        };
      case 'pour':
        return null;
    }
  };

  /** Where a part would go, used to judge a drop of a part that is not the one needed right now. */
  const naturalWorld = (part: PartId): THREE.Vector3 | null => {
    if (part === 'pan') return A.panSpot.clone().setY(A.panSpot.y + 0.04);
    if (part === 'ratchet') return A.drain.clone();
    if (filterOf(part))
      return atFilter(0.06);
    if (bottleOf(part)) return A.neck.clone();
    return null;
  };

  /* ---------- panel and tray ---------- */
  const gestureText = (g: GestureId | null, next: OilStep | null): string => {
    if (!next) return t('oil.allDone');
    const head = `${stepIndex(next) + 1}/${OIL_STEPS.length}  ${t(`steps.${OIL_TASK}.${next}`)}`;
    const how = g ? t(`oil.how.${g}`) : '';
    const assist = ctx.settings().assisted ? ` ${t('oil.assisted')}` : '';
    return `${head} ${how}${assist}`.trim();
  };

  /** The hint button of the panel: says how the current move is done and makes its target glow. */
  const askHint = () => {
    const g = currentGesture();
    if (!g) return;
    const level = Math.min(2, store.getState().hintLevel[OIL_TASK] ?? 0);
    const how = t(`oil.how.${g}`);
    const msg = level > 0 ? `${how} ${t('oil.idleAssist')}` : how;
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    store.dispatch({
      type: 'HINT_SHOWN',
      objective: OIL_TASK,
      level: Math.min(3, level + 1),
    });
    pulseHint(5);
  };

  /** The buttons of the panel: the next step (or, in assisted mode, the next single move), and a hint. */
  const mainButton = () => {
    const plan = mainButtonPlan(
      OIL_SPEC,
      steps(),
      substep,
      ctx.settings().assisted,
    );
    if (plan.none || !plan.step) return [];
    const label =
      plan.perGesture && plan.gesture
        ? t(`oil.gestureDo.${plan.gesture}`)
        : t(`oil.stepDo.${plan.step}`);
    const out = [
      {
        id: 'do',
        label,
        primary: true,
        soft: session.busy > 0 || pour.holding,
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

  const refresh = () => {
    if (!live || !ui) return;
    const st = steps();
    const next = nextOilStep(st);
    const g = currentGesture();
    ctx.panel.update({
      title: t('oil.title'),
      instruction: gestureText(g, next),
      steps: mainButton(),
    });
    const needed = next ? requiredPartFor(next, g) : null;
    ui.render({
      parts: trayParts(st),
      next: needed,
      hint: hints.active(),
      held: tray.held(),
      matchShown: matchShown && next === 'new_filter_seated',
      showHold: g === 'pour' && pour.docked && !pour.done,
      steps: stepRow(st),
      stepNo: next ? stepIndex(next) + 1 : OIL_STEPS.length,
      stepTotal: OIL_STEPS.length,
    });
    armMarker();
    rootEl.dataset.oilStep = next ?? 'done';
    rootEl.dataset.oilGesture = g ?? '';
  };

  const requiredPartFor = (
    step: OilStep,
    g: GestureId | null,
  ): PartId | null => {
    if (g === 'place_new') return 'filter_new';
    if (g === 'place_bottle') return 'bottle_oil';
    if (g === 'place_pan' || g === 'return_pan') return 'pan';
    if (
      step === 'drained' ||
      step === 'old_filter_removed' ||
      step === 'fastener_closed'
    )
      return 'ratchet';
    return null;
  };

  const armMarker = () => {
    const g = currentGesture();
    target = worldTarget(g);
    props.pan.ghost.visible = false;
    props.filters.ghost.visible = false;
    props.bottles.ghost.visible = false;
    props.drain.ring.visible = false;
    props.cap.ring.visible = false;
    // The ratchet only stays in hand for the gestures that use it.
    if (!(g && TURNS[g]?.hand) && !turner.active() && !tray.drag()) {
      equipped = false;
      showHand(false);
    }
    if (!live || !target || !g) {
      ui?.marker.hide();
      return;
    }
    ui?.marker.show(target.turn, target.dir);
    ui?.marker.progress(turner.prog[g] ?? 0);
    // Put the ring on its target at once: waiting for the next frame left it at the corner of the view.
    if (ui) {
      camera.updateMatrixWorld(true);
      const fr = cam.rectOf(ui.fx);
      const p = toClient(target.world);
      ui.marker.move(p.x - fr.left, p.y - fr.top);
    }
    switch (g) {
      case 'place_pan':
        props.pan.ghost.position.copy(A.panSpot);
        props.pan.ghost.visible = true;
        break;
      case 'place_new':
        props.filters.ghost.position.copy(A.filterSocket);
        props.filters.ghost.quaternion.copy(filterQ());
        props.filters.ghost.visible = true;
        break;
      case 'turn_drain_open':
      case 'turn_drain_close':
        props.drain.ring.visible = true;
        break;
      case 'open_cap':
      case 'turn_cap_close':
        props.cap.ring.position.copy(A.cap).addScaledVector(A.capAxis, 0.012);
        props.cap.ring.quaternion.setFromUnitVectors(AXIS_Z, A.capAxis);
        props.cap.ring.visible = true;
        break;
      case 'place_bottle': {
        const gh = props.bottles.ghost;
        setBottle(gh, A.neck.clone(), 28);
        gh.visible = true;
        break;
      }
      default:
        break;
    }
  };

  /* ---------- sound and pops ---------- */
  const pop = (text: string, w: THREE.Vector3) => {
    const p = toClient(w);
    ui?.pop(text, p.x - 150, p.y - 70);
  };

  /* ---------- commit ---------- */
  const commit = (step: OilStep) => {
    const r = ctx.dispatch({ type: 'COMMIT_STEP', task: OIL_TASK, step });
    substep = 0;
    chain = false;
    hints.touch();
    if (!r.ok) {
      syncBase();
      refresh();
      return false;
    }
    audio.play('confirm');
    // One message: what happened, and where the view goes next.
    const want = viewFor(nextStep());
    const done = t(`oil.done.${step}`);
    ctx.ui.announce(
      want !== view
        ? `${done} ${t(want === 'cap' ? 'oil.cameraCap' : want === 'drain' ? 'oil.cameraDrain' : 'oil.cameraSide')}`
        : done,
    );
    return true;
  };

  /** A gesture finished: next gesture of the step, or commit the step. */
  const afterGesture = (g: GestureId) => {
    const move = advance(OIL_SPEC, steps(), substep, g);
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
    tail(move.step);
  };

  /** Cosmetic ending that plays after the commit, then the view is brought back in line with the state. */
  const tail = (step: OilStep) => {
    const done = () => {
      session.release();
      if (session.busy === 0) settle();
    };
    switch (step) {
      case 'drained':
        drainTail(done);
        break;
      case 'refilled':
        bottleLeaves(done);
        break;
      default:
        done();
    }
  };

  const settle = () => {
    if (!live) return;
    if (needsSync || !animating()) syncBase();
    const next = nextStep();
    const want = viewFor(next);
    if (want !== view) moveView(want);
    refresh();
  };

  /* ---------- camera ---------- */
  const capCam = new THREE.Object3D();
  capCam.name = 'cam_oil_cap';
  const placeCapCam = () => {
    const a = cam.anchor(
      'cam_oil_cap',
      A.cap,
      new THREE.Vector3(0.64, 0.24, -0.3),
      new THREE.Vector3(A.cap.x, A.cap.y - 0.02, A.cap.z),
    );
    capCam.position.copy(a.position);
    capCam.quaternion.copy(a.quaternion);
    capCam.updateMatrixWorld(true);
  };
  /**
   * The side view frames the three work places together (drain fastener, canister, pan). It is built
   * from the anchors, not from cam_oil, so it follows any bike model; cam_oil stays the contract node.
   */
  const sideCam = new THREE.Object3D();
  const sideLook = new THREE.Vector3();
  const placeSideCam = () => {
    sideLook
      .copy(A.drain)
      .add(A.panSpot)
      .add(A.filterSocket)
      .multiplyScalar(1 / 3);
    sideLook.z -= SIDE_LOOK_DZ;
    sideLook.y += SIDE_LOOK_DY;
    const a = cam.anchor('cam_oil_side', sideLook, SIDE_OFFSET, sideLook);
    sideCam.position.copy(a.position);
    sideCam.quaternion.copy(a.quaternion);
    sideCam.updateMatrixWorld(true);
  };
  /**
   * Under the engine for the drain fastener: the direction of the bike's `cam_oil_drain` (camera to target),
   * aimed between the fastener and the pan and kept above the pan's rim (the model's camera sits near the floor).
   */
  const drainNode = bike.find('cam_oil_drain');
  const drainCam = new THREE.Object3D();
  const placeDrainCam = () => {
    if (!drainNode) return;
    drainNode.updateWorldMatrix(true, false);
    const off = drainNode.getWorldPosition(new THREE.Vector3());
    const tg = drainNode.userData.target as number[] | undefined;
    const to = tg
      ? bike.root.localToWorld(new THREE.Vector3(tg[0], tg[1], tg[2]))
      : A.drain.clone();
    off.sub(to);
    const look = A.drain.clone().lerp(A.panSpot, 0.25);
    // Lifted over the pan's rim, the model camera's line runs through the frame cradle (R3: the bolt
    // was not visible at all). Turned 50 degrees toward the front, it sees under the cradle.
    const flat = new THREE.Vector3(off.x, 0, off.z).applyAxisAngle(UP, DRAIN_YAW).setLength(0.45);
    off.set(flat.x, off.y, flat.z);
    off.y = Math.max(off.y, A.panSpot.y + PAN_SIZE.y + 0.04 - look.y);
    const a = cam.anchor('cam_oil_drain_view', look, off, look);
    drainCam.position.copy(a.position);
    drainCam.quaternion.copy(a.quaternion);
    drainCam.updateMatrixWorld(true);
  };
  /** The view a step wants on this bike: no `cam_oil_drain`, no drain view (the side view frames the fastener). */
  const viewFor = (step: OilStep | null): CameraView => {
    const v = cameraFor(step);
    return v === 'drain' && !drainNode ? 'side' : v;
  };
  const camOf = (v: CameraView) =>
    v === 'cap' ? capCam : v === 'drain' ? drainCam : sideCam;
  const moveView = (v: CameraView) => {
    view = v;
    ctx.focus.moveCamera(camOf(v));
  };
  const { snapIn, backToTray } = flights;

  /* ---------- turn gestures ---------- */
  const applyTurn = (g: GestureId, p: number) => {
    switch (g) {
      case 'turn_drain_open':
        setDrain(p, -p * DRAIN_TOTAL);
        break;
      case 'turn_drain_close':
        setDrain(1 - p, -(1 - p) * DRAIN_TOTAL);
        break;
      case 'unscrew_old':
        setOldFilterPose(p);
        break;
      case 'turn_new': {
        const nf = props.filters.neu;
        atFilter(0.024 * (1 - p), nf.group.position);
        nf.group.quaternion.copy(filterQ());
        nf.spin.rotation.z = (1 - p) * -1.25 * Math.PI;
        break;
      }
      case 'open_cap':
        setCapOpen(p);
        break;
      case 'turn_cap_close':
        setCapOpen(1 - p);
        break;
      default:
        break;
    }
  };

  const showHand = (on: boolean) => {
    handWanted = on;
    ui?.hand.show(on);
    // The socket and ratchet head sit on the drain fastener while the hand turns it.
    const g = currentGesture();
    props.drain.tool.visible =
      on && (g === 'turn_drain_open' || g === 'turn_drain_close');
  };

  const completeTurn = (g: GestureId) => {
    if (!equipped) showHand(false);
    finishGesture(g);
  };

  const turner = createTurner<GestureId>({
    defs: TURNS,
    session,
    current: currentGesture,
    apply: applyTurn,
    complete: completeTurn,
    tick: () => audio.playFx('ratchet'),
    progressUi: (p) => ui?.marker.progress(p),
    showHand: (on) => showHand(on),
    equipped: () => equipped,
  });
  const autoTurn = (g: GestureId) => turner.auto(g);

  /** What happens at the end of each gesture before the step logic moves on. */
  const finishGesture = (g: GestureId) => {
    const w = target?.world.clone() ?? A.drain.clone();
    switch (g) {
      case 'turn_drain_open': {
        audio.playFx('clunk', { gain: 0.7, pitch: 1.2 });
        feedback().drip(w);
        // The loose fastener jumps out a little further and settles back on its thread.
        if (!reduced()) {
          const k = { v: 1 };
          const line = tl();
          line.to(k, {
            v: 1.14,
            duration: 0.07,
            ease: 'power2.out',
            onUpdate: () => setDrain(k.v, -DRAIN_TOTAL),
          });
          line.to(k, {
            v: 1,
            duration: 0.2,
            ease: 'elastic.out(1, 0.45)',
            onUpdate: () => setDrain(k.v, -DRAIN_TOTAL),
          });
        }
        afterGesture(g);
        break;
      }
      case 'unscrew_old': {
        audio.playFx('clunk', { gain: 0.6, pitch: 1.1 });
        session.hold();
        const o = { k: 0 };
        const line = tl();
        line.to(o, {
          k: 1,
          duration: 0.16,
          ease: 'sine.inOut',
          onUpdate: () => {
            filterNode.position.z =
              savedFilter.pos.z - 0.03 - 0.008 * Math.sin(o.k * Math.PI);
          },
        });
        line.eventCallback('onComplete', () => {
          session.release();
          afterGesture(g);
        });
        run(line);
        break;
      }
      case 'turn_new': {
        session.hold();
        const nf = props.filters.neu;
        const line = tl();
        // A short press into the seat along the canister axis, then back.
        const press = { d: 0 };
        const placePress = () => atFilter(press.d, nf.group.position);
        line.to(press, { d: -0.006, duration: 0.06, ease: 'power2.out', onUpdate: placePress });
        line.to(press, { d: 0, duration: 0.12, ease: 'bounce.out', onUpdate: placePress });
        line.eventCallback('onComplete', () => {
          session.release();
          afterGesture(g);
        });
        audio.playFx('clunk');
        pop(t('oil.pop.click'), w);
        run(line);
        break;
      }
      case 'turn_drain_close':
        audio.playFx('clunk', { gain: 0.8 });
        afterGesture(g);
        break;
      case 'open_cap':
        audio.playFx('cap');
        afterGesture(g);
        break;
      case 'turn_cap_close': {
        audio.playFx('cap');
        // Pressed home: a small dip into the neck and a rebound.
        if (!reduced()) {
          const k = { d: 0 };
          const line = tl();
          line.to(k, {
            d: 1,
            duration: 0.06,
            ease: 'power2.out',
            onUpdate: () => (capNode.position.y = savedCap.pos.y - 0.004 * k.d),
          });
          line.to(k, {
            d: 0,
            duration: 0.22,
            ease: 'elastic.out(1, 0.4)',
            onUpdate: () => (capNode.position.y = savedCap.pos.y - 0.004 * k.d),
          });
        }
        afterGesture(g);
        break;
      }
      default:
        afterGesture(g);
    }
  };

  /* ---------- drags ---------- */
  type OilDrag = Drag<PartId>;

  const tray = createTray<PartId>(session, {
    canStart: () => live,
    begin: (d) => beginTrayDrag(d),
    move: (d, x, y) => moveHeld(d, x, y),
    drop: (d, x, y) => drop(d, x, y),
    tap: (part) => chipTap(part),
    giveBack: (d) => giveBack(d),
    changed: () => refresh(),
  });
  const chipDown = (part: PartId, e: PointerEvent) => tray.chipDown(part, e);

  const propFor = (part: PartId): THREE.Object3D | null => {
    if (part === 'pan') return props.pan.group;
    const f = filterOf(part);
    if (f) return f.group;
    const b = bottleOf(part);
    return b ? b.group : null;
  };

  /** The reference point whose depth the held part keeps while it follows the pointer. */
  const depthRef = (part: PartId): THREE.Vector3 =>
    (naturalWorld(part) ?? A.filterSocket).clone();

  const beginTrayDrag = (d: OilDrag): boolean => {
    const part = d.part;
    if (part === 'filter_old') return false;
    tray.setHeld(part);
    d.ref = depthRef(part);
    if (part === 'ratchet') {
      showHand(true);
      ui?.render({ ...lastRender(), held: part });
      return true;
    }
    const o = propFor(part);
    if (!o) return false;
    d.obj = o;
    gsap.killTweensOf(o.position);
    o.scale.setScalar(1);
    o.visible = true;
    if (part === 'pan') {
      props.pan.setFill(0);
      o.quaternion.identity();
    } else if (filterOf(part)) {
      o.quaternion.identity();
      filterOf(part)?.spin.rotation.set(0, 0, 0);
    }
    ui?.render({ ...lastRender(), held: part });
    return true;
  };

  const moveHeld = (d: OilDrag, x: number, y: number) => {
    const w = pointerWorld(x, y, d.ref);
    if (d.part === 'ratchet') {
      const r = ui?.fx.getBoundingClientRect();
      ui?.hand.move(x - (r?.left ?? 0), y - (r?.top ?? 0), 0);
      return;
    }
    const o = d.obj;
    if (!o) return;
    const b = bottleOf(d.part);
    if (b) setBottle(o, w, 28);
    else {
      w.add(d.offset);
      heldFollow(o.position, w);
      if (d.part === 'pan')
        o.position.y = Math.max(o.position.y, A.panSpot.y + 0.1);
    }
  };

  /** Return a held part to the tray in 180 ms. */
  const giveBack = (d: OilDrag) => {
    if (d.part === 'ratchet') {
      if (!equipped) showHand(false);
      return;
    }
    const o = d.obj;
    if (!o) return;
    backToTray(o, d.part, () => syncPropsAfterReturn(d.part));
  };
  const syncPropsAfterReturn = (part: PartId) => {
    if (part === 'pan') {
      // The pan is only visible in the tray (DOM) unless it is placed.
      const v = visualFor(steps());
      props.pan.group.visible = v.panPlaced;
      if (v.panPlaced) {
        props.pan.group.position.copy(A.panSpot);
        props.pan.setFill(v.panFill);
      }
    }
  };

  /** A part was released over the view. */
  const drop = (d: OilDrag, x: number, y: number) => {
    const part = d.part;
    const nat = naturalWorld(part);
    const near =
      nat !== null &&
      (() => {
        const p = toClient(nat);
        return (
          !p.behind &&
          nearestSnap({ x, y }, [
            {
              at: { x: p.x, y: p.y },
              radius: snapPx(part === 'pan' ? 1.6 : 1.15),
            },
          ]) === 0
        );
      })();
    if (!near) {
      giveBack(d);
      return;
    }
    const verdict = classifyChip(part, steps());
    const g = currentGesture();
    const fits =
      verdict.kind === 'ok' &&
      ((part === 'pan' && g === 'place_pan') ||
        (part === 'filter_new' && g === 'place_new') ||
        (part === 'bottle_oil' && g === 'place_bottle') ||
        (part === 'ratchet' && g !== null && TURNS[g]?.hand === true));
    if (fits && g) {
      if (part === 'ratchet') {
        equipped = true;
        giveBack(d);
        showHand(true);
        audio.playFx('clunk', { gain: 0.4, pitch: 1.5 });
        return;
      }
      placePart(part, g);
      return;
    }
    giveBack(d);
    if (verdict.kind === 'ok') {
      // Right part, wrong moment inside the step (for example oil before the cap is open).
      neutralReject(
        part === 'bottle_oil'
          ? t('oil.capFirst')
          : part === 'ratchet'
            ? t('oil.later')
            : t('reject.wrong_order'),
      );
      return;
    }
    reject(part, verdict);
  };

  /* ---------- placing parts ---------- */
  const placePart = (part: PartId, g: GestureId) => {
    const o = propFor(part);
    if (!o) return;
    session.hold();
    if (g === 'place_pan') {
      audio.playFx('slide');
      // Carry it over, lift a hair, set it down: the clunk and the squash happen at the contact.
      const line = tl();
      line.to(o.position, {
        x: A.panSpot.x,
        z: A.panSpot.z,
        y: A.panSpot.y + 0.06,
        duration: 0.17,
        ease: 'power2.out',
      });
      line.to(o.position, { y: A.panSpot.y, duration: 0.1, ease: 'power3.in' });
      line.call(() => {
        audio.playFx('clunk', { gain: 0.55 });
        props.pan.setFill(0);
        impact(o, 0.05);
      });
      line.to({}, { duration: 0.06 });
      line.eventCallback('onComplete', () => {
        session.release();
        afterGesture(g);
      });
      run(line);
    } else if (g === 'place_new') {
      const f = props.filters.neu;
      const to = atFilter(0.024);
      f.group.quaternion.copy(filterQ());
      f.spin.rotation.z = -1.25 * Math.PI;
      audio.playFx('clunk', { gain: 0.5 });
      snapIn(f.group, to, () => {
        impact(f.group, 0.035, 'z');
        session.release();
        afterGesture(g);
      });
    } else if (g === 'place_bottle') {
      const at = A.neck.clone();
      setBottle(props.bottles.oil.group, o.position, 28);
      tiltObj.d = 28;
      const line = tl();
      line.to(o.position, {
        x: at.x,
        y: at.y,
        z: at.z,
        duration: 0.16,
        ease: 'power2.in',
        onUpdate: () => setBottle(props.bottles.oil.group, o.position, 28),
      });
      // Contact on the filler neck, then a small rock back to rest.
      line.call(() => audio.playFx('clunk', { gain: 0.3, pitch: 1.6 }));
      line.to(tiltObj, {
        d: 21,
        duration: 0.07,
        ease: 'power2.out',
        onUpdate: applyTilt,
      });
      line.to(tiltObj, {
        d: 28,
        duration: 0.22,
        ease: 'elastic.out(1, 0.45)',
        onUpdate: applyTilt,
      });
      line.eventCallback('onComplete', () => {
        pour.docked = true;
        pour.tilt = 28;
        tiltObj.d = 28;
        session.release();
        afterGesture(g);
      });
      run(line);
    } else {
      session.release();
    }
  };

  /* ---------- rejections ---------- */
  const neutralReject = (msg: string, pulse = true) => {
    feedback().wrong();
    audio.play('tick');
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    if (pulse) pulseHint(2.6);
    else refresh();
  };
  const pulseHint = (sec: number) => {
    hints.pulse(sec);
    ui?.marker.hint(true);
    refresh();
  };
  const reject = (part: PartId, v: ReturnType<typeof classifyChip>) => {
    if (v.kind === 'ok') return;
    if (v.kind === 'wrong_part') {
      misses++;
      // First miss: show the shape to match. Second: point at the right part.
      matchShown = true;
      neutralReject(t('reject.wrong_order'), misses >= 2);
      if (misses >= 2) pulseHint(4);
      return;
    }
    if (v.implied) {
      // The real rejection from the state layer, shown through dispatch.
      ctx.dispatch({ type: 'COMMIT_STEP', task: OIL_TASK, step: v.implied });
      audio.play('tick');
      pulseHint(2.6);
      return;
    }
    neutralReject(
      part === 'ratchet' || part === 'filter_old'
        ? t('oil.later')
        : t('reject.wrong_order'),
    );
  };

  /* ---------- chip tap: the button path of a placement ---------- */
  const chipTap = (part: PartId) => {
    if (!live || session.busy > 0) return;
    const v = classifyChip(part, steps());
    if (v.kind !== 'ok') {
      reject(part, v);
      return;
    }
    if (ctx.settings().assisted) autoGesture(currentGesture());
    else autoStep();
  };

  /* ---------- automatic playback (tap path and assisted) ---------- */
  const queueAuto = () => {
    const line = tl();
    line.call(() => autoGesture(currentGesture()), [], reduced() ? 0 : 0.14);
    run(line);
  };

  const doNext = () => {
    if (!live || session.busy > 0 || pour.holding) return;
    if (ctx.settings().assisted) autoGesture(currentGesture());
    else autoStep();
  };

  const autoStep = () => {
    chain = true;
    autoGesture(currentGesture());
  };

  const autoGesture = (g: GestureId | null) => {
    if (!g || session.busy > 0 || !live) return;
    hints.touch();
    if (TURNS[g]) {
      autoTurn(g);
      return;
    }
    switch (g) {
      case 'place_pan': {
        const o = props.pan.group;
        o.visible = true;
        props.pan.setFill(0);
        o.position.copy(trayPoint(A.panSpot, 'pan'));
        placePart('pan', g);
        break;
      }
      case 'place_new': {
        const o = props.filters.neu.group;
        o.visible = true;
        o.position.copy(trayPoint(A.filterSocket, 'filter_new'));
        placePart('filter_new', g);
        break;
      }
      case 'place_bottle': {
        const o = props.bottles.oil.group;
        o.visible = true;
        o.position.copy(trayPoint(A.cap, 'bottle_oil'));
        placePart('bottle_oil', g);
        break;
      }
      case 'lift_old':
        liftOldAuto();
        break;
      case 'pour':
        pour.auto = true;
        startPour();
        break;
      case 'return_pan':
        returnPanAuto();
        break;
      default:
        break;
    }
  };

  /* ---------- lift the old filter out ---------- */
  const detachOld = () => {
    scene.attach(filterNode);
  };
  const liftDone = () => {
    filterNode.visible = false;
    restore(savedFilter);
    filterNode.visible = false;
    ui?.chipPulse('filter_old');
  };
  const liftOldAuto = () => {
    session.hold();
    audio.playFx('slide', { gain: 0.8 });
    detachOld();
    feedback().dust(filterNode.position);
    const to = trayPoint(filterNode.position, 'filter_old');
    const line = tl();
    // Anticipation: draw it a little up and out, then it goes.
    line.to(filterNode.position, {
      y: filterNode.position.y + 0.02,
      z: filterNode.position.z - 0.015,
      duration: 0.09,
      ease: 'power2.out',
    });
    line.to(filterNode.position, {
      x: to.x,
      y: to.y,
      z: to.z,
      duration: 0.34,
      ease: 'power2.in',
    });
    line.to(filterNode.scale, {
      x: savedFilter.scale.x * 0.3,
      y: savedFilter.scale.y * 0.3,
      z: savedFilter.scale.z * 0.3,
      duration: 0.1,
    });
    line.eventCallback('onComplete', () => {
      liftDone();
      session.release();
      afterGesture('lift_old');
    });
    run(line);
  };

  const returnPanAuto = () => {
    session.hold();
    audio.playFx('slide');
    const o = props.pan.group;
    const to = trayPoint(o.position, 'pan');
    const line = tl();
    line.to(o.position, {
      y: o.position.y + 0.08,
      duration: 0.12,
      ease: 'power2.out',
    });
    line.to(o.position, {
      x: to.x,
      y: to.y,
      z: to.z,
      duration: 0.3,
      ease: 'power2.in',
    });
    line.eventCallback('onComplete', () => {
      o.visible = false;
      session.release();
      afterGesture('return_pan');
    });
    run(line);
  };

  /* ---------- the drain pour ---------- */
  const drainTail = (done: () => void) => {
    const v = visualFor(steps());
    const dur = reduced() ? 0 : 1;
    const out = A.drainOutlet.clone();
    const surface = (fill: number) =>
      A.panSpot.y + 0.014 + clamp(fill, 0, 1) * (0.07 - 0.03);
    const bottom = () => new THREE.Vector3(out.x, surface(o.fill), out.z);
    const o = { fill: 0, lvl: 0.66, front: 0, tail: 0, w: 0.012 };
    props.pan.setFill(0);
    props.drainStream.width(0.012);
    props.drainStream.span(out, bottom());
    props.drainStream.front(0);
    props.drainStream.tail(0);
    props.drainStream.show(true);
    ui?.setLevel(0.66);
    audio.playFx('glug');
    pop(t('oil.pop.glug'), out);
    // Drain sounds on the timeline's clock (they counted frames: twice as many at 120 Hz).
    let tick0 = -1;
    let trickles = 0;
    let glugs = 0;
    const line = tl();
    line.to(o, {
      front: 1,
      duration: 0.22 * dur,
      ease: 'power1.in',
      onUpdate: () => props.drainStream.front(o.front),
    });
    line.to(
      o,
      {
        fill: v.panFill,
        lvl: 0,
        duration: 1.05 * dur,
        ease: 'power1.inOut',
        onUpdate: () => {
          props.pan.setFill(o.fill);
          props.drainStream.span(out, bottom());
          props.drainStream.width(
            0.012 * (1 - 0.55 * (o.fill / Math.max(0.01, v.panFill))),
          );
          ui?.setLevel(o.lvl);
          if (tick0 < 0) tick0 = line.time();
          const e = line.time() - tick0;
          if (Math.floor(e / 0.117) > trickles) {
            trickles = Math.floor(e / 0.117);
            audio.playFx('trickle');
          }
          if (Math.floor(e / 0.433) > glugs) {
            glugs = Math.floor(e / 0.433);
            audio.playFx('glug', { gain: 0.6, pitch: 1.1 });
          }
        },
      },
      '>-0.04',
    );
    line.to(o, {
      tail: 1,
      duration: 0.28 * dur,
      ease: 'power1.in',
      onUpdate: () => props.drainStream.tail(o.tail),
    });
    line.call(() => props.drainStream.show(false));
    // The last drips.
    for (let i = 0; i < 3; i++) {
      line.call(
        () => {
          if (reduced()) return;
          props.drips.drop(out, bottom(), () => {
            audio.playFx('trickle', { gain: 1.4, pitch: 0.9 });
            props.splash(bottom());
          });
        },
        [],
        i === 0 ? '>' : '>+0.16',
      );
    }
    // The pan takes the weight of the oil: a short dip and a wobble that dies out.
    if (!reduced()) {
      const pg = props.pan.group;
      line.to(
        pg.scale,
        { y: 0.965, x: 1.012, z: 1.012, duration: 0.07, ease: 'power2.out' },
        '>-0.3',
      );
      line.to(pg.scale, {
        x: 1,
        y: 1,
        z: 1,
        duration: 0.4,
        ease: 'elastic.out(1, 0.35)',
      });
    }
    line.to({}, { duration: 0.5 * dur });
    line.eventCallback('onComplete', () => {
      props.pan.setFill(v.panFill);
      ui?.setLevel(0);
      done();
    });
    run(line);
  };

  /* ---------- the refill pour ---------- */
  const streamBottom = () => A.cap.clone().addScaledVector(A.capAxis, 0.004);
  const tiltObj = { d: 28 };
  const applyTilt = () => {
    pour.tilt = tiltObj.d;
    setBottle(props.bottles.oil.group, A.neck.clone(), tiltObj.d);
  };
  const tiltTo = (
    line: ReturnType<typeof gsap.timeline>,
    deg: number,
    dur: number,
    ease = 'power2.inOut',
  ) => {
    line.to(tiltObj, {
      d: deg,
      duration: reduced() ? 0 : dur,
      ease,
      onUpdate: applyTilt,
    });
  };
  let pourLine: { kill(): unknown } | null = null;

  const startPour = () => {
    if (pour.done || !pour.docked || pour.holding) return;
    pour.holding = true;
    hints.touch();
    tiltObj.d = pour.tilt;
    // Anticipation: lean back a touch, then tip forward.
    const b = tl();
    pourLine = b;
    tiltTo(b, 18, 0.12, 'power1.out');
    tiltTo(b, 118, 0.3);
    b.call(() => {
      if (!pour.holding) return;
      pour.streaming = true;
      props.pourStream.width(0.0105);
      props.pourStream.span(A.neck.clone(), streamBottom());
      props.pourStream.front(1);
      props.pourStream.tail(0);
      props.pourStream.show(true);
      audio.playFx('glug');
      pop(t('oil.pop.glug'), A.neck.clone().add(new THREE.Vector3(0, 0.01, 0)));
    });
    run(b);
    refresh();
  };

  const pausePour = () => {
    if (!pour.holding || pour.done) return;
    pour.holding = false;
    pour.auto = false;
    pour.streaming = false;
    pourLine?.kill();
    pourLine = null;
    props.pourStream.show(false);
    const b = tl();
    tiltObj.d = pour.tilt;
    tiltTo(b, 28, 0.22);
    run(b);
    refresh();
  };

  const updatePour = (dt: number) => {
    if (!pour.holding || !pour.streaming || pour.done) return;
    const r = pourStep(pour.level, dt, pour.auto ? POUR_RATE_AUTO : POUR_RATE);
    pour.level = r.level;
    ui?.setLevel(r.level);
    pour.glugAt -= dt;
    pour.trickleAt -= dt;
    if (pour.glugAt <= 0) {
      pour.glugAt = 0.32 + Math.random() * 0.14;
      audio.playFx('glug', { gain: 0.8, pitch: 0.95 + Math.random() * 0.12 });
    }
    if (pour.trickleAt <= 0) {
      pour.trickleAt = 0.07 + Math.random() * 0.08;
      audio.playFx('trickle');
    }
    if (r.done) finishPour();
  };

  const finishPour = () => {
    pour.done = true;
    pour.holding = false;
    pour.streaming = false;
    ui?.setLevel(OIL_STOP);
    ui?.holdEl.classList.remove('is-down');
    session.hold();
    pourLine?.kill();
    pourLine = null;
    const line = tl();
    const o = { tail: 0 };
    tiltObj.d = pour.tilt;
    line.to(o, {
      tail: 1,
      duration: reduced() ? 0 : 0.2,
      onUpdate: () => props.pourStream.tail(o.tail),
    });
    line.call(() => props.pourStream.show(false));
    tiltTo(line, 28, 0.18);
    line.eventCallback('onComplete', () => {
      session.release();
      afterGesture('pour');
    });
    run(line);
    refresh();
  };

  const bottleLeaves = (done: () => void) => {
    const b = props.bottles.oil.group;
    const to = trayPoint(b.position, 'bottle_oil');
    const line = tl();
    tiltObj.d = pour.tilt;
    tiltTo(line, 0, 0.14);
    line.to(b.position, {
      y: b.position.y + 0.08,
      duration: 0.14,
      ease: 'power2.out',
    });
    line.to(b.position, {
      x: to.x,
      y: to.y,
      z: to.z,
      duration: 0.3,
      ease: 'power2.in',
    });
    line.eventCallback('onComplete', () => {
      b.visible = false;
      pour.docked = false;
      ui?.chipPulse('bottle_oil');
      done();
    });
    run(line);
  };

  /* ---------- scene drags: lift the old filter, return the pan ---------- */
  const startSceneDrag = (
    kind: 'return_pan' | 'lift_old',
    id: number,
    x: number,
    y: number,
  ) => {
    const obj = kind === 'return_pan' ? props.pan.group : filterNode;
    const ref = obj.getWorldPosition(new THREE.Vector3());
    const w = pointerWorld(x, y, ref);
    if (kind === 'lift_old') {
      detachOld();
      feedback().dust(ref);
    }
    gsap.killTweensOf(obj.position);
    tray.adopt({
      kind,
      part: kind === 'return_pan' ? 'pan' : 'filter_old',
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
    audio.playFx('slide', { gain: 0.4 });
  };

  const sceneDragMove = (x: number, y: number) => {
    const d = tray.drag();
    if (!d || !d.obj) return;
    d.moved = true;
    const w = pointerWorld(x, y, d.ref).add(d.offset);
    heldFollow(d.obj.position, w);
    if (d.kind === 'return_pan')
      d.obj.position.y = Math.max(d.obj.position.y, A.panSpot.y + 0.06);
  };

  const overTray = (x: number, y: number) => {
    const r = ui?.trayRect();
    const f = focusEl.getBoundingClientRect();
    if (r && inRect({ x, y }, r, 28)) return true;
    return f.width > 0 && inRect({ x, y }, f, 0);
  };

  const sceneDragUp = (x: number, y: number) => {
    const d = tray.drag();
    if (!d || !d.obj) return;
    tray.release();
    const obj = d.obj;
    if (overTray(x, y)) {
      session.hold();
      audio.playFx('slide', { gain: 0.7 });
      const to = trayPoint(
        obj.position,
        d.part === 'pan' ? 'pan' : 'filter_old',
      );
      const line = tl();
      line.to(obj.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: 0.22,
        ease: 'power2.in',
      });
      line.to(obj.scale, {
        x: obj.scale.x * 0.3,
        y: obj.scale.y * 0.3,
        z: obj.scale.z * 0.3,
        duration: 0.08,
      });
      line.eventCallback('onComplete', () => {
        session.release();
        if (d.kind === 'lift_old') {
          liftDone();
          afterGesture('lift_old');
        } else {
          obj.visible = false;
          obj.scale.setScalar(1);
          afterGesture('return_pan');
        }
      });
      run(line);
      return;
    }
    // Not over the tray: spring back, 180 ms.
    session.hold();
    const line = tl();
    line.to(obj.position, {
      x: d.origin.x,
      y: d.origin.y,
      z: d.origin.z,
      duration: 0.18,
      ease: 'power2.out',
    });
    line.eventCallback('onComplete', () => {
      session.release();
      if (d.kind === 'lift_old') {
        savedFilter.parent.add(filterNode);
        setOldFilterPose(turner.prog.unscrew_old ?? 1);
      }
      refresh();
    });
    run(line);
  };

  /* ---------- canvas gestures ---------- */

  const nudge = (msg: string) => {
    ui?.marker.nudge();
    if (now - toastAt > 3) {
      toastAt = now;
      ctx.ui.toast(msg);
    }
  };

  const grabRadius = () =>
    Math.max(64, 0.13 * Math.min(rectOf().width, rectOf().height));

  const sink = {
    down(x: number, y: number, pointerId: number) {
      if (!live || session.busy > 0 || tray.drag() || turner.active()) return;
      hints.touch();
      const g = currentGesture();
      if (!g) return;
      const tw = worldTarget(g);
      if (ctx.settings().assisted) {
        // O02: only a tap on the glowing target plays a move. The pour has no marker: its target is the bottle neck.
        const at = tw?.world ?? (g === 'pour' ? A.neck : null);
        if (at) {
          const p = toClient(at);
          if (Math.hypot(x - p.x, y - p.y) <= grabRadius() * 1.3) {
            autoGesture(g);
            return;
          }
        }
        nudge(t('oil.nudgeAssist'));
        return;
      }
      const def = TURNS[g];
      if (def && tw) {
        const p = toClient(tw.world);
        if (Math.hypot(x - p.x, y - p.y) <= grabRadius()) {
          turner.grab(g, pointerId, x, y, p.x, p.y);
          return;
        }
        nudge(t('oil.nudgeTurn'));
        return;
      }
      if (g === 'pour') {
        if (pour.docked) startPour();
        return;
      }
      if (g === 'return_pan' || g === 'lift_old') {
        const obj = g === 'return_pan' ? props.pan.group : filterNode;
        const p = toClient(obj.getWorldPosition(new THREE.Vector3()));
        if (Math.hypot(x - p.x, y - p.y) <= grabRadius() * 1.3) {
          startSceneDrag(g, pointerId, x, y);
          return;
        }
        nudge(t('oil.nudgeDrag'));
        return;
      }
      nudge(t('oil.nudgeDrag'));
    },
    move(x: number, y: number, _dx: number, _dy: number, pointerId: number) {
      void _dx;
      void _dy;
      const rg = turner.gestureOf();
      if (rg !== null && turner.pointerOf() === pointerId) {
        const w = target?.world ?? worldTarget(rg)?.world;
        if (!w) return;
        const p = toClient(w);
        turner.move(pointerId, x, y, p.x, p.y);
      } else {
        const d = tray.drag();
        if (d && d.pointer === pointerId && d.kind !== 'tray')
          sceneDragMove(x, y);
      }
    },
    up(x: number, y: number, pointerId: number) {
      const d = tray.drag();
      if (turner.active() && turner.pointerOf() === pointerId) {
        turner.release(pointerId);
      } else if (d && d.pointer === pointerId && d.kind !== 'tray') {
        sceneDragUp(x, y);
      } else if (pour.holding && !pour.auto) pausePour();
    },
    cancel() {
      turner.release();
      const dr = tray.drag();
      if (dr && dr.kind !== 'tray') {
        // Cancelled mid drag: the part goes back where it was.
        const d = dr;
        tray.release();
        if (d.obj) d.obj.position.copy(d.origin);
        if (d.kind === 'lift_old') {
          savedFilter.parent.add(filterNode);
          setOldFilterPose(turner.prog.unscrew_old ?? 1);
        }
      }
      if (pour.holding && !pour.auto) pausePour();
    },
  };

  /* ---------- hold to pour (button) ---------- */
  const holdDown = () => {
    if (!live || session.busy > 0) return;
    if (ctx.settings().assisted) {
      autoGesture('pour');
      return;
    }
    if (currentGesture() === 'pour') startPour();
  };
  const holdUp = () => {
    if (pour.holding && !pour.auto) pausePour();
  };

  /* ---------- frame ---------- */
  const lastRender = () => {
    const next = nextStep();
    const g = currentGesture();
    return {
      parts: trayParts(steps()),
      next: next ? requiredPartFor(next, g) : null,
      hint: hints.active(),
      held: tray.held(),
      matchShown: matchShown && next === 'new_filter_seated',
      showHold: g === 'pour' && pour.docked && !pour.done,
      steps: stepRow(steps()),
      stepNo: next ? stepIndex(next) + 1 : OIL_STEPS.length,
      stepTotal: OIL_STEPS.length,
    };
  };

  /** Plain data attributes describing what is on screen, so a test can read the scene state. */
  let flagKey = -1;
  let flagDone = -1;
  let flagBusy = -1;
  const paintFlags = () => {
    // Cheap numeric key each frame; the strings are only built when something changed.
    const pan = props.pan.group.visible ? 1 : 0;
    const old =
      filterNode.visible && filterNode.parent === savedFilter.parent ? 1 : 0;
    const neu = props.filters.neu.group.visible ? 1 : 0;
    const drainOpen = props.drain.open() > 0.5 ? 1 : 0;
    const capOpen = capNode.position.distanceTo(savedCap.pos) > 0.03 ? 1 : 0;
    const key =
      pan | (old << 1) | (neu << 2) | (drainOpen << 3) | (capOpen << 4);
    if (key !== flagKey) {
      flagKey = key;
      rootEl.dataset.oilVisual = `pan:${pan} old:${old} new:${neu} drain:${drainOpen ? 'open' : 'closed'} cap:${capOpen ? 'open' : 'closed'}`;
    }
    const n = steps().length;
    if (n !== flagDone) {
      flagDone = n;
      rootEl.dataset.oilDone = String(n);
    }
    const b = animating() ? 1 : 0;
    if (b !== flagBusy) {
      flagBusy = b;
      rootEl.dataset.oilBusy = String(b);
    }
  };

  /* ---------- shader warm-up: the first drain or pour must not hitch on a compile ---------- */
  let warmFrames = 0;
  const warmStep = () => {
    if (warmFrames > 2) return;
    warmFrames++;
    if (warmFrames === 1) props.warm(true);
    else if (warmFrames === 2) {
      props.warm(false);
      if (!live) syncBase();
    }
  };

  const off = ctx.onFrame((dt, time) => {
    warmStep();
    now = time;
    props.setTime(time);
    props.pulse(reduced() ? 0.5 : 0.5 + 0.5 * Math.sin(time * 5));
    paintFlags();
    // The log is read inside its own focus view: point at the bike once the player is back out.
    if (afterLog && ctx.focus.current() === null) flushAfterLog();
    if (!live || !ui) return;
    camera.updateMatrixWorld(true);
    // Reads first (rectangles are cached for the frame), writes after: no layout thrash.
    cam.beginFrame([ui.fx]);
    cam.applyOffset();
    session.prune();
    // Idle hints: a glow after 12 s, the words after 25 s, the assist offer after 45 s.
    hints.tick(dt, !animating() && nextStep() !== null);
    updatePour(dt);
    // Marker and hand follow their world anchors through the moving camera.
    const fr = cam.rectOf(ui.fx);
    if (target) {
      const p = toClient(target.world);
      ui.marker.move(p.x - fr.left, p.y - fr.top);
      if (handWanted && tray.drag()?.part !== 'ratchet') {
        const g = currentGesture();
        const want = g ? turner.strokeDeg(g, turner.prog[g] ?? 0) : 0;
        handDeg = approach(handDeg, want, dt, 24);
        ui.hand.move(p.x - fr.left, p.y - fr.top, handDeg);
      }
    }
    if (needsSync && !animating()) settle();
    ui.flush();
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
    props.refresh();
    refreshBeacon();
    ui = createOilUi(ctx, rootEl, session.signal() as AbortSignal, {
      chipDown,
      chipClick: (p) => chipTap(p),
      holdDown,
      holdUp,
    });
    ui.setLevel(visualFor(steps()).level);
    ui.flush();
    pour.level = 0;
    pour.holding = false;
    pour.auto = false;
    pour.docked = false;
    pour.done = false;
    syncBase();
    refresh();
  };

  const endSession = () => {
    if (!live) return;
    live = false;
    turner.release();
    // Aborts the listeners, kills the timelines and lets go of a held part (tray cleanup is tied to the session).
    session.end();
    pour.holding = false;
    pour.streaming = false;
    gsap.killTweensOf(props.pan.group.position);
    gsap.killTweensOf(filterNode.position);
    gsap.killTweensOf(filterNode.scale);
    for (const o of [
      props.pan.group,
      props.filters.neu.group,
      props.bottles.oil.group,
    ]) {
      gsap.killTweensOf(o.position);
      gsap.killTweensOf(o.scale);
    }
    props.hideAll();
    ui?.destroy();
    ui = null;
    cam.clear();
    target = null;
    restore(savedFilter);
    restore(savedCap);
    needsSync = false;
    syncBase();
    delete rootEl.dataset.oilStep;
    delete rootEl.dataset.oilGesture;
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
    const why = unlockReason();
    if (why) {
      const msg = t(why);
      ctx.ui.toast(msg);
      ctx.ui.announce(msg);
      return;
    }
    props.refresh();
    placeCapCam();
    placeSideCam();
    placeDrainCam();
    view = viewFor(nextStep());
    ctx.focus.begin({
      id: OIL_TASK,
      cam: camOf(view),
      panel: {
        title: t('oil.title'),
        instruction: gestureText(currentGesture(), nextStep()),
        steps: mainButton(),
        help: t('oil.help'),
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink,
      onRotate() {
        const g = currentGesture();
        if (g && TURNS[g] && !session.busy) autoTurn(g);
      },
      onLeave: endSession,
    });
    if (ctx.focus.current() === OIL_TASK) startSession();
  };

  /* ---------- picker ---------- */
  const center = new THREE.Vector3().copy(pickMesh.position);
  const meshes: THREE.Mesh[] = [pickMesh];
  if (hullHost) meshes.push(hullHost);
  picker.add({
    id: OIL_TASK,
    meshes,
    center,
    label: () => t('oil.poi'),
    setHighlight(on) {
      aimed = on;
      paintHull();
    },
    onInteract: open,
  });

  /* ---------- state ---------- */
  const flushAfterLog = () => {
    afterLog = false;
    // Only the task the objective line names speaks after the log, or a later feature overwrites it.
    if (
      nextStep() === OIL_STEPS[0] &&
      nextObjective(store.getState(), config) === OIL_TASK
    ) {
      ctx.ui.caption(t('oil.afterLog'), 7000);
      ctx.flashRegions(['engine'], 9);
    }
  };
  ctx.onState((s: RunState, e) => {
    if (e?.type === 'INSPECT') afterLog = true;
    if (e?.type === 'HINT_SHOWN' && e.objective === OIL_TASK && live)
      pulseHint(4);
    if (e?.type === 'RESET') {
      session.killAll();
    }
    void s;
    // Hints and discoveries change nothing the bike shows: never touch a gesture in flight for those.
    const structural = !e || e.type === 'RESET' || e.type === 'COMMIT_STEP';
    if (structural) syncBase();
    refreshBeacon();
    if (live && structural) refresh();
  });
  ctx.disposer.add(() => {
    picker.remove(OIL_TASK);
  });
};
