/*
 * DOM interface over the canvas: HUD, prompt, objective line, toasts, live
 * region, touch controls, the focus panel and the fade used by station
 * travel. Real buttons, real focus, no text drawn into the canvas.
 */
import { createDom } from './dom.ts';
import type { Dom } from './dom.ts';
import { createModalStack } from './modal.ts';
import type { ModalStack } from './modal.ts';
import type { Translate } from '../types.ts';
import type { InputDevice } from '../input/router.ts';

export type UiMode = 'menu' | 'explore' | 'focus';

export interface FocusStep {
  id: string;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  /** Busy: looks disabled and says so (aria-disabled) but keeps keyboard focus, so a re-render never steals it. */
  soft?: boolean;
  /** Toggle state, rendered as aria-pressed. */
  pressed?: boolean;
  /** Stays on the minimised card (primary steps and Hint always do). Without any flagged step, all stay. */
  mini?: boolean;
  /** A short mark shown instead of the label on the minimised card (the label stays the accessible name). */
  icon?: string;
  onSelect(): void;
}

export interface FocusPanelSpec {
  title: string;
  instruction: string;
  /** A highlighted line, for example a story sentence. */
  quote?: string;
  steps?: FocusStep[];
  help?: string;
  /** One short line for the minimised card. Default: the first sentence of `instruction`. */
  summary?: string;
  /** A compact progress line under it (optional: a task may show its own step dots instead). */
  progress?: string;
  /** The panel opens as a small card. Default: yes, unless it has a `quote` (a story page). */
  mini?: boolean;
  onBack(): void;
}

export interface FocusPanel {
  open(spec: FocusPanelSpec): void;
  /**
   * Patch the panel. A changed `instruction` means a step moved on: an expanded panel then minimises
   * again, unless `keepOpen` is set. A patch of only `summary` / `progress` is a cheap text swap.
   */
  update(patch: Partial<FocusPanelSpec>, opts?: { keepOpen?: boolean }): void;
  close(): void;
  isOpen(): boolean;
  /** Show the whole panel (the toggle, Help and Hint do this). */
  expand(): void;
  /** Back to the small card (the next action in the view, Escape, a finished step). */
  minimise(): void;
  /** True while the small card is showing. */
  isMini(): boolean;
  /** Free area between the instruction and the step buttons for task specific DOM. */
  custom: HTMLElement;
  /** The main action of the open panel: its label, and whether it is held back right now. */
  primary(): { label: string; held: boolean } | null;
}

export interface UiOptions {
  root: HTMLElement;
  signal: AbortSignal;
  t: Translate;
  title: string;
  onPrompt(): void;
  onHint(): void;
  onStations(): void;
  onNotebook(): void;
  onSound(): void;
  onPause(): void;
}

export interface Ui {
  dom: Dom;
  hud: HTMLElement;
  joystick: HTMLElement;
  joystickKnob: HTMLElement;
  modals: ModalStack;
  focusPanel: FocusPanel;
  setMode(mode: UiMode): void;
  mode(): UiMode;
  setTouch(on: boolean): void;
  /** True when the touch controls are on: the wording of instructions follows it. */
  isTouch(): boolean;
  setPrompt(label: string | null, device: InputDevice): void;
  /**
   * The centre dot: it hides while the mouse cursor is the aim (cursor non null) and shows the
   * targeted state when the aim is on something usable.
   */
  setAim(cursor: { x: number; y: number } | null, targeted: boolean): void;
  /**
   * Where the prompt sits: client pixels of the bottom centre of the targeted object's projected bounds (it hangs 48 px
   * below it, so it never covers the object), or null for the view centre. Ignored while the pointer is over the HUD, so the
   * prompt never runs away from the pointer that is about to press it.
   */
  setPromptAnchor(point: { x: number; y: number } | null): void;
  /** True while the pointer is over a HUD control (prompt, bars, buttons). */
  hudHot(): boolean;
  setObjective(title: string, detail?: string): void;
  setNotebookCount(done: number, total: number): void;
  setMuted(muted: boolean): void;
  setHintVisible(on: boolean): void;
  caption(text: string, ms?: number): void;
  hideCaption(): void;
  toast(text: string, ms?: number): void;
  /** Screen reader announcement (polite), throttled to distinct messages. */
  announce(text: string): void;
  flashSaved(): void;
  /** A hard cut just happened: start covered and fade back out. Instant when asked. */
  coverCut(instant: boolean): void;
  /** Cover the view, run `mid`, uncover. Instant when asked. */
  fade(mid: () => void, instant: boolean): void;
  applyDisplay(textScale: number, reducedMotion: boolean): void;
  later(fn: () => void, ms: number): void;
}

export function createUi(o: UiOptions): Ui {
  const { root, signal, t } = o;
  const dom = createDom(signal);
  const { h, button } = dom;
  const timers = new Set<number>();
  // Last notebook count shown (-1: none yet, so the first paint never pulses).
  let shownDone = -1;
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      if (!signal.aborted) fn();
    }, ms);
    timers.add(id);
  };
  signal.addEventListener(
    'abort',
    () => {
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
    { once: true },
  );

  /* ---------- HUD ---------- */
  const stationsBtn = button(t('ui.stations'), o.onStations, {
    attrs: { 'data-hud': 'stations' },
  });
  const notebookBtn = button(t('ui.notebook'), o.onNotebook, {
    attrs: { 'data-hud': 'notebook' },
  });
  const soundBtn = button(t('ui.sound.on'), o.onSound, {
    attrs: { 'data-hud': 'sound' },
  });
  const pauseBtn = button(t('ui.pause'), o.onPause, {
    attrs: { 'data-hud': 'pause' },
  });
  const top = h(
    'div',
    { class: 'cth-top' },
    h('p', { class: 'cth-title', text: o.title }),
    stationsBtn,
    notebookBtn,
    soundBtn,
    pauseBtn,
  );
  const reticle = h('div', {
    class: 'cth-reticle',
    attrs: { 'aria-hidden': 'true' },
  });
  const prompt = button('', o.onPrompt, {
    class: 'cth-prompt',
    attrs: { 'data-hud': 'prompt' },
  });
  prompt.hidden = true;
  const captionEl = h('p', {
    class: 'cth-caption is-out',
    attrs: { 'data-hud': 'caption' },
  });
  captionEl.hidden = true;
  const objectiveEl = h('p', {
    class: 'cth-objective',
    attrs: { 'data-hud': 'objective' },
  });
  const hintBtn = button(t('ui.hint'), o.onHint, {
    attrs: { 'data-hud': 'hint' },
  });
  const bottom = h('div', { class: 'cth-bottom' }, objectiveEl, hintBtn);
  const toasts = h('div', {
    class: 'cth-toasts',
    attrs: { 'aria-hidden': 'true' },
  });
  const saved = h('p', {
    class: 'cth-saved',
    text: t('ui.saved'),
    attrs: { 'aria-hidden': 'true' },
  });
  const knob = h('div', { class: 'cth-stick-knob' });
  const stick = h(
    'div',
    {
      class: 'cth-stick',
      attrs: { 'aria-hidden': 'true', 'data-hud': 'stick' },
    },
    knob,
  );
  const interact = button(t('ui.interact'), o.onPrompt, {
    class: 'cth-interact cth-btn--primary',
    attrs: { 'data-hud': 'interact' },
  });
  interact.disabled = true;

  /* ---------- focus panel ---------- */
  const fTitle = h('h2', { class: 'cth-focus-title' });
  const fBack = button(t('ui.back'), () => spec?.onBack(), {
    attrs: { 'data-focus': 'back' },
  });
  const fHelp = button(
    t('ui.help'),
    () => {
      if (!spec?.help) return;
      focusPanel.expand();
      fHelpText.hidden = !fHelpText.hidden;
      fHelp.setAttribute('aria-expanded', String(!fHelpText.hidden));
    },
    { attrs: { 'data-focus': 'help', 'aria-expanded': 'false' } },
  );
  const fMore = h(
    'button',
    {
      type: 'button',
      class: 'cth-btn cth-focus-more',
      attrs: { 'data-focus': 'more', 'aria-expanded': 'false' },
      on: { click: () => (mini ? focusPanel.expand() : focusPanel.minimise()) },
    },
    h('span', { class: 'cth-more-text', text: t('ui.more') }),
  );
  // The minimised card shows this line and the progress; the full instruction stays in the page for screen readers.
  const fLine = h('p', {
    class: 'cth-focus-line',
    attrs: { 'aria-hidden': 'true', 'data-focus': 'line' },
  });
  const fProg = h('p', {
    class: 'cth-focus-prog',
    attrs: { 'aria-hidden': 'true', 'data-focus': 'progress' },
  });
  const fQuote = h('p', { class: 'cth-focus-text cth-focus-quote' });
  const fText = h('p', {
    class: 'cth-focus-text',
    attrs: { 'data-focus': 'instruction' },
  });
  const fHelpText = h('p', { class: 'cth-focus-text cth-note' });
  const fCustom = h('div', { class: 'cth-focus-custom' });
  const fSteps = h('div', {
    class: 'cth-focus-steps',
    attrs: { 'data-focus': 'steps' },
  });
  const focusEl = h(
    'section',
    {
      class: 'cth-focus',
      attrs: { 'aria-label': t('ui.objective'), 'data-hud': 'focus' },
    },
    h('div', { class: 'cth-focus-head' }, fBack, fTitle, fHelp, fMore),
    fQuote,
    fText,
    fLine,
    fProg,
    fHelpText,
    fCustom,
    fSteps,
  );
  focusEl.hidden = true;
  let spec: FocusPanelSpec | null = null;
  // The compact state: every panel that can open as a small card does, and the player asks for the rest.
  let mini = true;
  let compact = true;
  let expandedAt = -1e9;
  const firstSentence = (text: string) => {
    const m = /^.*?[.!?](?=\s|$)/.exec(text.trim());
    return (m ? m[0] : text).trim();
  };
  const paintMini = () => {
    const on = compact && mini;
    focusEl.classList.toggle('cth-focus--mini', on);
    focusEl.dataset.compact = compact ? (mini ? 'mini' : 'full') : 'off';
    fMore.hidden = !compact;
    fMore.setAttribute('aria-expanded', String(!on));
    fMore.title = t(on ? 'ui.more.hint' : 'ui.less.hint');
    const label = fMore.querySelector('.cth-more-text');
    if (label) label.textContent = t(on ? 'ui.more' : 'ui.less');
    if (on) {
      fHelpText.hidden = true;
      fHelp.setAttribute('aria-expanded', 'false');
    }
  };

  const paintLine = () => {
    if (!spec) return;
    const line = spec.summary ?? firstSentence(spec.instruction);
    if (fLine.textContent !== line) fLine.textContent = line;
    fLine.title = line;
    const p = spec.progress ?? '';
    if (fProg.textContent !== p) fProg.textContent = p;
    fProg.hidden = p === '';
  };

  const renderFocus = (keepFocusId?: string | null) => {
    if (!spec) return;
    fTitle.textContent = spec.title;
    fText.textContent = spec.instruction;
    paintLine();
    fQuote.textContent = spec.quote ?? '';
    fQuote.hidden = !spec.quote;
    fHelp.hidden = !spec.help;
    fHelpText.textContent = spec.help ?? '';
    const list = spec.steps ?? [];
    const keep = (s: FocusStep) => !!s.primary || !!s.mini || s.id === 'hint';
    const anyKept = list.some(keep);
    fSteps.replaceChildren(
      ...list.map((s) => {
        const onSelect =
          s.id === 'hint'
            ? () => {
                s.onSelect();
                focusPanel.expand();
              }
            : s.onSelect;
        const b = button(s.icon ? '' : s.label, onSelect, {
          class: `${s.primary ? 'cth-btn--primary' : ''}${!anyKept || keep(s) ? ' cth-step--mini' : ''}`.trim(),
          attrs: { 'data-step': s.id },
        });
        if (s.primary) b.title = s.label;
        if (s.icon) {
          b.append(
            h('span', { class: 'cth-step-full', text: s.label }),
            h('span', {
              class: 'cth-step-icon',
              text: s.icon,
              attrs: { 'aria-hidden': 'true' },
            }),
          );
          b.setAttribute('aria-label', s.label);
          b.title = s.label;
        }
        if (s.disabled) b.disabled = true;
        if (s.soft) b.setAttribute('aria-disabled', 'true');
        if (s.pressed !== undefined)
          b.setAttribute('aria-pressed', String(s.pressed));
        return b;
      }),
    );
    if (keepFocusId) {
      const again = fSteps.querySelector<HTMLElement>(
        `[data-step="${keepFocusId}"]:not([disabled])`,
      );
      (again ?? fBack).focus({ preventScroll: true });
    }
  };

  const focusPanel: FocusPanel = {
    open(next) {
      spec = next;
      compact = next.mini ?? !next.quote;
      mini = true;
      paintMini();
      fHelpText.hidden = true;
      fHelp.setAttribute('aria-expanded', 'false');
      fCustom.replaceChildren();
      focusEl.hidden = false;
      renderFocus();
      const first =
        fSteps.querySelector<HTMLElement>('button:not([disabled])') ?? fBack;
      first.focus({ preventScroll: true });
    },
    update(patch, opts) {
      if (!spec) return;
      const keys = Object.keys(patch);
      if (keys.length > 0 && keys.every((k) => k === 'summary' || k === 'progress')) {
        spec = { ...spec, ...patch };
        paintLine();
        return;
      }
      // A new instruction is the next step: an expanded panel goes back to the small card (not right after the player opened it).
      const stepMoved =
        patch.instruction !== undefined && patch.instruction !== spec.instruction;
      if (
        stepMoved &&
        !opts?.keepOpen &&
        compact &&
        !mini &&
        performance.now() - expandedAt > 700
      ) {
        mini = true;
        paintMini();
      }
      const active = document.activeElement;
      const id =
        active instanceof HTMLElement && fSteps.contains(active)
          ? active.dataset.step
          : null;
      spec = { ...spec, ...patch };
      renderFocus(id);
    },
    expand() {
      if (!spec || !compact || !mini) return;
      mini = false;
      expandedAt = performance.now();
      paintMini();
    },
    minimise() {
      if (!spec || !compact || mini) return;
      mini = true;
      paintMini();
      // A control that went out of sight cannot keep focus: the toggle takes it.
      const a = document.activeElement;
      if (
        a instanceof HTMLElement &&
        focusEl.contains(a) &&
        a.getClientRects().length === 0
      )
        fMore.focus({ preventScroll: true });
    },
    isMini: () => compact && mini,
    close() {
      spec = null;
      focusEl.hidden = true;
      fCustom.replaceChildren();
      fSteps.replaceChildren();
    },
    isOpen: () => spec !== null,
    custom: fCustom,
    primary() {
      const s = spec?.steps?.find((x) => x.primary);
      return s ? { label: s.label, held: !!s.disabled || !!s.soft } : null;
    },
  };

  const live = h('div', {
    class: 'cth-sr',
    attrs: { 'aria-live': 'polite', role: 'status', 'data-hud': 'live' },
  });
  const fadeEl = h('div', {
    class: 'cth-fade',
    attrs: { 'aria-hidden': 'true' },
  });
  const hud = h(
    'div',
    { class: 'cth-hud' },
    top,
    reticle,
    prompt,
    captionEl,
    toasts,
    saved,
    bottom,
    stick,
    interact,
    focusEl,
    // Tab past the last control comes back to the view: the keyboard stays inside the game.
    h('span', {
      class: 'cth-sr',
      attrs: { tabindex: '0', 'data-hud': 'sentinel' },
      on: {
        focus: () => root.querySelector<HTMLElement>('.cth-canvas')?.focus({ preventScroll: true }),
      },
    }),
  );
  // :hover is always current (a control hidden under a resting pointer stops matching). On touch screens
  // it sticks to the last tapped element, so there it never counts.
  const hoverCapable = window.matchMedia('(hover: hover)');
  const overHud = () =>
    hoverCapable.matches && hud.querySelector(':hover') !== null;
  const modalLayer = h('div', { class: 'cth-modals' });
  root.append(hud, fadeEl, live, modalLayer);
  // The label of a tool tile that is in the hand (CSS content) and the live height of the focus panel,
  // for the pages that must stay clear of it.
  root.style.setProperty('--held-label', JSON.stringify(t('ui.inHand')));
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() =>
      root.style.setProperty(
        '--cth-focus-h',
        focusEl.hidden ? '0px' : `${Math.ceil(focusEl.getBoundingClientRect().height)}px`,
      ),
    );
    ro.observe(focusEl);
    signal.addEventListener('abort', () => ro.disconnect(), { once: true });
  }
  // The canvas focus ring is for keyboard users: Tab turns it on, any pointer press turns it off.
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Tab') root.classList.add('cth--kb');
    },
    { signal, capture: true },
  );
  document.addEventListener(
    'pointerdown',
    () => root.classList.remove('cth--kb'),
    { signal, capture: true },
  );
  const modals = createModalStack(root, modalLayer, signal);

  // The expanded panel goes back to the small card on the next action in the view (the canvas, a marker, the
  // spray button: anything outside the panel, the top buttons and the dialogs), and on Escape before Escape leaves.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (focusPanel.isMini() || !focusPanel.isOpen()) return;
      const tg = e.target;
      if (!(tg instanceof Element) || !root.contains(tg)) return;
      if (tg.closest('.cth-focus, .cth-top, .cth-modals, .cth-bottom')) return;
      focusPanel.minimise();
    },
    { signal, capture: true },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !focusPanel.isOpen() || focusPanel.isMini()) return;
      if (modals.isOpen()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) focusPanel.minimise();
    },
    { signal, capture: true },
  );
  // A tool tile on the small card has no visible name: the title carries it (the aria-label is already there).
  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(() => {
      for (const b of fCustom.querySelectorAll<HTMLElement>('.cth-btn--tile[aria-label]:not([title])'))
        b.title = b.getAttribute('aria-label') ?? '';
    });
    mo.observe(fCustom, { childList: true, subtree: true });
    signal.addEventListener('abort', () => mo.disconnect(), { once: true });
  }

  let mode: UiMode = 'menu';
  root.dataset.mode = mode;
  let lastAnnounce = '';
  let lastAnnounceAt = 0;
  let captionToken = 0;
  let savedToken = 0;
  let anchorKey = '';

  return {
    dom,
    hud,
    joystick: stick,
    joystickKnob: knob,
    modals,
    focusPanel,
    later,
    setMode(next) {
      mode = next;
      root.dataset.mode = next;
    },
    mode: () => mode,
    isTouch: () => root.classList.contains('cth--touch'),
    setTouch(on) {
      root.classList.toggle('cth--touch', on);
    },
    setAim(cursor, targeted) {
      reticle.classList.toggle('is-hidden', cursor !== null);
      reticle.classList.toggle('is-target', targeted && cursor === null);
    },
    setPromptAnchor(point) {
      // Over a HUD control (the prompt itself) the anchor stays put.
      if (overHud()) return;
      if (point === null) {
        if (anchorKey) {
          prompt.style.removeProperty('--aim-x');
          prompt.style.removeProperty('--aim-y');
          anchorKey = '';
        }
        return;
      }
      const r = root.getBoundingClientRect();
      const x = Math.round(point.x - r.left);
      const y = Math.round(point.y - r.top);
      const key = `${x}|${y}`;
      if (key === anchorKey) return;
      anchorKey = key;
      prompt.style.setProperty('--aim-x', `${x}px`);
      prompt.style.setProperty('--aim-y', `${y}px`);
    },
    hudHot: () => overHud(),
    setPrompt(label, device) {
      interact.disabled = label === null;
      if (label === null) {
        if (document.activeElement === prompt)
          root
            .querySelector<HTMLElement>('.cth-canvas')
            ?.focus({ preventScroll: true });
        prompt.hidden = true;
        return;
      }
      const key =
        device === 'touch'
          ? 'ui.prompt.tap'
          : device === 'mouse'
            ? 'ui.prompt.click'
            : 'ui.prompt.key';
      const text = t(key, { label });
      if (prompt.textContent !== text) prompt.textContent = text;
      prompt.hidden = false;
    },
    setObjective(title, detail) {
      objectiveEl.replaceChildren(
        title,
        detail ? h('small', { text: detail }) : '',
      );
    },
    setNotebookCount(done, total) {
      notebookBtn.textContent = t('ui.notebook.count', { done, total });
      // The count ticks up visibly (a ring stays under reduced motion, the pulse is skipped there).
      if (shownDone >= 0 && done > shownDone) {
        notebookBtn.classList.add('fb-tick');
        later(() => notebookBtn.classList.remove('fb-tick'), 900);
      }
      shownDone = done;
    },
    setMuted(muted) {
      soundBtn.textContent = t(muted ? 'ui.sound.off' : 'ui.sound.on');
    },
    setHintVisible(on) {
      hintBtn.hidden = !on;
    },
    caption(text, ms = 4200) {
      const token = ++captionToken;
      captionEl.textContent = text;
      captionEl.hidden = false;
      captionEl.classList.remove('is-out');
      later(() => {
        if (token !== captionToken) return;
        captionEl.classList.add('is-out');
        later(() => {
          if (token === captionToken) captionEl.hidden = true;
        }, 450);
      }, ms);
    },
    hideCaption() {
      captionToken++;
      captionEl.classList.add('is-out');
      captionEl.hidden = true;
    },
    toast(text, ms = 4000) {
      const el = h('p', { class: 'cth-toast', text });
      toasts.append(el);
      while (toasts.children.length > 3) toasts.firstElementChild?.remove();
      later(() => el.remove(), ms);
    },
    announce(text) {
      const now = Date.now();
      if (text === lastAnnounce && now - lastAnnounceAt < 2000) return;
      lastAnnounce = text;
      lastAnnounceAt = now;
      // Clearing first makes a repeated sentence audible again.
      live.textContent = '';
      later(() => (live.textContent = text), 30);
    },
    flashSaved() {
      const token = ++savedToken;
      saved.classList.add('is-on');
      later(() => {
        if (token === savedToken) saved.classList.remove('is-on');
      }, 1200);
    },
    coverCut(instant) {
      if (instant) return;
      fadeEl.classList.add('is-cut', 'is-on');
      // Two frames: let the covered state paint, then release it so it fades out.
      later(() => {
        fadeEl.classList.remove('is-cut', 'is-on');
      }, 60);
    },
    fade(mid, instant) {
      if (instant) {
        mid();
        return;
      }
      fadeEl.classList.add('is-on');
      later(() => {
        mid();
        later(() => fadeEl.classList.remove('is-on'), 60);
      }, 150);
    },
    applyDisplay(textScale, reducedMotion) {
      root.style.setProperty('--cth-scale', String(textScale));
      root.classList.toggle('cth--rm', reducedMotion);
    },
  };
}
