/*
 * DOM side of the oil task: the tool tray with silhouette icons, the oil
 * gauge, the step dots, the target marker with a progress ring, the gloved
 * hand sprite, comic pops and the hold-to-pour button. Everything lives under
 * the focus panel or in one overlay layer that is removed when focus ends.
 */
import type { FeatureContext } from './api.ts';
import type { PartId } from './oil-model.ts';
import { OIL_BAND } from './oil-math.ts';

const SVG = (inner: string) =>
  `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${inner}</svg>`;

/** Silhouette icons. The three filters differ in outline on purpose; the old one matches the round one. */
const ICONS: Record<PartId, string> = {
  pan: SVG(
    '<path d="M4 20h40l-5 18H9z"/><path d="M18 12h12v5H18z" opacity=".55"/><path d="M8 20h32v3H8z" opacity=".5"/>',
  ),
  ratchet: SVG(
    '<path fill-rule="evenodd" d="M14 4a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"/><path d="M20 20l22 20-4 4-22-22z"/>',
  ),
  filter_new: SVG(
    '<rect x="7" y="9" width="30" height="30" rx="7"/><rect x="37" y="16" width="5" height="16" rx="2"/><rect x="24" y="9" width="4" height="30" fill="var(--c-ink-2)"/>',
  ),
  filter_old: SVG(
    '<rect x="7" y="9" width="30" height="30" rx="7"/><rect x="37" y="16" width="5" height="16" rx="2"/><rect x="24" y="9" width="4" height="30" fill="var(--c-ink-2)"/><circle cx="15" cy="20" r="2.5" fill="var(--c-ink-2)"/><circle cx="17" cy="31" r="2" fill="var(--c-ink-2)"/>',
  ),
  filter_box: SVG(
    '<rect x="8" y="8" width="32" height="32" rx="2"/><rect x="14" y="4" width="20" height="5" rx="1"/>',
  ),
  filter_slim: SVG(
    '<rect x="16" y="9" width="16" height="36" rx="3"/><path d="M17 3h14l3 6H14z"/>',
  ),
  bottle_oil: SVG(
    '<path fill-rule="evenodd" d="M19 3h10v6l6 6v28a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2V15l6-6z"/><rect x="13" y="24" width="22" height="10" fill="var(--c-ink-2)"/><rect x="13" y="27" width="22" height="4"/>',
  ),
  bottle_gear: SVG(
    '<path d="M18 4h12v8H18z"/><rect x="8" y="12" width="28" height="31" rx="4"/><path fill-rule="evenodd" d="M36 18h3a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4h-3v-3h3a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-3z"/><rect x="13" y="22" width="18" height="10" fill="var(--c-ink-2)"/>',
  ),
};

export interface OilUiHandlers {
  chipDown(part: PartId, e: PointerEvent): void;
  chipClick(part: PartId): void;
  holdDown(): void;
  holdUp(): void;
}

export interface TrayRender {
  parts: readonly PartId[];
  /** The part the current step needs, highlighted when a hint is on. */
  next: PartId | null;
  hint: boolean;
  held: PartId | null;
  /** Show the shape of the old filter as the thing to match. */
  matchShown: boolean;
  showHold: boolean;
  steps: readonly { id: string; state: 'done' | 'current' | 'todo' }[];
  stepNo: number;
  stepTotal: number;
}

export interface OilUi {
  fx: HTMLElement;
  tray: HTMLElement;
  render(r: TrayRender): void;
  /** Records the level; the DOM write happens in flush() (end of the frame), so reads stay before writes. */
  setLevel(level: number): void;
  flush(): void;
  chipRect(part: PartId): DOMRect | null;
  trayRect(): DOMRect;
  holdEl: HTMLButtonElement;
  marker: {
    show(turn: boolean, dir: 1 | -1): void;
    hide(): void;
    move(x: number, y: number): void;
    progress(p: number): void;
    hint(on: boolean): void;
    nudge(): void;
    el: HTMLElement;
  };
  hand: {
    show(on: boolean): void;
    move(x: number, y: number, deg: number, widthPx: number): void;
    isOn(): boolean;
  };
  pop(text: string, clientX: number, clientY: number): void;
  chipPulse(part: PartId): void;
  destroy(): void;
}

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

const RING_R = 30;
const RING_LEN = 2 * Math.PI * RING_R;

export function createOilUi(
  ctx: FeatureContext,
  host: HTMLElement,
  signal: AbortSignal,
  h: OilUiHandlers,
): OilUi {
  const { t } = ctx;

  /* ---------- overlay layer under the HUD ---------- */
  const fx = el('div', 'oil-fx', { 'aria-hidden': 'true', 'data-oil': 'fx' });
  const hud = host.querySelector('.cth-hud');
  if (hud) host.insertBefore(fx, hud);
  else host.append(fx);

  const markerEl = el('div', 'oil-target', { 'data-oil': 'target' });
  markerEl.innerHTML = `<svg viewBox="-38 -38 76 76"><circle class="oil-ring" r="${RING_R}"/><circle class="oil-arc" r="${RING_R}" transform="rotate(-90)" stroke-dasharray="0 ${RING_LEN}"/><path class="oil-arrow" d="M0 -30 A30 30 0 0 1 21.2 -21.2" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path class="oil-arrow oil-head" d="M25.4 -25.4 L27.6 -14.8 L17 -17 Z"/></svg>`;
  const arc = markerEl.querySelector<SVGCircleElement>('.oil-arc');
  const arrows = markerEl.querySelectorAll<SVGPathElement>('.oil-arrow');
  const handEl = el('div', 'oil-hand', { 'data-oil': 'hand' });
  const handImg = el('img');
  handImg.src = '/garage/ui/hand-ratchet.webp';
  handImg.alt = '';
  handImg.draggable = false;
  handImg.decoding = 'async';
  handEl.append(handImg);
  fx.append(handEl, markerEl);

  /* ---------- board in the focus panel ---------- */
  const board = el('div', 'oil-board');
  const gauge = el('div', 'oil-gauge', { 'data-oil': 'gauge' });
  const gaugeLabel = el('div', 'oil-gauge-label');
  const gaugeName = el('span');
  gaugeName.textContent = t('oil.gauge');
  const gaugeNote = el('span');
  gaugeNote.textContent = t('oil.gaugeBand');
  gaugeLabel.append(gaugeName, gaugeNote);
  const bar = el('div', 'oil-gauge-bar', {
    role: 'img',
    'aria-label': t('oil.gauge'),
  });
  const band = el('div', 'oil-gauge-band');
  band.style.left = `${OIL_BAND.lo * 100}%`;
  band.style.width = `${(OIL_BAND.hi - OIL_BAND.lo) * 100}%`;
  const fill = el('div', 'oil-gauge-fill');
  bar.append(fill, band);
  gauge.append(gaugeLabel, bar);
  const stepsEl = el('ol', 'oil-steps', { 'data-oil': 'steps' });
  const tray = el('div', 'oil-tray', {
    role: 'group',
    'aria-label': t('oil.tray'),
    'data-oil': 'tray',
  });
  const matchEl = el('p', 'oil-match', { 'data-oil': 'match' });
  matchEl.hidden = true;
  const matchIcon = el('span');
  matchIcon.innerHTML = ICONS.filter_old;
  const matchText = el('span');
  matchText.textContent = t('oil.match');
  matchEl.append(matchIcon, matchText);
  const holdEl = el('button', 'cth-btn oil-hold', {
    type: 'button',
    'data-oil': 'hold',
  });
  holdEl.textContent = t('oil.hold');
  holdEl.hidden = true;
  board.append(gauge, stepsEl, tray, matchEl, holdEl);
  ctx.panel.custom.append(board);

  const chips = new Map<PartId, HTMLButtonElement>();
  const makeChip = (part: PartId) => {
    const b = el(
      'button',
      `oil-chip${part === 'filter_old' ? ' is-old' : ''}`,
      {
        type: 'button',
        'data-tray': part,
        'aria-label': t(`oil.partLong.${part}`),
      },
    );
    b.innerHTML = `${ICONS[part]}<span>${escapeHtml(t(`oil.part.${part}`))}</span>`;
    b.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        h.chipDown(part, e);
      },
      { signal },
    );
    // Keyboard activation arrives as a click without a pointer (detail 0).
    b.addEventListener(
      'click',
      (e) => {
        if (e.detail === 0) h.chipClick(part);
      },
      { signal },
    );
    return b;
  };
  const chipFor = (part: PartId): HTMLButtonElement => {
    let c = chips.get(part);
    if (!c) {
      c = makeChip(part);
      chips.set(part, c);
    }
    return c;
  };

  holdEl.addEventListener(
    'pointerdown',
    (e) => {
      e.preventDefault();
      try {
        holdEl.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointers cannot always be captured */
      }
      holdEl.classList.add('is-down');
      h.holdDown();
    },
    { signal },
  );
  const holdEnd = () => {
    if (!holdEl.classList.contains('is-down')) return;
    holdEl.classList.remove('is-down');
    h.holdUp();
  };
  holdEl.addEventListener('pointerup', holdEnd, { signal });
  holdEl.addEventListener('pointercancel', holdEnd, { signal });
  holdEl.addEventListener('lostpointercapture', holdEnd, { signal });
  holdEl.addEventListener(
    'keydown',
    (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        holdEl.classList.add('is-down');
        h.holdDown();
      }
    },
    { signal },
  );
  holdEl.addEventListener(
    'keyup',
    (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        holdEnd();
      }
    },
    { signal },
  );
  holdEl.addEventListener('blur', holdEnd, { signal });

  let lastKey = '';
  const render: OilUi['render'] = (r) => {
    // Rebuild the tray only when its content or highlighting changed, so a drag in flight keeps its element.
    const key = JSON.stringify([r.parts, r.next, r.hint, r.held]);
    if (key !== lastKey) {
      lastKey = key;
      const seen = new Set<PartId>();
      r.parts.forEach((p, i) => {
        const c = chipFor(p);
        seen.add(p);
        if (c.parentElement !== tray || tray.children[i] !== c)
          tray.insertBefore(c, tray.children[i] ?? null);
        c.hidden = false;
        c.classList.toggle('is-next', r.hint && p === r.next);
        c.classList.toggle('is-held', p === r.held);
      });
      for (const [p, c] of chips) if (!seen.has(p)) c.hidden = true;
    }
    matchEl.hidden = !r.matchShown;
    // A hidden button cannot keep focus: hand it to the main button (or Back) before hiding.
    if (!holdEl.hidden && !r.showHold && document.activeElement === holdEl) {
      const panel = host.querySelector('.cth-focus');
      const next =
        panel?.querySelector<HTMLElement>('[data-step="do"]') ??
        panel?.querySelector<HTMLElement>('[data-focus="back"]');
      next?.focus({ preventScroll: true });
    }
    holdEl.hidden = !r.showHold;
    stepsEl.replaceChildren(
      ...r.steps.map((s) => {
        const li = el('li', undefined, { 'data-state': s.state });
        return li;
      }),
    );
    stepsEl.setAttribute(
      'aria-label',
      t('oil.stepCount', { n: r.stepNo, total: r.stepTotal }),
    );
    stepsEl.setAttribute('role', 'img');
  };

  let pending = -1;
  let shown = -1;
  const setLevel = (level: number) => {
    pending = Math.min(1, Math.max(0, level));
  };
  const flush = () => {
    if (pending < 0 || pending === shown) return;
    const v = pending;
    shown = v;
    fill.style.width = `${v * 100}%`;
    gauge.classList.toggle('is-full', v >= OIL_BAND.lo);
    // The spoken value changes in steps of five so a pour does not chatter.
    const pct = Math.round((v * 100) / 5) * 5;
    if (bar.dataset.pct !== String(pct)) {
      bar.dataset.pct = String(pct);
      bar.setAttribute('aria-label', t('oil.gaugeValue', { pct }));
    }
    gauge.dataset.level = v.toFixed(2);
  };

  /* ---------- marker ---------- */
  let markerDir: 1 | -1 = 1;
  const marker: OilUi['marker'] = {
    el: markerEl,
    show(turn, dir) {
      markerDir = dir;
      markerEl.classList.toggle('is-turn', turn);
      arc?.setAttribute(
        'transform',
        dir === 1 ? 'rotate(-90)' : 'scale(-1 1) rotate(-90)',
      );
      // The curved arrow sits on the ring and points the way to turn.
      for (const a of arrows)
        a.setAttribute('transform', dir === 1 ? 'rotate(0)' : 'scale(-1 1)');
      markerEl.classList.add('is-on');
    },
    hide() {
      markerEl.classList.remove('is-on', 'is-hint', 'is-nudge');
    },
    move(x, y) {
      const tr = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      markerEl.style.setProperty('--oil-t', tr);
      markerEl.style.transform = tr;
    },
    progress(p) {
      const v = Math.min(1, Math.max(0, p));
      arc?.setAttribute(
        'stroke-dasharray',
        `${(v * RING_LEN).toFixed(1)} ${RING_LEN.toFixed(1)}`,
      );
      void markerDir;
    },
    hint(on) {
      markerEl.classList.toggle('is-hint', on);
    },
    nudge() {
      markerEl.classList.remove('is-nudge');
      void markerEl.offsetWidth;
      markerEl.classList.add('is-nudge');
    },
  };

  /* ---------- hand ---------- */
  const SOCKET = { x: 35, y: 40 }; // the socket centre in the 600 x 599 sprite
  const hand: OilUi['hand'] = {
    show(on) {
      handEl.classList.toggle('is-on', on);
    },
    move(x, y, deg, widthPx) {
      const s = widthPx / 600;
      handEl.style.width = `${widthPx}px`;
      handEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${deg.toFixed(2)}deg) translate(${(-SOCKET.x * s).toFixed(1)}px, ${(-SOCKET.y * s).toFixed(1)}px)`;
    },
    isOn: () => handEl.classList.contains('is-on'),
  };

  /* ---------- pops ---------- */
  const pop = (text: string, cx: number, cy: number) => {
    const r = fx.getBoundingClientRect();
    const p = el('span', 'oil-pop', { 'data-oil': 'pop' });
    p.textContent = text;
    const x = Math.min(Math.max(cx - r.left, 40), Math.max(40, r.width - 170));
    const y = Math.min(Math.max(cy - r.top, 70), Math.max(70, r.height - 190));
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    fx.append(p);
    const rm = ctx.reducedMotion();
    if (rm) {
      ctx.gsap.delayedCall(0.7, () => p.remove());
      return;
    }
    const rot = (Math.random() * 2 - 1) * 8 - 4;
    ctx.gsap.fromTo(
      p,
      { scale: 0.4, rotation: rot - 10, opacity: 0, y: 8 },
      {
        scale: 1.15,
        rotation: rot,
        opacity: 1,
        y: 0,
        duration: 0.16,
        ease: 'back.out(2.4)',
        onComplete: () => {
          ctx.gsap.to(p, { scale: 1, duration: 0.1 });
          ctx.gsap.to(p, {
            opacity: 0,
            y: -14,
            duration: 0.26,
            delay: 0.55,
            ease: 'power1.in',
            onComplete: () => p.remove(),
            onInterrupt: () => p.remove(),
          });
        },
        onInterrupt: () => p.remove(),
      },
    );
  };

  const chipPulse = (part: PartId) => {
    const c = chips.get(part);
    if (!c) return;
    c.classList.remove('is-pop');
    void c.offsetWidth;
    c.classList.add('is-pop');
  };

  return {
    fx,
    tray,
    render,
    setLevel,
    chipRect: (part) => chips.get(part)?.getBoundingClientRect() ?? null,
    trayRect: () => tray.getBoundingClientRect(),
    holdEl,
    marker,
    hand,
    pop,
    chipPulse,
    flush,
    destroy() {
      ctx.gsap.killTweensOf(fx.querySelectorAll('.oil-pop'));
      fx.remove();
      board.remove();
    },
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
