/*
 * DOM side of the safety walk around: the checklist card of the focus panel
 * (a tick per check), the action buttons of the current check (the tap and
 * keyboard path of every micro interaction), the tire gauge dial readout, and
 * the overlay widgets that sit on the scene: the two mirror glasses with
 * their guide lines, the key knob, the pad wear card and the horn waves.
 * Everything lives under the focus panel or in the overlay layer, and is
 * removed when focus ends. Listeners hang on the session signal.
 */
import type { FeatureContext } from './api.ts';
import { GAUGE_SWEEP_DEG, GAUGE_ZONE, needleDeg } from './safety-model.ts';
import type { ActionId, Check, Offset } from './safety-model.ts';
import { ACTIONS, CHECKS } from './safety-model.ts';
import { el, escapeHtml } from './s2-ui.ts';

const CHECK_ICONS: Record<Check, string> = {
  tires:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="12" cy="12" r="3"/></svg>',
  brakes:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 6a6 6 0 0 1 0 12z"/></svg>',
  lights:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0-3.4 10.9V17h6.8v-3.1A6 6 0 0 0 12 3z"/><rect x="9" y="18.4" width="6" height="2.4" rx="1"/></svg>',
  mirrors:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="10" rx="8" ry="6"/><rect x="11" y="15" width="2" height="6"/></svg>',
  controls:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h14v6H3z"/><rect x="17" y="8" width="4" height="8" rx="2"/><path d="M6 6l4 3M6 18l4-3" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
};

const arcPath = (r: number, a0: number, a1: number): string => {
  const p = (a: number) => {
    const rad = (a * Math.PI) / 180;
    return `${(r * Math.sin(rad)).toFixed(2)} ${(-r * Math.cos(rad)).toFixed(2)}`;
  };
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  return `M ${p(a0)} A ${r} ${r} 0 ${large} 1 ${p(a1)}`;
};

export interface Widget {
  el: HTMLElement;
  show(on: boolean): void;
  /** Centre in overlay pixels. */
  move(x: number, y: number): void;
}

export interface MirrorGlass extends Widget {
  /** Reflection offset in pixels from the guide. */
  setOffset(o: Offset): void;
  setAligned(on: boolean): void;
  /** Glass diameter in pixels. */
  size(px: number): void;
  glint(): void;
}

export interface SafetyUi {
  card: HTMLElement;
  actions: HTMLElement;
  trayHost: HTMLElement;
  setChecks(
    done: readonly string[],
    current: Check | null,
    doneActions: ReadonlySet<ActionId>,
  ): void;
  dial: {
    show(on: boolean): void;
    set(v: number): void;
    text(s: string, green: boolean): void;
  };
  mirror(id: 'mirror_l' | 'mirror_r'): MirrorGlass;
  knob: Widget & { turn(u: number): void };
  pad: Widget & { set(u: number, ok: boolean): void };
  horn: Widget & { ring(): void };
  /** Hide every scene widget. */
  hideWidgets(): void;
  destroy(): void;
}

export function createSafetyUi(
  ctx: FeatureContext,
  board: HTMLElement,
  fx: HTMLElement,
  signal: AbortSignal,
  h: {
    pickCheck(c: Check): void;
    action(a: ActionId): void;
  },
): SafetyUi {
  const { t } = ctx;

  /* ---------- checklist card ---------- */
  const head = el('p', 's2-count', { 'data-s2': 'count' });
  const card = el('ol', 's2-card', {
    'data-s2': 'card',
    'aria-label': t('safety.list'),
  });
  const cardBtns = new Map<Check, HTMLButtonElement>();
  const subs = new Map<Check, HTMLElement>();
  for (const c of CHECKS) {
    const li = el('li');
    const b = el('button', 'cth-btn s2-check', {
      type: 'button',
      'data-check': c,
      'data-state': 'todo',
    });
    b.innerHTML = `<span class="s2-tick-box">${CHECK_ICONS[c]}</span><span class="s2-check-name">${escapeHtml(t(`safety.check.${c}`))}</span>`;
    const sub = el('span', 's2-pips');
    for (let i = 0; i < ACTIONS[c].length; i++) sub.append(el('i'));
    b.append(sub);
    b.addEventListener('click', () => h.pickCheck(c), { signal });
    li.append(b);
    card.append(li);
    cardBtns.set(c, b);
    subs.set(c, sub);
  }

  /* ---------- actions of the current check ---------- */
  const actions = el('div', 's2-acts', {
    role: 'group',
    'data-s2': 'actions',
  });
  const actBtns = new Map<ActionId, HTMLButtonElement>();
  for (const c of CHECKS)
    for (const a of ACTIONS[c]) {
      // The tire gauge has its own chip in the tray: that is its tap and keyboard path.
      if (a === 'gauge') continue;
      const b = el('button', 'cth-btn s2-act', {
        type: 'button',
        'data-action': a,
        'data-state': 'todo',
        'aria-label': t(`safety.how.${a}`),
      });
      b.textContent = t(`safety.act.${a}`);
      b.hidden = true;
      b.addEventListener('click', () => h.action(a), { signal });
      actions.append(b);
      actBtns.set(a, b);
    }
  const trayHost = el('div', 's2-trayhost');

  /* ---------- tire gauge dial ---------- */
  const dialEl = el('div', 's2-dial', { 'data-s2': 'dial' });
  dialEl.hidden = true;
  const zoneA = -GAUGE_SWEEP_DEG / 2 + GAUGE_ZONE.lo * GAUGE_SWEEP_DEG;
  const zoneB = -GAUGE_SWEEP_DEG / 2 + GAUGE_ZONE.hi * GAUGE_SWEEP_DEG;
  dialEl.innerHTML = `<svg viewBox="-52 -52 104 80" aria-hidden="true"><path class="s2-dial-track" d="${arcPath(38, -GAUGE_SWEEP_DEG / 2, GAUGE_SWEEP_DEG / 2)}"/><path class="s2-dial-zone" d="${arcPath(38, zoneA, zoneB)}"/><g class="s2-dial-needle"><line x1="0" y1="0" x2="0" y2="-34"/><circle r="4"/></g></svg><span class="s2-dial-text" aria-live="polite"></span>`;
  const needleG = dialEl.querySelector<SVGGElement>('.s2-dial-needle');
  const dialText = dialEl.querySelector<HTMLElement>('.s2-dial-text');
  const dial: SafetyUi['dial'] = {
    show: (on) => {
      dialEl.hidden = !on;
    },
    set(v) {
      needleG?.setAttribute('transform', `rotate(${needleDeg(v).toFixed(1)})`);
      dialEl.dataset.needle = v.toFixed(2);
    },
    text(s, green) {
      if (dialText && dialText.textContent !== s) dialText.textContent = s;
      dialEl.classList.toggle('is-green', green);
    },
  };
  dial.set(0);
  dial.text(t('safety.gaugeIdle'), false);

  const top = el('div', 's2-top');
  top.append(card, head);
  const work = el('div', 's2-work');
  work.append(actions, trayHost, dialEl);
  board.append(top, work);

  const setChecks: SafetyUi['setChecks'] = (done, current, doneActions) => {
    let n = 0;
    for (const c of CHECKS) {
      const b = cardBtns.get(c) as HTMLButtonElement;
      const isDone = done.includes(c);
      if (isDone) n++;
      const st = isDone ? 'done' : c === current ? 'current' : 'todo';
      if (b.dataset.state !== st) b.dataset.state = st;
      b.setAttribute('aria-pressed', c === current ? 'true' : 'false');
      const sub = subs.get(c) as HTMLElement;
      ACTIONS[c].forEach((a, i) => {
        const pip = sub.children[i] as HTMLElement;
        const on = isDone || doneActions.has(a);
        if (pip.dataset.on !== (on ? '1' : '0'))
          pip.dataset.on = on ? '1' : '0';
      });
    }
    head.textContent = t('safety.count', { n, total: CHECKS.length });
    for (const [a, b] of actBtns) {
      const cc = CHECKS.find((c) =>
        (ACTIONS[c] as readonly ActionId[]).includes(a),
      ) as Check;
      b.hidden = !(current !== null && cc === current);
      const st = doneActions.has(a) || done.includes(cc) ? 'done' : 'todo';
      if (b.dataset.state !== st) b.dataset.state = st;
      b.setAttribute('aria-disabled', st === 'done' ? 'true' : 'false');
    }
    dialEl.hidden = current !== 'tires';
  };

  /* ---------- overlay widgets ---------- */
  const place = (e: HTMLElement, x: number, y: number, extra = '') => {
    e.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) ${extra}`;
  };
  const widget = (e: HTMLElement): Widget => {
    fx.append(e);
    return {
      el: e,
      show: (on) => e.classList.toggle('is-on', on),
      move: (x, y) => place(e, x, y),
    };
  };

  const mirrorWidget = (id: 'mirror_l' | 'mirror_r'): MirrorGlass => {
    const g = el('div', 's2-mirror', {
      'data-s2': 'mirror',
      'data-mirror': id,
    });
    g.innerHTML = `<div class="s2-glass"><svg class="s2-refl" viewBox="-60 -60 120 120" aria-hidden="true"><path class="s2-road" d="M-60 22H60M-4 60L-1 -4M4 60L1 -4"/><circle class="s2-sun" cx="30" cy="-30" r="6"/></svg><svg class="s2-guide" viewBox="-60 -60 120 120" aria-hidden="true"><path d="M-60 22H-34M34 22H60M0 -60V-34M0 34V60"/><circle r="9" fill="none"/></svg><span class="s2-glint"></span></div><span class="s2-mirror-name">${escapeHtml(t(`safety.act.${id}`))}</span>`;
    const w = widget(g);
    const refl = g.querySelector<SVGElement>('.s2-refl') as SVGElement;
    let px = 120;
    let off: Offset = { x: 0, y: 0 };
    const paint = () => {
      // The reflection moves by pixels; the glass shows 120 units across `px` pixels.
      const k = 120 / px;
      refl.style.transform = `translate(${off.x}px, ${off.y}px)`;
      void k;
    };
    return {
      ...w,
      setOffset(o) {
        off = o;
        paint();
        g.dataset.off = `${Math.round(o.x)},${Math.round(o.y)}`;
      },
      setAligned(on) {
        g.classList.toggle('is-aligned', on);
      },
      size(p) {
        px = p;
        g.style.setProperty('--s2-glass', `${p}px`);
        paint();
      },
      glint() {
        const gl = g.querySelector('.s2-glint');
        gl?.classList.remove('is-go');
        void (gl as HTMLElement | null)?.offsetWidth;
        gl?.classList.add('is-go');
      },
    };
  };
  const mirrors = {
    mirror_l: mirrorWidget('mirror_l'),
    mirror_r: mirrorWidget('mirror_r'),
  };

  const knobEl = el('div', 's2-knob', { 'data-s2': 'knob' });
  knobEl.innerHTML = `<span class="s2-knob-off">${escapeHtml('OFF')}</span><span class="s2-knob-acc">${escapeHtml('ACC')}</span><span class="s2-knob-cap"><i></i></span>`;
  const knobW = widget(knobEl);
  const cap = knobEl.querySelector<HTMLElement>('.s2-knob-cap') as HTMLElement;
  const knob = {
    ...knobW,
    turn(u: number) {
      cap.style.transform = `rotate(${(-45 + u * 90).toFixed(1)}deg)`;
      knobEl.classList.toggle('is-acc', u > 0.5);
    },
  };
  knob.turn(0);

  const padEl = el('div', 's2-pad', { 'data-s2': 'pad' });
  padEl.innerHTML = `<span class="s2-pad-label">${escapeHtml(t('safety.act.pads'))}</span><span class="s2-pad-bar"><i></i></span><span class="s2-pad-ok">${escapeHtml(t('safety.padOk'))}</span>`;
  const padW = widget(padEl);
  const padFill = padEl.querySelector<HTMLElement>(
    '.s2-pad-bar i',
  ) as HTMLElement;
  const pad = {
    ...padW,
    set(u: number, ok: boolean) {
      padFill.style.transform = `scaleX(${Math.min(1, Math.max(0, u)).toFixed(3)})`;
      padEl.classList.toggle('is-ok', ok);
    },
  };
  pad.set(0, false);

  const hornEl = el('div', 's2-horn', { 'data-s2': 'horn' });
  hornEl.innerHTML = '<i></i><i></i><i></i>';
  const hornW = widget(hornEl);
  const horn = {
    ...hornW,
    ring() {
      hornEl.classList.remove('is-go');
      void hornEl.offsetWidth;
      hornEl.classList.add('is-go');
    },
  };

  return {
    card,
    actions,
    trayHost,
    setChecks,
    dial,
    mirror: (id) => mirrors[id],
    knob,
    pad,
    horn,
    hideWidgets() {
      mirrors.mirror_l.show(false);
      mirrors.mirror_r.show(false);
      knob.show(false);
      pad.show(false);
      horn.show(false);
    },
    destroy() {
      for (const w of [mirrors.mirror_l, mirrors.mirror_r, knob, pad, horn])
        w.el.remove();
      top.remove();
      work.remove();
    },
  };
}
