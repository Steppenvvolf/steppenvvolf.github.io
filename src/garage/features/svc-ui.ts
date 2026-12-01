/*
 * DOM side of the air cleaner and spark plug tasks: the tool tray with
 * silhouette chips, the step dots, a side by side card, cylinder buttons, the
 * target markers (with a progress ring for turns), the gloved hand sprite and
 * comic pops. One implementation for both tasks, told apart by `key` and the
 * icon set. Everything lives under the focus panel or in one overlay layer
 * that is removed when focus ends.
 */
import type { FeatureContext } from './api.ts';

export interface SvcPartInfo {
  /** Inner markup of a 48 x 48 SVG, drawn in currentColor. */
  icon: string;
  label: string;
  long: string;
  /** Muted look for the worn part. */
  worn?: boolean;
}

export interface SvcUiConfig {
  /** Short id, used in data attributes: 'air' or 'plugs'. */
  key: string;
  parts: Readonly<Record<string, SvcPartInfo>>;
  trayLabel: string;
  stepCountLabel(n: number, total: number): string;
  /** Number of target markers (the air cleaner shows two latches at once). */
  markers?: number;
  chipDown(part: string, e: PointerEvent): void;
  chipClick(part: string): void;
  onCylinder?(side: string): void;
}

export interface SvcRender {
  parts: readonly string[];
  next: string | null;
  hint: boolean;
  held: string | null;
  rows: readonly {
    label?: string;
    steps: readonly { id: string; state: 'done' | 'current' | 'todo' }[];
  }[];
  stepNo: number;
  stepTotal: number;
}

export interface SvcMarker {
  el: HTMLElement;
  show(turn: boolean, dir: 1 | -1): void;
  hide(): void;
  move(x: number, y: number): void;
  progress(p: number): void;
  hint(on: boolean): void;
  nudge(): void;
  isOn(): boolean;
}

export interface SvcCompare {
  /** Big old and new icons next to each other with a short caption. */
  show(
    on: boolean,
    o?: {
      oldIcon: string;
      newIcon: string;
      oldLabel: string;
      newLabel: string;
      text: string;
    },
  ): void;
}

export interface SvcCylinder {
  side: string;
  label: string;
  count: number;
  total: number;
  active: boolean;
  done: boolean;
}

export interface SvcUi {
  fx: HTMLElement;
  tray: HTMLElement;
  render(r: SvcRender): void;
  renderCylinders(list: readonly SvcCylinder[]): void;
  compare: SvcCompare;
  chipRect(part: string): DOMRect | null;
  trayRect(): DOMRect;
  markers: readonly SvcMarker[];
  hand: {
    show(on: boolean): void;
    move(x: number, y: number, deg: number, widthPx: number): void;
    isOn(): boolean;
  };
  pop(text: string, clientX: number, clientY: number): void;
  chipPulse(part: string): void;
  destroy(): void;
}

export const svg = (inner: string) =>
  `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${inner}</svg>`;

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

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createSvcUi(
  ctx: FeatureContext,
  host: HTMLElement,
  signal: AbortSignal,
  cfg: SvcUiConfig,
): SvcUi {
  const { key } = cfg;
  const attr = (v: string) => ({ [`data-svc`]: v, 'data-svc-key': key });

  /* ---------- overlay layer under the HUD ---------- */
  const fx = el('div', 'svc-fx', { 'aria-hidden': 'true', ...attr('fx') });
  const hud = host.querySelector('.cth-hud');
  if (hud) host.insertBefore(fx, hud);
  else host.append(fx);

  const makeMarker = (): SvcMarker => {
    const markerEl = el('div', 'svc-target', attr('target'));
    markerEl.innerHTML = `<svg viewBox="-38 -38 76 76"><circle class="svc-ring" r="${RING_R}"/><circle class="svc-arc" r="${RING_R}" transform="rotate(-90)" stroke-dasharray="0 ${RING_LEN}"/><path class="svc-arrow" d="M0 -30 A30 30 0 0 1 21.2 -21.2" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path class="svc-arrow svc-head" d="M25.4 -25.4 L27.6 -14.8 L17 -17 Z"/></svg>`;
    const arc = markerEl.querySelector<SVGCircleElement>('.svc-arc');
    const arrows = markerEl.querySelectorAll<SVGPathElement>('.svc-arrow');
    fx.append(markerEl);
    let on = false;
    return {
      el: markerEl,
      show(turn, dir) {
        markerEl.classList.toggle('is-turn', turn);
        arc?.setAttribute(
          'transform',
          dir === 1 ? 'rotate(-90)' : 'scale(-1 1) rotate(-90)',
        );
        for (const a of arrows)
          a.setAttribute('transform', dir === 1 ? 'rotate(0)' : 'scale(-1 1)');
        markerEl.classList.add('is-on');
        on = true;
      },
      hide() {
        markerEl.classList.remove('is-on', 'is-hint', 'is-nudge');
        on = false;
      },
      move(x, y) {
        const tr = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        markerEl.style.setProperty('--svc-t', tr);
        markerEl.style.transform = tr;
      },
      progress(p) {
        const v = Math.min(1, Math.max(0, p));
        arc?.setAttribute(
          'stroke-dasharray',
          `${(v * RING_LEN).toFixed(1)} ${RING_LEN.toFixed(1)}`,
        );
      },
      hint(h) {
        markerEl.classList.toggle('is-hint', h);
      },
      nudge() {
        markerEl.classList.remove('is-nudge');
        void markerEl.offsetWidth;
        markerEl.classList.add('is-nudge');
      },
      isOn: () => on,
    };
  };
  const markers: SvcMarker[] = [];
  for (let i = 0; i < (cfg.markers ?? 1); i++) markers.push(makeMarker());

  const handEl = el('div', 'svc-hand', attr('hand'));
  const handImg = el('img');
  handImg.src = '/garage/ui/hand-ratchet.webp';
  handImg.alt = '';
  handImg.draggable = false;
  handImg.decoding = 'async';
  handEl.append(handImg);
  fx.append(handEl);

  /* ---------- board in the focus panel ---------- */
  const board = el('div', 'svc-board', { 'data-svc-key': key });
  const cylEl = el('div', 'svc-cyls', { ...attr('cyls') });
  cylEl.hidden = true;
  const stepsEl = el('div', 'svc-rows', attr('steps'));
  const tray = el('div', 'svc-tray', {
    role: 'group',
    'aria-label': cfg.trayLabel,
    ...attr('tray'),
  });
  const cmpEl = el('div', 'svc-compare', attr('compare'));
  cmpEl.hidden = true;
  board.append(cylEl, stepsEl, tray, cmpEl);
  ctx.panel.custom.append(board);

  const chips = new Map<string, HTMLButtonElement>();
  const makeChip = (part: string) => {
    const info = cfg.parts[part];
    const b = el('button', `svc-chip${info?.worn ? ' is-worn' : ''}`, {
      type: 'button',
      'data-tray': part,
      'aria-label': info?.long ?? part,
    });
    b.innerHTML = `${svg(info?.icon ?? '')}<span>${escapeHtml(info?.label ?? part)}</span>`;
    b.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        cfg.chipDown(part, e);
      },
      { signal },
    );
    // Keyboard activation arrives as a click without a pointer (detail 0).
    b.addEventListener(
      'click',
      (e) => {
        if (e.detail === 0) cfg.chipClick(part);
      },
      { signal },
    );
    return b;
  };
  const chipFor = (part: string): HTMLButtonElement => {
    let c = chips.get(part);
    if (!c) {
      c = makeChip(part);
      chips.set(part, c);
    }
    return c;
  };

  let lastKey = '';
  const render: SvcUi['render'] = (r) => {
    // Rebuild the tray only when its content or highlighting changed, so a drag in flight keeps its element.
    const k = JSON.stringify([r.parts, r.next, r.hint, r.held]);
    if (k !== lastKey) {
      lastKey = k;
      const seen = new Set<string>();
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
    stepsEl.replaceChildren(
      ...r.rows.map((row) => {
        const ol = el('ol', 'svc-steps');
        if (row.label) ol.setAttribute('aria-label', row.label);
        for (const s of row.steps)
          ol.append(el('li', undefined, { 'data-state': s.state }));
        return ol;
      }),
    );
    stepsEl.setAttribute('role', 'img');
    stepsEl.setAttribute(
      'aria-label',
      cfg.stepCountLabel(r.stepNo, r.stepTotal),
    );
  };

  let cylKey = '';
  const renderCylinders: SvcUi['renderCylinders'] = (list) => {
    const k = JSON.stringify(list);
    if (k === cylKey) return;
    cylKey = k;
    cylEl.hidden = list.length === 0;
    cylEl.replaceChildren(
      ...list.map((c) => {
        const b = el('button', 'svc-cyl', {
          type: 'button',
          'data-cyl': c.side,
          'aria-pressed': String(c.active),
        });
        b.classList.toggle('is-active', c.active);
        b.classList.toggle('is-done', c.done);
        const name = el('span');
        name.textContent = c.label;
        const n = el('b');
        n.textContent = c.done ? '✓' : `${c.count}/${c.total}`;
        b.append(name, n);
        b.addEventListener('click', () => cfg.onCylinder?.(c.side), { signal });
        return b;
      }),
    );
  };

  const compare: SvcCompare = {
    show(on, o) {
      cmpEl.hidden = !on || !o;
      if (!on || !o) return;
      cmpEl.innerHTML = `<figure class="is-old">${svg(o.oldIcon)}<figcaption>${escapeHtml(o.oldLabel)}</figcaption></figure><figure class="is-new">${svg(o.newIcon)}<figcaption>${escapeHtml(o.newLabel)}</figcaption></figure><p>${escapeHtml(o.text)}</p>`;
    },
  };

  /* ---------- hand ---------- */
  const SOCKET = { x: 35, y: 40 }; // the socket centre in the 600 x 599 sprite
  const hand: SvcUi['hand'] = {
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
    const p = el('span', 'svc-pop', attr('pop'));
    p.textContent = text;
    const x = Math.min(Math.max(cx - r.left, 40), Math.max(40, r.width - 170));
    const y = Math.min(Math.max(cy - r.top, 70), Math.max(70, r.height - 190));
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    fx.append(p);
    if (ctx.reducedMotion()) {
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

  const chipPulse = (part: string) => {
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
    renderCylinders,
    compare,
    chipRect: (part) => chips.get(part)?.getBoundingClientRect() ?? null,
    trayRect: () => tray.getBoundingClientRect(),
    markers,
    hand,
    pop,
    chipPulse,
    destroy() {
      ctx.gsap.killTweensOf(fx.querySelectorAll('.svc-pop'));
      fx.remove();
      board.remove();
    },
  };
}
