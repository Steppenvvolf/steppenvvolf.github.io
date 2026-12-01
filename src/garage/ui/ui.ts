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
  onSelect(): void;
}

export interface FocusPanelSpec {
  title: string;
  instruction: string;
  /** A highlighted line, for example a story sentence. */
  quote?: string;
  steps?: FocusStep[];
  help?: string;
  onBack(): void;
}

export interface FocusPanel {
  open(spec: FocusPanelSpec): void;
  update(patch: Partial<FocusPanelSpec>): void;
  close(): void;
  isOpen(): boolean;
  /** Free area between the instruction and the step buttons for task specific DOM. */
  custom: HTMLElement;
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
  setPrompt(label: string | null, device: InputDevice): void;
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
      fHelpText.hidden = !fHelpText.hidden;
      fHelp.setAttribute('aria-expanded', String(!fHelpText.hidden));
    },
    { attrs: { 'data-focus': 'help', 'aria-expanded': 'false' } },
  );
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
    h('div', { class: 'cth-focus-head' }, fBack, fTitle, fHelp),
    fQuote,
    fText,
    fHelpText,
    fCustom,
    fSteps,
  );
  focusEl.hidden = true;
  let spec: FocusPanelSpec | null = null;

  const renderFocus = (keepFocusId?: string | null) => {
    if (!spec) return;
    fTitle.textContent = spec.title;
    fText.textContent = spec.instruction;
    fQuote.textContent = spec.quote ?? '';
    fQuote.hidden = !spec.quote;
    fHelp.hidden = !spec.help;
    fHelpText.textContent = spec.help ?? '';
    fSteps.replaceChildren(
      ...(spec.steps ?? []).map((s) => {
        const b = button(s.label, s.onSelect, {
          class: s.primary ? 'cth-btn--primary' : '',
          attrs: { 'data-step': s.id },
        });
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
      fHelpText.hidden = true;
      fHelp.setAttribute('aria-expanded', 'false');
      fCustom.replaceChildren();
      focusEl.hidden = false;
      renderFocus();
      const first =
        fSteps.querySelector<HTMLElement>('button:not([disabled])') ?? fBack;
      first.focus({ preventScroll: true });
    },
    update(patch) {
      if (!spec) return;
      const active = document.activeElement;
      const id =
        active instanceof HTMLElement && fSteps.contains(active)
          ? active.dataset.step
          : null;
      spec = { ...spec, ...patch };
      renderFocus(id);
    },
    close() {
      spec = null;
      focusEl.hidden = true;
      fCustom.replaceChildren();
      fSteps.replaceChildren();
    },
    isOpen: () => spec !== null,
    custom: fCustom,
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
  );
  const modalLayer = h('div', { class: 'cth-modals' });
  root.append(hud, fadeEl, live, modalLayer);
  const modals = createModalStack(root, modalLayer, signal);

  let mode: UiMode = 'menu';
  root.dataset.mode = mode;
  let lastAnnounce = '';
  let lastAnnounceAt = 0;
  let captionToken = 0;
  let savedToken = 0;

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
    setTouch(on) {
      root.classList.toggle('cth--touch', on);
    },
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
