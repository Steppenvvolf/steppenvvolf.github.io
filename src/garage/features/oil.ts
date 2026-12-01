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
import { lockReason } from '../state/index.ts';
import type { RunState } from '../state/types.ts';
import {
  OIL_STOP,
  clamp,
  nearestSnap,
  pourStep,
  rayPlane,
  snapRadiusPx,
  strokeAngleDeg,
  ticksCrossed,
  turnMove,
  turnProgress,
  turnRegrab,
  turnStart,
  approach,
  inRect,
} from './oil-math.ts';
import type { TurnConfig, TurnState } from './oil-math.ts';
import {
  GESTURES,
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
import { createOilProps } from './oil-props.ts';
import type { FilterProp } from './oil-props.ts';
import { createOilUi } from './oil-ui.ts';
import type { OilUi } from './oil-ui.ts';

const DRAIN_TOTAL = 1.5 * Math.PI;
const POUR_RATE = 0.34;
const POUR_RATE_AUTO = 0.5;
/** View zoom while working on the engine. */
const ZOOM = 1.4;

interface TurnDef {
  cfg: TurnConfig;
  ticks: number;
  hand: boolean;
}

const turnCfg = (dir: 1 | -1, total: number): TurnConfig => ({
  dir,
  total,
  deadZone: 14,
  maxStep: 1.6,
});

/** Counter clockwise (dir -1) opens or removes, clockwise (dir 1) closes or tightens. */
const TURNS: Partial<Record<GestureId, TurnDef>> = {
  turn_drain_open: { cfg: turnCfg(-1, DRAIN_TOTAL), ticks: 9, hand: true },
  unscrew_old: { cfg: turnCfg(-1, DRAIN_TOTAL), ticks: 9, hand: true },
  turn_new: { cfg: turnCfg(1, 1.25 * Math.PI), ticks: 8, hand: false },
  turn_drain_close: { cfg: turnCfg(1, DRAIN_TOTAL), ticks: 9, hand: true },
  open_cap: { cfg: turnCfg(-1, Math.PI), ticks: 6, hand: false },
  turn_cap_close: { cfg: turnCfg(1, Math.PI), ticks: 6, hand: false },
};

type Anim = { kill(): unknown };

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
    // The old canister points along the local axis that faces -Z once the bike transform is applied.
    const box = new THREE.Box3().setFromObject(filterNode);
    const size = box.getSize(new THREE.Vector3());
    const w = new THREE.Vector3(0, size.y * 0.5 + 0.002, -size.z * 0.3);
    filterNode.updateWorldMatrix(true, false);
    const local = filterNode.worldToLocal(
      new THREE.Vector3().copy(w).add(box.getCenter(new THREE.Vector3())),
    );
    tab.position.copy(local);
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
  let ac: AbortController | null = null;
  let substep = 0;
  let busy = 0;
  let chain = false;
  let view: CameraView = 'side';
  let misses = 0;
  let matchShown = false;
  let hintLeft = 0;
  let idle = 0;
  let idleLevel = 0;
  let toastAt = -99;
  let now = 0;
  const anims = new Set<Anim>();
  const prog: Partial<Record<GestureId, number>> = {};
  let turnRt: {
    g: GestureId;
    st: TurnState;
    pointer: number | null;
  } | null = null;
  let equipped = false;
  let handDeg = 0;
  let handWanted = false;
  let target: { world: THREE.Vector3; turn: boolean; dir: 1 | -1 } | null =
    null;
  let afterLog = false;
  let needsSync = false;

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

  const track = <T extends Anim>(a: T): T => {
    anims.add(a);
    return a;
  };
  const killAll = () => {
    for (const a of anims) a.kill();
    anims.clear();
  };
  const tl = () => track(gsap.timeline());
  /** Reduced motion: no motion at all, jump to the end of the animation. */
  const run = (line: ReturnType<typeof gsap.timeline>) => {
    if (reduced()) line.progress(1);
    return line;
  };

  /* ---------- geometry helpers ---------- */
  const tmp = new THREE.Vector3();
  const rectOf = () => canvas.getBoundingClientRect();
  const toClient = (w: THREE.Vector3) => {
    const r = rectOf();
    tmp.copy(w).project(camera);
    return {
      x: r.left + (tmp.x * 0.5 + 0.5) * r.width,
      y: r.top + (-tmp.y * 0.5 + 0.5) * r.height,
      behind: tmp.z > 1,
    };
  };
  const ray = new THREE.Raycaster();
  /** World point under a client position on the plane facing the camera through `ref`. */
  const pointerWorld = (cx: number, cy: number, ref: THREE.Vector3) => {
    const r = rectOf();
    ray.setFromCamera(
      new THREE.Vector2(
        ((cx - r.left) / r.width) * 2 - 1,
        -(((cy - r.top) / r.height) * 2 - 1),
      ),
      camera,
    );
    const n = camera.getWorldDirection(new THREE.Vector3());
    const hit = rayPlane(
      [ray.ray.origin.x, ray.ray.origin.y, ray.ray.origin.z],
      [ray.ray.direction.x, ray.ray.direction.y, ray.ray.direction.z],
      [ref.x, ref.y, ref.z],
      [n.x, n.y, n.z],
    );
    return hit ? new THREE.Vector3(hit[0], hit[1], hit[2]) : ref.clone();
  };
  const camRight = () => {
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    r.y = 0;
    return r.lengthSq() < 1e-6 ? new THREE.Vector3(1, 0, 0) : r.normalize();
  };
  const snapPx = (k = 1) => snapRadiusPx(rectOf().width, rectOf().height) * k;
  const trayPoint = (ref: THREE.Vector3, part?: PartId) => {
    const rc = part ? ui?.chipRect(part) : null;
    const tr = ui?.trayRect();
    const r = rc && rc.width > 0 ? rc : tr;
    const cx = r ? r.left + r.width / 2 : rectOf().left + rectOf().width * 0.5;
    const cy = r ? r.top + r.height / 2 : rectOf().bottom - 30;
    return pointerWorld(cx, cy, ref);
  };

  /* ---------- bike part visuals (all pure functions of a number) ---------- */
  const filterAxisSpin = new THREE.Quaternion();
  const AXIS_Z = new THREE.Vector3(0, 0, 1);
  /** Unscrewing: spin about the canister axis and slide it out along -Z. p 0 (on) to 1 (loose). */
  const setOldFilterPose = (p: number) => {
    const n = filterNode;
    if (n.parent !== savedFilter.parent) return;
    filterAxisSpin.setFromAxisAngle(AXIS_Z, -p * DRAIN_TOTAL);
    n.quaternion.copy(filterAxisSpin).multiply(savedFilter.quat);
    n.position.copy(savedFilter.pos);
    n.position.z -= 0.03 * p;
  };
  const setDrain = (open: number, turn: number) => {
    props.drain.group.position.copy(A.drain);
    props.drain.setOpen(open, turn);
  };
  const capAside = new THREE.Vector3(0.07, 0, 0);
  /** u 0 closed .. 1 open and lying beside the opening. Spin and lift first, then slide aside. */
  const setCapOpen = (u: number) => {
    const n = capNode;
    if (n.parent !== savedCap.parent) return;
    const spin = clamp(u / 0.5, 0, 1);
    const slide = clamp((u - 0.5) / 0.5, 0, 1);
    n.position.copy(savedCap.pos);
    n.position.y += 0.028 * (1 - slide) - 0.01 * slide;
    n.position.addScaledVector(capAside, slide);
    const q = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(0, 1, 0), spin * Math.PI * 1.5)
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 0, 1),
          -1.35 * slide,
        ),
      );
    n.quaternion.copy(q).multiply(savedCap.quat);
    props.cap.hole.position.copy(A.cap).setY(A.cap.y - 0.0);
    props.cap.hole.visible = u > 0.45;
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

  /** Bottle with the opening at `at`, leaning `deg` degrees toward the screen right. */
  const setBottle = (b: THREE.Object3D, at: THREE.Vector3, deg: number) => {
    const a = (deg * Math.PI) / 180;
    // The body leans away from the engine, to the left of the screen, so it never hides the filler.
    const d = camRight().multiplyScalar(-Math.sin(a));
    d.y -= Math.cos(a);
    b.position.copy(at);
    b.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d.normalize());
    b.visible = true;
  };

  /* ---------- derived visuals ---------- */
  const animating = () =>
    busy > 0 || turnRt !== null || drag !== null || pour.holding;
  const syncBase = () => {
    if (animating()) {
      needsSync = true;
      return;
    }
    needsSync = false;
    props.refresh();
    const v = visualFor(steps());
    // Old canister: on the engine, or gone.
    restore(savedFilter);
    filterNode.visible = v.oldFilterOn && savedFilter.visible;
    // New canister.
    const nf = props.filters.neu;
    nf.group.visible = v.newFilterOn;
    nf.group.position.copy(A.filterSocket);
    nf.group.quaternion.identity();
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
    for (const g of Object.keys(prog) as GestureId[]) delete prog[g];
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
          world: A.drain.clone().add(new THREE.Vector3(-0.03, 0, 0)),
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
          world: A.cap.clone().add(new THREE.Vector3(0, 0.02, 0)),
          turn: true,
          dir,
        };
      case 'place_bottle':
        return {
          world: A.cap.clone().add(new THREE.Vector3(0, 0.05, 0)),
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
      return A.filterSocket.clone().add(new THREE.Vector3(0, 0, -0.06));
    if (bottleOf(part)) return A.cap.clone().add(new THREE.Vector3(0, 0.05, 0));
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
    const next = nextStep();
    const g = currentGesture();
    if (!next) return [];
    const label =
      ctx.settings().assisted && g
        ? t(`oil.gestureDo.${g}`)
        : t(`oil.stepDo.${next}`);
    const out = [
      {
        id: 'do',
        label,
        primary: true,
        soft: busy > 0 || pour.holding,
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
      hint: hintLeft > 0,
      held: heldPart,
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
    if (!(g && TURNS[g]?.hand) && !turnRt && !drag) {
      equipped = false;
      showHand(false);
    }
    if (!live || !target || !g) {
      ui?.marker.hide();
      return;
    }
    ui?.marker.show(target.turn, target.dir);
    ui?.marker.progress(prog[g] ?? 0);
    switch (g) {
      case 'place_pan':
        props.pan.ghost.position.copy(A.panSpot);
        props.pan.ghost.visible = true;
        break;
      case 'place_new':
        props.filters.ghost.position.copy(A.filterSocket);
        props.filters.ghost.visible = true;
        break;
      case 'turn_drain_open':
      case 'turn_drain_close':
        props.drain.ring.visible = true;
        break;
      case 'open_cap':
      case 'turn_cap_close':
        props.cap.ring.position.copy(A.cap).setY(A.cap.y + 0.012);
        props.cap.ring.visible = true;
        break;
      case 'place_bottle': {
        const gh = props.bottles.ghost;
        setBottle(gh, A.cap.clone().add(new THREE.Vector3(0, 0.05, 0)), 28);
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
    idle = 0;
    idleLevel = 0;
    if (!r.ok) {
      syncBase();
      refresh();
      return false;
    }
    audio.play('confirm');
    // One message: what happened, and where the view goes next.
    const want = cameraFor(nextStep());
    const done = t(`oil.done.${step}`);
    ctx.ui.announce(
      want !== view
        ? `${done} ${t(want === 'cap' ? 'oil.cameraCap' : 'oil.cameraSide')}`
        : done,
    );
    return true;
  };

  /** A gesture finished: next gesture of the step, or commit the step. */
  const afterGesture = (g: GestureId) => {
    const step = nextStep();
    if (!step) return;
    const list = GESTURES[step];
    if (list[substep] !== g) return;
    idle = 0;
    idleLevel = 0;
    if (substep < list.length - 1) {
      substep++;
      refresh();
      if (chain) queueAuto();
      return;
    }
    // Busy first: the state change below must not repaint the bike before the ending plays.
    busy++;
    if (!commit(step)) {
      busy = Math.max(0, busy - 1);
      return;
    }
    tail(step);
  };

  /** Cosmetic ending that plays after the commit, then the view is brought back in line with the state. */
  const tail = (step: OilStep) => {
    const done = () => {
      busy = Math.max(0, busy - 1);
      if (busy === 0) settle();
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
    const want = cameraFor(next);
    if (want !== view) moveView(want);
    refresh();
  };

  /* ---------- camera ---------- */
  const capCam = new THREE.Object3D();
  capCam.name = 'cam_oil_cap';
  const placeCapCam = () => {
    const c = new THREE.PerspectiveCamera();
    c.position.copy(A.cap).add(new THREE.Vector3(0.64, 0.24, -0.3));
    c.lookAt(A.cap.x, A.cap.y - 0.02, A.cap.z);
    capCam.position.copy(c.position);
    capCam.quaternion.copy(c.quaternion);
    capCam.updateMatrixWorld(true);
  };
  const moveView = (v: CameraView) => {
    view = v;
    ctx.focus.moveCamera(v === 'cap' ? capCam : camSide);
  };
  let offKey = '';
  const applyViewOffset = () => {
    const r = rectOf();
    const p = focusEl.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (p.width > 0 && !focusEl.hidden) {
      if (p.left > r.width * 0.4) dx = p.width * 0.5;
      else dy = p.height * 0.5;
    }
    const key = `${r.width}|${r.height}|${dx}|${dy}`;
    if (key === offKey) return;
    offKey = key;
    // A sub window of a larger virtual image: zooms in a little and keeps the work clear of the panel.
    const fw = r.width * ZOOM;
    const fh = r.height * ZOOM;
    camera.setViewOffset(
      fw,
      fh,
      (fw - r.width) / 2 + dx,
      (fh - r.height) / 2 + dy,
      r.width,
      r.height,
    );
  };

  /* ---------- flights and snaps ---------- */
  const snapIn = (
    obj: THREE.Object3D,
    to: THREE.Vector3,
    done: () => void,
    dur = 0.15,
  ) => {
    const line = tl();
    line.to(obj.position, {
      x: to.x,
      y: to.y,
      z: to.z,
      duration: dur,
      ease: 'back.out(2.6)',
    });
    line.eventCallback('onComplete', done);
    return run(line);
  };
  const backToTray = (obj: THREE.Object3D, part: PartId, done?: () => void) => {
    const to = trayPoint(obj.position, part);
    const line = tl();
    line.to(obj.position, {
      x: to.x,
      y: to.y,
      z: to.z,
      duration: 0.18,
      ease: 'power2.out',
    });
    line.to(obj.scale, { x: 0.3, y: 0.3, z: 0.3, duration: 0.06 }, '>-0.02');
    line.eventCallback('onComplete', () => {
      obj.visible = false;
      obj.scale.setScalar(1);
      done?.();
    });
    return run(line);
  };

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
        nf.group.position.copy(A.filterSocket);
        nf.group.position.z -= 0.024 * (1 - p);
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
  };

  const setTurn = (g: GestureId, p: number) => {
    const def = TURNS[g];
    if (!def) return;
    const prev = prog[g] ?? 0;
    const v = clamp(p, 0, 1);
    prog[g] = v;
    applyTurn(g, v);
    const n = Math.min(3, ticksCrossed(prev, v, def.ticks));
    for (let i = 0; i < n; i++) audio.playFx('ratchet');
    ui?.marker.progress(v);
    if (v >= 1 && currentGesture() === g) completeTurn(g);
  };

  const completeTurn = (g: GestureId) => {
    turnRt = null;
    if (!equipped) showHand(false);
    finishGesture(g);
  };

  /** What happens at the end of each gesture before the step logic moves on. */
  const finishGesture = (g: GestureId) => {
    const w = target?.world.clone() ?? A.drain.clone();
    switch (g) {
      case 'turn_drain_open':
        audio.playFx('clunk', { gain: 0.7, pitch: 1.2 });
        afterGesture(g);
        break;
      case 'unscrew_old': {
        audio.playFx('clunk', { gain: 0.6, pitch: 1.1 });
        busy++;
        const o = { k: 0 };
        const line = tl();
        line.to(o, {
          k: 1,
          duration: 0.14,
          onUpdate: () => {
            filterNode.position.z =
              savedFilter.pos.z - 0.03 - 0.006 * Math.sin(o.k * Math.PI);
          },
        });
        line.eventCallback('onComplete', () => {
          busy--;
          afterGesture(g);
        });
        run(line);
        break;
      }
      case 'turn_new': {
        busy++;
        const nf = props.filters.neu;
        const line = tl();
        line.to(nf.group.position, {
          z: A.filterSocket.z + 0.006,
          duration: 0.06,
          ease: 'power2.out',
        });
        line.to(nf.group.position, {
          z: A.filterSocket.z,
          duration: 0.12,
          ease: 'bounce.out',
        });
        line.eventCallback('onComplete', () => {
          busy--;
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
      case 'turn_cap_close':
        audio.playFx('cap');
        afterGesture(g);
        break;
      default:
        afterGesture(g);
    }
  };

  const autoTurn = (g: GestureId) => {
    const def = TURNS[g];
    if (!def || busy) return;
    busy++;
    showHand(def.hand);
    const p0 = prog[g] ?? 0;
    const o = { p: p0 };
    const line = tl();
    line.to(o, {
      p: 1,
      duration: 0.45 + 0.45 * (1 - p0),
      ease: 'power1.inOut',
      onUpdate: () => {
        setTurnQuiet(g, o.p);
      },
    });
    line.eventCallback('onComplete', () => {
      busy = Math.max(0, busy - 1);
      if (!equipped) showHand(false);
      setTurn(g, 1);
    });
    run(line);
  };
  /** Like setTurn but never completes: the auto animation completes it. */
  const setTurnQuiet = (g: GestureId, p: number) => {
    const def = TURNS[g];
    if (!def) return;
    const prev = prog[g] ?? 0;
    const v = Math.min(0.9999, clamp(p, 0, 1));
    prog[g] = v;
    applyTurn(g, v);
    const n = Math.min(2, ticksCrossed(prev, v, def.ticks));
    for (let i = 0; i < n; i++) audio.playFx('ratchet');
    ui?.marker.progress(v);
  };
  const strokeDeg = (g: GestureId, p: number) => {
    const def = TURNS[g];
    if (!def) return 0;
    return def.cfg.dir * strokeAngleDeg(p * def.cfg.total, Math.PI / 3, 46);
  };

  /* ---------- drags ---------- */
  type DragKind = 'tray' | 'return_pan' | 'lift_old';
  interface Drag {
    kind: DragKind;
    part: PartId;
    obj: THREE.Object3D | null;
    pointer: number;
    offset: THREE.Vector3;
    ref: THREE.Vector3;
    ac: AbortController | null;
    moved: boolean;
    x0: number;
    y0: number;
    origin: THREE.Vector3;
  }
  let drag: Drag | null = null;
  let heldPart: PartId | null = null;

  const endDrag = () => {
    drag?.ac?.abort();
    drag = null;
    if (heldPart) {
      heldPart = null;
      if (live) refresh();
    }
  };

  const propFor = (part: PartId): THREE.Object3D | null => {
    if (part === 'pan') return props.pan.group;
    const f = filterOf(part);
    if (f) return f.group;
    const b = bottleOf(part);
    return b ? b.group : null;
  };

  const chipDown = (part: PartId, e: PointerEvent) => {
    if (!live || busy > 0 || drag) return;
    const a = new AbortController();
    drag = {
      kind: 'tray',
      part,
      obj: null,
      pointer: e.pointerId,
      offset: new THREE.Vector3(),
      ref: new THREE.Vector3(),
      ac: a,
      moved: false,
      x0: e.clientX,
      y0: e.clientY,
      origin: new THREE.Vector3(),
    };
    const opts = { signal: a.signal };
    window.addEventListener('pointermove', trayMove, opts);
    window.addEventListener('pointerup', trayUp, opts);
    window.addEventListener('pointercancel', trayCancel, opts);
    window.addEventListener('blur', trayCancel, opts);
    // Escape or Q cancel the held part first; only the next press leaves the view.
    window.addEventListener(
      'keydown',
      (k) => {
        if (k.code !== 'Escape' && k.code !== 'KeyQ') return;
        k.stopImmediatePropagation();
        k.preventDefault();
        trayCancel();
      },
      { signal: a.signal, capture: true },
    );
  };

  /** The reference point whose depth the held part keeps while it follows the pointer. */
  const depthRef = (part: PartId): THREE.Vector3 =>
    (naturalWorld(part) ?? A.filterSocket).clone();

  const trayMove = (e: PointerEvent) => {
    const d = drag;
    if (!d || d.kind !== 'tray' || e.pointerId !== d.pointer) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 8) return;
      d.moved = true;
      if (!beginTrayDrag(d)) return;
    }
    moveHeld(d, e.clientX, e.clientY);
  };

  const beginTrayDrag = (d: Drag): boolean => {
    const part = d.part;
    if (part === 'filter_old') return false;
    heldPart = part;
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

  const moveHeld = (d: Drag, x: number, y: number) => {
    const w = pointerWorld(x, y, d.ref);
    if (d.part === 'ratchet') {
      const r = ui?.fx.getBoundingClientRect();
      ui?.hand.move(x - (r?.left ?? 0), y - (r?.top ?? 0), 0, handWidth());
      return;
    }
    const o = d.obj;
    if (!o) return;
    const b = bottleOf(d.part);
    if (b) setBottle(o, w, 28);
    else {
      w.add(d.offset);
      o.position.lerp(w, 0.65);
      if (d.part === 'pan')
        o.position.y = Math.max(o.position.y, A.panSpot.y + 0.1);
    }
  };

  const trayCancel = () => {
    const d = drag;
    if (!d) return;
    if (d.kind === 'tray' && d.moved) giveBack(d);
    endDrag();
  };

  /** Return a held part to the tray in 180 ms. */
  const giveBack = (d: Drag) => {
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

  const trayUp = (e: PointerEvent) => {
    const d = drag;
    if (!d || d.kind !== 'tray' || e.pointerId !== d.pointer) return;
    const moved = d.moved;
    const part = d.part;
    const x = e.clientX;
    const y = e.clientY;
    d.ac?.abort();
    d.ac = null;
    if (!moved) {
      drag = null;
      chipTap(part);
      return;
    }
    drop(d, x, y);
    drag = null;
    heldPart = null;
    if (live) refresh();
  };

  /** A part was released over the view. */
  const drop = (d: Drag, x: number, y: number) => {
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
    busy++;
    if (g === 'place_pan') {
      audio.playFx('slide');
      snapIn(o, A.panSpot, () => {
        audio.playFx('clunk', { gain: 0.55 });
        props.pan.setFill(0);
        busy--;
        afterGesture(g);
      });
    } else if (g === 'place_new') {
      const f = props.filters.neu;
      const to = A.filterSocket.clone();
      to.z -= 0.024;
      f.spin.rotation.z = -1.25 * Math.PI;
      audio.playFx('clunk', { gain: 0.5 });
      snapIn(f.group, to, () => {
        busy--;
        afterGesture(g);
      });
    } else if (g === 'place_bottle') {
      const at = A.cap.clone().add(new THREE.Vector3(0, 0.05, 0));
      setBottle(props.bottles.oil.group, o.position, 28);
      const line = tl();
      line.to(o.position, {
        x: at.x,
        y: at.y,
        z: at.z,
        duration: 0.16,
        ease: 'back.out(2)',
        onUpdate: () => setBottle(props.bottles.oil.group, o.position, 28),
      });
      line.eventCallback('onComplete', () => {
        audio.playFx('clunk', { gain: 0.3, pitch: 1.6 });
        pour.docked = true;
        pour.tilt = 28;
        tiltObj.d = 28;
        busy--;
        afterGesture(g);
      });
      run(line);
    } else {
      busy--;
    }
  };

  /* ---------- rejections ---------- */
  const neutralReject = (msg: string, pulse = true) => {
    audio.play('tick');
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    if (pulse) pulseHint(2.6);
    else refresh();
  };
  const pulseHint = (sec: number) => {
    hintLeft = Math.max(hintLeft, sec);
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
    if (!live || busy > 0) return;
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
    if (!live || busy > 0 || pour.holding) return;
    if (ctx.settings().assisted) autoGesture(currentGesture());
    else autoStep();
  };

  const autoStep = () => {
    chain = true;
    autoGesture(currentGesture());
  };

  const autoGesture = (g: GestureId | null) => {
    if (!g || busy > 0 || !live) return;
    idle = 0;
    idleLevel = 0;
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
    busy++;
    audio.playFx('slide', { gain: 0.8 });
    detachOld();
    const to = trayPoint(filterNode.position, 'filter_old');
    const line = tl();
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
      busy--;
      afterGesture('lift_old');
    });
    run(line);
  };

  const returnPanAuto = () => {
    busy++;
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
      busy--;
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
    let tickAcc = 0;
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
          tickAcc += 1;
          if (tickAcc % 7 === 0) audio.playFx('trickle');
          if (tickAcc % 26 === 0)
            audio.playFx('glug', { gain: 0.6, pitch: 1.1 });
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
    line.to({}, { duration: 0.5 * dur });
    line.eventCallback('onComplete', () => {
      props.pan.setFill(v.panFill);
      ui?.setLevel(0);
      done();
    });
    run(line);
  };

  /* ---------- the refill pour ---------- */
  const streamBottom = () => A.cap.clone().setY(A.cap.y + 0.004);
  const tiltObj = { d: 28 };
  const applyTilt = () => {
    pour.tilt = tiltObj.d;
    setBottle(
      props.bottles.oil.group,
      A.cap.clone().add(new THREE.Vector3(0, 0.05, 0)),
      tiltObj.d,
    );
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
  let pourLine: Anim | null = null;

  const startPour = () => {
    if (pour.done || !pour.docked || pour.holding) return;
    pour.holding = true;
    idle = 0;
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
      props.pourStream.span(
        A.cap.clone().add(new THREE.Vector3(0, 0.05, 0)),
        streamBottom(),
      );
      props.pourStream.front(1);
      props.pourStream.tail(0);
      props.pourStream.show(true);
      audio.playFx('glug');
      pop(t('oil.pop.glug'), A.cap.clone().add(new THREE.Vector3(0, 0.06, 0)));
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
    busy++;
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
      busy--;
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
    if (kind === 'lift_old') detachOld();
    gsap.killTweensOf(obj.position);
    drag = {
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
    };
    audio.playFx('slide', { gain: 0.4 });
  };

  const sceneDragMove = (x: number, y: number) => {
    const d = drag;
    if (!d || !d.obj) return;
    d.moved = true;
    const w = pointerWorld(x, y, d.ref).add(d.offset);
    d.obj.position.lerp(w, 0.7);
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
    const d = drag;
    if (!d || !d.obj) return;
    drag = null;
    const obj = d.obj;
    if (overTray(x, y)) {
      busy++;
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
        busy--;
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
    busy++;
    const line = tl();
    line.to(obj.position, {
      x: d.origin.x,
      y: d.origin.y,
      z: d.origin.z,
      duration: 0.18,
      ease: 'power2.out',
    });
    line.eventCallback('onComplete', () => {
      busy--;
      if (d.kind === 'lift_old') {
        savedFilter.parent.add(filterNode);
        setOldFilterPose(prog.unscrew_old ?? 1);
      }
      refresh();
    });
    run(line);
  };

  /* ---------- canvas gestures ---------- */
  const handWidth = () => {
    const r = rectOf();
    return clamp(0.34 * Math.min(r.width, r.height), 150, 300);
  };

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
      if (!live || busy > 0 || drag || turnRt) return;
      idle = 0;
      const g = currentGesture();
      if (!g) return;
      if (ctx.settings().assisted) {
        autoGesture(g);
        return;
      }
      const tw = worldTarget(g);
      const def = TURNS[g];
      if (def && tw) {
        const p = toClient(tw.world);
        if (Math.hypot(x - p.x, y - p.y) <= grabRadius()) {
          const st = turnMove(
            turnRegrab({ last: null, rad: (prog[g] ?? 0) * def.cfg.total }),
            def.cfg,
            x,
            y,
            p.x,
            p.y,
          );
          turnRt = { g, st, pointer: pointerId };
          showHand(def.hand);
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
      if (turnRt && turnRt.pointer === pointerId) {
        const def = TURNS[turnRt.g];
        const tw = worldTarget(turnRt.g);
        if (!def || !tw) return;
        const p = toClient(tw.world);
        turnRt.st = turnMove(turnRt.st, def.cfg, x, y, p.x, p.y);
        setTurn(turnRt.g, turnProgress(turnRt.st, def.cfg));
      } else if (drag && drag.pointer === pointerId && drag.kind !== 'tray') {
        sceneDragMove(x, y);
      }
    },
    up(x: number, y: number, pointerId: number) {
      if (turnRt && turnRt.pointer === pointerId) {
        turnRt = null;
        if (!equipped) showHand(false);
      } else if (drag && drag.pointer === pointerId && drag.kind !== 'tray') {
        sceneDragUp(x, y);
      } else if (pour.holding && !pour.auto) pausePour();
    },
    cancel() {
      if (turnRt) {
        turnRt = null;
        if (!equipped) showHand(false);
      }
      if (drag && drag.kind !== 'tray') {
        // Cancelled mid drag: the part goes back where it was.
        const d = drag;
        drag = null;
        if (d.obj) d.obj.position.copy(d.origin);
        if (d.kind === 'lift_old') {
          savedFilter.parent.add(filterNode);
          setOldFilterPose(prog.unscrew_old ?? 1);
        }
      }
      if (pour.holding && !pour.auto) pausePour();
    },
  };

  /* ---------- hold to pour (button) ---------- */
  const holdDown = () => {
    if (!live || busy > 0) return;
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
      hint: hintLeft > 0,
      held: heldPart,
      matchShown: matchShown && next === 'new_filter_seated',
      showHold: g === 'pour' && pour.docked && !pour.done,
      steps: stepRow(steps()),
      stepNo: next ? stepIndex(next) + 1 : OIL_STEPS.length,
      stepTotal: OIL_STEPS.length,
    };
  };

  /** Plain data attributes describing what is on screen, so a test can read the scene state. */
  const paintFlags = () => {
    const v = [
      `pan:${props.pan.group.visible ? 1 : 0}`,
      `old:${filterNode.visible && filterNode.parent === savedFilter.parent ? 1 : 0}`,
      `new:${props.filters.neu.group.visible ? 1 : 0}`,
      `drain:${props.drain.open() > 0.5 ? 'open' : 'closed'}`,
      `cap:${capNode.position.distanceTo(savedCap.pos) > 0.03 ? 'open' : 'closed'}`,
    ].join(' ');
    if (rootEl.dataset.oilVisual !== v) rootEl.dataset.oilVisual = v;
    const n = String(steps().length);
    if (rootEl.dataset.oilDone !== n) rootEl.dataset.oilDone = n;
    const b = animating() ? '1' : '0';
    if (rootEl.dataset.oilBusy !== b) rootEl.dataset.oilBusy = b;
  };

  const off = ctx.onFrame((dt, time) => {
    now = time;
    props.setTime(time);
    props.pulse(reduced() ? 0.5 : 0.5 + 0.5 * Math.sin(time * 5));
    paintFlags();
    // The log is read inside its own focus view: point at the bike once the player is back out.
    if (afterLog && ctx.focus.current() === null) flushAfterLog();
    if (!live || !ui) return;
    camera.updateMatrixWorld(true);
    applyViewOffset();
    // Idle hints: a glow after 12 s, the words after 25 s, the assist offer after 45 s.
    if (!animating() && nextStep()) {
      idle += dt;
      const [a, b, c] = config.hintSeconds;
      if (idleLevel < 1 && idle >= a) {
        idleLevel = 1;
        pulseHint(6);
      } else if (idleLevel < 2 && idle >= b) {
        idleLevel = 2;
        const g = currentGesture();
        if (g) ctx.ui.caption(t(`oil.how.${g}`), 6000);
        pulseHint(6);
      } else if (idleLevel < 3 && idle >= c) {
        idleLevel = 3;
        ctx.ui.toast(t('oil.idleAssist'));
      }
    }
    if (hintLeft > 0) {
      hintLeft -= dt;
      if (hintLeft <= 0) {
        hintLeft = 0;
        ui.marker.hint(false);
        refresh();
      }
    }
    updatePour(dt);
    // Marker and hand follow their world anchors through the moving camera.
    const fr = ui.fx.getBoundingClientRect();
    if (target) {
      const p = toClient(target.world);
      ui.marker.move(p.x - fr.left, p.y - fr.top);
      if (handWanted && !(drag && drag.part === 'ratchet')) {
        const g = currentGesture();
        const want = g ? strokeDeg(g, prog[g] ?? 0) : 0;
        handDeg = approach(handDeg, want, dt, 24);
        ui.hand.move(p.x - fr.left, p.y - fr.top, handDeg, handWidth());
      }
    }
    if (needsSync && !animating()) settle();
  });
  ctx.disposer.add(off);

  /* ---------- focus session ---------- */
  const startSession = () => {
    ac = new AbortController();
    live = true;
    substep = 0;
    busy = 0;
    chain = false;
    misses = 0;
    matchShown = false;
    hintLeft = 0;
    idle = 0;
    idleLevel = 0;
    equipped = false;
    handWanted = false;
    handDeg = 0;
    turnRt = null;
    drag = null;
    heldPart = null;
    offKey = '';
    for (const g of Object.keys(prog) as GestureId[]) delete prog[g];
    props.refresh();
    refreshBeacon();
    ui = createOilUi(ctx, rootEl, ac.signal, {
      chipDown,
      chipClick: (p) => chipTap(p),
      holdDown,
      holdUp,
    });
    ui.setLevel(visualFor(steps()).level);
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
    ac?.abort();
    ac = null;
    killAll();
    // A held part goes back: everything is rebuilt from the committed steps.
    turnRt = null;
    drag = null;
    heldPart = null;
    busy = 0;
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
    camera.clearViewOffset();
    offKey = '';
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
    drag?.ac?.abort();
    if (live) {
      live = false;
      ac?.abort();
      killAll();
      camera.clearViewOffset();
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
    view = cameraFor(nextStep());
    ctx.focus.begin({
      id: OIL_TASK,
      cam: view === 'cap' ? capCam : camSide,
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
        if (g && TURNS[g] && !busy) autoTurn(g);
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
    if (nextStep() === OIL_STEPS[0]) {
      ctx.ui.caption(t('oil.afterLog'), 7000);
      ctx.flashRegions(['engine'], 9);
    }
  };
  ctx.onState((s: RunState, e) => {
    if (e?.type === 'INSPECT') afterLog = true;
    if (e?.type === 'HINT_SHOWN' && e.objective === OIL_TASK && live)
      pulseHint(4);
    if (e?.type === 'RESET') {
      killAll();
      busy = 0;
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
