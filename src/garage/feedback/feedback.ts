/*
 * The feedback layer (docs/garage/FEEDBACK-PLAN.md): cursor states, the hover label of the task
 * target, press rings, the turn ring at the pointer, the lift shadow and slot glow of a drag,
 * refusals (dull sound, head shake, buzz), step and task chimes with a glint and the next cue,
 * the idle pulse, haptics, and small world puffs (dust, drips) on the high tier.
 *
 * Cost rules: one DOM layer, pooled elements, positions through the CSS `translate` property and
 * animations through WAAPI on `scale` / `opacity` / `translate` (nothing fights the markers' own
 * inline transforms), DOM reads only at the start of a game frame (the layout is clean there),
 * no render pass and no per frame allocation beyond one rectangle read while a target matters.
 * Reduced motion: every movement becomes a short fade. Sound off: haptics (touch) and the
 * visual signal still carry every message; nothing is said only by sound or only by colour.
 */
import * as THREE from 'three';
import type { GarageAudio, Sfx } from '../audio/audio.ts';
import type { Settings } from '../state/types.ts';
import {
  HAPTICS,
  TICK_HAPTIC_GAP_S,
  cursorFor,
  slotState,
  tooltipAt,
} from './feedback-math.ts';
import type {
  CursorState,
  HapticKind,
  SlotState,
  TargetKind,
} from './feedback-math.ts';
import type { Feedback, WorldPoint } from './hub.ts';

export interface FeedbackOptions {
  /** The game root (`.cth`). */
  root: HTMLElement;
  /** The HUD layer: the feedback layer goes in first, under every HUD control. */
  hud: HTMLElement;
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  audio: GarageAudio;
  settings(): Settings;
  reducedMotion(): boolean;
  tier(): 'low' | 'high';
  isTouch(): boolean;
  mode(): 'menu' | 'explore' | 'focus';
  /** The mouse over the canvas in client pixels, or null (touch, keyboard, pointer lock). */
  hover(): { x: number; y: number } | null;
  /** In the garage: the mouse is on a usable object. */
  overUsable(): boolean;
  /** The label of the focus panel's main action (default hover label of the task target). */
  primaryLabel(): string | null;
  /** The focus panel's main action is busy (an animation plays). */
  busy(): boolean;
  signal: AbortSignal;
}

/** Hover time before the label shows, seconds. */
const TIP_DELAY_S = 0.35;
/** A press counts as "what was just pressed" for this long, seconds. */
const PRESS_MEMORY_S = 1.6;
/** Delay of the next cue after a step, seconds (the camera may move first). */
const NEXT_CUE_S = 0.5;

const RING_R = 15;
const RING_LEN = 2 * Math.PI * RING_R;

/* Static keyframes, made once. */
const K_PRESS: Keyframe[] = [
  { scale: '0.55', opacity: 0.85 },
  { scale: '1.15', opacity: 0 },
];
const K_CUE: Keyframe[] = [
  { scale: '0.7', opacity: 0 },
  { scale: '1', opacity: 0.95, offset: 0.25 },
  { scale: '2.1', opacity: 0 },
];
const K_GLINT: Keyframe[] = [
  { scale: '0.2', rotate: '0deg', opacity: 0 },
  { scale: '1.1', rotate: '30deg', opacity: 1, offset: 0.35 },
  { scale: '0', rotate: '60deg', opacity: 0 },
];
const K_FADE: Keyframe[] = [{ opacity: 0 }, { opacity: 0.9, offset: 0.3 }, { opacity: 0 }];
const K_SHAKE: Keyframe[] = [
  { translate: '0 0' },
  { translate: '-6px 0' },
  { translate: '5px 0' },
  { translate: '-3px 0' },
  { translate: '2px 0' },
  { translate: '0 0' },
];
const K_DIP: Keyframe[] = [{ opacity: 1 }, { opacity: 0.45 }, { opacity: 1 }];
const K_SETTLE: Keyframe[] = [{ scale: '1' }, { scale: '1.08' }, { scale: '1' }];

export function createFeedback(o: FeedbackOptions): Feedback & { dispose(): void } {
  const { root, canvas, audio } = o;
  const doc = root.ownerDocument;
  const make = (cls: string, tag = 'div'): HTMLElement => {
    const e = doc.createElement(tag);
    e.className = cls;
    return e;
  };
  const layer = make('fb-layer');
  layer.setAttribute('aria-hidden', 'true');
  layer.setAttribute('data-hud', 'feedback');
  o.hud.prepend(layer);

  const pool = (cls: string, n: number) => {
    const list: HTMLElement[] = [];
    for (let i = 0; i < n; i++) {
      const e = make(cls);
      e.hidden = true;
      layer.append(e);
      list.push(e);
    }
    let next = 0;
    return () => {
      const e = list[next] as HTMLElement;
      next = (next + 1) % list.length;
      if (typeof e.getAnimations === 'function') for (const a of e.getAnimations()) a.cancel();
      e.hidden = false;
      return e;
    };
  };
  const ringEl = pool('fb-ring', 6);
  const glintEl = pool('fb-glint', 4);
  const dotEl = pool('fb-dot', 18);

  const tip = make('fb-tip', 'p');
  tip.hidden = true;
  const turnRingEl = make('fb-turn');
  turnRingEl.innerHTML = `<svg viewBox="-20 -20 40 40"><circle class="fb-turn-track" r="${RING_R}"/><circle class="fb-turn-arc" r="${RING_R}" transform="rotate(-90)" stroke-dasharray="${RING_LEN.toFixed(2)}" stroke-dashoffset="${RING_LEN.toFixed(2)}"/></svg>`;
  turnRingEl.hidden = true;
  const turnArc = turnRingEl.querySelector<SVGCircleElement>('.fb-turn-arc');
  const shadow = make('fb-shadow');
  shadow.hidden = true;
  layer.append(tip, turnRingEl, shadow);

  /* ---------- clocks and geometry ---------- */
  let clock = 0;
  let rx = 0;
  let ry = 0;
  let rw = 1;
  let rh = 1;
  const readRoot = () => {
    const r = root.getBoundingClientRect();
    rx = r.left;
    ry = r.top;
    rw = Math.max(1, r.width);
    rh = Math.max(1, r.height);
  };
  readRoot();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(readRoot);
    ro.observe(root);
    o.signal.addEventListener('abort', () => ro.disconnect(), { once: true });
  }
  const place = (e: HTMLElement, x: number, y: number) => {
    e.style.translate = `${Math.round(x - rx)}px ${Math.round(y - ry)}px`;
  };
  const reduced = () => o.reducedMotion();
  const play = (s: Sfx) => audio.play(s);
  const anim = (
    e: Element,
    k: Keyframe[],
    ms: number,
    delay = 0,
    easing = 'ease-out',
    fill: FillMode = 'both',
  ) => {
    if (typeof (e as HTMLElement).animate !== 'function') return null;
    return (e as HTMLElement).animate(k, { duration: ms, delay, easing, fill });
  };
  const hideAfter = (e: HTMLElement, a: Animation | null) => {
    if (!a) {
      e.hidden = true;
      return;
    }
    a.onfinish = () => {
      e.hidden = true;
    };
  };

  /* ---------- haptics ---------- */
  let lastTickBuzz = -1;
  const buzz = (kind: HapticKind) => {
    if (!o.isTouch() || !o.settings().haptics) return;
    const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
    if (typeof nav.vibrate !== 'function') return;
    if (kind === 'tick') {
      if (clock - lastTickBuzz < TICK_HAPTIC_GAP_S) return;
      lastTickBuzz = clock;
    }
    const p = HAPTICS[kind];
    try {
      nav.vibrate(typeof p === 'number' ? p : [...p]);
    } catch {
      /* not allowed before a gesture: silent */
    }
  };

  /* ---------- the task target ---------- */
  let targetEl: HTMLElement | null = null;
  let targetKind: TargetKind = 'tap';
  let labelText: string | null = null;
  // Last known centre and size of the target in client pixels, and when it was read.
  let tx = 0;
  let ty = 0;
  let tr = 0;
  let tAt = -99;
  let tReadEvery = 0;
  const readTarget = (): boolean => {
    if (!targetEl || !targetEl.isConnected) return false;
    const r = targetEl.getBoundingClientRect();
    if (r.width <= 0) return false;
    tx = r.left + r.width / 2;
    ty = r.top + r.height / 2;
    tr = Math.max(26, r.width * 0.45);
    tAt = clock;
    return true;
  };
  const targetFresh = () => targetEl !== null && clock - tAt < 1.5;

  /* ---------- hover label ---------- */
  let tipText = '';
  let tipW = 0;
  let tipH = 0;
  let tipOn = false;
  let tipUntil = -1;
  const showTip = (text: string, x: number, y: number) => {
    if (text !== tipText) {
      tipText = text;
      tip.textContent = text;
      tip.hidden = false;
      // One layout read per new label (rare), to keep the label inside the view.
      tipW = tip.offsetWidth;
      tipH = tip.offsetHeight;
    }
    tip.hidden = false;
    const p = tooltipAt(x - rx, y - ry, tipW, tipH, rw, rh);
    tip.style.translate = `${p.x}px ${p.y}px`;
    if (!tipOn) {
      tipOn = true;
      tip.classList.add('is-on');
    }
  };
  const hideTip = () => {
    if (!tipOn) return;
    tipOn = false;
    tipUntil = -1;
    tip.classList.remove('is-on');
  };
  const currentLabel = () => labelText ?? o.primaryLabel();
  /** Touch has no hover: the label shows at the target for a moment instead. */
  const tipAtTarget = () => {
    if (!o.isTouch() || !targetFresh()) return;
    const text = currentLabel();
    if (!text) return;
    showTip(text, tx, ty + tr * 0.6);
    tipUntil = clock + 1.8;
  };

  /* ---------- pulses ---------- */
  const ripple = (x: number, y: number, big: boolean) => {
    const e = ringEl();
    e.classList.toggle('is-big', big);
    place(e, x, y);
    const a = reduced()
      ? anim(e, K_FADE, 420)
      : anim(e, big ? K_CUE : K_PRESS, big ? 720 : 280, 0, 'cubic-bezier(0.2, 0.8, 0.2, 1)');
    hideAfter(e, a);
  };
  const glintAt = (x: number, y: number, delay = 0) => {
    const e = glintEl();
    place(e, x, y);
    hideAfter(e, reduced() ? anim(e, K_FADE, 420, delay) : anim(e, K_GLINT, 560, delay));
  };

  /* ---------- presses ---------- */
  let pressX = 0;
  let pressY = 0;
  let pressAt = -99;
  let pressEl: Element | null = null;
  const remember = (x: number, y: number, el: Element | null) => {
    pressX = x;
    pressY = y;
    pressAt = clock;
    pressEl = el;
  };
  const shakeEl = (el: Element | null) => {
    if (!el || !el.isConnected) return;
    // fill 'none': a control's own styles are back the moment the shake ends.
    anim(el, reduced() ? K_DIP : K_SHAKE, reduced() ? 280 : 300, 0, 'ease-in-out', 'none');
  };

  // Every game button answers a press with the same soft click (keyboard too); a busy one refuses gently.
  root.addEventListener(
    'pointerdown',
    (e) => {
      const b = e.target instanceof Element ? e.target.closest('.cth-btn') : null;
      if (!b || b.matches(':disabled')) return;
      if (b.getAttribute('aria-disabled') === 'true') {
        f.wrong({ el: b });
        return;
      }
      remember(e.clientX, e.clientY, b);
      play('press');
      buzz('press');
    },
    { signal: o.signal, capture: true },
  );
  root.addEventListener(
    'click',
    (e) => {
      if (e.detail !== 0) return;
      const b = e.target instanceof Element ? e.target.closest('.cth-btn') : null;
      if (!b || b.matches(':disabled') || b.getAttribute('aria-disabled') === 'true') return;
      remember(0, 0, b);
      play('press');
    },
    { signal: o.signal, capture: true },
  );
  // A press on the task view: a small ring where it landed, within the same frame.
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (o.mode() !== 'focus') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      remember(e.clientX, e.clientY, targetEl);
      ripple(e.clientX, e.clientY, false);
    },
    { signal: o.signal, capture: true, passive: true },
  );

  /* ---------- turning ---------- */
  let turning = false;
  let ringShown = false;
  let ringX = 0;
  let ringY = 0;
  let ringKey = -1;
  const ringOff = () => {
    if (!ringShown) return;
    ringShown = false;
    turnRingEl.classList.remove('is-on');
  };

  /* ---------- dragging ---------- */
  let carrying = false;
  let slot: SlotState = 'far';
  let glowCls = '';
  const setGlow = (cls: string) => {
    if (cls === glowCls) return;
    if (glowCls) targetEl?.classList.remove(glowCls);
    glowCls = cls;
    if (cls) targetEl?.classList.add(cls);
  };

  /* ---------- cursor ---------- */
  let cursor: CursorState | '' = '';
  let hold = '';
  let hot = false;
  let hoverT = 0;
  let cueIn = -1;

  /* ---------- completion ---------- */
  let prevCompleted = -1;
  const pointOfWork = (): { x: number; y: number } | null => {
    if (targetFresh()) return { x: tx, y: ty };
    if (clock - pressAt < 2 && pressAt >= 0 && (pressX !== 0 || pressY !== 0))
      return { x: pressX, y: pressY };
    return null;
  };

  /* ---------- world points ---------- */
  const proj = new THREE.Vector3();
  const toClient = (at: WorldPoint): boolean => {
    proj.set(at.x, at.y, at.z).project(o.camera);
    if (proj.z > 1 || proj.z < -1) return false;
    proj.x = rx + (proj.x * 0.5 + 0.5) * rw;
    proj.y = ry + (-proj.y * 0.5 + 0.5) * rh;
    return true;
  };
  const particlesOk = () => o.tier() !== 'low' && !reduced();
  const burst = (
    x: number,
    y: number,
    n: number,
    cls: string,
    shape: (i: number) => { dx: number; dy: number; ms: number; delay: number; size: number },
    easing: string,
  ) => {
    for (let i = 0; i < n; i++) {
      const e = dotEl();
      e.className = `fb-dot ${cls}`;
      const s = shape(i);
      e.style.width = e.style.height = `${s.size.toFixed(1)}px`;
      const x0 = Math.round(x - rx);
      const y0 = Math.round(y - ry);
      const a = anim(
        e,
        [
          { translate: `${x0}px ${y0}px`, opacity: 0.85, scale: '0.6' },
          { translate: `${Math.round(x0 + s.dx)}px ${Math.round(y0 + s.dy)}px`, opacity: 0, scale: '1.2' },
        ],
        s.ms,
        s.delay,
        easing,
      );
      hideAfter(e, a);
    }
  };

  const f: Feedback & { dispose(): void } = {
    frame(dt) {
      clock += dt;
      const mode = o.mode();
      const touch = o.isTouch();
      // Targets matter while focused: read the marker once a frame when the pointer may be on it,
      // when a part is carried, or a cue waits; otherwise four times a second to keep it fresh.
      const hv = mode === 'focus' && !touch ? o.hover() : null;
      let have = false;
      if (targetEl && mode === 'focus') {
        tReadEvery -= dt;
        if (hv || carrying || cueIn >= 0 || tReadEvery <= 0) {
          have = readTarget();
          tReadEvery = 0.25;
        } else have = targetFresh();
      }
      // Hover on the target: outline and the verb label after a short delay.
      let over = false;
      if (have && hv && !turning && !carrying)
        over = Math.hypot(hv.x - tx, hv.y - ty) <= tr + 10;
      if (over !== hot) {
        hot = over;
        targetEl?.classList.toggle('fb-hot', over);
        if (!over) hoverT = 0;
      }
      if (over && hv) {
        hoverT += dt;
        const text = hoverT >= TIP_DELAY_S ? currentLabel() : null;
        if (text) showTip(text, hv.x, hv.y);
      } else if (tipOn && (tipUntil < 0 || clock >= tipUntil)) hideTip();
      // The next cue after a step, once the view had a moment to move.
      if (cueIn >= 0) {
        cueIn -= dt;
        if (cueIn < 0) f.cue('next');
      }
      // Cursor: one state per situation (feedback-math cursorFor).
      const holding = turning ? 'turn' : carrying ? 'part' : 'none';
      const refused = carrying ? slot === 'refused' : over && o.busy();
      const c = cursorFor({
        mode,
        touch,
        pressed: canvas.classList.contains('is-dragging'),
        over: mode === 'explore' ? (o.overUsable() ? 'use' : 'none') : over ? targetKind : 'none',
        holding,
        refused,
      });
      if (c !== cursor) {
        cursor = c;
        canvas.dataset.cursor = c;
      }
      const h = holding === 'none' || touch ? '' : c;
      if (h !== hold) {
        hold = h;
        if (h) root.dataset.fbHold = h;
        else delete root.dataset.fbHold;
      }
    },

    onState(completed, type) {
      const before = prevCompleted;
      prevCompleted = completed;
      if (before < 0 || !type) return;
      if (completed > before) {
        play('done');
        buzz('task');
        const p = pointOfWork();
        if (p) {
          glintAt(p.x, p.y);
          glintAt(p.x - 26, p.y + 12, 120);
          glintAt(p.x + 24, p.y - 16, 220);
        }
        cueIn = NEXT_CUE_S;
      } else if (type === 'COMMIT_STEP') {
        play('chime');
        buzz('done');
        const p = pointOfWork();
        if (p) glintAt(p.x, p.y);
        cueIn = NEXT_CUE_S;
      }
    },

    press(x, y, opts) {
      remember(x, y, opts?.el ?? null);
      ripple(x, y, false);
      if (opts?.sound) play('press');
      buzz('press');
    },

    wrong(opts) {
      play('deny');
      buzz('wrong');
      const recent = clock - pressAt < PRESS_MEMORY_S ? pressEl : null;
      shakeEl(opts?.el ?? recent ?? targetEl);
    },

    target(el, kind = 'tap') {
      if (el === null) {
        if (targetEl) {
          targetEl.classList.remove('fb-hot');
          if (glowCls) targetEl.classList.remove(glowCls);
        }
        glowCls = '';
        targetEl = null;
        hot = false;
        hideTip();
        return;
      }
      if (el !== targetEl) {
        targetEl?.classList.remove('fb-hot');
        if (glowCls) targetEl?.classList.remove(glowCls);
        glowCls = '';
        hot = false;
        tAt = -99;
        tReadEvery = 0;
      }
      targetEl = el;
      targetKind = kind;
    },

    untarget(el) {
      if (el === targetEl) f.target(null);
    },

    label(text) {
      labelText = text;
    },

    miss() {
      // Not there: show where (the task's own nudge and line say how).
      if (targetFresh()) ripple(tx, ty, true);
      tipAtTarget();
    },

    cue(kind) {
      if (kind === 'idle' && !o.settings().hints) return;
      if (!targetEl || !readTarget()) return;
      ripple(tx, ty, true);
      if (kind === 'next') tipAtTarget();
    },

    turnGrab() {
      turning = true;
      play('press');
      buzz('press');
    },
    turnRing(x, y, p) {
      if (!turning) return;
      ringX = x;
      ringY = y;
      place(turnRingEl, x, y);
      if (!ringShown) {
        ringShown = true;
        turnRingEl.hidden = false;
        turnRingEl.classList.add('is-on');
        ringKey = -1;
      }
      const key = Math.round(Math.min(1, Math.max(0, p)) * 200);
      if (key !== ringKey && turnArc) {
        ringKey = key;
        turnArc.setAttribute('stroke-dashoffset', (RING_LEN * (1 - key / 200)).toFixed(2));
      }
    },
    turnTick() {
      buzz('tick');
    },
    turnEnd() {
      turning = false;
      ringOff();
    },
    turnFree(dir) {
      const wasRing = ringShown;
      play(dir < 0 ? 'free' : 'seat');
      buzz(dir < 0 ? 'free' : 'snap');
      if (wasRing) ripple(ringX, ringY, false);
      else if (targetFresh()) ripple(tx, ty, false);
    },

    lift(x, y) {
      carrying = true;
      slot = 'far';
      shadow.hidden = false;
      shadow.classList.remove('is-near');
      place(shadow, x, y + 18);
      shadow.classList.add('is-on');
      play('lift');
      buzz('press');
    },
    carry(x, y, fits) {
      if (!carrying) return;
      place(shadow, x, y + 18);
      const s = targetFresh() ? slotState(x - tx, y - ty, tr, fits) : 'far';
      if (s === slot) return;
      if (s === 'over' && slot !== 'over') buzz('tick');
      slot = s;
      shadow.classList.toggle('is-near', s === 'near' || s === 'over');
      setGlow(s === 'over' ? 'fb-over' : s === 'near' ? 'fb-near' : '');
    },
    drop(placed) {
      if (!carrying) return;
      carrying = false;
      slot = 'far';
      setGlow('');
      shadow.classList.remove('is-on', 'is-near');
      if (!placed) return;
      play('snap');
      buzz('snap');
      if (targetFresh()) ripple(tx, ty, false);
    },
    home() {
      play('home');
      const el = clock - pressAt < 3 ? pressEl : null;
      if (el && el.isConnected && !reduced()) anim(el, K_SETTLE, 260, 0, 'ease-out', 'none');
    },

    dust(at) {
      if (!particlesOk() || !toClient(at)) return;
      const x = proj.x;
      const y = proj.y;
      burst(x, y, 9, 'fb-dot--dust', (i) => {
        const ang = (i / 9) * Math.PI * 2 + Math.random() * 0.5;
        const d = 18 + Math.random() * 20;
        return {
          dx: Math.cos(ang) * d,
          dy: Math.sin(ang) * d * 0.6 - 14,
          ms: 560 + Math.random() * 240,
          delay: Math.random() * 60,
          size: 6 + Math.random() * 6,
        };
      }, 'cubic-bezier(0.1, 0.7, 0.3, 1)');
    },
    drip(at) {
      if (!particlesOk() || !toClient(at)) return;
      const x = proj.x;
      const y = proj.y;
      burst(x, y, 3, 'fb-dot--drip', (i) => ({
        dx: (Math.random() - 0.5) * 6,
        dy: 46 + i * 10 + Math.random() * 14,
        ms: 520,
        delay: i * 150,
        size: 5 + Math.random() * 2,
      }), 'cubic-bezier(0.5, 0, 1, 1)');
    },
    glint(at) {
      if (!toClient(at)) return;
      glintAt(proj.x, proj.y);
    },

    dispose() {
      f.target(null);
      layer.remove();
      delete canvas.dataset.cursor;
      delete root.dataset.fbHold;
    },
  };
  return f;
}
