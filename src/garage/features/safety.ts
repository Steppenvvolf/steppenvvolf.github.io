/*
 * Safety walk around: five checks in any order (tires, brakes, lights,
 * mirrors, controls), each a few short micro interactions with a clear visual
 * result: press a tire gauge on the valve and the needle swings into the green
 * zone, squeeze the brake lever and the brake light glows, turn the key to
 * accessory and the lights blink once, drag each mirror until the guide lines
 * meet, twist the throttle and try the clutch lever and the horn. A checklist
 * card in the focus panel ticks each check. Generous targets, no wheel
 * rotation and no ignition. Every action has a tap or keyboard path (its
 * button) and an assisted path (one tap plays it); a check commits when its
 * last action ends. Gestures are never saved, so a reload in the middle of a
 * check restarts that check and keeps the committed ones.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import { lockReason, nextObjective } from '../state/index.ts';
import type { RunState } from '../state/types.ts';
import { clamp, snapRadiusPx } from './oil-math.ts';
import {
  ACTIONS,
  CHECKS,
  GAUGE_TARGET,
  HOLD_DONE,
  MIRROR_START,
  SAFETY_TASK,
  TWIST_DONE,
  VIEW_OF,
  actionsLeft,
  checkComplete,
  checkOf,
  dragMirror,
  holdStep,
  inGreen,
  mirrorAligned,
  needleAt,
  pickCheck,
  twistProgress,
} from './safety-model.ts';
import type { ActionId, Check, Offset, SafetyView } from './safety-model.ts';
import { createSafetyProps } from './safety-props.ts';
import { createSafetyUi } from './safety-ui.ts';
import type { SafetyUi } from './safety-ui.ts';
import { createChipTray, createStageUi, el } from './s2-ui.ts';
import type { ChipTray, StageUi } from './s2-ui.ts';
import { createSession } from './task-kit/session.ts';
import { createView } from './task-kit/view.ts';
import { createHints } from './task-kit/hints.ts';
import { createFlights, createTray } from './task-kit/tray.ts';
import type { Drag } from './task-kit/tray.ts';

const ZOOM = 1.0;
type Kind = 'tool' | 'hold' | 'tap' | 'twist' | 'mirror';
const KIND: Readonly<Record<ActionId, Kind>> = {
  gauge: 'tool',
  lever: 'hold',
  pads: 'tap',
  key: 'tap',
  mirror_l: 'mirror',
  mirror_r: 'mirror',
  throttle: 'twist',
  clutch: 'tap',
  horn: 'tap',
};
const YAW_LEFT = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 1, 0),
  -Math.PI / 2,
);

interface Pointer {
  id: ActionId;
  pid: number;
  x0: number;
  y0: number;
  moved: boolean;
  done: boolean;
}

export const safetyFeature: Feature = (ctx) => {
  const { t, store, config, gsap, audio, bike, camera, picker, scene } = ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  const focusEl = rootEl?.querySelector<HTMLElement>('.cth-focus') ?? null;
  if (!rootEl || !canvas || !focusEl || !bike.find('wheel_front')) return;

  const props = createSafetyProps(ctx);
  const A = props.anchors;
  const reduced = () => ctx.reducedMotion();

  /* ---------- state helpers ---------- */
  const steps = (): string[] =>
    (store.getState().steps[SAFETY_TASK] as string[] | undefined) ?? [];
  const unlockReason = (): string | null =>
    lockReason(store.getState(), config, SAFETY_TASK);
  const remaining = () => pickCheck(steps(), null) !== null;

  /* ---------- picking ---------- */
  const pickMat = ctx.disposer.track(
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  const pickMesh = new THREE.Mesh(
    ctx.disposer.track(new THREE.BoxGeometry(0.36, 0.7, 0.7)),
    pickMat,
  );
  pickMesh.name = 's2_pick';
  // On the front wheel, away from the middle of the bike where the oil task is the default aim.
  pickMesh.position.set(0, 0.34, -0.85);
  scene.add(pickMesh);
  ctx.disposer.add(() => pickMesh.removeFromParent());
  pickMesh.updateMatrixWorld(true);
  const hullHost = bike.find('wheel_front_tyre') as THREE.Mesh | null;
  const hull =
    hullHost && (hullHost as THREE.Mesh).isMesh
      ? ctx.kit.addHighlight(hullHost)
      : null;
  let aimed = false;
  let beacon = false;
  const paintHull = () => {
    if (hull) hull.visible = aimed || beacon;
  };
  const refreshBeacon = () => {
    beacon = !live && unlockReason() === null && remaining();
    paintHull();
  };

  /* ---------- session state ---------- */
  let live = false;
  let ui: SafetyUi | null = null;
  let stage: StageUi | null = null;
  let chips: ChipTray<'gauge'> | null = null;
  let boardEl: HTMLElement | null = null;
  let current: Check | null = null;
  const doneActions = new Set<ActionId>();
  let chain = false;
  let ptr: Pointer | null = null;
  let toastAt = -99;
  /**
   * One line at a time over the view: a new message takes the place of the last one instead of
   * stacking under it (two stacked lines covered the markers up in the mirrors view).
   */
  const say = (msg: string) => {
    rootEl.querySelectorAll('.cth-toast').forEach((e) => e.remove());
    ctx.ui.toast(msg);
  };
  let now = 0;
  let afterLog = false;
  let needsSync = false;

  const motion = {
    hold: 0,
    holding: false,
    twist: 0,
    knob: 0,
    mirror: {
      mirror_l: { ...MIRROR_START.mirror_l },
      mirror_r: { ...MIRROR_START.mirror_r },
    } as Record<'mirror_l' | 'mirror_r', Offset>,
    needle: 0,
  };

  const session = createSession(gsap, reduced);
  const cam = createView(ctx, canvas, focusEl, ZOOM);
  const tl = (kind: 'kill' | 'finish' = 'kill') => session.tl(kind);
  const run = (line: ReturnType<typeof gsap.timeline>) => session.run(line);
  const flights = createFlights(session, cam, () => chips);
  const { backToTray } = flights;
  const toClient = (w: THREE.Vector3) => cam.toClient(w);
  const rectOf = () => cam.rect();
  const animating = () => session.busy > 0;
  const grabRadius = () =>
    Math.max(56, 0.11 * Math.min(rectOf().width, rectOf().height));
  const snapPx = (k = 1) => snapRadiusPx(rectOf().width, rectOf().height) * k;
  const glassPx = () =>
    clamp(0.18 * Math.min(rectOf().width, rectOf().height), 84, 132);

  /* ---------- where each action lives on screen ---------- */
  const mirrorPos = {
    mirror_l: { x: 0, y: 0 },
    mirror_r: { x: 0, y: 0 },
  };
  const world = (id: ActionId): THREE.Vector3 => {
    switch (id) {
      case 'gauge':
        return A.valve;
      case 'lever':
        return A.brakeLever;
      case 'pads':
        return A.pads;
      case 'key':
        return A.key;
      case 'mirror_l':
        return A.mirrorL;
      case 'mirror_r':
        return A.mirrorR;
      case 'throttle':
        return A.gripRight;
      case 'clutch':
        return A.clutchLever;
      case 'horn':
        return A.horn;
    }
  };
  const pt = { x: 0, y: 0 };
  /** Client position of an action's target. Read at once, it is a shared object. */
  const clientOf = (id: ActionId) => {
    if (id === 'mirror_l' || id === 'mirror_r') {
      pt.x = mirrorPos[id].x;
      pt.y = mirrorPos[id].y;
      return pt;
    }
    const p = toClient(world(id));
    pt.x = p.x;
    pt.y = p.y;
    return pt;
  };

  const doneChecks = () => steps();
  const pending = (): ActionId[] =>
    current ? actionsLeft(current, doneActions) : [];

  /* ---------- copy and the board ---------- */
  const instruction = (): string => {
    if (!current) return t('safety.allDone');
    const a = pending()[0];
    const assist = ctx.settings().assisted ? ` ${t('fd.assisted')}` : '';
    return `${t(`safety.check.${current}`)}: ${a ? t(`safety.how.${a}`) : ''}${assist}`.trim();
  };

  const mainButton = () => {
    if (!current) return [];
    const a = pending()[0];
    const label =
      ctx.settings().assisted && a
        ? t(`safety.act.${a}`)
        : t(`safety.doCheck.${current}`);
    const out = [
      {
        id: 'do',
        label,
        primary: true,
        soft: animating(),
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

  // The open actions of the current check, rebuilt on every refresh (not every frame).
  let pendSet: ReadonlySet<ActionId> = new Set();
  const refresh = () => {
    pendSet = new Set(pending());
    if (!live || !ui) return;
    ctx.panel.update({
      title: t('safety.title'),
      instruction: instruction(),
      steps: mainButton(),
    });
    ui.setChecks(doneChecks(), current, doneActions);
    const gaugeLeft =
      current === 'tires' &&
      !doneActions.has('gauge') &&
      !steps().includes('tires');
    chips?.render({
      parts: gaugeLeft ? ['gauge'] : [],
      next: 'gauge',
      hint: hints.active(),
      held: tray.held(),
    });
    props.valve.visible = current === 'tires' || steps().includes('tires');
    props.valve.position.copy(A.valve);
    const green = doneActions.has('gauge') || steps().includes('tires');
    ui.dial.text(green ? t('safety.gaugeGreen') : t('safety.gaugeIdle'), green);
    rootEl.dataset.s2Check = current ?? 'done';
    rootEl.dataset.s2Acts = CHECKS.flatMap((c) => ACTIONS[c])
      .map(
        (a) =>
          `${a}:${doneActions.has(a) || steps().includes(checkOf(a)) ? 1 : 0}`,
      )
      .join(',');
  };

  const hints = createHints(config.hintSeconds, {
    glow: () => pulseHint(6),
    words: () => {
      const a = pending()[0];
      if (a) ctx.ui.caption(t(`safety.how.${a}`), 6000);
      pulseHint(6);
    },
    offer: () => say(t('safety.idleAssist')),
    expire: () => refresh(),
  });
  const pulseHint = (sec: number) => {
    hints.pulse(sec);
    refresh();
  };
  const askHint = () => {
    const a = pending()[0];
    if (!a) return;
    const level = Math.min(2, store.getState().hintLevel[SAFETY_TASK] ?? 0);
    const how = t(`safety.how.${a}`);
    const msg = level > 0 ? `${how} ${t('safety.idleAssist')}` : how;
    say(msg);
    ctx.ui.announce(msg);
    store.dispatch({
      type: 'HINT_SHOWN',
      objective: SAFETY_TASK,
      level: Math.min(3, level + 1),
    });
    pulseHint(5);
  };

  /* ---------- feel helpers ---------- */
  const popAt = (text: string, id: ActionId, dy = -34) => {
    if (!stage) return;
    const p = clientOf(id);
    stage.pop(text, p.x, p.y + dy);
  };
  const popAtWorld = (text: string, w: THREE.Vector3, dy = -40) => {
    if (!stage) return;
    const p = toClient(w);
    stage.pop(text, p.x, p.y + dy);
  };
  const nudge = (msg: string, id?: ActionId) => {
    if (id) stage?.marker(id).nudge();
    if (now - toastAt > 3) {
      toastAt = now;
      say(msg);
    }
  };

  /* ---------- camera views ---------- */
  const viewObj: Record<SafetyView, THREE.Object3D> = {
    wheel: new THREE.Object3D(),
    side: new THREE.Object3D(),
    cockpit: new THREE.Object3D(),
  };
  const copyAnchor = (to: THREE.Object3D, from: THREE.Object3D) => {
    to.position.copy(from.position);
    to.quaternion.copy(from.quaternion);
    to.updateMatrixWorld(true);
  };
  const placeViews = () => {
    const wf = A.wheelFront;
    copyAnchor(
      viewObj.wheel,
      cam.anchor(
        's2_wheel',
        wf.clone().add(new THREE.Vector3(0, -0.02, 0.05)),
        new THREE.Vector3(-0.92, 0.12, 0.28),
        wf.clone().add(new THREE.Vector3(0, -0.04, 0.05)),
      ),
    );
    copyAnchor(
      viewObj.side,
      cam.anchor(
        's2_side',
        A.middle,
        new THREE.Vector3(-1.95, 0.5, 0.1),
        A.middle.clone().add(new THREE.Vector3(0, 0, 0)),
      ),
    );
    const cc = bike.find('cam_cockpit');
    if (cc) {
      cc.updateWorldMatrix(true, false);
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      cc.getWorldPosition(p);
      cc.getWorldQuaternion(q);
      viewObj.cockpit.position.copy(p);
      viewObj.cockpit.quaternion.copy(q);
      viewObj.cockpit.updateMatrixWorld(true);
    } else
      copyAnchor(
        viewObj.cockpit,
        cam.anchor(
          's2_cockpit',
          new THREE.Vector3(0, 1.28, 0.42),
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, 0.98, -0.35),
        ),
      );
  };
  let viewNow: SafetyView = 'side';
  const moveView = (v: SafetyView) => {
    if (v === viewNow) return;
    viewNow = v;
    ctx.focus.moveCamera(viewObj[v]);
  };

  /* ---------- selecting a check ---------- */
  const resetMotion = () => {
    ptr = null;
    motion.holding = false;
    motion.hold = 0;
    motion.twist = 0;
    props.lever(0);
    props.throttle(0);
  };
  const select = (c: Check) => {
    if (!live || animating()) return;
    if (steps().includes(c)) return;
    hints.touch();
    resetMotion();
    ui?.hideWidgets();
    current = c;
    moveView(VIEW_OF[c]);
    refresh();
  };

  /* ---------- committing ---------- */
  const commitCheck = (c: Check) => {
    const r = ctx.dispatch({ type: 'COMMIT_STEP', task: SAFETY_TASK, step: c });
    chain = false;
    if (!r.ok) return;
    if (live) {
      ctx.ui.announce(t(`safety.doneText.${c}`));
      say(t(`safety.doneText.${c}`));
      const next = pickCheck(steps(), c);
      current = next;
      if (!next) ctx.ui.caption(t('safety.allDone'), 7000);
      const line = tl();
      line.call(
        () => {
          if (!live) return;
          // The ticks of the check just finished belong to the old view: gone before the camera moves.
          for (const a of ACTIONS[c]) stage?.marker(a).show(false);
          if (next) moveView(VIEW_OF[next]);
          ui?.hideWidgets();
          refresh();
        },
        [],
        '+=0.45',
      );
      run(line);
      refresh();
    }
  };

  const completeAction = (id: ActionId) => {
    if (doneActions.has(id)) return;
    doneActions.add(id);
    hints.touch();
    const m = stage?.marker(id);
    m?.done();
    const line = tl();
    line.call(() => m?.show(false), [], '+=0.8');
    run(line);
    const c = checkOf(id);
    if (checkComplete(c, doneActions)) commitCheck(c);
    else {
      refresh();
      if (chain && live) {
        const nextA = pending()[0];
        if (nextA) {
          const l2 = tl();
          l2.call(() => live && autoAction(nextA), [], '+=0.18');
          run(l2);
        }
      }
    }
  };

  const doNext = () => {
    if (!live || animating() || !current) return;
    const a = pending()[0];
    if (!a) return;
    chain = !ctx.settings().assisted;
    autoAction(a);
  };

  /* ---------- the micro interactions ---------- */
  const autoAction = (id: ActionId | undefined) => {
    if (!live || !id || animating() || doneActions.has(id)) return;
    if (current !== checkOf(id)) return;
    hints.touch();
    switch (id) {
      case 'gauge':
        return pressGauge(null);
      case 'lever':
        return squeeze(true);
      case 'pads':
        return padCheck();
      case 'key':
        return turnKey();
      case 'mirror_l':
      case 'mirror_r':
        return alignMirror(id);
      case 'throttle':
        return twistAuto();
      case 'clutch':
        return clutchPull();
      case 'horn':
        return honk();
    }
  };

  /* tire gauge: press on the valve, the needle swings into the green */
  const touchPoint = new THREE.Vector3();
  const hoverPoint = new THREE.Vector3();
  const gaugePoints = () => {
    touchPoint.copy(A.valve).add(new THREE.Vector3(-0.038, 0, 0));
    hoverPoint.copy(touchPoint).add(new THREE.Vector3(-0.11, 0.025, 0));
  };
  const pressGauge = (held: THREE.Object3D | null) => {
    const obj = props.gauge.group;
    gaugePoints();
    obj.visible = true;
    obj.quaternion.copy(YAW_LEFT);
    props.valve.visible = true;
    if (!held) {
      obj.scale.setScalar(1);
      obj.position.copy(flights.trayPoint(hoverPoint, 'gauge'));
    }
    session.hold();
    const k = { t: 0 };
    const line = tl('finish');
    line.to(obj.position, {
      x: hoverPoint.x - 0.02,
      y: hoverPoint.y,
      z: hoverPoint.z,
      duration: held ? 0.1 : 0.26,
      ease: 'power2.out',
    });
    // Anticipation done: the press itself is quick and lands with a small squash.
    line.to(obj.position, {
      x: touchPoint.x,
      y: touchPoint.y,
      z: touchPoint.z,
      duration: 0.12,
      ease: 'power3.in',
    });
    line.call(() => {
      audio.playFx('hiss');
      popAt(t('safety.pop.psh'), 'gauge');
      ctx.flashRegions(['running_gear'], 1);
    });
    line.to(obj.scale, { x: 1.06, y: 0.94, z: 0.94, duration: 0.05 });
    line.to(obj.scale, {
      x: 1,
      y: 1,
      z: 1,
      duration: 0.3,
      ease: 'elastic.out(1, 0.4)',
    });
    line.to(
      k,
      {
        t: 1.25,
        duration: 1.25,
        ease: 'none',
        onUpdate: () => {
          const v = needleAt(k.t);
          motion.needle = v;
          props.gauge.setNeedle(v);
          ui?.dial.set(v);
          ui?.dial.text(
            inGreen(v) && k.t > 0.9
              ? t('safety.gaugeGreen')
              : t('safety.gaugeIdle'),
            inGreen(v) && k.t > 0.9,
          );
        },
      },
      '<0.05',
    );
    line.to(obj.position, {
      x: hoverPoint.x - 0.02,
      y: hoverPoint.y + 0.02,
      z: hoverPoint.z,
      duration: 0.18,
      ease: 'power2.out',
    });
    line.eventCallback('onComplete', () => {
      props.gauge.setNeedle(GAUGE_TARGET);
      ui?.dial.set(GAUGE_TARGET);
      session.release();
      audio.playFx('pop', { pitch: 1.5 });
      popAt(t('safety.pop.ok'), 'gauge', -60);
      backToTray(obj, 'gauge', () => {
        obj.visible = false;
        completeAction('gauge');
      });
    });
    run(line);
  };

  /* brake lever: squeeze, the brake light glows; pad wear is its own tap */
  const brakeGlow = () => {
    const g = { u: props.glow.brake.get() };
    const line = tl();
    line.to(g, {
      u: 1,
      duration: 0.12,
      ease: 'power2.out',
      onUpdate: () => props.glow.brake.set(g.u),
    });
    line.to(g, {
      u: 0.85,
      duration: 0.5,
      ease: 'sine.inOut',
      onUpdate: () => props.glow.brake.set(g.u),
    });
    line.to(g, {
      u: 0,
      duration: 0.35,
      ease: 'power1.in',
      onUpdate: () => props.glow.brake.set(g.u),
    });
    run(line);
  };
  const squeezeDone = () => {
    audio.playFx('relay', { pitch: 0.8 });
    popAtWorld(t('safety.pop.glow'), A.tail);
    brakeGlow();
    completeAction('lever');
    // The lever springs back once the light has shown.
    const k = { u: motion.hold };
    const line = tl();
    line.to(k, {
      u: 0,
      duration: 0.45,
      delay: 0.6,
      ease: 'elastic.out(1, 0.5)',
      onUpdate: () => {
        motion.hold = k.u;
        props.lever(k.u, 'brake');
      },
    });
    run(line);
  };
  const squeeze = (auto: boolean) => {
    if (!auto) return;
    session.hold();
    const k = { u: motion.hold };
    const line = tl();
    line.to(k, {
      u: 1,
      duration: 0.4,
      ease: 'power2.inOut',
      onUpdate: () => {
        motion.hold = k.u;
        props.lever(k.u, 'brake');
      },
    });
    line.eventCallback('onComplete', () => {
      session.release();
      squeezeDone();
    });
    run(line);
  };

  const padCheck = () => {
    if (!ui) return;
    session.hold();
    const w = ui.pad;
    w.show(true);
    const k = { u: 0 };
    const line = tl();
    line.call(() => audio.playFx('pop', { pitch: 0.9 }));
    line.to(k, {
      u: 0.82,
      duration: 0.55,
      ease: 'power2.out',
      onUpdate: () => w.set(k.u, false),
    });
    line.call(() => {
      w.set(0.82, true);
      audio.playFx('pop', { pitch: 1.5 });
      popAt(t('safety.pop.ok'), 'pads');
    });
    line.to({}, { duration: 0.5 });
    line.eventCallback('onComplete', () => {
      session.release();
      w.show(false);
      completeAction('pads');
    });
    run(line);
  };

  /* key to accessory: headlight, passing lamps and indicators blink once */
  const turnKey = () => {
    if (!ui) return;
    session.hold();
    const w = ui.knob;
    w.show(true);
    const k = { u: 0 };
    const a = { h: 0, p: 0, i: 0 };
    const line = tl('finish');
    line.to(k, {
      u: 1,
      duration: 0.22,
      ease: 'back.out(2)',
      onUpdate: () => w.turn(k.u),
    });
    line.call(() => {
      audio.playFx('relay');
      popAt(t('safety.pop.click'), 'key');
    });
    line.to(a, {
      h: 1,
      duration: 0.12,
      onUpdate: () => props.glow.head.set(a.h),
    });
    line.to(
      a,
      { p: 1, duration: 0.12, onUpdate: () => props.glow.pass.set(a.p) },
      '<0.05',
    );
    line.to(
      a,
      { i: 1, duration: 0.1, onUpdate: () => props.glow.ind.set(a.i) },
      '<0.06',
    );
    line.to(a, {
      i: 0,
      duration: 0.14,
      delay: 0.26,
      onUpdate: () => props.glow.ind.set(a.i),
    });
    line.to(a, { i: 0, duration: 0.2 });
    line.to(a, {
      h: 0,
      p: 0,
      duration: 0.3,
      delay: 0.05,
      onUpdate: () => {
        props.glow.head.set(a.h);
        props.glow.pass.set(a.p);
      },
    });
    line.to(k, {
      u: 0,
      duration: 0.2,
      ease: 'power2.inOut',
      onUpdate: () => w.turn(k.u),
    });
    line.eventCallback('onComplete', () => {
      props.glow.head.set(0);
      props.glow.pass.set(0);
      props.glow.ind.set(0);
      session.release();
      w.show(false);
      completeAction('key');
    });
    run(line);
  };

  /* mirrors: the reflection slides until the guide lines meet */
  const mirrorDone = (id: 'mirror_l' | 'mirror_r') => {
    const w = ui?.mirror(id);
    motion.mirror[id] = { x: 0, y: 0 };
    w?.setOffset({ x: 0, y: 0 });
    w?.setAligned(true);
    w?.glint();
    audio.playFx('cap', { pitch: 1.2 });
    popAt(t('safety.pop.click'), id, -(glassPx() * 0.7));
    completeAction(id);
  };
  const alignMirror = (id: 'mirror_l' | 'mirror_r') => {
    const w = ui?.mirror(id);
    if (!w) return;
    session.hold();
    const o = motion.mirror[id];
    const k = { x: o.x, y: o.y };
    const line = tl('finish');
    line.to(k, {
      x: 0,
      y: 0,
      duration: 0.4,
      ease: 'power2.inOut',
      onUpdate: () => {
        motion.mirror[id] = { x: k.x, y: k.y };
        w.setOffset(motion.mirror[id]);
      },
    });
    line.eventCallback('onComplete', () => {
      session.release();
      mirrorDone(id);
    });
    run(line);
  };

  /* controls: throttle twist and spring back, clutch lever, horn */
  const springBack = () => {
    const k = { u: motion.twist };
    const line = tl();
    line.to(k, {
      u: 0,
      duration: 0.55,
      ease: 'elastic.out(1, 0.35)',
      onUpdate: () => {
        motion.twist = k.u;
        props.throttle(k.u);
      },
    });
    run(line);
  };
  const twistDone = () => {
    audio.playFx('ratchet', { pitch: 1.1 });
    popAt(t('safety.pop.ok'), 'throttle');
    springBack();
    completeAction('throttle');
  };
  const twistAuto = () => {
    session.hold();
    const k = { u: motion.twist };
    const line = tl();
    line.to(k, {
      u: 1,
      duration: 0.34,
      ease: 'power2.out',
      onUpdate: () => {
        motion.twist = k.u;
        props.throttle(k.u);
      },
    });
    line.eventCallback('onComplete', () => {
      session.release();
      twistDone();
    });
    run(line);
  };
  const clutchPull = () => {
    session.hold();
    const k = { u: 0 };
    const line = tl();
    line.to(k, {
      u: 0.9,
      duration: 0.14,
      ease: 'power2.out',
      onUpdate: () => props.lever(k.u, 'clutch'),
    });
    line.call(() => {
      audio.playFx('clunk', { pitch: 1.6, gain: 0.6 });
      popAt(t('safety.pop.click'), 'clutch');
    });
    line.to(k, {
      u: 0,
      duration: 0.4,
      ease: 'elastic.out(1, 0.45)',
      onUpdate: () => props.lever(k.u, 'clutch'),
    });
    line.eventCallback('onComplete', () => {
      session.release();
      completeAction('clutch');
    });
    run(line);
  };
  const honk = () => {
    if (!ui) return;
    session.hold();
    const w = ui.horn;
    w.show(true);
    const line = tl();
    line.call(() => {
      audio.playFx('horn');
      w.ring();
      popAt(t('safety.pop.beep'), 'horn');
    });
    line.to({}, { duration: 0.6 });
    line.eventCallback('onComplete', () => {
      session.release();
      w.show(false);
      completeAction('horn');
    });
    run(line);
  };

  /* ---------- tray drag of the tire gauge ---------- */
  const tray = createTray<'gauge'>(session, {
    canStart: () =>
      live && !animating() && current === 'tires' && !doneActions.has('gauge'),
    begin(d: Drag<'gauge'>) {
      const obj = props.gauge.group;
      gaugePoints();
      d.obj = obj;
      obj.visible = true;
      obj.scale.setScalar(1);
      obj.quaternion.copy(YAW_LEFT);
      d.ref.copy(hoverPoint);
      const w = flights.trayPoint(d.ref, 'gauge');
      obj.position.copy(w);
      d.origin.copy(w);
      tray.setHeld('gauge');
      props.valve.visible = true;
      audio.playFx('slide', { gain: 0.6 });
      refresh();
      return true;
    },
    move(d, x, y) {
      const obj = d.obj;
      if (!obj) return;
      obj.position.copy(cam.pointerWorld(x, y, d.ref));
    },
    drop(d, x, y) {
      const obj = d.obj;
      if (!obj) return;
      const p = clientOf('gauge');
      if (Math.hypot(x - p.x, y - p.y) <= snapPx(1.6)) {
        pressGauge(obj);
        return;
      }
      backToTray(obj, 'gauge');
      say(t('safety.how.gauge'));
    },
    tap() {
      if (live && !animating()) {
        hints.touch();
        autoAction('gauge');
      }
    },
    giveBack(d) {
      if (d.obj) backToTray(d.obj, 'gauge');
    },
    changed: () => refresh(),
  });
  session.onEnd(() => tray.end());

  /* ---------- canvas pointer sink ---------- */
  const hitAction = (x: number, y: number): ActionId | null => {
    let best: ActionId | null = null;
    let bd = Infinity;
    const r = grabRadius();
    for (const a of pending()) {
      const p = clientOf(a);
      const rr = a === 'mirror_l' || a === 'mirror_r' ? glassPx() * 0.55 : r;
      const d = Math.hypot(x - p.x, y - p.y);
      if (d <= rr && d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  };
  const twistTravel = () =>
    clamp(0.17 * Math.min(rectOf().width, rectOf().height), 56, 110);

  const sink = {
    down(x: number, y: number, pid: number) {
      if (!live || animating() || tray.drag() || ptr) return;
      hints.touch();
      const id = hitAction(x, y);
      if (!id) {
        const a = pending()[0];
        nudge(
          ctx.settings().assisted
            ? t('safety.nudgeAssist')
            : t('safety.nudgeTap'),
          a,
        );
        return;
      }
      if (ctx.settings().assisted) {
        autoAction(id);
        return;
      }
      switch (KIND[id]) {
        case 'tool':
          nudge(t('safety.nudgeDrag'), id);
          return;
        case 'tap':
          autoAction(id);
          return;
        case 'hold':
          ptr = { id, pid, x0: x, y0: y, moved: false, done: false };
          motion.holding = true;
          return;
        case 'twist':
        case 'mirror':
          ptr = { id, pid, x0: x, y0: y, moved: false, done: false };
          if (KIND[id] === 'mirror')
            ui?.mirror(id as 'mirror_l').setAligned(false);
          return;
      }
    },
    move(x: number, y: number, dx: number, dy: number, pid: number) {
      const p = ptr;
      if (!p || p.pid !== pid || p.done) return;
      if (Math.hypot(x - p.x0, y - p.y0) > 8) p.moved = true;
      if (KIND[p.id] === 'twist') {
        const u = twistProgress(y - p.y0, twistTravel());
        motion.twist = u;
        props.throttle(u);
        if (u >= TWIST_DONE) {
          p.done = true;
          twistDone();
        }
      } else if (KIND[p.id] === 'mirror') {
        const id = p.id as 'mirror_l' | 'mirror_r';
        const o = dragMirror(motion.mirror[id], dx, dy);
        motion.mirror[id] = o;
        ui?.mirror(id).setOffset(o);
        if (mirrorAligned(o)) {
          p.done = true;
          mirrorDone(id);
        }
      }
    },
    up(_x: number, _y: number, pid: number) {
      const p = ptr;
      if (!p || p.pid !== pid) return;
      ptr = null;
      if (KIND[p.id] === 'hold') {
        motion.holding = false;
        return;
      }
      if (p.done) return;
      // A plain tap on a drag target plays the whole move.
      if (!p.moved) {
        autoAction(p.id);
        return;
      }
      if (KIND[p.id] === 'twist') springBack();
    },
    cancel() {
      const p = ptr;
      ptr = null;
      motion.holding = false;
      if (p && KIND[p.id] === 'twist' && !p.done) springBack();
    },
  };

  /* ---------- frame ---------- */
  const widgetPos = (id: 'mirror_l' | 'mirror_r', fr: DOMRect, cv: DOMRect) => {
    const p = toClient(world(id));
    const d = glassPx();
    const m = d * 0.58 + 6;
    // The part of the view the panel leaves free (the panel sits at the side on a wide screen, at the bottom otherwise).
    const pr = cam.rectOf(focusEl);
    let right = cv.right;
    let bottom = cv.bottom;
    if (pr.width > 0 && !focusEl.hidden) {
      if (pr.left > cv.width * 0.4) right = Math.min(right, pr.left);
      else bottom = Math.min(bottom, pr.top);
    }
    // The glass floats above its mirror, kept inside the free area, under the HUD buttons at the top.
    const x = clamp(p.x, cv.left + m, Math.max(cv.left + m, right - m));
    const y = clamp(
      p.y - d * 0.85,
      cv.top + 64 + d / 2,
      Math.max(cv.top + 64 + d / 2, bottom - m),
    );
    mirrorPos[id].x = x;
    mirrorPos[id].y = y;
    return { x: x - fr.left, y: y - fr.top, d };
  };

  let visKey = -1;
  let flagDone = -1;
  let flagBusy = -1;
  let flagPick = '';
  const paintFlags = () => {
    const key =
      Math.round(motion.needle * 100) +
      Math.round(props.glow.brake.get() * 100) * 211 +
      Math.round(props.glow.head.get() * 100) * 40009 +
      Math.round(props.glow.ind.get() * 100) * 9000011 +
      (Math.round(motion.hold * 20) + Math.round(motion.twist * 20) * 31) *
        77777777 +
      Math.round(motion.mirror.mirror_l.x * 3 + motion.mirror.mirror_l.y) * 3 +
      Math.round(motion.mirror.mirror_r.x * 3 + motion.mirror.mirror_r.y);
    if (key !== visKey) {
      visKey = key;
      const m = motion.mirror;
      rootEl.dataset.s2Visual = `needle:${motion.needle.toFixed(2)} brake:${props.glow.brake.get().toFixed(2)} head:${props.glow.head.get().toFixed(2)} ind:${props.glow.ind.get().toFixed(2)} lever:${motion.hold.toFixed(2)} throttle:${motion.twist.toFixed(2)} ml:${Math.round(m.mirror_l.x)},${Math.round(m.mirror_l.y)} mr:${Math.round(m.mirror_r.x)},${Math.round(m.mirror_r.y)}`;
    }
    const n = steps().length;
    if (n !== flagDone) {
      flagDone = n;
      rootEl.dataset.s2Done = String(n);
    }
    const b = animating() ? 1 : 0;
    if (b !== flagBusy) {
      flagBusy = b;
      rootEl.dataset.s2Busy = String(b);
    }
  };
  const tp = new THREE.Vector3();
  const paintPick = () => {
    if (live) {
      if (flagPick) {
        flagPick = '';
        delete rootEl.dataset.s2Pick;
      }
      return;
    }
    const r = canvas.getBoundingClientRect();
    tp.copy(pickMesh.position).project(camera);
    const x = Math.round(r.left + (tp.x * 0.5 + 0.5) * r.width);
    const y = Math.round(r.top + (-tp.y * 0.5 + 0.5) * r.height);
    const s = tp.z < 1 ? `${x},${y}` : '';
    if (s !== flagPick) {
      flagPick = s;
      if (s) rootEl.dataset.s2Pick = s;
      else delete rootEl.dataset.s2Pick;
    }
  };

  let warmFrames = 0;
  const warmStep = () => {
    if (warmFrames > 2) return;
    warmFrames++;
    if (warmFrames === 1) props.warm(true);
    else if (warmFrames === 2) props.warm(false);
  };

  const off = ctx.onFrame((dt, time) => {
    warmStep();
    now = time;
    paintFlags();
    if (afterLog && ctx.focus.current() === null) flushAfterLog();
    if (!live || !stage || !ui) {
      paintPick();
      return;
    }
    camera.updateMatrixWorld(true);
    cam.beginFrame([stage.fx]);
    cam.applyOffset();
    session.prune();
    hints.tick(dt, !animating() && current !== null && !ptr);
    const fr = cam.rectOf(stage.fx);
    const cv = cam.rect();
    // Lever hold: rises while held, eases back when let go.
    if (ptr && KIND[ptr.id] === 'hold' && !ptr.done) {
      motion.hold = holdStep(motion.hold, dt, motion.holding);
      props.lever(motion.hold, 'brake');
      if (motion.hold >= HOLD_DONE) {
        ptr.done = true;
        motion.holding = false;
        squeezeDone();
      }
    }
    // Markers and widgets follow their world anchors through the moving camera.
    const pend = pendSet;
    const gd = glassPx();
    for (const c of CHECKS) {
      for (const a of ACTIONS[c]) {
        const m = stage.marker(a);
        const isMirror = a === 'mirror_l' || a === 'mirror_r';
        if (isMirror) {
          // The glass stays up for the whole mirrors check, green once lined up.
          const w = ui.mirror(a);
          const here = current === 'mirrors';
          if (here) {
            const pos = widgetPos(a, fr, cv);
            w.size(gd);
            w.move(pos.x, pos.y);
            w.setOffset(motion.mirror[a]);
            w.setAligned(doneActions.has(a));
            if (pend.has(a)) m.move(pos.x, pos.y);
          }
          w.show(here);
        }
        if (!pend.has(a)) {
          if (!m.el.classList.contains('is-done')) m.show(false);
          continue;
        }
        if (!isMirror) {
          const p = clientOf(a);
          m.move(p.x - fr.left, p.y - fr.top);
          if (a === 'pads') ui.pad.move(p.x - fr.left, p.y - fr.top - 56);
          else if (a === 'key') ui.knob.move(p.x - fr.left, p.y - fr.top - 62);
          else if (a === 'horn') ui.horn.move(p.x - fr.left, p.y - fr.top);
        }
        m.show(!tray.drag() || a === 'gauge');
        m.hint(hints.active());
        if (a === 'lever') m.progress(motion.hold);
        else if (a === 'throttle') m.progress(motion.twist);
        else m.progress(0);
      }
    }
    if (needsSync && !animating()) {
      needsSync = false;
      refresh();
    }
    cam.endFrame();
  });
  ctx.disposer.add(off);

  /* ---------- focus session ---------- */
  const startSession = () => {
    session.start();
    live = true;
    chain = false;
    ptr = null;
    doneActions.clear();
    motion.needle = 0;
    motion.mirror.mirror_l = { ...MIRROR_START.mirror_l };
    motion.mirror.mirror_r = { ...MIRROR_START.mirror_r };
    // Checks committed earlier show as done: their actions count as done too.
    hints.reset();
    cam.clear();
    props.refresh();
    props.rest();
    placeViews();
    stage = createStageUi(ctx, rootEl);
    const sig = session.signal() as AbortSignal;
    boardEl = el('div', 's2-board s2-board-safety', { 'data-s2': 'board' });
    ctx.panel.custom.append(boardEl);
    ui = createSafetyUi(ctx, boardEl, stage.fx, sig, {
      pickCheck: select,
      action: (a) => {
        if (current !== checkOf(a)) return;
        chain = false;
        autoAction(a);
      },
    });
    chips = createChipTray<'gauge'>(
      ctx,
      ui.trayHost,
      sig,
      {
        down: (_p, e) => tray.chipDown('gauge', e),
        click: () => {
          if (live && !animating()) autoAction('gauge');
        },
      },
      () => t('safety.part.gauge'),
      () => t('safety.partLong.gauge'),
      t('safety.tray'),
    );
    if (steps().includes('tires')) props.gauge.setNeedle(GAUGE_TARGET);
    if (steps().includes('tires')) ui.dial.set(GAUGE_TARGET);
    for (const id of ['mirror_l', 'mirror_r'] as const)
      if (steps().includes('mirrors')) motion.mirror[id] = { x: 0, y: 0 };
    current = pickCheck(steps(), null);
    viewNow = current ? VIEW_OF[current] : 'side';
    refresh();
  };

  const endSession = () => {
    if (!live) return;
    live = false;
    session.end();
    ptr = null;
    motion.holding = false;
    for (const o of [props.gauge.group]) {
      gsap.killTweensOf(o.position);
      gsap.killTweensOf(o.scale);
    }
    props.rest();
    props.hideAll();
    stage?.destroy();
    stage = null;
    ui?.destroy();
    ui = null;
    chips = null;
    boardEl?.remove();
    boardEl = null;
    cam.clear();
    needsSync = false;
    current = null;
    delete rootEl.dataset.s2Check;
    delete rootEl.dataset.s2Acts;
    refreshBeacon();
  };
  ctx.disposer.add(() => {
    if (live) {
      live = false;
      session.end();
      props.rest();
      cam.clear();
    }
  });

  const open = () => {
    const why = unlockReason();
    if (why) {
      const msg = t(why);
      say(msg);
      ctx.ui.announce(msg);
      return;
    }
    props.refresh();
    placeViews();
    const first = pickCheck(steps(), null);
    const v = first ? VIEW_OF[first] : 'side';
    ctx.focus.begin({
      id: SAFETY_TASK,
      cam: viewObj[v],
      panel: {
        title: t('safety.title'),
        instruction: t('safety.listHelp'),
        steps: [],
        help: t('safety.help'),
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink,
      onLeave: endSession,
    });
    if (ctx.focus.current() === SAFETY_TASK) startSession();
  };

  /* ---------- picker ---------- */
  const meshes: THREE.Mesh[] = [pickMesh];
  if (hull && hullHost) meshes.push(hullHost);
  picker.add({
    id: SAFETY_TASK,
    meshes,
    center: pickMesh.position,
    label: () => t('safety.poi'),
    enabled: () => remaining(),
    setHighlight(on) {
      aimed = on;
      paintHull();
    },
    onInteract: open,
  });

  /* ---------- state ---------- */
  const flushAfterLog = () => {
    afterLog = false;
    // Only the task the objective line names speaks after the log (see oil.ts).
    if (
      !steps().length &&
      nextObjective(store.getState(), config) === SAFETY_TASK
    )
      ctx.ui.caption(t('safety.afterLog'), 6000);
  };
  ctx.onState((_s: RunState, e) => {
    if (e?.type === 'INSPECT') afterLog = true;
    if (e?.type === 'HINT_SHOWN' && e.objective === SAFETY_TASK && live)
      pulseHint(4);
    if (e?.type === 'RESET') {
      session.killAll();
      doneActions.clear();
      props.rest();
    }
    const structural = !e || e.type === 'RESET' || e.type === 'COMMIT_STEP';
    if (structural && animating()) needsSync = true;
    refreshBeacon();
    if (live && structural) refresh();
  });
  ctx.disposer.add(() => {
    picker.remove(SAFETY_TASK);
  });
};
