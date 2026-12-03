/*
 * Dry: after the wash the wall switch is the next thing to do. Flipping it
 * powers the red lamp (an emissive element with a slight flicker, one cheap
 * red light, a glow pool on the floor, a fan hum). The drying clock only runs
 * on active game time: frame time is gathered here and sent as TICK_ACTIVE
 * batches, and the loop itself stops while the game is paused or hidden. The
 * wet sheen of the bike reads the committed clock (wash.ts), so a reload in
 * the middle restores the progress and the lamp. An optional cloth wipe of two
 * delicate parts speeds the clock up; "Finish drying" is always there.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import type { GestureSink } from '../input/router.ts';
import type { HumVoice } from '../audio/audio.ts';
import type { RunState } from '../state/types.ts';
import { PAL } from '../world/palette.ts';
import {
  LAMP_LEVEL,
  createDryClock,
  dryProgress,
  flicker,
  lampMode,
  rampLevel,
  secondsLeft,
  wipeProgress,
} from './dry-math.ts';
import { createSession } from './task-kit/session.ts';
import { createView } from './task-kit/view.ts';

const CLOTH_ID = 'dry_cloth';
/** Seconds of drying one wiped part is worth. */
const CLOTH_BONUS = 2;
const LAMP_UP = 1.1;
const LAMP_DOWN = 0.7;
const OFF_RGB: [number, number, number] = [0.29, 0.15, 0.125];
const HOT_RGB: [number, number, number] = [1.0, 0.2, 0.08];

interface PadDef {
  id: string;
  node: string;
  nameKey: string;
}
const PADS: readonly PadDef[] = [
  { id: 'headlight', node: 'headlight_lens', nameKey: 'dry.zoneHeadlight' },
  { id: 'dial', node: 'speedo', nameKey: 'dry.zoneDial' },
];

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  attrs: Record<string, string> = {},
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

/** Soft round gradient used for the floor pool and the lamp glow. */
function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    const grd = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    grd.addColorStop(0, 'rgba(255,92,48,1)');
    grd.addColorStop(0.35, 'rgba(255,60,28,0.55)');
    grd.addColorStop(1, 'rgba(255,40,20,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const dryFeature: Feature = (ctx) => {
  const { t, store, config, room, bike, picker, gsap, audio, scene } = ctx;
  const sw = room.find('wash_switch');
  const lamp = room.find('dry_lamp');
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  const focusEl = rootEl?.querySelector<HTMLElement>('.cth-focus') ?? null;
  if (!sw || !lamp || !rootEl || !canvas || !focusEl) return;
  const root: HTMLElement = rootEl;
  const seconds = config.dry.activeSeconds;
  const reduced = () => ctx.reducedMotion();
  const disposer = ctx.disposer;

  /* ---------- the switch ---------- */
  const toggle = room.find('wash_switch_toggle');
  const toggleBase = toggle ? toggle.rotation.z : 0;
  const swPos = sw.getWorldPosition(new THREE.Vector3());
  const pickMat = disposer.track(
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  const pickMesh = new THREE.Mesh(
    disposer.track(new THREE.BoxGeometry(0.16, 0.3, 0.3)),
    pickMat,
  );
  pickMesh.name = 'dry_switch_pick';
  pickMesh.position.copy(swPos);
  scene.add(pickMesh);
  disposer.add(() => pickMesh.removeFromParent());

  // A small status light above the switch: dark, then red while the lamp is powered.
  const ledMat = disposer.track(
    new THREE.MeshBasicMaterial({ color: 0x3a1a16, toneMapped: false }),
  );
  const led = new THREE.Mesh(
    disposer.track(new THREE.SphereGeometry(0.013, 10, 8)),
    ledMat,
  );
  led.name = 'dry_switch_led';
  led.position.copy(swPos).add(new THREE.Vector3(-0.025, 0.14, 0));
  led.raycast = () => {};
  scene.add(led);
  disposer.add(() => led.removeFromParent());

  const toggleMesh =
    toggle && (toggle as THREE.Mesh).isMesh ? (toggle as THREE.Mesh) : null;
  const hull = toggleMesh ? ctx.kit.addHighlight(toggleMesh) : null;
  let aimed = false;
  let beacon = false;
  const paintHull = () => {
    if (hull) hull.visible = aimed || beacon;
  };

  /* ---------- the lamp ---------- */
  const lampEl = room.find('dry_lamp_element');
  const lampMesh =
    lampEl && (lampEl as THREE.Mesh).isMesh ? (lampEl as THREE.Mesh) : null;
  const savedLampMat = lampMesh?.material;
  const lampMat = disposer.track(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(PAL.lampOff),
      toneMapped: false,
    }),
  );
  if (lampMesh) lampMesh.material = lampMat;
  disposer.add(() => {
    if (lampMesh && savedLampMat) lampMesh.material = savedLampMat;
  });

  const lampPos = lamp.getWorldPosition(new THREE.Vector3());
  // One cheap red light. It exists from the start (intensity 0) so switching it on never recompiles a shader.
  const light = new THREE.PointLight(0xff3a1c, 0, 6, 1.4);
  light.name = 'dry_lamp_light';
  light.castShadow = false;
  light.position.copy(lampPos).add(new THREE.Vector3(-0.2, -0.3, 0));
  scene.add(light);
  disposer.add(() => light.removeFromParent());

  const glowTex = disposer.track(glowTexture());
  const additive = (opacity: number) =>
    disposer.track(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        color: 0xffffff,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
  const poolMat = additive(0);
  const pool = new THREE.Mesh(
    disposer.track(new THREE.PlaneGeometry(1, 1)),
    poolMat,
  );
  pool.name = 'dry_lamp_pool';
  pool.rotation.x = -Math.PI / 2;
  pool.scale.set(3.8, 2.8, 1);
  pool.position.set(0.7, 0.02, -0.15);
  pool.renderOrder = 3;
  pool.raycast = () => {};
  pool.visible = false;
  scene.add(pool);
  disposer.add(() => pool.removeFromParent());

  const haloMat = additive(0);
  const halo = new THREE.Mesh(
    disposer.track(new THREE.PlaneGeometry(1, 1)),
    haloMat,
  );
  halo.name = 'dry_lamp_halo';
  halo.scale.set(1.1, 1.1, 1);
  halo.position.copy(lampPos).add(new THREE.Vector3(-0.1, -0.12, 0));
  halo.renderOrder = 4;
  halo.raycast = () => {};
  halo.visible = false;
  scene.add(halo);
  disposer.add(() => halo.removeFromParent());

  /* ---------- clock and lamp state ---------- */
  const clock = createDryClock();
  let level = 0;
  let switchedOff = false;
  let hum: HumVoice | null = null;
  let humTry = 0;
  let prevComplete = false;
  let prevActivated = false;
  let toggleOn = false;
  let flagLamp = -1;

  const dryOf = () => store.getState().dry;
  const target = () => LAMP_LEVEL[lampMode(dryOf(), switchedOff)];

  const paintLamp = (time: number) => {
    const f = level > 0.001 ? flicker(time) : 1;
    const k = level * f;
    const c = lampMat.color;
    c.setRGB(
      OFF_RGB[0] + (HOT_RGB[0] - OFF_RGB[0]) * k,
      OFF_RGB[1] + (HOT_RGB[1] - OFF_RGB[1]) * k,
      OFF_RGB[2] + (HOT_RGB[2] - OFF_RGB[2]) * k,
    );
    light.intensity = 22 * k;
    poolMat.opacity = 0.8 * k;
    haloMat.opacity = 0.7 * k;
    pool.visible = k > 0.01;
    halo.visible = k > 0.01;
    ledMat.color.setRGB(
      0.23 + 0.77 * Math.min(1, level),
      0.1 + 0.1 * Math.min(1, level),
      0.09 + 0.01 * Math.min(1, level),
    );
    const key = Math.round(level * 20);
    if (key !== flagLamp) {
      flagLamp = key;
      root.dataset.dryLamp = (key / 20).toFixed(2);
    }
  };

  const tryHum = (time: number) => {
    if (level > 0.04) {
      if (!hum && time - humTry > 0.6) {
        humTry = time;
        hum = audio.startHum();
      }
      hum?.setLevel(Math.min(1, level));
    } else if (hum) {
      hum.stop();
      hum = null;
    }
  };

  const setToggle = (on: boolean, animate: boolean) => {
    if (!toggle || toggleOn === on) {
      toggleOn = on;
      return;
    }
    toggleOn = on;
    const z = toggleBase + (on ? -0.7 : 0);
    gsap.killTweensOf(toggle.rotation);
    if (!animate || reduced()) toggle.rotation.z = z;
    else {
      gsap.to(toggle.rotation, {
        z: toggleBase + (on ? -0.9 : 0.2),
        duration: 0.05,
        ease: 'power2.out',
        onComplete: () =>
          void gsap.to(toggle.rotation, {
            z,
            duration: 0.16,
            ease: 'elastic.out(1, 0.5)',
          }),
      });
    }
  };
  disposer.add(() => {
    if (toggle) {
      gsap.killTweensOf(toggle.rotation);
      toggle.rotation.z = toggleBase;
    }
  });

  /* ---------- HUD: timer, finish, cloth ---------- */
  const hudEl = el('section', 'de-dry', {
    'data-dry': 'hud',
    'aria-label': t('dry.hudTitle'),
  });
  hudEl.hidden = true;
  const hudRow = el('div', 'de-dry-row');
  const hudTitle = el('span', 'de-dry-title');
  hudTitle.textContent = t('dry.hudTitle');
  const hudTime = el('span', 'de-dry-time', { 'data-dry': 'time' });
  hudRow.append(hudTitle, hudTime);
  const hudBar = el('div', 'de-dry-bar', {
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'data-dry': 'bar',
  });
  const hudFill = el('i', 'de-dry-fill');
  hudBar.append(hudFill);
  const hudActions = el('div', 'de-dry-actions');
  const clothBtn = el('button', 'cth-btn', {
    type: 'button',
    'data-dry': 'cloth',
  });
  clothBtn.textContent = t('dry.cloth');
  const finishBtn = el('button', 'cth-btn cth-btn--primary', {
    type: 'button',
    'data-dry': 'finish',
  });
  finishBtn.textContent = t('dry.finish');
  hudActions.append(clothBtn, finishBtn);
  hudEl.append(hudRow, hudBar, hudActions);
  const hudAnchor = root.querySelector('.cth-hud');
  if (hudAnchor) root.insertBefore(hudEl, hudAnchor);
  else root.append(hudEl);
  disposer.add(() => hudEl.remove());

  let hudKey = '';
  let hudDoneAt: number | null = null;
  const paintHud = (s: RunState, time: number) => {
    const d = s.dry;
    const p = dryProgress(d, seconds);
    const pct = Math.round(p * 100);
    const left = secondsLeft(d, seconds);
    const wiped = wiper.count() >= PADS.length;
    const showClock = d.activated && !d.complete;
    // The finished state stays up for a few seconds of play, then the HUD leaves.
    if (d.activated && d.complete && hudDoneAt === null) hudDoneAt = time;
    const showDone =
      d.activated && d.complete && hudDoneAt !== null && time - hudDoneAt < 5;
    if (!d.activated || (d.complete && !showDone)) {
      hudEl.hidden = true;
    } else hudEl.hidden = false;
    const key = `${pct}|${left}|${d.complete ? 1 : 0}|${wiped ? 1 : 0}|${hudEl.hidden ? 1 : 0}|${canCloth() ? 1 : 0}`;
    if (key === hudKey) return;
    hudKey = key;
    hudTime.textContent = d.complete
      ? t('dry.hudDone')
      : t('dry.hudLeft', { s: left });
    hudFill.style.transform = `scaleX(${pct / 100})`;
    hudBar.setAttribute('aria-valuenow', String(pct));
    hudBar.setAttribute('aria-label', t('dry.hudLabel', { pct }));
    finishBtn.hidden = !showClock;
    clothBtn.hidden = !showClock || wiped || !canCloth();
    hudEl.dataset.state = d.complete ? 'done' : 'drying';
  };

  /* ---------- cloth wipe (optional, speeds the clock up) ---------- */
  const padNodes = PADS.map((p) => ({ def: p, node: bike.find(p.node) }));
  const canCloth = () => padNodes.every((p) => p.node !== null);
  const wiper = (() => {
    const done = new Set<string>();
    return {
      has: (id: string) => done.has(id),
      add: (id: string) => done.add(id),
      count: () => done.size,
      reset: () => done.clear(),
    };
  })();

  const session = createSession(gsap, reduced);
  const cam = createView(ctx, canvas, focusEl, 1);
  interface PadRt {
    def: PadDef;
    world: THREE.Vector3;
    el: HTMLElement;
    inside: number;
    done: boolean;
  }
  let pads: PadRt[] = [];
  let fx: HTMLElement | null = null;
  let clothEl: HTMLElement | null = null;
  let live = false;
  let pointer = -1;
  let last = { x: 0, y: 0 };
  let toastAt = -99;
  let now = 0;
  const padRadius = () =>
    Math.max(48, 0.085 * Math.min(cam.rect().width, cam.rect().height));

  const padName = (p: PadRt) => t(p.def.nameKey);
  const clothSteps = () =>
    pads
      .filter((p) => !p.done)
      .map((p, i) => ({
        id: `wipe_${p.def.id}`,
        label: t('dry.wipeZone', { name: padName(p) }),
        primary: i === 0,
        soft: session.busy > 0,
        onSelect: () => autoWipe(p),
      }));
  const refreshCloth = () => {
    if (!live) return;
    ctx.panel.update({ steps: clothSteps() });
  };

  const wipeDone = (p: PadRt) => {
    if (p.done) return;
    p.done = true;
    wiper.add(p.def.id);
    p.el.classList.add('is-done');
    p.el.style.setProperty('--de-p', '1');
    clock.credit(CLOTH_BONUS);
    audio.playFx('slide', { gain: 0.9 });
    audio.play('confirm');
    const msg = t('dry.wiped', { name: padName(p) });
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    popAt(p.world, t('dry.pop'));
    paintHudNow();
    if (pads.every((x) => x.done)) {
      ctx.ui.announce(t('dry.clothAll'));
      const line = session.tl();
      line.call(
        () => {
          if (live) ctx.focus.leave();
        },
        [],
        reduced() ? 0 : 0.9,
      );
      session.run(line);
    } else refreshCloth();
  };

  const popAt = (w: THREE.Vector3, text: string) => {
    if (!fx) return;
    cam.beginFrame();
    const p = cam.toClient(w);
    const r = fx.getBoundingClientRect();
    cam.endFrame();
    const pop = el('span', 'oil-pop', { 'data-dry': 'pop' });
    pop.textContent = text;
    pop.style.left = `${Math.min(Math.max(p.x - r.left, 40), Math.max(40, r.width - 170))}px`;
    pop.style.top = `${Math.min(Math.max(p.y - r.top - 60, 60), Math.max(60, r.height - 190))}px`;
    fx.append(pop);
    if (reduced()) {
      gsap.delayedCall(0.7, () => pop.remove());
      return;
    }
    gsap.fromTo(
      pop,
      { scale: 0.4, opacity: 0, y: 8 },
      {
        scale: 1.1,
        opacity: 1,
        y: 0,
        duration: 0.16,
        ease: 'back.out(2.4)',
        onComplete: () =>
          void gsap.to(pop, {
            opacity: 0,
            y: -14,
            duration: 0.26,
            delay: 0.55,
            onComplete: () => pop.remove(),
            onInterrupt: () => pop.remove(),
          }),
        onInterrupt: () => pop.remove(),
      },
    );
  };

  const moveCloth = (x: number, y: number) => {
    if (!clothEl || !fx) return;
    const r = fx.getBoundingClientRect();
    clothEl.style.transform = `translate(${(x - r.left).toFixed(1)}px, ${(y - r.top).toFixed(1)}px) rotate(-12deg)`;
  };

  /** Play a wipe by itself (button, assisted tap): the cloth sweeps over the pad and the pad is done. */
  const autoWipe = (p: PadRt) => {
    if (!live || session.busy > 0 || p.done || !clothEl) return;
    session.hold();
    clothEl.classList.add('is-on');
    cam.beginFrame();
    const c = cam.toClient(p.world);
    cam.endFrame();
    const w = padRadius();
    const k = { t: 0 };
    const line = session.tl();
    line.to(k, {
      t: 1,
      duration: 0.7,
      ease: 'sine.inOut',
      onUpdate: () => {
        const sweep = Math.sin(k.t * Math.PI * 3) * w * 0.75;
        moveCloth(c.x + sweep, c.y + (k.t - 0.5) * w * 0.5);
        if (Math.floor(k.t * 9) !== Math.floor((k.t - 0.05) * 9))
          audio.playFx('slide', { gain: 0.25 });
      },
    });
    line.eventCallback('onComplete', () => {
      session.release();
      clothEl?.classList.remove('is-on');
      wipeDone(p);
    });
    session.run(line);
  };

  const nudge = (msg: string) => {
    if (now - toastAt > 3) {
      toastAt = now;
      ctx.ui.toast(msg);
    }
  };

  const sink: GestureSink = {
    down(x, y, id) {
      if (!live || session.busy > 0 || pointer >= 0) return;
      const r = padRadius();
      const hit = pads.find((p) => {
        if (p.done) return false;
        cam.beginFrame();
        const c = cam.toClient(p.world);
        cam.endFrame();
        return Math.hypot(x - c.x, y - c.y) <= r * 1.4;
      });
      if (ctx.settings().assisted) {
        if (hit) autoWipe(hit);
        else nudge(t('dry.nudgeAssist'));
        return;
      }
      pointer = id;
      last = { x, y };
      clothEl?.classList.add('is-on');
      moveCloth(x, y);
      if (!hit) nudge(t('dry.nudgeWipe'));
    },
    move(x, y, _dx, _dy, id) {
      void _dx;
      void _dy;
      if (!live || id !== pointer) return;
      moveCloth(x, y);
      const seg = Math.hypot(x - last.x, y - last.y);
      last = { x, y };
      const r = padRadius();
      cam.beginFrame();
      for (const p of pads) {
        if (p.done) continue;
        const c = cam.toClient(p.world);
        if (Math.hypot(x - c.x, y - c.y) <= r * 1.15) {
          p.inside += seg;
          const v = wipeProgress(p.inside, r);
          p.el.style.setProperty('--de-p', v.toFixed(2));
          if (seg > 3 && Math.random() < 0.18)
            audio.playFx('slide', { gain: 0.18 });
          if (v >= 1) {
            cam.endFrame();
            pointer = -1;
            clothEl?.classList.remove('is-on');
            wipeDone(p);
            return;
          }
        }
      }
      cam.endFrame();
    },
    up(_x, _y, id) {
      void _x;
      void _y;
      if (id !== pointer) return;
      pointer = -1;
      clothEl?.classList.remove('is-on');
    },
    cancel() {
      pointer = -1;
      clothEl?.classList.remove('is-on');
    },
  };

  const startCloth = () => {
    const d = dryOf();
    if (!d.activated || d.complete || ctx.focus.current() !== null) return;
    if (!canCloth() || wiper.count() >= PADS.length) return;
    // A view from the side of the front end: the headlight and the dial sit apart on screen.
    const mid = new THREE.Vector3();
    for (const p of padNodes)
      mid.add((p.node as THREE.Object3D).getWorldPosition(new THREE.Vector3()));
    mid.multiplyScalar(1 / padNodes.length);
    const c = cam.anchor(
      'cam_dry_cloth',
      mid,
      new THREE.Vector3(1.0, 0.28, -0.12),
      mid,
    );
    ctx.focus.begin({
      id: CLOTH_ID,
      cam: c,
      panel: {
        title: t('dry.clothTitle'),
        instruction: t('dry.clothInstruction'),
        steps: [],
        help: t('dry.clothHelp'),
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink,
      onLeave: endCloth,
    });
    if (ctx.focus.current() !== CLOTH_ID) return;
    session.start();
    live = true;
    pointer = -1;
    cam.clear();
    fx = el('div', 'oil-fx de-fx', { 'aria-hidden': 'true', 'data-dry': 'fx' });
    const hud = root.querySelector('.cth-hud');
    if (hud) root.insertBefore(fx, hud);
    else root.append(fx);
    clothEl = el('div', 'de-cloth', { 'data-dry': 'cloth-sprite' });
    clothEl.innerHTML =
      '<svg viewBox="0 0 120 80" aria-hidden="true"><path d="M8 20 Q4 8 22 10 L96 6 Q116 6 112 24 L116 56 Q118 74 98 72 L24 76 Q6 76 10 58 Z" fill="#e8e1cf" stroke="#131211" stroke-width="4"/><path d="M24 24 H92 M24 40 H98 M26 56 H88" stroke="#b9ad92" stroke-width="3" stroke-linecap="round"/></svg>';
    fx.append(clothEl);
    pads = padNodes.map(({ def, node }) => {
      const pe = el('div', 'de-pad', {
        'data-dry': 'pad',
        'data-zone': def.id,
      });
      pe.innerHTML = `<span class="de-pad-ring"></span><span class="de-pad-check">&#10003;</span>`;
      const done = wiper.has(def.id);
      pe.classList.toggle('is-done', done);
      pe.style.setProperty('--de-p', done ? '1' : '0');
      fx?.append(pe);
      return {
        def,
        world: (node as THREE.Object3D).getWorldPosition(new THREE.Vector3()),
        el: pe,
        inside: 0,
        done,
      };
    });
    ctx.panel.update({ steps: clothSteps() });
    root.dataset.dryCloth = 'on';
  };

  const endCloth = () => {
    if (!live) return;
    live = false;
    pointer = -1;
    session.end();
    fx?.remove();
    fx = null;
    clothEl = null;
    pads = [];
    cam.clear();
    delete root.dataset.dryCloth;
  };
  disposer.add(() => {
    if (live) {
      live = false;
      session.end();
      cam.clear();
    }
    fx?.remove();
    hum?.stop();
    hum = null;
    delete root.dataset.dryLamp;
    delete root.dataset.dryElapsed;
    delete root.dataset.dryActive;
    delete root.dataset.dryComplete;
    delete root.dataset.dryCloth;
    delete root.dataset.drySwitchAt;
  });

  /* ---------- actions ---------- */
  const paintHudNow = () => {
    hudKey = '';
    paintHud(store.getState(), now);
  };

  const press = () => {
    const s = store.getState();
    const d = s.dry;
    if (!d.activated) {
      const r = ctx.dispatch({ type: 'ACTIVATE_DRY' });
      if (!r.ok) return;
      // Clack, lamp and hum are started by onState, which also runs after a reload.
      return;
    }
    if (!d.complete) {
      const msg = t('dry.wait');
      ctx.ui.toast(msg);
      ctx.ui.announce(msg);
      audio.play('tick');
      return;
    }
    switchedOff = !switchedOff;
    audio.playFx('clack');
    setToggle(!switchedOff, true);
    const msg = t(switchedOff ? 'dry.lampOffNow' : 'dry.lampOnNow');
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    popAtSwitch(t('dry.clack'));
  };

  const popAtSwitch = (text: string) => {
    // The switch is on a wall the player is looking at (explore mode): a DOM pop near the middle of the view.
    const r = root.getBoundingClientRect();
    const host = root.querySelector('.cth-hud') ?? root;
    const pop = el('span', 'oil-pop de-pop', { 'data-dry': 'pop' });
    pop.textContent = text;
    pop.style.left = `${r.width * 0.5 - 60}px`;
    pop.style.top = `${r.height * 0.34}px`;
    pop.style.position = 'absolute';
    pop.style.pointerEvents = 'none';
    root.insertBefore(pop, host);
    if (reduced()) {
      gsap.delayedCall(0.7, () => pop.remove());
      return;
    }
    gsap.fromTo(
      pop,
      { scale: 0.4, opacity: 0, y: 10, rotation: -12 },
      {
        scale: 1.1,
        opacity: 1,
        y: 0,
        rotation: -5,
        duration: 0.16,
        ease: 'back.out(2.4)',
        onComplete: () =>
          void gsap.to(pop, {
            opacity: 0,
            y: -16,
            duration: 0.28,
            delay: 0.6,
            onComplete: () => pop.remove(),
            onInterrupt: () => pop.remove(),
          }),
        onInterrupt: () => pop.remove(),
      },
    );
  };
  disposer.add(() => {
    for (const p of root.querySelectorAll('.de-pop')) p.remove();
  });

  // One signal for the HUD buttons: aborted on dispose, so nothing outlives the game (Q25).
  const hudAc = new AbortController();
  disposer.add(() => hudAc.abort());
  finishBtn.addEventListener(
    'click',
    () => {
      const d = dryOf();
      if (!d.activated || d.complete) return;
      audio.play('confirm');
      ctx.dispatch({ type: 'FINISH_DRY' });
    },
    { signal: hudAc.signal },
  );
  clothBtn.addEventListener('click', startCloth, { signal: hudAc.signal });

  /* ---------- picker ---------- */
  const availableNow = (s: RunState) =>
    s.completed.includes('wash') || s.dry.activated;
  picker.add({
    id: 'dry_switch',
    meshes: toggleMesh ? [pickMesh, toggleMesh] : [pickMesh],
    center: swPos.clone(),
    enabled: () => availableNow(store.getState()),
    label() {
      const d = dryOf();
      if (!d.activated) return t('dry.switchOn');
      if (!d.complete) return t('dry.poi');
      return t(switchedOff ? 'dry.switchOnAgain' : 'dry.switchOff');
    },
    setHighlight(on) {
      aimed = on;
      paintHull();
    },
    onInteract: press,
  });
  disposer.add(() => picker.remove('dry_switch'));

  /* ---------- state ---------- */
  const flags = (s: RunState) => {
    root.dataset.dryElapsed = s.dry.elapsed.toFixed(2);
    root.dataset.dryActive = s.dry.activated ? '1' : '0';
    root.dataset.dryComplete = s.dry.complete ? '1' : '0';
  };

  let first = true;
  ctx.onState((s, e) => {
    const d = s.dry;
    flags(s);
    beacon = s.completed.includes('wash') && !d.activated;
    paintHud(s, now);
    if (e?.type === 'RESET' || (!d.activated && prevActivated)) {
      clock.reset();
      wiper.reset();
      switchedOff = false;
      hudDoneAt = null;
      level = 0;
      if (live) ctx.focus.leave();
      setToggle(false, false);
      prevActivated = false;
      prevComplete = false;
      beacon = false;
    }
    if (first) {
      // Reload (or the first call): the lamp and the switch are simply in their saved state, no ramp.
      first = false;
      switchedOff = false;
      level = LAMP_LEVEL[lampMode(d, false)];
      setToggle(d.activated, false);
      prevActivated = d.activated;
      prevComplete = d.complete;
      // A run that was already dry when it loaded shows no "Dry" banner.
      hudDoneAt = d.complete ? Number.NEGATIVE_INFINITY : null;
      paintLamp(now);
      paintHull();
      return;
    }
    if (d.activated && !prevActivated) {
      prevActivated = true;
      switchedOff = false;
      audio.playFx('clack');
      setToggle(true, true);
      popAtSwitch(t('dry.clack'));
      const msg = t('dry.started');
      ctx.ui.announce(msg);
      ctx.ui.caption(msg, 6000);
    }
    if (d.complete && !prevComplete) {
      prevComplete = true;
      clock.reset();
      const msg = t('dry.done');
      ctx.ui.toast(msg);
      ctx.ui.announce(msg);
      audio.play('confirm');
    }
    paintHull();
  });

  /* ---------- frame ---------- */
  // Where the switch is on screen, as fractions of the view (a plain data attribute the tests aim at).
  let markAt = -1;
  let markKey = '';
  const markTmp = new THREE.Vector3();
  const markSwitch = () => {
    if (live) return;
    markTmp.copy(swPos).project(ctx.camera);
    const key =
      markTmp.z > 1
        ? ''
        : `${(markTmp.x * 0.5 + 0.5).toFixed(3)},${(-markTmp.y * 0.5 + 0.5).toFixed(3)}`;
    if (key === markKey) return;
    markKey = key;
    if (key) root.dataset.drySwitchAt = key;
    else delete root.dataset.drySwitchAt;
  };

  const off = ctx.onFrame((dt, time) => {
    now = time;
    const d = dryOf();
    // The loop only runs while the game is playing, unpaused and visible: frame time IS active time.
    if (d.activated && !d.complete) {
      clock.feed(dt);
      for (let n = 0; n < 12; n++) {
        const chunk = clock.take();
        if (chunk === null) break;
        const r = store.dispatch({ type: 'TICK_ACTIVE', dt: chunk });
        if (!r.ok || r.state.dry.complete) break;
      }
    }
    const goal = target();
    level = reduced()
      ? goal
      : rampLevel(level, goal, dt, level < goal ? LAMP_UP : LAMP_DOWN);
    paintLamp(time);
    tryHum(time);
    if (time - markAt > 0.25) {
      markAt = time;
      markSwitch();
    }
    paintHud(store.getState(), time);
    if (live) {
      cam.beginFrame([fx as HTMLElement]);
      cam.applyOffset();
      session.prune();
      const fr = cam.rectOf(fx as HTMLElement);
      const r = padRadius();
      for (const p of pads) {
        const c = cam.toClient(p.world);
        p.el.style.width = p.el.style.height = `${(r * 2).toFixed(0)}px`;
        p.el.style.transform = `translate(${(c.x - fr.left - r).toFixed(1)}px, ${(c.y - fr.top - r).toFixed(1)}px)`;
        p.el.hidden = c.behind;
      }
      cam.endFrame();
    }
  });
  disposer.add(off);
};
