/*
 * DOM pieces shared by the final drive and safety tasks: the overlay layer
 * with glowing target markers and comic pops, the tool tray with silhouette
 * chips, and a press and hold button. Everything lives under the focus panel
 * or in one overlay layer that is removed when focus ends; listeners hang on
 * the session signal.
 */
import type { FeatureContext } from './api.ts';
import { feedback } from '../feedback/hub.ts';

export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  attrs: Record<string, string> = {},
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

export const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const SVG = (inner: string) =>
  `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${inner}</svg>`;

/** Silhouette icons for the tray chips. */
export const ICONS = {
  lamp: SVG(
    '<path d="M6 8h24l6 10H12z"/><rect x="14" y="18" width="14" height="6" rx="1"/><path d="M21 24h3v10h-3z"/><path d="M12 36h20l2 8H10z"/><path d="M38 12l6-3v3zM38 17l7 1v3zM37 8l4-5 2 3z" opacity=".6"/>',
  ),
  bottle_gear: SVG(
    '<path d="M18 4h12v8H18z"/><rect x="8" y="12" width="28" height="31" rx="4"/><path fill-rule="evenodd" d="M36 18h3a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4h-3v-3h3a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-3z"/><rect x="13" y="22" width="18" height="10" fill="var(--c-ink-2)"/>',
  ),
  bottle_engine: SVG(
    '<path fill-rule="evenodd" d="M19 3h10v6l6 6v28a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2V15l6-6z"/><rect x="13" y="24" width="22" height="10" fill="var(--c-ink-2)"/><rect x="13" y="27" width="22" height="4"/>',
  ),
  gauge: SVG(
    '<circle cx="20" cy="22" r="14"/><circle cx="20" cy="22" r="10" fill="var(--c-ink-2)"/><path d="M20 22l6-7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/><path d="M30 28l14 10-3 4-14-9z"/><rect x="38" y="36" width="7" height="8" rx="2"/>',
  ),
} as const;
export type IconId = keyof typeof ICONS;

const RING_R = 30;
const RING_LEN = 2 * Math.PI * RING_R;

export interface Marker {
  el: HTMLElement;
  show(on: boolean): void;
  isOn(): boolean;
  move(x: number, y: number): void;
  progress(p: number): void;
  hint(on: boolean): void;
  nudge(): void;
  /** Turns into a small check mark and fades. */
  done(): void;
}

export interface StageUi {
  fx: HTMLElement;
  marker(id: string): Marker;
  hideMarkers(): void;
  /** Comic pop at a client position. */
  pop(text: string, clientX: number, clientY: number): void;
  destroy(): void;
}

export function createStageUi(ctx: FeatureContext, host: HTMLElement): StageUi {
  const fx = el('div', 's2-fx', { 'aria-hidden': 'true', 'data-s2': 'fx' });
  const hud = host.querySelector('.cth-hud');
  if (hud) host.insertBefore(fx, hud);
  else host.append(fx);
  const markers = new Map<string, Marker>();

  const marker = (id: string): Marker => {
    const had = markers.get(id);
    if (had) return had;
    const m = el('div', 's2-target', {
      'data-s2': 'target',
      'data-s2-id': id,
    });
    m.innerHTML = `<svg viewBox="-38 -38 76 76"><circle class="s2-ring" r="${RING_R}"/><circle class="s2-arc" r="${RING_R}" transform="rotate(-90)" stroke-dasharray="0 ${RING_LEN}"/><path class="s2-tick" d="M-11 1l7 8 14-17" fill="none"/></svg>`;
    fx.append(m);
    const arc = m.querySelector<SVGCircleElement>('.s2-arc');
    const api: Marker = {
      el: m,
      show(on) {
        m.classList.toggle('is-on', on);
        if (on) m.classList.remove('is-done');
        if (on) feedback().target(m, 'tap');
        else feedback().untarget(m);
      },
      isOn: () => m.classList.contains('is-on'),
      move(x, y) {
        const tr = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        m.style.setProperty('--s2-t', tr);
        m.style.transform = tr;
      },
      progress(p) {
        const v = Math.min(1, Math.max(0, p));
        arc?.setAttribute(
          'stroke-dasharray',
          `${(v * RING_LEN).toFixed(1)} ${RING_LEN.toFixed(1)}`,
        );
      },
      hint: (on) => m.classList.toggle('is-hint', on),
      nudge() {
        m.classList.remove('is-nudge');
        void m.offsetWidth;
        m.classList.add('is-nudge');
        feedback().miss();
      },
      done() {
        m.classList.add('is-done');
        m.classList.remove('is-hint');
        arc?.setAttribute('stroke-dasharray', `${RING_LEN} ${RING_LEN}`);
      },
    };
    markers.set(id, api);
    return api;
  };

  const pop = (text: string, cx: number, cy: number) => {
    const r = fx.getBoundingClientRect();
    const p = el('span', 's2-pop', { 'data-s2': 'pop' });
    p.textContent = text;
    const x = Math.min(Math.max(cx - r.left, 40), Math.max(40, r.width - 170));
    const y = Math.min(Math.max(cy - r.top, 70), Math.max(70, r.height - 190));
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    fx.append(p);
    if (ctx.reducedMotion()) {
      ctx.gsap.delayedCall(0.8, () => p.remove());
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

  return {
    fx,
    marker,
    hideMarkers() {
      for (const m of markers.values()) {
        m.show(false);
        m.hint(false);
      }
    },
    pop,
    destroy() {
      ctx.gsap.killTweensOf(fx.querySelectorAll('.s2-pop'));
      ctx.gsap.killTweensOf(fx.querySelectorAll('*'));
      fx.remove();
    },
  };
}

/* ---------- tool tray ---------- */

export interface ChipHandlers<P extends string> {
  down(part: P, e: PointerEvent): void;
  click(part: P): void;
}

export interface ChipTray<P extends string> {
  el: HTMLElement;
  render(r: {
    parts: readonly P[];
    next: P | null;
    hint: boolean;
    held: P | null;
  }): void;
  chipRect(part: P): DOMRect | null;
  trayRect(): DOMRect;
  pulse(part: P): void;
}

export function createChipTray<P extends IconId>(
  ctx: FeatureContext,
  parent: HTMLElement,
  signal: AbortSignal,
  h: ChipHandlers<P>,
  label: (p: P) => string,
  longLabel: (p: P) => string,
  trayName: string,
): ChipTray<P> {
  const tray = el('div', 's2-tray', {
    role: 'group',
    'aria-label': trayName,
    'data-s2': 'tray',
  });
  parent.append(tray);
  const chips = new Map<P, HTMLButtonElement>();
  const make = (part: P) => {
    const b = el('button', 'cth-btn cth-btn--tile s2-chip', {
      type: 'button',
      'data-tray': part,
      'aria-label': longLabel(part),
    });
    b.innerHTML = `${ICONS[part]}<span>${escapeHtml(label(part))}</span>`;
    b.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        h.down(part, e);
      },
      { signal },
    );
    // Keyboard activation arrives as a click without a pointer (detail 0).
    b.addEventListener(
      'click',
      (e) => {
        if (e.detail === 0) h.click(part);
      },
      { signal },
    );
    return b;
  };
  let lastKey = '';
  return {
    el: tray,
    render(r) {
      const key = JSON.stringify([r.parts, r.next, r.hint, r.held]);
      if (key === lastKey) return;
      lastKey = key;
      const seen = new Set<P>();
      r.parts.forEach((p, i) => {
        let c = chips.get(p);
        if (!c) {
          c = make(p);
          chips.set(p, c);
        }
        seen.add(p);
        if (c.parentElement !== tray || tray.children[i] !== c)
          tray.insertBefore(c, tray.children[i] ?? null);
        c.hidden = false;
        c.classList.toggle('is-next', r.hint && p === r.next);
        c.classList.toggle('is-held', p === r.held);
      });
      for (const [p, c] of chips) if (!seen.has(p)) c.hidden = true;
      tray.hidden = r.parts.length === 0;
    },
    chipRect: (p) => chips.get(p)?.getBoundingClientRect() ?? null,
    trayRect: () => tray.getBoundingClientRect(),
    pulse(p) {
      const c = chips.get(p);
      if (!c) return;
      c.classList.remove('is-pop');
      void c.offsetWidth;
      c.classList.add('is-pop');
    },
  };
}

/* ---------- press and hold button ---------- */

export function createHoldButton(
  parent: HTMLElement,
  signal: AbortSignal,
  text: string,
  name: string,
  onDown: () => void,
  onUp: () => void,
): HTMLButtonElement {
  const b = el('button', 'cth-btn s2-hold', {
    type: 'button',
    'data-s2': name,
  });
  b.textContent = text;
  b.hidden = true;
  parent.append(b);
  b.addEventListener(
    'pointerdown',
    (e) => {
      e.preventDefault();
      try {
        b.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointers cannot always be captured */
      }
      b.classList.add('is-down');
      onDown();
    },
    { signal },
  );
  const end = () => {
    if (!b.classList.contains('is-down')) return;
    b.classList.remove('is-down');
    onUp();
  };
  b.addEventListener('pointerup', end, { signal });
  b.addEventListener('pointercancel', end, { signal });
  b.addEventListener('lostpointercapture', end, { signal });
  b.addEventListener(
    'keydown',
    (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        b.classList.add('is-down');
        onDown();
      }
    },
    { signal },
  );
  b.addEventListener(
    'keyup',
    (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        end();
      }
    },
    { signal },
  );
  b.addEventListener('blur', end, { signal });
  return b;
}
