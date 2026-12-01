/*
 * DOM of the wash mode: the first person hand and the aim ring, the touch
 * Spray hold button, the comic pop, and the zone list inside the focus panel.
 * Plain elements with listeners hanging off one AbortSignal.
 */

const HAND_SRC = '/garage/ui/hand-spray.webp';
/** Where the lance tip sits inside the hand image, as a share of its size. */
const TIP = { x: 0.065, y: 0.025 };

export type RingState = 'idle' | 'spray' | 'blocked';

export interface WashLayer {
  el: HTMLElement;
  /** Move the aim ring to a point in client pixels. */
  setRing(x: number, y: number): void;
  setRingState(s: RingState): void;
  /** Apply a transform to the hand (sway, recoil). */
  setHand(x: number, y: number, rot: number, scale: number): void;
  /** Client pixel position of the lance tip. */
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
      if (r.width < rootRect.width * 0.8)
        pr = Math.max(0, rootRect.right - r.left);
      else pb = Math.max(0, rootRect.bottom - r.top);
    }
    const top = root.querySelector<HTMLElement>('.cth-top');
    topBar = top ? top.getBoundingClientRect().height : 48;
    el.style.setProperty('--wash-pb', `${Math.round(pb)}px`);
    el.style.setProperty('--wash-pr', `${Math.round(pr)}px`);
  };
  // The lance tip follows the hand's own transform, so it is measured once per layout, not per frame.
  let handX = 0;
  let handY = 0;
  const tipPos = { x: 0, y: 0 };
  let tipBaseX = 0;
  let tipBaseY = 0;
  const measureTip = () => {
    const r = img.getBoundingClientRect();
    tipBaseX = r.left + r.width * TIP.x - handX;
    tipBaseY = r.top + r.height * TIP.y - handY;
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
      handX = x;
      handY = y;
      hand.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
    },
    tip() {
      tipPos.x = tipBaseX + handX;
      tipPos.y = tipBaseY + handY;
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
