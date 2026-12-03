/*
 * Final drive check (shaft drive, check only). Three committed steps, each
 * made of a few gestures: sweep a work lamp across the rear housing and open
 * the stylized inspection panel, read the level window (it shows LOW), pick
 * the matching container from the tray and hold to fill until the window
 * shows the band, then close the panel. Every gesture has a button path and
 * an assisted path that play the same animation. State is committed through
 * ctx.dispatch only when a step is really finished; the look of the housing
 * is derived from the committed steps, so a reload mid task is correct.
 * No real amounts anywhere: the window is a picture with a band on it.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import { lockReason, nextObjective } from '../state/index.ts';
import type { RunState } from '../state/types.ts';
import { snapRadiusPx } from './oil-math.ts';
import {
  FD_GESTURES,
  FD_LOW,
  FD_SPEC,
  FD_STEPS,
  FD_STOP,
  FD_TASK,
  classifyPart,
  fdStepRow,
  fillStep,
  nextFdStep,
  requiredPart,
  sweepAdd,
  trayParts,
  visualFor,
} from './finaldrive-model.ts';
import type { FdGesture, FdPart, FdStep } from './finaldrive-model.ts';
import { createFdProps } from './finaldrive-props.ts';
import {
  createChipTray,
  createHoldButton,
  createStageUi,
  el,
} from './s2-ui.ts';
import type { ChipTray, StageUi } from './s2-ui.ts';
import { createSession } from './task-kit/session.ts';
import { advance, mainButtonPlan } from './task-kit/steps.ts';
import { createView } from './task-kit/view.ts';
import { createHints } from './task-kit/hints.ts';
import { createFlights, createTray } from './task-kit/tray.ts';
import type { Drag } from './task-kit/tray.ts';

const ZOOM = 1.3;
/** How far in front of the housing face a held part floats, in metres. */
const REF_OUT = 0.1;
const FILL_RATE = 0.3;
const FILL_RATE_AUTO = 0.46;
/** Bottle tilt while it pours: neck down into the port, body leaning out and up. */
const POUR = (148 * Math.PI) / 180;
/** Camera offset from the housing face, as (outward, up, along the bike) in metres. */
const CAM_OFFSET: readonly [number, number, number] = [0.46, 0.1, 0.09];

export const finalDriveFeature: Feature = (ctx) => {
  const { t, store, config, gsap, audio, bike, camera, picker, scene } = ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  const focusEl = rootEl?.querySelector<HTMLElement>('.cth-focus') ?? null;
  const driveNode = bike.find('final_drive');
  if (
    !rootEl ||
    !canvas ||
    !focusEl ||
    !driveNode ||
    !bike.find('anchor_final_drive')
  )
    return;

  const props = createFdProps(ctx);
  const A = props.anchors;
  const reduced = () => ctx.reducedMotion();

  /* ---------- state helpers ---------- */
  const steps = (): string[] =>
    (store.getState().steps[FD_TASK] as string[] | undefined) ?? [];
  const nextStep = (): FdStep | null => nextFdStep(steps());
  const unlockReason = (): string | null =>
    lockReason(store.getState(), config, FD_TASK);

  /* ---------- beacon and picking ---------- */
  const pickMat = ctx.disposer.track(
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  const pickMesh = new THREE.Mesh(
    ctx.disposer.track(new THREE.BoxGeometry(0.34, 0.34, 0.5)),
    pickMat,
  );
  pickMesh.name = 'fd_pick';
  scene.add(pickMesh);
  ctx.disposer.add(() => pickMesh.removeFromParent());
  const placePick = () => {
    pickMesh.position
      .copy(A.face)
      .add(new THREE.Vector3(A.side * -0.02, 0, -0.02));
    pickMesh.updateMatrixWorld(true);
  };
  placePick();
  const hullHost = (driveNode as THREE.Mesh).isMesh
    ? (driveNode as THREE.Mesh)
    : (driveNode.getObjectByProperty('isMesh', true) as THREE.Mesh | undefined);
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
  let stage: StageUi | null = null;
  let chips: ChipTray<FdPart> | null = null;
  let holdBtn: HTMLButtonElement | null = null;
  let boardEl: HTMLElement | null = null;
  let statusEl: HTMLElement | null = null;
  let dotsEl: HTMLElement | null = null;
  let substep = 0;
  let chain = false;
  let readDone = false;
  let sweepP = 0;
  let toastAt = -99;
  let now = 0;
  let needsSync = false;
  let afterLog = false;
  let lastPointerX = 0;
  let shownGesture: FdGesture | null = null;

  const fill = {
    level: FD_LOW,
    holding: false,
    auto: false,
    docked: false,
    held: null as FdPart | null,
    glugAt: 0,
    done: false,
  };

  const session = createSession(gsap, reduced);
  const cam = createView(ctx, canvas, focusEl, ZOOM);
  const tl = (kind: 'kill' | 'finish' = 'kill') => session.tl(kind);
  const run = (line: ReturnType<typeof gsap.timeline>) => session.run(line);
  const flights = createFlights(session, cam, () => chips);
  const { backToTray } = flights;
  const toClient = (w: THREE.Vector3) => cam.toClient(w);
  const rectOf = () => cam.rect();
  const animating = () => session.busy > 0 || fill.holding;

  const worldTarget = (
    g: FdGesture | null,
    out: THREE.Vector3,
  ): THREE.Vector3 | null => {
    switch (g) {
      case 'sweep':
        return out.copy(A.face);
      case 'open_panel':
      case 'close_panel':
        return A.at(0.02, 0, 0, out);
      case 'read':
        return out.copy(A.window);
      case 'place_bottle':
      case 'fill':
        return out.copy(A.port);
      default:
        return null;
    }
  };
  const tgt = new THREE.Vector3();
  const grabRadius = () =>
    Math.max(64, 0.13 * Math.min(rectOf().width, rectOf().height));
  const snapPx = (k = 1) => snapRadiusPx(rectOf().width, rectOf().height) * k;

  /* ---------- visual state from the committed steps ---------- */
  const syncBase = () => {
    const v = visualFor(steps());
    props.plate.setOpen(v.panelOpen ? 1 : 0);
    props.plate.setLevel(v.level);
    props.plate.setLamp(!v.low);
    fill.level = v.level;
    fill.docked = false;
    fill.holding = false;
    fill.auto = false;
    fill.done = !v.low;
    if (live) props.hideAll();
    props.bubbles(0, false);
  };

  const currentGesture = (): FdGesture | null => {
    const s = nextStep();
    return s ? (FD_GESTURES[s][substep] ?? null) : null;
  };

  /* ---------- copy ---------- */
  const gestureText = (g: FdGesture | null, next: FdStep | null): string => {
    if (!next) return t('fd.allDone');
    const n = FD_STEPS.indexOf(next) + 1;
    const head = `${n}/${FD_STEPS.length}  ${t(`steps.${FD_TASK}.${next}`)}`;
    const how = g ? t(`fd.how.${g}`) : '';
    const assist = ctx.settings().assisted ? ` ${t('fd.assisted')}` : '';
    return `${head} ${how}${assist}`.trim();
  };

  const levelText = (): string => {
    const v = visualFor(steps());
    if (!v.low) return t('fd.levelBand');
    return readDone || fill.level > FD_LOW + 0.01
      ? fill.level >= FD_STOP - 0.001
        ? t('fd.levelBand')
        : t('fd.levelLow')
      : t('fd.levelUnread');
  };

  /* ---------- hints ---------- */
  const pulseHint = (sec: number) => {
    hints.pulse(sec);
    refresh();
  };
  const hints = createHints(config.hintSeconds, {
    glow: () => pulseHint(6),
    words: () => {
      const g = currentGesture();
      if (g) ctx.ui.caption(t(`fd.how.${g}`), 6000);
      pulseHint(6);
    },
    offer: () => ctx.ui.toast(t('fd.idleAssist')),
    expire: () => refresh(),
  });
  const askHint = () => {
    const g = currentGesture();
    if (!g) return;
    const level = Math.min(2, store.getState().hintLevel[FD_TASK] ?? 0);
    const how = t(`fd.how.${g}`);
    const msg = level > 0 ? `${how} ${t('fd.idleAssist')}` : how;
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    store.dispatch({
      type: 'HINT_SHOWN',
      objective: FD_TASK,
      level: Math.min(3, level + 1),
    });
    pulseHint(5);
  };

  /* ---------- panel buttons and the board ---------- */
  const mainButton = () => {
    const plan = mainButtonPlan(
      FD_SPEC,
      steps(),
      substep,
      ctx.settings().assisted,
    );
    if (plan.none || !plan.step) return [];
    const label =
      plan.perGesture && plan.gesture
        ? t(`fd.gestureDo.${plan.gesture}`)
        : t(`fd.stepDo.${plan.step}`);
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

  const refresh = () => {
    if (!live || !stage) return;
    const st = steps();
    const next = nextFdStep(st);
    const g = currentGesture();
    ctx.panel.update({
      title: t('fd.title'),
      instruction: gestureText(g, next),
      steps: mainButton(),
    });
    chips?.render({
      parts: trayParts(g),
      next: requiredPart(g),
      hint: hints.active(),
      held: tray.held(),
    });
    if (dotsEl) {
      dotsEl.replaceChildren(
        ...fdStepRow(st).map((s) =>
          el('li', undefined, { 'data-state': s.state }),
        ),
      );
      dotsEl.setAttribute(
        'aria-label',
        t('fd.stepCount', {
          n: next ? FD_STEPS.indexOf(next) + 1 : FD_STEPS.length,
          total: FD_STEPS.length,
        }),
      );
    }
    if (statusEl) {
      const txt = levelText();
      if (statusEl.textContent !== txt) statusEl.textContent = txt;
      statusEl.dataset.level = visualFor(st).low
        ? fill.level > FD_LOW + 0.01
          ? 'filling'
          : readDone
            ? 'low'
            : 'unread'
        : 'band';
    }
    if (holdBtn) holdBtn.hidden = !(g === 'fill' && fill.docked && !fill.done);
    // A new move has a new target: the ring is hidden until the next frame has put it there.
    if (g !== shownGesture) {
      shownGesture = g;
      stage.marker('t').show(false);
    }
    rootEl.dataset.fdStep = next ?? 'done';
    rootEl.dataset.fdGesture = g ?? '';
  };

  /* ---------- feel helpers ---------- */
  const popAt = (text: string, w: THREE.Vector3) => {
    if (!stage) return;
    const p = toClient(w);
    stage.pop(text, p.x, p.y - 30);
  };
  const thump = (obj: THREE.Object3D, amp: number) => {
    if (reduced()) return;
    const line = tl();
    line.to(obj.scale, {
      x: 1 + amp * 0.5,
      y: 1 - amp,
      z: 1 + amp * 0.5,
      duration: 0.05,
      ease: 'power2.out',
    });
    line.to(obj.scale, {
      x: 1,
      y: 1,
      z: 1,
      duration: 0.24,
      ease: 'elastic.out(1, 0.4)',
    });
  };

  /* ---------- committing ---------- */
  const neutral = (msg: string) => {
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    stage?.marker('t').nudge();
  };
  const nudge = (msg: string) => {
    stage?.marker('t').nudge();
    if (now - toastAt > 3) {
      toastAt = now;
      ctx.ui.toast(msg);
    }
  };

  const commit = (step: FdStep) => {
    const r = ctx.dispatch({ type: 'COMMIT_STEP', task: FD_TASK, step });
    substep = 0;
    chain = false;
    if (!r.ok) return;
    if (live) {
      ctx.ui.announce(t(`fd.done.${step}`));
      if (step === 'closed') ctx.ui.toast(t('fd.allDone'));
    }
  };

  const finishGesture = (g: FdGesture) => {
    const r = advance(FD_SPEC, steps(), substep, g);
    if (r.kind === 'stale') return;
    hints.touch();
    if (r.kind === 'next') {
      substep = r.substep;
      refresh();
      if (chain && live) {
        const nextG = currentGesture();
        const line = tl();
        line.call(
          () => {
            if (live && currentGesture() === nextG) autoGesture(nextG);
          },
          [],
          '+=0.12',
        );
        run(line);
      }
      return;
    }
    commit(r.step);
    if (live) {
      needsSync = true;
      refresh();
    }
  };

  /* ---------- the gestures ---------- */
  const doNext = () => {
    if (!live || animating()) return;
    const plan = mainButtonPlan(
      FD_SPEC,
      steps(),
      substep,
      ctx.settings().assisted,
    );
    if (plan.none || !plan.gesture) return;
    chain = !plan.perGesture;
    autoGesture(plan.gesture);
  };

  const autoGesture = (g: FdGesture | null) => {
    if (!live || !g || animating()) return;
    if (g !== currentGesture()) return;
    hints.touch();
    switch (g) {
      case 'sweep':
        return autoSweep();
      case 'open_panel':
        return movePanel(true);
      case 'read':
        return readWindow();
      case 'place_bottle':
        return autoPlaceBottle();
      case 'fill':
        return startFill(true);
      case 'close_panel':
        return movePanel(false);
    }
  };

  /* sweep the work lamp */
  const lampRef = new THREE.Vector3();
  const lampAt = (
    z: number,
    up = 0.03,
    out = REF_OUT,
    into = new THREE.Vector3(),
  ) => A.at(out, up, z, into);
  const placeLamp = (pos: THREE.Vector3) => {
    const l = props.lamp;
    l.group.position.copy(pos);
    l.aim();
    l.beam(true);
    const z = pos.z;
    l.strip(true, z);
  };
  const sweepDone = () => {
    props.lamp.beam(false);
    props.lamp.strip(false);
    props.lamp.group.visible = false;
    sweepP = 1;
    audio.playFx('pop', { pitch: 1.4 });
    popAt(t('fd.pop.ok'), A.face);
    flashHousing();
    finishGesture('sweep');
  };
  const flashHousing = () => {
    // Cosmetic: it never blocks the next move.
    const sp = { u: 0 };
    const line = tl();
    line.to(sp, {
      u: 1,
      duration: 0.7,
      ease: 'none',
      onUpdate: () => props.sparkle(sp.u),
    });
    line.eventCallback('onComplete', () => props.sparkle(0));
    line.eventCallback('onInterrupt', () => props.sparkle(0));
    run(line);
    ctx.flashRegions(['final_drive'], 1.4);
  };
  const autoSweep = () => {
    const l = props.lamp;
    l.group.visible = true;
    const from = flights.trayPoint(lampAt(0), 'lamp');
    l.group.position.copy(from);
    session.hold();
    const k = { p: 0 };
    const line = tl();
    const half = A.halfZ;
    line.to(l.group.position, {
      x: lampAt(-half).x,
      y: lampAt(-half).y,
      z: lampAt(-half).z,
      duration: 0.22,
      ease: 'power2.out',
      onUpdate: () => placeLamp(l.group.position),
    });
    line.to(k, {
      p: 1,
      duration: 0.95,
      ease: 'sine.inOut',
      onUpdate: () => {
        const z = -half + 2 * half * k.p;
        const w = lampAt(z, 0.03 + 0.012 * Math.sin(k.p * 6), REF_OUT, lampRef);
        placeLamp(w);
        sweepP = k.p;
      },
    });
    line.eventCallback('onComplete', () => {
      session.release();
      const to = flights.trayPoint(l.group.position, 'lamp');
      const back = tl();
      back.to(l.group.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: 0.18,
        ease: 'power2.out',
      });
      back.eventCallback('onComplete', sweepDone);
      run(back);
    });
    run(line);
  };

  /* panel cover */
  const movePanel = (open: boolean) => {
    const u = { v: props.plate.open() };
    session.hold();
    const line = tl('finish');
    if (open) {
      line.to(u, {
        v: -0.05,
        duration: 0.08,
        ease: 'power2.out',
        onUpdate: () => props.plate.setOpen(u.v),
      });
      line.call(() => audio.playFx('clunk', { pitch: 1.5, gain: 0.7 }));
      line.to(u, {
        v: 1,
        duration: 0.5,
        ease: 'back.out(1.7)',
        onUpdate: () => props.plate.setOpen(u.v),
      });
    } else {
      line.to(u, {
        v: 1.04,
        duration: 0.08,
        ease: 'power2.out',
        onUpdate: () => props.plate.setOpen(u.v),
      });
      // About 96 degrees: an even swing shut (was 0.26 s power3.in, about 700 deg/s at the end).
      line.to(u, {
        v: 0,
        duration: 0.4,
        ease: 'power2.inOut',
        onUpdate: () => props.plate.setOpen(u.v),
      });
      line.call(() => {
        audio.playFx('clunk');
        popAt(t('fd.pop.click'), A.at(0.04, 0, 0, tgt));
      });
      line.to(u, {
        v: -0.03,
        duration: 0.05,
        ease: 'power1.out',
        onUpdate: () => props.plate.setOpen(u.v),
      });
      line.to(u, {
        v: 0,
        duration: 0.3,
        ease: 'elastic.out(1, 0.45)',
        onUpdate: () => props.plate.setOpen(u.v),
      });
    }
    line.eventCallback('onComplete', () => {
      props.plate.setOpen(open ? 1 : 0);
      session.release();
      if (open) popAt(t('fd.pop.click'), A.at(0.04, 0, 0, tgt));
      finishGesture(open ? 'open_panel' : 'close_panel');
    });
    run(line);
  };

  /* read the window: it says LOW */
  const readWindow = () => {
    session.hold();
    readDone = true;
    const k = { v: 0 };
    const line = tl('finish');
    props.plate.windowGlow.show(true);
    line.to(k, {
      v: 1,
      duration: 0.8,
      ease: 'none',
      onUpdate: () =>
        props.plate.windowGlow.pulse(0.5 + 0.5 * Math.sin(k.v * Math.PI * 4)),
    });
    line.call(
      () => {
        audio.playFx('pop', { pitch: 0.7 });
        popAt(t('fd.pop.low'), A.window);
      },
      [],
      0.05,
    );
    line.eventCallback('onComplete', () => {
      props.plate.windowGlow.show(false);
      session.release();
      finishGesture('read');
    });
    run(line);
    refresh();
  };

  /* the matching container */
  const dockBottle = (
    part: 'bottle_gear' | 'bottle_engine',
    done: () => void,
  ) => {
    const b = props.bottles[part].group;
    b.visible = true;
    session.hold();
    const line = tl();
    line.to(
      b.position,
      {
        x: A.neck.x,
        y: A.neck.y,
        z: A.neck.z,
        duration: 0.45,
        ease: 'power2.inOut',
      },
      0,
    );
    // The bottle tips about 148 degrees onto the filler: 0.45 s, not 0.3 s with an overshoot.
    line.to(
      b.rotation,
      { z: A.side * POUR, duration: 0.45, ease: 'sine.inOut' },
      0,
    );
    line.call(() => audio.playFx('cap'), [], 0.42);
    line.eventCallback('onComplete', () => {
      session.release();
      props.dock(part, POUR);
      done();
    });
    run(line);
  };
  const placeGear = () => {
    fill.docked = true;
    props.plate.port.show(false);
    popAt(t('fd.pop.click'), A.port);
    finishGesture('place_bottle');
  };
  const autoPlaceBottle = () => {
    const b = props.bottles.bottle_gear.group;
    b.visible = true;
    b.rotation.set(0, 0, 0);
    b.position.copy(flights.trayPoint(A.port, 'bottle_gear'));
    dockBottle('bottle_gear', placeGear);
  };

  /* hold to fill */
  const startFill = (auto: boolean) => {
    if (!fill.docked || fill.done || animating()) return;
    fill.holding = true;
    fill.auto = auto;
    fill.glugAt = 0;
    hints.touch();
    popAt(t('fd.pop.glug'), A.port);
    audio.playFx('glug');
    refresh();
  };
  const pauseFill = () => {
    if (!fill.holding) return;
    fill.holding = false;
    fill.auto = false;
    const b = props.bottles.bottle_gear.group;
    b.rotation.z = A.side * POUR;
    props.bubbles(0, false);
    refresh();
  };
  const updateFill = (dt: number, time: number) => {
    if (!fill.holding) return;
    const r = fillStep(fill.level, dt, fill.auto ? FILL_RATE_AUTO : FILL_RATE);
    fill.level = r.level;
    props.plate.setLevel(r.level);
    const b = props.bottles.bottle_gear.group;
    // The bottle leans in as it pours and wobbles a little: the body is heavy, the neck steady.
    b.rotation.z =
      A.side * (POUR + (reduced() ? 0 : 0.045 * Math.sin(time * 13)));
    props.bubbles(time, true);
    fill.glugAt -= dt;
    if (fill.glugAt <= 0) {
      fill.glugAt = 0.3;
      audio.playFx('glug', { pitch: 0.85 + r.level * 0.5, gain: 0.7 });
    }
    if (r.done) finishFill();
  };
  const finishFill = () => {
    fill.holding = false;
    fill.auto = false;
    fill.done = true;
    props.bubbles(0, false);
    props.plate.setLamp(true);
    audio.playFx('pop', { pitch: 1.6 });
    popAt(t('fd.pop.ok'), A.window);
    refresh();
    // The bottle lifts out, then flies back to the tray.
    const b = props.bottles.bottle_gear.group;
    session.hold();
    const line = tl('finish');
    line.to(b.rotation, { z: 0, duration: 0.22, ease: 'power2.inOut' }, 0);
    line.to(
      b.position,
      {
        y: b.position.y + 0.05,
        x: b.position.x + A.side * 0.06,
        duration: 0.22,
        ease: 'power2.out',
      },
      0,
    );
    line.eventCallback('onComplete', () => {
      session.release();
      backToTray(b, 'bottle_gear', () => {
        b.visible = false;
        fill.docked = false;
        finishGesture('fill');
      });
    });
    run(line);
  };

  /* ---------- tray drags ---------- */
  const tray = createTray<FdPart>(session, {
    canStart: () => live && !animating() && currentGesture() !== null,
    begin(d: Drag<FdPart>) {
      const g = currentGesture();
      if (classifyPart(d.part, g) === 'not_now') return false;
      const obj = props.partGroup(d.part);
      d.obj = obj;
      obj.visible = true;
      obj.scale.setScalar(1);
      obj.rotation.set(0, 0, 0);
      d.ref.copy(A.at(REF_OUT, 0.03, 0));
      const w = flights.trayPoint(d.ref, d.part);
      obj.position.copy(w);
      d.origin.copy(w);
      tray.setHeld(d.part);
      if (d.part === 'lamp') {
        props.lamp.beam(true);
        lastPointerX = d.x0;
      } else props.plate.port.show(true);
      audio.playFx('slide', { gain: 0.6 });
      refresh();
      return true;
    },
    move(d, x, y) {
      const obj = d.obj;
      if (!obj) return;
      const w = cam.pointerWorld(x, y, d.ref);
      obj.position.copy(w);
      if (d.part === 'lamp') dragLamp(x, y);
    },
    drop(d, x, y) {
      const obj = d.obj;
      if (!obj) return;
      if (d.part === 'lamp') {
        props.lamp.beam(false);
        props.lamp.strip(false);
        backToTray(obj, 'lamp');
        if (sweepP < 1) ctx.ui.toast(t('fd.how.sweep'));
        return;
      }
      props.plate.port.show(false);
      const p = toClient(A.port);
      const near = Math.hypot(x - p.x, y - p.y) <= snapPx(1.5);
      if (!near) {
        backToTray(obj, d.part);
        return;
      }
      if (d.part === 'bottle_gear') {
        dockBottle('bottle_gear', placeGear);
        return;
      }
      // The engine oil is wrong here: neutral words, back to the tray in 180 ms.
      backToTray(obj, d.part);
      neutral(t('fd.wrong'));
    },
    tap(part) {
      chipTap(part);
    },
    giveBack(d) {
      if (d.obj) backToTray(d.obj, d.part);
      props.lamp.beam(false);
      props.lamp.strip(false);
      props.plate.port.show(false);
    },
    changed: () => refresh(),
  });
  session.onEnd(() => {
    tray.end();
  });

  const housingPx = (() => {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    return () => {
      A.at(0, 0.06, -A.halfZ, a);
      A.at(0, -0.06, A.halfZ, b);
      const p = toClient(a);
      const ax = p.x;
      const ay = p.y;
      const q = toClient(b);
      const x0 = Math.min(ax, q.x);
      const x1 = Math.max(ax, q.x);
      const y0 = Math.min(ay, q.y);
      const y1 = Math.max(ay, q.y);
      const w = Math.max(80, x1 - x0);
      const pad = 0.35 * w;
      return { x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad, w };
    };
  })();
  const dragLamp = (x: number, y: number) => {
    const l = props.lamp;
    l.aim();
    l.strip(true, l.group.position.z);
    const h = housingPx();
    const inside = x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1;
    const before = sweepP;
    sweepP = sweepAdd(sweepP, x - lastPointerX, inside, h.w);
    lastPointerX = x;
    if (inside && sweepP - before > 0.01 && stage)
      stage.marker('t').progress(sweepP);
    if (sweepP >= 1) {
      // Done: let the lamp go back to the tray, then play the found-it moment.
      tray.cancel();
      sweepDone();
    }
  };

  const chipTap = (part: FdPart) => {
    if (!live || animating()) return;
    hints.touch();
    const g = currentGesture();
    const v = classifyPart(part, g);
    if (v === 'ok') {
      autoGesture(g);
      return;
    }
    if (v === 'wrong_container') {
      stage?.marker('t').nudge();
      chips?.pulse(part);
      audio.playFx('pop', { pitch: 0.6 });
      neutral(t('fd.wrong'));
      return;
    }
    nudge(t('fd.later'));
  };

  /* ---------- canvas pointer sink ---------- */
  const sink = {
    down(x: number, y: number) {
      if (!live || animating() || tray.drag()) return;
      hints.touch();
      const g = currentGesture();
      if (!g) return;
      const w = worldTarget(g, tgt);
      if (!w) return;
      const p = toClient(w);
      const hit = Math.hypot(x - p.x, y - p.y) <= grabRadius();
      if (!hit) {
        nudge(
          g === 'sweep' || g === 'place_bottle'
            ? ctx.settings().assisted
              ? t('fd.nudgeAssist')
              : t('fd.nudgeDrag')
            : t('fd.nudgeTap'),
        );
        return;
      }
      if (g === 'fill' && !ctx.settings().assisted) {
        startFill(false);
        return;
      }
      if (g === 'sweep' || g === 'place_bottle') {
        // Dragging comes from the tray. On the target itself only assisted mode plays a move.
        if (ctx.settings().assisted) autoGesture(g);
        else nudge(t('fd.nudgeDrag'));
        return;
      }
      autoGesture(g);
    },
    move() {},
    up() {
      if (fill.holding && !fill.auto) pauseFill();
    },
    cancel() {
      if (fill.holding && !fill.auto) pauseFill();
    },
  };

  const holdDown = () => {
    if (!live || animating()) return;
    if (ctx.settings().assisted) {
      autoGesture('fill');
      return;
    }
    if (currentGesture() === 'fill') startFill(false);
  };
  const holdUp = () => {
    if (fill.holding && !fill.auto) pauseFill();
  };

  /* ---------- camera ---------- */
  const viewCam = new THREE.Object3D();
  viewCam.name = 'cam_fd';
  const placeCam = () => {
    const a = cam.anchor(
      'cam_fd',
      A.face,
      new THREE.Vector3(A.side * CAM_OFFSET[0], CAM_OFFSET[1], CAM_OFFSET[2]),
      A.face,
    );
    viewCam.position.copy(a.position);
    viewCam.quaternion.copy(a.quaternion);
    viewCam.updateMatrixWorld(true);
  };

  /* ---------- frame ---------- */
  let flagVis = '';
  let flagDone = -1;
  let flagBusy = -1;
  let flagPick = '';
  const paintFlags = () => {
    const v = props.plateVisual();
    const vis = `open:${v.open > 0.5 ? 1 : 0} level:${v.level.toFixed(2)} lamp:${visualFor(steps()).low ? 'low' : 'ok'}`;
    if (vis !== flagVis) {
      flagVis = vis;
      rootEl.dataset.fdVisual = vis;
    }
    const n = steps().length;
    if (n !== flagDone) {
      flagDone = n;
      rootEl.dataset.fdDone = String(n);
    }
    const b = animating() ? 1 : 0;
    if (b !== flagBusy) {
      flagBusy = b;
      rootEl.dataset.fdBusy = String(b);
    }
  };
  const paintPick = () => {
    // The screen spot of the housing while walking around: lets a test tap it.
    if (live) {
      if (flagPick) {
        flagPick = '';
        delete rootEl.dataset.fdPick;
      }
      return;
    }
    const r = canvas.getBoundingClientRect();
    tgt.copy(pickMesh.position);
    tgt.project(camera);
    const x = Math.round(r.left + (tgt.x * 0.5 + 0.5) * r.width);
    const y = Math.round(r.top + (-tgt.y * 0.5 + 0.5) * r.height);
    const s = tgt.z < 1 ? `${x},${y}` : '';
    if (s !== flagPick) {
      flagPick = s;
      if (s) rootEl.dataset.fdPick = s;
      else delete rootEl.dataset.fdPick;
    }
  };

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
    const pulse = reduced() ? 0.5 : 0.5 + 0.5 * Math.sin(time * 5);
    props.plate.port.pulse(pulse);
    paintFlags();
    if (afterLog && ctx.focus.current() === null) flushAfterLog();
    if (!live || !stage) {
      paintPick();
      return;
    }
    camera.updateMatrixWorld(true);
    cam.beginFrame([stage.fx]);
    cam.applyOffset();
    session.prune();
    hints.tick(dt, !animating() && nextStep() !== null);
    updateFill(dt, time);
    // The marker follows its world anchor through the moving camera.
    const g = currentGesture();
    const m = stage.marker('t');
    const w = worldTarget(g, tgt);
    if (w && !animating() && !tray.drag()) {
      const fr = cam.rectOf(stage.fx);
      const p = toClient(w);
      m.move(p.x - fr.left, p.y - fr.top);
      m.show(true);
      m.hint(hints.active());
      m.progress(g === 'sweep' ? sweepP : 0);
    } else if (g === 'fill' && fill.holding) {
      const fr = cam.rectOf(stage.fx);
      const p = toClient(A.port);
      m.move(p.x - fr.left, p.y - fr.top);
      m.show(true);
      m.progress((fill.level - FD_LOW) / (FD_STOP - FD_LOW));
    } else if (!tray.drag()) m.show(false);
    else {
      // While a part is held the ring still marks the target.
      const fr = cam.rectOf(stage.fx);
      const tw = worldTarget(g, tgt);
      if (tw) {
        const p = toClient(tw);
        m.move(p.x - fr.left, p.y - fr.top);
        m.show(true);
        m.progress(g === 'sweep' ? sweepP : 0);
      }
    }
    if (g === 'place_bottle' && tray.drag()) props.plate.port.show(true);
    if (needsSync && !animating()) {
      needsSync = false;
      syncBase();
      refresh();
    }
    cam.endFrame();
  });
  ctx.disposer.add(off);

  /* ---------- focus session ---------- */
  const startSession = () => {
    session.start();
    live = true;
    substep = 0;
    chain = false;
    sweepP = 0;
    readDone = false;
    shownGesture = null;
    hints.reset();
    cam.clear();
    props.refresh();
    placePick();
    syncBase();
    stage = createStageUi(ctx, rootEl);
    const sig = session.signal() as AbortSignal;
    boardEl = el('div', 's2-board', { 'data-s2': 'board' });
    dotsEl = el('ol', 's2-steps', { 'data-s2': 'steps', role: 'img' });
    statusEl = el('p', 's2-status', {
      'data-s2': 'level',
      'aria-live': 'polite',
    });
    boardEl.append(dotsEl, statusEl);
    chips = createChipTray<FdPart & ('lamp' | 'bottle_gear' | 'bottle_engine')>(
      ctx,
      boardEl,
      sig,
      {
        down: (p, e) => tray.chipDown(p, e),
        click: (p) => chipTap(p),
      },
      (p) => t(`fd.part.${p}`),
      (p) => t(`fd.partLong.${p}`),
      t('fd.tray'),
    ) as ChipTray<FdPart>;
    holdBtn = createHoldButton(
      boardEl,
      sig,
      t('fd.hold'),
      'hold',
      holdDown,
      holdUp,
    );
    ctx.panel.custom.append(boardEl);
    refresh();
  };

  const endSession = () => {
    if (!live) return;
    live = false;
    session.end();
    fill.holding = false;
    for (const p of ['bottle_gear', 'bottle_engine', 'lamp'] as const) {
      const o = props.partGroup(p);
      gsap.killTweensOf(o.position);
      gsap.killTweensOf(o.rotation);
      gsap.killTweensOf(o.scale);
    }
    props.hideAll();
    stage?.destroy();
    stage = null;
    boardEl?.remove();
    boardEl = chips = null as never;
    holdBtn = null;
    statusEl = dotsEl = null;
    cam.clear();
    needsSync = false;
    syncBase();
    delete rootEl.dataset.fdStep;
    delete rootEl.dataset.fdGesture;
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
    placeCam();
    ctx.focus.begin({
      id: FD_TASK,
      cam: viewCam,
      panel: {
        title: t('fd.title'),
        instruction: gestureText(currentGesture(), nextStep()),
        steps: mainButton(),
        help: t('fd.help'),
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink,
      onLeave: endSession,
    });
    if (ctx.focus.current() === FD_TASK) startSession();
  };

  /* ---------- picker ---------- */
  const meshes: THREE.Mesh[] = [pickMesh];
  if (hullHost) meshes.push(hullHost);
  picker.add({
    id: FD_TASK,
    meshes,
    center: pickMesh.position,
    label: () => t('fd.poi'),
    enabled: () => nextStep() !== null,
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
      nextStep() === FD_STEPS[0] &&
      nextObjective(store.getState(), config) === FD_TASK
    )
      ctx.ui.caption(t('fd.afterLog'), 6000);
  };
  ctx.onState((_s: RunState, e) => {
    if (e?.type === 'INSPECT') afterLog = true;
    if (e?.type === 'HINT_SHOWN' && e.objective === FD_TASK && live)
      pulseHint(4);
    if (e?.type === 'RESET') {
      session.killAll();
      readDone = false;
      substep = 0;
    }
    const structural = !e || e.type === 'RESET' || e.type === 'COMMIT_STEP';
    if (structural && !animating()) syncBase();
    else if (structural) needsSync = true;
    refreshBeacon();
    if (live && structural) refresh();
  });
  ctx.disposer.add(() => {
    picker.remove(FD_TASK);
  });
};
