/*
 * The game itself: wires runtime, world, input, interaction, UI, audio and
 * the state store together. Loaded lazily by index.ts, so nothing in here (or
 * three.js) reaches the browser before the player asks for the garage.
 */
import * as THREE from 'three';
import { Disposer } from './core/disposal.ts';
import { createRuntime } from './core/runtime.ts';
import { TIERS } from './core/quality.ts';
import { createTweenClock } from './core/tween.ts';
import { createMaterialKit } from './world/materials.ts';
import { buildRoom } from './world/room.ts';
import type { RoomHandle } from './world/room.ts';
import { buildBikeProxy } from './world/bike.ts';
import type { BikeRegionId } from './world/bike.ts';
import { ROOM_ANCHORS, validateNodes } from './world/anchors.ts';
import {
  COLLIDERS,
  PLAYER,
  POIS,
  ROOM_BOUNDS,
  SPAWN,
  STATIONS,
  pitchToward,
  yawToward,
} from './world/layout.ts';
import type { StandPoint } from './world/layout.ts';
import { isSpotFree } from './player/collision.ts';
import { Player } from './player/controller.ts';
import { createInput } from './input/router.ts';
import { DEFAULT_CONTROLS } from './input/mapping.ts';
import type { ControlMap, GameAction } from './input/mapping.ts';
import { createPicker } from './interaction/registry.ts';
import { createFocusCamera } from './interaction/focus.ts';
import { createUi } from './ui/ui.ts';
import type { Ui } from './ui/ui.ts';
import { createPanels } from './ui/panels.ts';
import type { ModalHandle } from './ui/modal.ts';
import { createAudio } from './audio/audio.ts';
import {
  checklist,
  createStore,
  loadSettings,
  nextObjective,
  saveSettings,
} from './state/index.ts';
import type {
  GameEvent,
  RunState,
  Settings,
  StorageLike,
} from './state/index.ts';
import { FEATURES } from './features/index.ts';
import type { FeatureContext, FocusSession } from './features/api.ts';
import type { GarageHandle, GarageOptions, Translate } from './types.ts';

export interface GameEnv {
  /** The .cth root element, already styled. The game fills it and empties it again. */
  root: HTMLElement;
  t: Translate;
  /** Called at the end of dispose(), whoever asked for it. */
  onDisposed(): void;
}

function safeStorage(): StorageLike | null {
  try {
    const s = window.localStorage;
    s.getItem('cth:probe');
    return s;
  } catch {
    return null;
  }
}

function controlsFrom(
  raw: Readonly<Record<string, string | readonly string[]>>,
): ControlMap {
  const str = (k: keyof ControlMap) =>
    typeof raw[k] === 'string'
      ? (raw[k] as string)
      : (DEFAULT_CONTROLS[k] as string);
  return {
    move: Array.isArray(raw.move)
      ? (raw.move as readonly string[])
      : DEFAULT_CONTROLS.move,
    interact: str('interact'),
    back: str('back'),
    rotate: str('rotate'),
    notebook: str('notebook'),
    pause: str('pause'),
    escape: str('escape'),
  };
}

/**
 * Builds the game. Anything that throws while building has already registered
 * listeners, observers and a GL context, so the failure path releases all of
 * it (one signal, one disposer) before the error goes on to the caller.
 */
export function startGame(opts: GarageOptions, env: GameEnv): GarageHandle {
  const disposer = new Disposer();
  const abort = new AbortController();
  disposer.add(() => abort.abort());
  try {
    return buildGame(opts, env, disposer, abort.signal);
  } catch (err) {
    disposer.disposeAll();
    throw err;
  }
}

function buildGame(
  opts: GarageOptions,
  env: GameEnv,
  disposer: Disposer,
  signal: AbortSignal,
): GarageHandle {
  const { root, t } = env;
  const { brand } = opts;
  const config = brand.config;

  /* ---------- state ---------- */
  const storage = safeStorage();
  let settings: Settings = loadSettings(storage, brand.id);
  let memoryNoticed = false;
  /** One notice, once, the moment saving stops working (or never worked). */
  const noteMemoryMode = () => {
    if (memoryNoticed || store.storageMode() !== 'memory') return;
    memoryNoticed = true;
    ui.toast(t('ui.memoryNotice'), 7000);
    ui.announce(t('ui.memoryNotice'));
  };
  const store = createStore(config, storage, {
    brandId: brand.id,
    onSave: (written) => {
      if (disposed || !uiRef) return;
      if (store.storageMode() === 'memory') noteMemoryMode();
      else if (written) uiRef.flashSaved();
    },
  });
  disposer.add(() => store.flush());

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reducedMotion = () =>
    settings.reducedMotion === 'on' ||
    (settings.reducedMotion === 'system' && motionQuery.matches);
  const coarseQuery = window.matchMedia('(pointer: coarse)');

  /* ---------- runtime and world ---------- */
  const kit = createMaterialKit(disposer);
  let roomRef: RoomHandle | null = null;
  let uiRef: Ui | null = null;
  const frameSubs = new Set<(dt: number, time: number) => void>();
  const runtime = createRuntime({
    container: root,
    signal,
    disposer,
    quality: settings.quality,
    onFrame: (dt, time) => frame(dt, time),
    onResize: (w, h, dpr) => kit.setResolution(w * dpr, h * dpr),
    onTierChange: (tier, automatic) => {
      roomRef?.lights.setShadows(TIERS[tier].shadows);
      if (automatic) uiRef?.toast(t('ui.quality.lowered'));
    },
    onHidden: () => {
      if (playing) pause();
    },
    onFault: () => {
      if (playing && !paused) pause(t('ui.pause.frameError'));
    },
    onContextLost: () => {
      // Leave focus properly: panel, gesture sink and onLeave hooks, not just the camera.
      focusCam.reset();
      endFocus(true);
      if (playing) pause(t('ui.pause.contextLost'));
    },
    onContextRestored: () => {
      syncVisuals(store.getState());
      uiRef?.toast(t('ui.pause.contextRestored'));
    },
  });
  const tweens = createTweenClock();
  disposer.add(() => tweens.dispose());
  const { scene, camera, canvas } = runtime;
  canvas.setAttribute('aria-label', t('ui.canvas'));

  const room = buildRoom(kit, disposer);
  roomRef = room;
  const bike = buildBikeProxy(kit, disposer);
  scene.add(room.root, bike.root);
  room.lights.setShadows(TIERS[runtime.tier()].shadows);
  scene.updateMatrixWorld(true);
  disposer.add(() => scene.clear());

  // Contract check: a missing anchor is a loud warning, never a silent gap.
  const roomReport = validateNodes(ROOM_ANCHORS, (n) => room.find(n) !== null);
  const missing = [
    ...bike.report.missing,
    ...bike.report.untagged.map((x) => `tag:${x}`),
    ...roomReport.missing,
  ];
  if (missing.length)
    console.warn(`[garage] missing required nodes: ${missing.join(', ')}`);

  /* ---------- UI ---------- */
  const ui = createUi({
    root,
    signal,
    t,
    title: brand.title,
    onPrompt: () => interact(),
    onHint: () => showHint(),
    onStations: () => openStations(),
    onNotebook: () => openNotebook(),
    onSound: () => {
      audio.unlock();
      changeSettings({ ...settings, muted: !settings.muted });
    },
    onPause: () => pause(),
  });
  uiRef = ui;
  const panels = createPanels({ ui, t });
  if (missing.length && import.meta.env.DEV)
    ui.toast(`DEV: missing nodes: ${missing.join(', ')}`, 15000);

  /* ---------- audio ---------- */
  const audio = createAudio(settings);
  disposer.add(() => audio.dispose());
  // The context is only ever created from a real gesture inside the game.
  for (const type of ['pointerdown', 'keydown'] as const) {
    root.addEventListener(type, () => audio.unlock(), {
      signal,
      capture: true,
    });
  }

  /* ---------- player, picker, focus ---------- */
  const player = new Player(
    {
      radius: PLAYER.radius,
      eye: config.movement.cameraHeightM,
      speed: config.movement.speedMps,
    },
    COLLIDERS,
    ROOM_BOUNDS,
  );
  const occluders: THREE.Object3D[] = [...room.statics, ...bike.solids];
  const picker = createPicker({
    reach: config.movement.reachM,
    occluders: () => occluders,
  });
  const focusCam = createFocusCamera({
    camera,
    reducedMotion,
    isPathClear: (a, b) => picker.isPathClear(a, b),
    onCut: () => ui.coverCut(reducedMotion()),
  });

  let playing = false; // false while the start screen is up
  let paused = false;
  let session: FocusSession | null = null;
  let startModal: ModalHandle | null = null;
  let portraitModal: ModalHandle | null = null;
  let portraitDismissed = false;
  let moveHintOn = false;
  let pickClock = 0;
  let disposed = false;
  let completeSent = false;
  const flashes = new Map<BikeRegionId, number>();

  // True from the tap on a station until the view has really moved there.
  let travelling = false;

  const canMove = () =>
    playing &&
    !travelling &&
    !paused &&
    session === null &&
    !ui.modals.isOpen() &&
    !focusCam.active();

  const input = createInput({
    root,
    canvas,
    joystick: ui.joystick,
    joystickKnob: ui.joystickKnob,
    signal,
    controls: controlsFrom(config.controls),
    canMove,
    isModalOpen: () => ui.modals.isOpen(),
    wantsPointerLock: () => settings.pointerLock,
    onAction: (a) => onAction(a),
    onLook: (dx, dy) =>
      player.look(dx, dy, settings.lookSensitivity, settings.invertY),
    onTap: (x, y, device) => onTap(x, y, device),
    onDevice: (d) => {
      if (d === 'touch') ui.setTouch(true);
      pickClock = 1;
    },
    onWindowBlur: () => {
      // Background or inactive window: pause, and only the player resumes.
      if (playing && !paused) pause();
    },
    onLockChange: (locked, denied) => {
      if (denied) ui.toast(t('ui.lock.denied'));
      else if (!locked && canMove()) ui.toast(t('ui.lock.released'), 2500);
    },
  });
  ui.setTouch(coarseQuery.matches);

  const releaseInput = () => {
    input.clear();
    input.exitLock();
  };

  /* ---------- HUD from state ---------- */
  const refreshHud = (s: RunState) => {
    const rows = checklist(s, config);
    ui.setNotebookCount(
      rows.filter((r) => r.status === 'done').length,
      rows.length,
    );
    const next = nextObjective(s, config);
    if (!s.completed.includes('inspect'))
      ui.setObjective(t('captions.objective'));
    else if (next)
      ui.setObjective(
        t(`objectives.${next}.title`),
        t(`objectives.${next}.instruction`),
      );
    else ui.setObjective(t(`phases.${s.phase}`));
  };

  /** Three.js is never the source of truth: rebuild what is visible from the state. */
  const syncVisuals = (_s: RunState) => {
    room.setStereoPlaying(audio.musicOn());
    kit.setResolution(canvas.width, canvas.height);
  };

  const stateSubs = new Set<(s: RunState, e: GameEvent | null) => void>();
  disposer.add(
    store.subscribe((s, e) => {
      refreshHud(s);
      syncVisuals(s);
      if (e.type !== 'HINT_SHOWN') noteMemoryMode();
      for (const fn of stateSubs) fn(s, e);
      if (s.phase === 'complete' && !completeSent) {
        completeSent = true;
        opts.onComplete?.({
          runId: s.runId,
          phase: s.phase,
          completed: s.completed,
          discoveries: s.discoveries,
        });
      }
    }),
  );

  /* ---------- focus sessions ---------- */
  const beginFocus = (next: FocusSession) => {
    if (!playing || paused) return;
    if (session) endFocus(true);
    session = next;
    releaseInput();
    picker.clear();
    ui.setPrompt(null, input.device());
    ui.setMode('focus');
    input.setGestureSink(next.gestures ?? null);
    focusCam.enter(next.cam);
    ui.focusPanel.open(next.panel);
    audio.play('tick');
  };

  const endFocus = (instant: boolean) => {
    const s = session;
    if (!s) return;
    session = null;
    input.setGestureSink(null);
    ui.focusPanel.close();
    ui.setMode('explore');
    if (instant) {
      focusCam.reset();
      player.applyTo(camera);
    } else {
      focusCam.exit();
    }
    pickClock = 1;
    canvas.focus({ preventScroll: true });
    s.onLeave?.();
  };

  /* ---------- actions ---------- */
  function interact() {
    if (!canMove()) return;
    picker.current()?.onInteract();
  }

  function onTap(x: number, y: number, device: 'keyboard' | 'mouse' | 'touch') {
    if (!canMove()) return;
    if (input.isLocked()) {
      interact();
      return;
    }
    const r = canvas.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    const ndc = {
      x: ((x - r.left) / r.width) * 2 - 1,
      y: -(((y - r.top) / r.height) * 2 - 1),
    };
    const hit = picker.pickAt(camera, ndc);
    if (hit) hit.onInteract();
    else if (device === 'touch') pickClock = 1;
  }

  function onAction(a: GameAction) {
    if (!playing) return;
    if (a === 'interact') interact();
    else if (a === 'notebook') openNotebook();
    else if (a === 'pause') pause();
    else if (a === 'rotate') session?.onRotate?.();
    else if (a === 'back' || a === 'escape') {
      // Order matters: cancel a gesture, then leave focus, then pause.
      if (input.gestureActive()) input.cancelGesture();
      else if (session) endFocus(false);
      else if (a === 'escape') pause();
    }
  }

  function travel(stand: StandPoint, name: string) {
    if (!isSpotFree(stand, PLAYER.radius, COLLIDERS, ROOM_BOUNDS)) return;
    ui.modals.closeAll();
    if (session) endFocus(true);
    releaseInput();
    if (moveHintOn) {
      moveHintOn = false;
      ui.hideCaption();
    }
    // While the screen fades the camera is still at the old spot: nothing there
    // may be picked, or the prompt would offer the previous object.
    travelling = true;
    picker.clear();
    ui.setPrompt(null, input.device());
    ui.fade(() => {
      travelling = false;
      // A return tween from the last focus may still be running: drop it, the pose below wins.
      focusCam.reset();
      player.setPose(
        stand.x,
        stand.z,
        yawToward(stand.x, stand.z, stand.look[0], stand.look[2]),
        pitchToward(
          stand.x,
          stand.z,
          config.movement.cameraHeightM,
          stand.look,
        ),
      );
      player.applyTo(camera);
      pickClock = 1;
      runtime.renderOnce();
    }, reducedMotion());
    ui.announce(t('ui.stations.arrived', { name }));
  }

  function openStations() {
    if (!playing || paused) return;
    releaseInput();
    const poiName = (id: string) => {
      const story = t(`story.${id}.title`);
      return story !== `story.${id}.title` ? story : t(`poi.${id}`);
    };
    panels.openStations({
      stations: STATIONS.map((s) => ({
        id: s.id,
        name: t(`stations.${s.id}`),
        pois: POIS.filter((p) => p.station === s.id).map((p) => ({
          id: p.id,
          name: poiName(p.id),
        })),
      })),
      onStation(id) {
        const s = STATIONS.find((x) => x.id === id);
        if (s) travel(s, t(`stations.${s.id}`));
      },
      onPoi(id) {
        const p = POIS.find((x) => x.id === id);
        if (p) travel(p.stand, poiName(p.id));
      },
    });
  }

  function openNotebook() {
    if (!playing || paused) return;
    releaseInput();
    const s = store.getState();
    const next = nextObjective(s, config);
    const revealed = s.completed.includes('inspect');
    audio.play('page');
    panels.openNotebook({
      chapter: t(`phases.${s.phase}`),
      next: !revealed
        ? t('captions.objective')
        : next
          ? t(`objectives.${next}.instruction`)
          : t(`phases.${s.phase}`),
      revealed,
      rows: checklist(s, config),
      discoveries: {
        done: s.discoveries.length,
        total: config.discoveryIds.length,
      },
    });
  }

  function showHint() {
    if (!playing) return;
    const s = store.getState();
    const id = nextObjective(s, config);
    if (!id) return;
    const level = Math.min(2, s.hintLevel[id] ?? 0);
    const key = `hints.${id}.${level}`;
    const text = t(key);
    if (text === key) return;
    ui.toast(text, 7000);
    ui.announce(text);
    store.dispatch({
      type: 'HINT_SHOWN',
      objective: id,
      level: Math.min(3, level + 1),
    });
  }

  /* ---------- settings ---------- */
  function applySettings() {
    audio.setLevels(settings);
    ui.setMuted(settings.muted);
    ui.setHintVisible(settings.hints);
    ui.applyDisplay(settings.textScale, reducedMotion());
    runtime.setQuality(settings.quality);
    if (!settings.pointerLock) input.exitLock();
  }
  function changeSettings(next: Settings) {
    if (next.pointerLock !== settings.pointerLock) input.resetLockDenied();
    settings = next;
    saveSettings(storage, brand.id, settings);
    applySettings();
    if (paused) runtime.renderOnce();
  }
  motionQuery.addEventListener('change', applySettings, { signal });

  /* ---------- pause ---------- */
  function pause(notice?: string) {
    if (!playing || paused || disposed) return;
    paused = true;
    releaseInput();
    runtime.setPaused(true);
    audio.suspend();
    store.flush();
    panels.openPause({
      notice,
      onResume: () => resume(),
      onSettings: () =>
        panels.openSettings({ settings, onChange: changeSettings }),
      async onRestart() {
        const yes = await panels.confirm({
          title: t('ui.pause.restartTitle'),
          body: t('ui.pause.restartBody'),
          confirmLabel: t('ui.pause.restartConfirm'),
        });
        if (yes && !disposed) {
          newRun();
          resume();
        }
      },
      onExit: () => exit('user'),
      onClose: () => {
        // Escape on the pause menu lands here too.
        if (disposed || !paused) return;
        paused = false;
        // shouldRun() already refuses to run while the context is lost, and the
        // restore handler only syncs: the paused flag must never outlive Resume.
        runtime.setPaused(false);
        audio.resume();
        pickClock = 1;
      },
    });
  }
  function resume() {
    if (!paused) return;
    ui.modals.closeAll();
  }

  /* ---------- run lifecycle ---------- */
  function resetScene() {
    if (session) endFocus(true);
    audio.setMusic(false);
    flashes.clear();
    for (const id of Object.keys(bike.regions) as BikeRegionId[])
      bike.regions[id].setHighlight(false);
    player.setPose(SPAWN.x, SPAWN.z, SPAWN.yaw, 0);
    player.travelled = 0;
    player.applyTo(camera);
    syncVisuals(store.getState());
  }

  function enterRun() {
    const s = store.getState();
    if (!s.entered) store.dispatch({ type: 'ENTER' });
    refreshHud(store.getState());
    for (const fn of stateSubs) fn(store.getState(), null);
  }

  function newRun() {
    store.newRun();
    completeSent = false;
    resetScene();
    enterRun();
    introCaptions();
  }

  function introCaptions() {
    ui.caption(t('captions.intro'), 3800);
    ui.announce(`${t('captions.intro')} ${t('captions.objective')}`);
    moveHintOn = true;
    ui.later(() => {
      if (moveHintOn && playing)
        ui.caption(
          t(
            coarseQuery.matches
              ? 'ui.hint.move.touch'
              : 'ui.hint.move.keyboard',
          ),
          14000,
        );
    }, 4400);
  }

  function begin(fresh: boolean) {
    startModal?.close();
    startModal = null;
    playing = true;
    ui.setMode('explore');
    if (fresh) newRun();
    else {
      resetScene();
      enterRun();
      ui.announce(t('captions.objective'));
    }
    noteMemoryMode();
    root.dataset.state = 'playing';
    canvas.focus({ preventScroll: true });
    runtime.setPaused(false);
    checkPortrait();
  }

  function showStart() {
    const notices: string[] = [];
    const notice = store.loadNotice();
    if (notice) notices.push(t(`ui.notice.${notice}`));
    const memory = t('ui.memoryNotice');
    if (store.storageMode() === 'memory' && !notices.includes(memory))
      notices.push(memory);
    startModal = panels.openStart({
      title: brand.title,
      hasSavedRun: store.hasSavedRun(),
      touch: coarseQuery.matches,
      notices,
      onResume: () => begin(false),
      async onNew() {
        if (store.hasSavedRun()) {
          const yes = await panels.confirm({
            title: t('ui.start.overwriteTitle'),
            body: t('ui.start.overwriteBody'),
            confirmLabel: t('ui.start.overwriteConfirm'),
          });
          if (!yes || disposed) return;
        }
        begin(true);
      },
      onExit: () => exit('user'),
    });
  }

  /* ---------- portrait notice (touch only, never an orientation lock) ---------- */
  function checkPortrait() {
    const portrait =
      coarseQuery.matches && root.clientHeight > root.clientWidth;
    if (!portrait) {
      portraitModal?.close();
      portraitModal = null;
      return;
    }
    if (portraitModal || portraitDismissed || !playing || paused) return;
    releaseInput();
    portraitModal = panels.openPortrait({
      onContinue() {
        portraitDismissed = true;
        portraitModal?.close();
        portraitModal = null;
      },
      onExit: () => exit('user'),
    });
  }
  window.addEventListener('resize', checkPortrait, { signal });
  window.addEventListener('pagehide', () => store.flush(), { signal });

  /* ---------- frame ---------- */
  function frame(dt: number, time: number) {
    tweens.tick(time);
    if (!reducedMotion()) kit.setHighlightPulse(0.5 + 0.5 * Math.sin(time * 5));
    else kit.setHighlightPulse(0);

    if (focusCam.active()) {
      focusCam.update(dt);
    } else {
      if (canMove()) player.move(input.move(), dt);
      player.applyTo(camera);
      if (moveHintOn && player.travelled > 0.6) {
        moveHintOn = false;
        ui.hideCaption();
      }
    }

    pickClock += dt;
    if (pickClock >= 0.08) {
      pickClock = 0;
      if (canMove()) {
        const hov = input.device() === 'mouse' ? input.hover() : null;
        let ndc: { x: number; y: number } | null = null;
        if (hov) {
          const r = canvas.getBoundingClientRect();
          ndc = {
            x: ((hov.x - r.left) / r.width) * 2 - 1,
            y: -(((hov.y - r.top) / r.height) * 2 - 1),
          };
        }
        const target = picker.update(camera, ndc);
        ui.setPrompt(target ? target.label() : null, input.device());
        canvas.classList.toggle('is-over', target !== null);
      } else if (picker.current()) {
        picker.clear();
        ui.setPrompt(null, input.device());
        canvas.classList.remove('is-over');
      }
    }

    for (const [id, left] of flashes) {
      const next = left - dt;
      if (next <= 0) {
        flashes.delete(id);
        bike.regions[id].setHighlight(false);
      } else flashes.set(id, next);
    }
    for (const fn of frameSubs) fn(dt, time);
  }

  /* ---------- features ---------- */
  const ctx: FeatureContext = {
    t,
    config,
    store,
    dispatch(e) {
      const r = store.dispatch(e);
      if (!r.ok) {
        const msg = t(r.reason.messageKey);
        ui.toast(msg);
        ui.announce(msg);
      }
      return r;
    },
    settings: () => settings,
    reducedMotion,
    scene,
    camera,
    room,
    bike,
    picker,
    focus: {
      begin: beginFocus,
      leave: () => endFocus(false),
      current: () => session?.id ?? null,
      moveCamera: (anchor) => focusCam.moveTo(anchor),
    },
    panel: ui.focusPanel,
    ui: {
      toast: (x) => ui.toast(x),
      announce: (x) => ui.announce(x),
      caption: (x, ms) => ui.caption(x, ms),
    },
    audio,
    gsap: tweens.gsap,
    kit,
    disposer,
    flashRegions(ids, seconds) {
      for (const id of ids) {
        flashes.set(id, seconds);
        bike.regions[id].setHighlight(true);
      }
    },
    onFrame(fn) {
      frameSubs.add(fn);
      return () => frameSubs.delete(fn);
    },
    onState(fn) {
      stateSubs.add(fn);
      fn(store.getState(), null);
      return () => stateSubs.delete(fn);
    },
  };
  for (const feature of FEATURES) feature(ctx);

  /* ---------- exit and dispose ---------- */
  function dispose() {
    if (disposed) return;
    disposed = true;
    playing = false;
    session = null;
    frameSubs.clear();
    stateSubs.clear();
    ui.modals.closeAll();
    disposer.disposeAll();
    env.onDisposed();
    delete root.dataset.state;
    delete root.dataset.mode;
  }
  function exit(reason: 'user' | 'complete' | 'error') {
    store.flush();
    dispose();
    opts.onExit(reason);
  }

  /* ---------- go ---------- */
  applySettings();
  player.setPose(SPAWN.x, SPAWN.z, SPAWN.yaw, 0);
  player.applyTo(camera);
  refreshHud(store.getState());
  runtime.setPaused(true);
  runtime.start();
  showStart();
  root.dataset.state = 'ready';

  return {
    pause: () => pause(),
    resume: () => resume(),
    dispose,
  };
}
