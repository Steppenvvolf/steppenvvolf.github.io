/*
 * DOM side of the equip task: the parts tray (chips with silhouette icons and
 * a side badge), the mount rings (real buttons, one per socket, labelled left
 * or right), the fastener marker with its progress ring, the gloved hand
 * sprite, comic pops and the installed check mark. Everything lives under the
 * focus panel or in one overlay layer that is removed when focus ends.
 */
import type { FeatureContext } from './api.ts';
import { EQUIP_PARTS, PART_DEFS } from './equip-model.ts';
import type { PartId } from './equip-model.ts';

const SVG = (inner: string, flip = false) =>
  `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><g${flip ? ' transform="translate(48 0) scale(-1 1)"' : ''}>${inner}</g></svg>`;

const BAR =
  '<path d="M7 36V19a9 9 0 0 1 9-9h16a9 9 0 0 1 9 9v17" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle cx="7" cy="38" r="3"/><circle cx="41" cy="38" r="3"/>';
const SUPPORT =
  '<path d="M14 6v32h22" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 20l16 18" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><circle cx="14" cy="8" r="3"/><circle cx="36" cy="38" r="3"/>';
const BAG =
  '<path d="M9 14h30l3 24a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z"/><path d="M12 14c0-6 24-6 24 0" fill="none" stroke="var(--c-ink-2)" stroke-width="3"/><rect x="19" y="21" width="10" height="7" rx="1.5" fill="var(--c-ink-2)"/>';
const RACK =
  '<path d="M5 14h38v6H5z"/><path d="M9 20v20M20 20v20M28 20v20M39 20v20" stroke="currentColor" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M5 38h38" stroke="currentColor" stroke-width="3.5"/>';

/** Silhouettes. Right parts are the left ones mirrored, so the pair reads as a pair. */
const ICONS: Record<PartId, string> = {
  crash_bar: SVG(BAR),
  support_left: SVG(SUPPORT),
  support_right: SVG(SUPPORT, true),
  bag_left: SVG(BAG),
  bag_right: SVG(BAG, true),
  rear_rack: SVG(RACK),
};

export interface EquipUiHandlers {
  chipDown(part: PartId, e: PointerEvent): void;
  chipClick(part: PartId): void;
  mountClick(part: PartId): void;
}

export interface EquipRender {
  /** Parts still on the rack, in order. */
  parts: readonly PartId[];
  selected: PartId | null;
  /** Dragging this part right now. */
  held: PartId | null;
  /** Parts whose requirement is not met yet. */
  locked: ReadonlySet<PartId>;
  /** The part to point at when a hint is on. */
  next: PartId | null;
  hint: boolean;
  fitted: number;
  total: number;
  /** Fastener progress of the part being secured, or null. */
  fastener: { n: number; total: number } | null;
}

export interface EquipUi {
  fx: HTMLElement;
  tray: HTMLElement;
  render(r: EquipRender): void;
  chipRect(part: string): DOMRect | null;
  trayRect(): DOMRect;
  mounts: {
    /** Show the rings of these parts (the first is the right one) and hide the others. */
    show(parts: readonly PartId[], correct: PartId | null): void;
    hide(): void;
    /** Move a ring to client-relative pixels. */
    place(part: PartId, x: number, y: number, behind: boolean): void;
    hint(on: boolean): void;
  };
  marker: {
    show(dir: 1 | -1): void;
    hide(): void;
    move(x: number, y: number): void;
    progress(p: number): void;
    hint(on: boolean): void;
    nudge(): void;
  };
  hand: {
    show(on: boolean): void;
    move(x: number, y: number, deg: number, widthPx: number): void;
    isOn(): boolean;
  };
  pop(text: string, clientX: number, clientY: number): void;
  check(clientX: number, clientY: number): void;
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

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function createEquipUi(
  ctx: FeatureContext,
  host: HTMLElement,
  signal: AbortSignal,
  h: EquipUiHandlers,
): EquipUi {
  const { t } = ctx;
  const partName = (p: PartId) => t(`equip.part.${p}`);

  /* ---------- overlay layer under the HUD ---------- */
  const fx = el('div', 'oil-fx eq-fx', {
    'aria-hidden': 'false',
    'data-equip': 'fx',
  });
  const hud = host.querySelector('.cth-hud');
  if (hud) host.insertBefore(fx, hud);
  else host.append(fx);

  const markerEl = el('div', 'oil-target', { 'data-equip': 'marker' });
  markerEl.innerHTML = `<svg viewBox="-38 -38 76 76"><circle class="oil-ring" r="${RING_R}"/><circle class="oil-arc" r="${RING_R}" transform="rotate(-90)" stroke-dasharray="0 ${RING_LEN}"/><path class="oil-arrow" d="M0 -30 A30 30 0 0 1 21.2 -21.2" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path class="oil-arrow oil-head" d="M25.4 -25.4 L27.6 -14.8 L17 -17 Z"/></svg>`;
  const arc = markerEl.querySelector<SVGCircleElement>('.oil-arc');
  const arrows = markerEl.querySelectorAll<SVGPathElement>('.oil-arrow');
  const handEl = el('div', 'oil-hand', { 'data-equip': 'hand' });
  const handImg = el('img');
  handImg.src = '/garage/ui/hand-ratchet.webp';
  handImg.alt = '';
  handImg.draggable = false;
  handImg.decoding = 'async';
  handEl.append(handImg);

  /* ---------- mount rings: real buttons, one per socket ---------- */
  const mountEls = new Map<PartId, HTMLButtonElement>();
  for (const p of EQUIP_PARTS) {
    const def = PART_DEFS[p];
    const b = el('button', `eq-mount eq-mount--${def.side}`, {
      type: 'button',
      'data-mount': p,
      'aria-label': t('equip.mountLabel', { part: partName(p) }),
    });
    b.innerHTML = `<span class="eq-mount-side">${escapeHtml(t(`equip.sideTag.${p}`))}</span>`;
    b.hidden = true;
    b.addEventListener('click', () => h.mountClick(p), { signal });
    mountEls.set(p, b);
    fx.append(b);
  }
  fx.append(handEl, markerEl);

  /* ---------- board in the focus panel ---------- */
  const board = el('div', 'oil-board eq-board');
  const countEl = el('p', 'eq-count', { 'data-equip': 'count' });
  const fastEl = el('p', 'eq-fast', { 'data-equip': 'fastener' });
  fastEl.hidden = true;
  const tray = el('div', 'oil-tray', {
    role: 'group',
    'aria-label': t('equip.tray'),
    'data-equip': 'tray',
  });
  board.append(countEl, tray, fastEl);
  ctx.panel.custom.append(board);

  const chips = new Map<PartId, HTMLButtonElement>();
  const makeChip = (part: PartId) => {
    const def = PART_DEFS[part];
    const b = el('button', 'oil-chip eq-chip', {
      type: 'button',
      'data-tray': part,
      'data-side': def.side,
      'aria-label': partName(part),
    });
    b.innerHTML = `${ICONS[part]}<span>${escapeHtml(partName(part))}</span>`;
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

  let lastKey = '';
  const render: EquipUi['render'] = (r) => {
    const key = JSON.stringify([
      r.parts,
      r.selected,
      r.held,
      [...r.locked],
      r.next,
      r.hint,
      r.fitted,
      r.fastener,
    ]);
    if (key === lastKey) return;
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
      c.classList.toggle('is-selected', p === r.selected);
      c.classList.toggle('is-locked', r.locked.has(p));
      c.setAttribute('aria-pressed', p === r.selected ? 'true' : 'false');
      c.title = r.locked.has(p) ? t('equip.lockedChip') : '';
    });
    for (const [p, c] of chips) if (!seen.has(p)) c.hidden = true;
    countEl.textContent = t('equip.stepCount', {
      n: r.fitted,
      total: r.total,
    });
    fastEl.hidden = r.fastener === null;
    if (r.fastener)
      fastEl.textContent = t('equip.fastenerCount', {
        n: r.fastener.n,
        total: r.fastener.total,
      });
  };

  /* ---------- mounts ---------- */
  const mounts: EquipUi['mounts'] = {
    show(parts, correct) {
      for (const [p, b] of mountEls) {
        b.hidden = !parts.includes(p);
        b.classList.toggle('is-correct', p === correct);
      }
    },
    hide() {
      for (const b of mountEls.values()) b.hidden = true;
    },
    place(part, x, y, behind) {
      const b = mountEls.get(part);
      if (!b) return;
      b.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      b.style.visibility = behind ? 'hidden' : '';
    },
    hint(on) {
      for (const b of mountEls.values()) b.classList.toggle('is-hint', on);
    },
  };

  /* ---------- marker ---------- */
  const marker: EquipUi['marker'] = {
    show(dir) {
      markerEl.classList.add('is-turn');
      arc?.setAttribute(
        'transform',
        dir === 1 ? 'rotate(-90)' : 'scale(-1 1) rotate(-90)',
      );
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
  const hand: EquipUi['hand'] = {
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

  /* ---------- pops and the check mark ---------- */
  const place = (n: HTMLElement, cx: number, cy: number, dy: number) => {
    const r = fx.getBoundingClientRect();
    n.style.left = `${Math.min(Math.max(cx - r.left, 40), Math.max(40, r.width - 170))}px`;
    n.style.top = `${Math.min(Math.max(cy - r.top + dy, 60), Math.max(60, r.height - 190))}px`;
  };
  const pop: EquipUi['pop'] = (text, cx, cy) => {
    const p = el('span', 'oil-pop', { 'data-equip': 'pop' });
    p.textContent = text;
    place(p, cx - 60, cy, -70);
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
  const check: EquipUi['check'] = (cx, cy) => {
    const c = el('span', 'eq-check', { 'data-equip': 'check' });
    c.innerHTML =
      '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="var(--c-gold)" stroke="var(--c-ink)" stroke-width="4"/><path d="M13 25l8 8 14-17" fill="none" stroke="var(--c-ink)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const r = fx.getBoundingClientRect();
    c.style.left = `${cx - r.left}px`;
    c.style.top = `${cy - r.top}px`;
    fx.append(c);
    if (ctx.reducedMotion()) {
      ctx.gsap.delayedCall(1.1, () => c.remove());
      return;
    }
    ctx.gsap.fromTo(
      c,
      { scale: 0.2, opacity: 0 },
      {
        scale: 1,
        opacity: 1,
        duration: 0.28,
        ease: 'elastic.out(1, 0.5)',
        onComplete: () =>
          void ctx.gsap.to(c, {
            opacity: 0,
            y: -18,
            duration: 0.3,
            delay: 0.6,
            onComplete: () => c.remove(),
            onInterrupt: () => c.remove(),
          }),
        onInterrupt: () => c.remove(),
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
    chipRect: (part) => chips.get(part as PartId)?.getBoundingClientRect() ?? null,
    trayRect: () => tray.getBoundingClientRect(),
    mounts,
    marker,
    hand,
    pop,
    check,
    chipPulse,
    destroy() {
      ctx.gsap.killTweensOf(fx.querySelectorAll('.oil-pop, .eq-check'));
      fx.remove();
      board.remove();
    },
  };
}
