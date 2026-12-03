/*
 * DOM of the wash mode: the first person hand and the aim ring, the touch
 * Spray hold button, the comic pop, and the zone list inside the focus panel.
 * Plain elements with listeners hanging off one AbortSignal.
 */
import { ASPECT, ORIGIN, TIP, aimPose, handPoint } from './wash-hand-math.ts';
import type { AimTuning, HandPose } from './wash-hand-math.ts';
import { handWidthPx } from './task-kit/hand-math.ts';

const HAND_SRC = '/garage/ui/hand-spray.webp';

/**
 * Arm follow limits. The art's lance points up-left (about 17 degrees above the horizontal), so
 * rings on the right are reached by turning the lance up (clockwise) and sliding the arm left;
 * the solver keeps the cut sleeve out of view and the lance on the ring (see wash-hand-math.ts).
 */
const AIM_TUNING: AimTuning = {
  minRot: -45,
  maxRot: 100,
  minReach: 0.25,
  maxReach: 1.2,
};

export type RingState = 'idle' | 'spray' | 'blocked';

export interface WashLayer {
  el: HTMLElement;
  /** Move the aim ring to a point in client pixels. */
  setRing(x: number, y: number): void;
  setRingState(s: RingState): void;
  /** Apply a transform to the hand around the wrist (rot in degrees). */
  setHand(x: number, y: number, rot: number, scale: number): void;
  /** Pose (before sway and recoil) that points the lance at a client position. */
  aimPose(x: number, y: number): HandPose;
  /** Exact client pixel position of the lance tip under the current hand transform. */
  tip(): { x: number; y: number };
  /** Bounds of the part of the view the player can aim at (excludes the focus panel). */
  visibleRect(): { left: number; top: number; right: number; bottom: number };
  /** Re-read the layout (panel size, window size). */
  relayout(): void;
  setSprayEnabled(on: boolean): void;
  pop(text: string): HTMLElement;
  destroy(): void;
}

export interface LayerOptions {
  root: HTMLElement;
  /** The focus panel element, to size the space it takes. */
  panelEl: HTMLElement | null;
  signal: AbortSignal;
  sprayLabel: string;
  onSprayDown(pointerId: number): void;
  onSprayUp(pointerId: number): void;
}

export function createWashLayer(o: LayerOptions): WashLayer {
  const { root, signal } = o;
  const el = document.createElement('div');
  el.className = 'cth-wash';
  el.dataset.wash = 'layer';

  const hand = document.createElement('div');
  hand.className = 'cth-wash-hand';
  hand.dataset.wash = 'hand';
  hand.style.transformOrigin = `${ORIGIN.x * 100}% ${ORIGIN.y * 100}%`;
  const img = document.createElement('img');
  img.src = HAND_SRC;
  img.alt = '';
  img.draggable = false;
  hand.append(img);

  const ring = document.createElement('div');
  ring.className = 'cth-wash-ring';
  ring.dataset.wash = 'ring';
  ring.dataset.state = 'idle';

  const spray = document.createElement('button');
  spray.type = 'button';
  spray.className = 'cth-btn cth-btn--primary cth-wash-spray';
  spray.dataset.wash = 'spray';
  spray.textContent = o.sprayLabel;
  spray.addEventListener(
    'pointerdown',
    (e) => {
      e.preventDefault();
      try {
        spray.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointers cannot always be captured */
      }
      spray.classList.add('is-held');
      o.onSprayDown(e.pointerId);
    },
    { signal },
  );
  const release = (e: PointerEvent) => {
    spray.classList.remove('is-held');
    o.onSprayUp(e.pointerId);
  };
  spray.addEventListener('pointerup', release, { signal });
  spray.addEventListener('pointercancel', release, { signal });
  spray.addEventListener('lostpointercapture', release, { signal });
  spray.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });

  el.append(hand, ring, spray);
  // Behind the HUD: the arm tucks under the focus panel instead of floating over it.
  const hud = root.querySelector('.cth-hud');
  if (hud) hud.before(el);
  else root.append(el);

  let rootRect = root.getBoundingClientRect();
  let pb = 0;
  let pr = 0;
  let topBar = 0;
  const relayout = () => {
    rootRect = root.getBoundingClientRect();
    pb = 0;
    pr = 0;
    const p = o.panelEl;
    if (p && !p.hidden) {
      const r = p.getBoundingClientRect();
      // A card that starts past 40 percent of the view is a side column; at the left or bottom edge it is a bottom bar.
      if (r.left - rootRect.left > rootRect.width * 0.4)
        pr = Math.max(0, rootRect.right - r.left);
      else pb = Math.max(0, rootRect.bottom - r.top);
    }
    const top = root.querySelector<HTMLElement>('.cth-top');
    topBar = top ? top.getBoundingClientRect().height : 48;
    el.style.setProperty('--wash-pb', `${Math.round(pb)}px`);
    el.style.setProperty('--wash-pr', `${Math.round(pr)}px`);
    // The focus panel is only about 90 percent opaque: nothing of the layer (arm, cut sleeve)
    // may show through it, so the layer is clipped to the visible view.
    el.style.clipPath = `inset(0px ${Math.round(pr)}px ${Math.round(pb)}px 0px)`;
    // One shared hand size; the sleeve exit sits on the visible bottom-right corner at rest.
    const w = handWidthPx(rootRect.height, rootRect.width);
    const h = w * ASPECT;
    hand.style.width = `${w.toFixed(1)}px`;
    hand.style.left = `${(rootRect.width - pr - ORIGIN.x * w).toFixed(1)}px`;
    hand.style.top = `${(rootRect.height - pb - ORIGIN.y * h).toFixed(1)}px`;
  };
  // Layout box of the hand (offset*, so it ignores the transform), measured per layout.
  const pose: HandPose = { x: 0, y: 0, rot: 0, scale: 1 };
  const box = { left: 0, top: 0, width: 1, height: 1 };
  const tipPos = { x: 0, y: 0 };
  // aimPose scans a few thousand candidates: cache it while the ring and the layout are unchanged.
  let layoutVersion = 0;
  let cacheKey = '';
  let cachePose: HandPose | null = null;
  const measureTip = () => {
    layoutVersion++;
    const r = el.getBoundingClientRect();
    box.left = r.left + hand.offsetLeft;
    box.top = r.top + hand.offsetTop;
    box.width = hand.offsetWidth;
    box.height = hand.offsetHeight;
  };
  const relayoutAll = () => {
    relayout();
    measureTip();
  };
  relayoutAll();
  img.addEventListener('load', measureTip, { signal });
  window.addEventListener('resize', relayoutAll, { signal });
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined' && o.panelEl) {
    ro = new ResizeObserver(relayoutAll);
    ro.observe(o.panelEl);
  }

  return {
    el,
    setRing(x, y) {
      ring.style.transform = `translate(${(x - rootRect.left).toFixed(1)}px, ${(y - rootRect.top).toFixed(1)}px)`;
    },
    setRingState(s) {
      if (ring.dataset.state !== s) ring.dataset.state = s;
    },
    setHand(x, y, rot, scale) {
      pose.x = x;
      pose.y = y;
      pose.rot = rot;
      pose.scale = scale;
      hand.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
    },
    aimPose(x, y) {
      const key = `${x.toFixed(1)},${y.toFixed(1)},${layoutVersion}`;
      if (cachePose && key === cacheKey) return cachePose;
      cacheKey = key;
      cachePose = aimPose(box, this.visibleRect(), { x, y }, AIM_TUNING);
      return cachePose;
    },
    tip() {
      const p = handPoint(box, TIP, pose);
      tipPos.x = p.x;
      tipPos.y = p.y;
      return tipPos;
    },
    visibleRect() {
      return {
        left: rootRect.left + 8,
        top: rootRect.top + topBar + 8,
        right: rootRect.right - pr - 8,
        bottom: rootRect.bottom - pb - 8,
      };
    },
    relayout: relayoutAll,
    setSprayEnabled(on) {
      spray.disabled = !on;
    },
    pop(text) {
      const p = document.createElement('div');
      p.className = 'cth-wash-pop';
      p.dataset.wash = 'pop';
      p.setAttribute('aria-hidden', 'true');
      const t = document.createElement('span');
      t.textContent = text;
      const check = document.createElement('span');
      check.className = 'cth-wash-check';
      check.textContent = '✓';
      p.append(t, check);
      el.append(p);
      return p;
    },
    destroy() {
      ro?.disconnect();
      el.remove();
    },
  };
}

/* ---------- zone list in the focus panel ---------- */

export interface ZoneRow {
  zone: string;
  setProgress(pct: number, done: boolean): void;
}

export interface ZoneList {
  el: HTMLElement;
  rows: Map<string, ZoneRow>;
  setActionsEnabled(on: boolean): void;
  destroy(): void;
}

export interface ZoneListOptions {
  host: HTMLElement;
  zones: readonly string[];
  name(zone: string): string;
  cleanLabel(name: string): string;
  /** Accessible name of a zone that is already clean. */
  doneLabel(name: string): string;
  signal: AbortSignal;
  onClean(zone: string): void;
}

export function createZoneList(o: ZoneListOptions): ZoneList {
  const ul = document.createElement('ul');
  ul.className = 'cth-wash-zones';
  ul.dataset.wash = 'zones';
  const rows = new Map<string, ZoneRow>();
  const buttons: HTMLButtonElement[] = [];
  const done = new Set<string>();
  let actions = true;
  for (const zone of o.zones) {
    const li = document.createElement('li');
    li.dataset.zone = zone;
    li.dataset.state = 'open';
    const name = o.name(zone);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cth-btn cth-wash-clean';
    btn.dataset.clean = zone;
    btn.textContent = o.cleanLabel(name);
    btn.addEventListener('click', () => o.onClean(zone), { signal: o.signal });
    const pct = document.createElement('span');
    pct.className = 'cth-wash-pct';
    pct.dataset.pct = zone;
    pct.textContent = '0%';
    const tick = document.createElement('span');
    tick.className = 'cth-wash-tick';
    tick.setAttribute('aria-hidden', 'true');
    tick.textContent = '✓';
    li.append(btn, pct, tick);
    ul.append(li);
    buttons.push(btn);
    rows.set(zone, {
      zone,
      setProgress(p, d) {
        const text = `${Math.round(p)}%`;
        if (pct.textContent !== text) pct.textContent = text;
        const state = d ? 'done' : p > 0 ? 'active' : 'open';
        if (li.dataset.state !== state) li.dataset.state = state;
        if (d) done.add(zone);
        else done.delete(zone);
        const hadFocus = btn.ownerDocument.activeElement === btn;
        btn.disabled = d || !actions;
        btn.setAttribute(
          'aria-label',
          d ? o.doneLabel(name) : `${o.cleanLabel(name)}, ${Math.round(p)}%`,
        );
        // A disabled button drops keyboard focus to the page: hand it to the next control.
        if (hadFocus && btn.disabled) moveFocusFrom(btn);
      },
    });
  }
  const moveFocusFrom = (from: HTMLButtonElement) => {
    const i = buttons.indexOf(from);
    const order = [...buttons.slice(i + 1), ...buttons.slice(0, i)];
    const next =
      order.find((b) => !b.disabled) ??
      o.host
        .closest('.cth-focus')
        ?.querySelector<HTMLElement>(
          '[data-step="done"]:not(:disabled), button:not(:disabled)',
        );
    next?.focus({ preventScroll: true });
  };
  o.host.replaceChildren(ul);
  return {
    el: ul,
    rows,
    setActionsEnabled(on) {
      actions = on;
      for (const b of buttons)
        b.disabled = !on || done.has(b.dataset.clean ?? '');
    },
    destroy() {
      ul.remove();
    },
  };
}
