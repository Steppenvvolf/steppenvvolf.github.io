/*
 * Modal panels: start, notebook, station list, pause, settings, confirm and
 * the portrait notice. Each builder returns the modal handle. All of them are
 * plain DOM with real controls so keyboard and screen reader users get the
 * same game.
 */
import type { Ui } from './ui.ts';
import type { ModalHandle } from './modal.ts';
import { nextId } from './dom.ts';
import type { Translate } from '../types.ts';
import type { ChecklistRow, Settings, Status } from '../state/types.ts';

export interface PanelDeps {
  ui: Ui;
  t: Translate;
}

const MARK: Record<Status, string> = {
  locked: '·',
  available: '○',
  active: '◐',
  done: '✓',
};

export function createPanels({ ui, t }: PanelDeps) {
  const { h, button } = ui.dom;

  const card = (title: string, wide = false) => {
    const id = nextId('cth-title');
    const heading = h('h2', { id, text: title });
    const body = h('div', {
      class: `cth-card${wide ? ' cth-card--wide' : ''}`,
    });
    const el = h(
      'div',
      { class: 'cth-modal', attrs: { 'aria-labelledby': id } },
      body,
    );
    return { el, body, heading };
  };

  /** Yes / no question. Resolves false on Cancel or Escape. */
  function confirm(spec: {
    title: string;
    body: string;
    confirmLabel: string;
  }): Promise<boolean> {
    return new Promise((resolve) => {
      const { el, body, heading } = card(spec.title);
      let answer = false;
      const cancel = button(t('ui.cancel'), () => handle.close(), {
        attrs: { 'data-confirm': 'cancel' },
      });
      const yes = button(
        spec.confirmLabel,
        () => {
          answer = true;
          handle.close();
        },
        { class: 'cth-btn--primary', attrs: { 'data-confirm': 'yes' } },
      );
      body.append(
        heading,
        h('p', { text: spec.body }),
        h('div', { class: 'cth-row' }, cancel, yes),
      );
      el.dataset.panel = 'confirm';
      const handle = ui.modals.open(el, {
        initialFocus: cancel,
        onClose: () => resolve(answer),
      });
    });
  }

  function openStart(spec: {
    title: string;
    hasSavedRun: boolean;
    touch: boolean;
    notices: string[];
    onResume(): void;
    onNew(): void;
    onExit(): void;
  }): ModalHandle {
    const { el, body, heading } = card(spec.title);
    el.dataset.panel = 'start';
    const actions = h('div', { class: 'cth-row' });
    if (spec.hasSavedRun) {
      actions.append(
        button(t('ui.start.resume'), spec.onResume, {
          class: 'cth-btn--primary',
          attrs: { 'data-start': 'resume' },
        }),
        button(t('ui.start.new'), spec.onNew, {
          attrs: { 'data-start': 'new' },
        }),
      );
    } else {
      actions.append(
        button(t('ui.start.begin'), spec.onNew, {
          class: 'cth-btn--primary',
          attrs: { 'data-start': 'new' },
        }),
      );
    }
    actions.append(
      button(t('ui.exit'), spec.onExit, {
        class: 'cth-btn--quiet',
        attrs: { 'data-start': 'exit' },
      }),
    );
    body.append(
      heading,
      h('p', { class: 'cth-strong', text: t('ui.start.lead') }),
      h('p', {
        text: t(
          spec.touch ? 'ui.start.controlsTouch' : 'ui.start.controlsKeyboard',
        ),
      }),
      ...spec.notices.map((n) =>
        h('p', {
          class: 'cth-strong',
          text: n,
          attrs: { 'data-start': 'notice' },
        }),
      ),
      actions,
    );
    return ui.modals.open(el, { dismissable: false });
  }

  function openStations(spec: {
    stations: {
      id: string;
      name: string;
      pois: { id: string; name: string }[];
    }[];
    onStation(id: string): void;
    onPoi(id: string): void;
  }): ModalHandle {
    const { el, body, heading } = card(t('ui.stations.title'), true);
    el.dataset.panel = 'stations';
    const list = h(
      'ul',
      { class: 'cth-stations' },
      ...spec.stations.map((s) => {
        // A point that only repeats its station's name is not listed twice: the one button goes to that point.
        const same = s.pois.find((p) => p.name === s.name);
        return h(
          'li',
          {},
          button(
            s.name,
            () => (same ? spec.onPoi(same.id) : spec.onStation(s.id)),
            {
              attrs: {
                'data-station': s.id,
                ...(same ? { 'data-poi': same.id } : {}),
              },
            },
          ),
          ...s.pois
            .filter((p) => p !== same)
            .map((p) =>
              button(p.name, () => spec.onPoi(p.id), {
                class: 'cth-btn--sub',
                attrs: { 'data-poi': p.id },
              }),
            ),
        );
      }),
    );
    const close = button(t('ui.close'), () => handle.close(), {
      attrs: { 'data-close': '' },
    });
    body.append(
      h('div', { class: 'cth-head' }, heading, close),
      h('p', { text: t(ui.isTouch() ? 'ui.stations.leadTouch' : 'ui.stations.lead') }),
      list,
    );
    const handle = ui.modals.open(el, {
      initialFocus: list.querySelector('button'),
    });
    return handle;
  }

  function openNotebook(spec: {
    chapter: string;
    next: string;
    revealed: boolean;
    rows: ChecklistRow[];
    discoveries: { done: number; total: number };
  }): ModalHandle {
    const { el, body, heading } = card(t('ui.notebook'), true);
    el.dataset.panel = 'notebook';
    const row = (r: ChecklistRow, child = false): HTMLElement => {
      const li = h(
        'li',
        {
          attrs: {
            'data-status': r.status,
            'data-row': r.id,
            ...(child ? { 'data-child': '' } : {}),
          },
        },
        h('span', {
          class: 'cth-mark',
          text: MARK[r.status],
          attrs: { 'aria-hidden': 'true' },
        }),
        h('span', { text: t(r.titleKey) }),
        h('span', {
          class: 'cth-state',
          text:
            t(`ui.notebook.status.${r.status}`) +
            (r.progress.total > 1
              ? ` ${r.progress.done}/${r.progress.total}`
              : ''),
        }),
      );
      // A task in progress lists its steps with their checkmarks.
      if (!child && r.status === 'active' && r.children?.length)
        li.append(
          h(
            'ul',
            { class: 'cth-sub' },
            ...r.children.map((c) => row(c, true)),
          ),
        );
      return li;
    };
    const close = button(t('ui.close'), () => handle.close(), {
      attrs: { 'data-close': '' },
    });
    body.append(
      h('div', { class: 'cth-head' }, heading, close),
      h(
        'p',
        {},
        h('span', {
          class: 'cth-strong',
          text: `${t('ui.notebook.chapter')}: `,
        }),
        spec.chapter,
      ),
      h(
        'p',
        { attrs: { 'data-notebook': 'next' } },
        h('span', { class: 'cth-strong', text: `${t('ui.notebook.next')}: ` }),
        spec.next,
      ),
    );
    if (spec.revealed) {
      body.append(
        h(
          'ul',
          { class: 'cth-check', attrs: { 'data-notebook': 'rows' } },
          ...spec.rows.map((r) => row(r)),
        ),
      );
    } else {
      body.append(
        h('p', {
          class: 'cth-note',
          text: t('ui.notebook.locked'),
          attrs: { 'data-notebook': 'locked' },
        }),
      );
    }
    body.append(
      h('p', {
        class: 'cth-note',
        text: t('ui.notebook.discoveries', spec.discoveries),
      }),
    );
    const handle = ui.modals.open(el, { initialFocus: close });
    return handle;
  }

  function openPause(spec: {
    notice?: string;
    onResume(): void;
    onSettings(): void;
    onRestart(): void;
    onExit(): void;
    onClose(): void;
  }): ModalHandle {
    const { el, body, heading } = card(t('ui.pause.title'));
    el.dataset.panel = 'pause';
    const resume = button(t('ui.pause.resume'), spec.onResume, {
      class: 'cth-btn--primary',
      attrs: { 'data-pause': 'resume' },
    });
    body.append(
      heading,
      spec.notice
        ? h('p', {
            class: 'cth-strong',
            text: spec.notice,
            attrs: { 'data-pause': 'notice' },
          })
        : '',
      h(
        'div',
        { class: 'cth-stack' },
        resume,
        button(t('ui.pause.settings'), spec.onSettings, {
          attrs: { 'data-pause': 'settings' },
        }),
        button(t('ui.pause.restart'), spec.onRestart, {
          attrs: { 'data-pause': 'restart' },
        }),
        button(t('ui.exit'), spec.onExit, { attrs: { 'data-pause': 'exit' } }),
      ),
    );
    return ui.modals.open(el, { initialFocus: resume, onClose: spec.onClose });
  }

  function openSettings(spec: {
    settings: Settings;
    onChange(next: Settings): void;
  }): ModalHandle {
    const { el, body, heading } = card(t('ui.settings.title'), true);
    el.dataset.panel = 'settings';
    let cur = { ...spec.settings };
    const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
      cur = { ...cur, [key]: value };
      spec.onChange(cur);
    };

    const range = (
      key:
        | 'lookSensitivity'
        | 'touchLookSensitivity'
        | 'fov'
        | 'masterVolume'
        | 'musicVolume'
        | 'sfxVolume',
      label: string,
      min: number,
      max: number,
      step: number,
      /** Shows the value with its unit next to the label and in aria-valuetext. */
      fmt?: (v: number) => string,
    ) => {
      const id = nextId('cth-f');
      const shown = fmt ? h('span', { class: 'cth-field-value', attrs: { 'aria-hidden': 'true' } }) : null;
      const show = (v: number) => {
        if (!fmt || !shown) return;
        shown.textContent = fmt(v);
        input.setAttribute('aria-valuetext', fmt(v));
      };
      const input = h('input', {
        id,
        type: 'range',
        attrs: {
          min: String(min),
          max: String(max),
          step: String(step),
          'data-setting': key,
        },
        on: {
          input: () => {
            show(Number(input.value));
            set(key, Number(input.value));
          },
        },
      });
      input.value = String(cur[key]);
      show(Number(input.value));
      return h(
        'div',
        { class: 'cth-field' },
        h('label', { attrs: { for: id } }, label, shown ?? ''),
        input,
      );
    };
    const check = (
      key:
        | 'invertY'
        | 'pointerLock'
        | 'cameraShake'
        | 'hints'
        | 'assisted'
        | 'haptics'
        | 'muted',
      label: string,
    ) => {
      const id = nextId('cth-f');
      const input = h('input', {
        id,
        type: 'checkbox',
        attrs: { 'data-setting': key },
        on: { change: () => set(key, input.checked) },
      });
      input.checked = cur[key];
      return h(
        'div',
        { class: 'cth-field cth-field--inline' },
        input,
        h('label', { text: label, attrs: { for: id } }),
      );
    };
    const select = <K extends 'textScale' | 'reducedMotion' | 'quality'>(
      key: K,
      label: string,
      options: readonly Settings[K][],
      labelKey: string,
    ) => {
      const id = nextId('cth-f');
      const el2 = h(
        'select',
        {
          id,
          attrs: { 'data-setting': key },
          on: {
            change: () => {
              const picked = options.find((v) => String(v) === el2.value);
              if (picked !== undefined) set(key, picked);
            },
          },
        },
        ...options.map((v) =>
          h('option', {
            text: t(`${labelKey}.${v}`),
            attrs: { value: String(v) },
          }),
        ),
      );
      el2.value = String(cur[key]);
      return h(
        'div',
        { class: 'cth-field' },
        h('label', { text: label, attrs: { for: id } }),
        el2,
      );
    };
    const touch = ui.isTouch();
    const times = (v: number) => `${+v.toFixed(2)}\u00d7`;
    const percent = (v: number) => `${Math.round(v * 100)}%`;
    const group = (legend: string, ...kids: (HTMLElement | string)[]) =>
      h('fieldset', {}, h('legend', { text: legend }), ...kids);

    const close = button(t('ui.close'), () => handle.close(), {
      attrs: { 'data-close': '' },
    });
    body.append(
      h('div', { class: 'cth-head' }, heading, close),
      group(
        t('ui.settings.controls'),
        // Only the controls of the device in use: a phone has no mouse look, a desktop has no touch look.
        touch
          ? range(
              'touchLookSensitivity',
              t('ui.settings.touchSensitivity'),
              0.25,
              3,
              0.05,
              times,
            )
          : range('lookSensitivity', t('ui.settings.sensitivity'), 0.25, 3, 0.05, times),
        check('invertY', t('ui.settings.invertY')),
        touch ? '' : check('pointerLock', t('ui.settings.pointerLock')),
      ),
      group(
        t('ui.settings.display'),
        range('fov', t('ui.settings.fov'), 60, 110, 1, (v) => `${v}\u00b0`),
        select(
          'textScale',
          t('ui.settings.textSize'),
          [1, 1.15, 1.3] as const,
          'ui.settings.textSize',
        ),
        select(
          'reducedMotion',
          t('ui.settings.reducedMotion'),
          ['system', 'on', 'off'] as const,
          'ui.settings.reducedMotion',
        ),
        check('cameraShake', t('ui.settings.cameraShake')),
        select(
          'quality',
          t('ui.settings.quality'),
          ['auto', 'low', 'high'] as const,
          'ui.settings.quality',
        ),
      ),
      group(
        t('ui.settings.play'),
        check('hints', t('ui.settings.hints')),
        check('assisted', t('ui.settings.assisted')),
        // Vibration exists only on touch screens: the setting is shown there alone.
        touch ? check('haptics', t('ui.settings.haptics')) : '',
      ),
      group(
        t('ui.settings.audio'),
        check('muted', t('ui.settings.mute')),
        range('masterVolume', t('ui.settings.master'), 0, 1, 0.05, percent),
        range('musicVolume', t('ui.settings.music'), 0, 1, 0.05, percent),
        range('sfxVolume', t('ui.settings.sfx'), 0, 1, 0.05, percent),
      ),
    );
    const handle = ui.modals.open(el, { initialFocus: close });
    return handle;
  }

  function openPortrait(spec: {
    onContinue(): void;
    onExit(): void;
  }): ModalHandle {
    const { el, body, heading } = card(t('ui.portrait.title'));
    el.dataset.panel = 'portrait';
    const go = button(t('ui.portrait.continue'), spec.onContinue, {
      class: 'cth-btn--primary',
      attrs: { 'data-portrait': 'continue' },
    });
    body.append(
      heading,
      h('p', { text: t('ui.portrait.body') }),
      h(
        'div',
        { class: 'cth-row' },
        go,
        button(t('ui.exitShort'), spec.onExit, {
          attrs: { 'data-portrait': 'exit' },
        }),
      ),
    );
    return ui.modals.open(el, { dismissable: false, initialFocus: go });
  }

  return {
    confirm,
    openStart,
    openStations,
    openNotebook,
    openPause,
    openSettings,
    openPortrait,
  };
}

export type Panels = ReturnType<typeof createPanels>;
