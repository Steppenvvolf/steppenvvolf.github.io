/*
 * The service log as a readable page: a notebook sheet in the DOM that lists
 * what the bike needs before the long ride. The rows come from the same
 * checklist() the in-game notebook uses (objectives, their phase and their
 * status), so the two can never disagree. The 3D book stays as it is.
 */
import type { FeatureContext } from './api.ts';
import type { ModalHandle } from '../ui/modal.ts';
import { checklist } from '../state/selectors.ts';
import type { ChecklistRow, Phase } from '../state/types.ts';

export interface LogGroup {
  phase: Phase;
  rows: ChecklistRow[];
}

/** Group the checklist rows by the phase of their objective, in config order. Pure. */
export function groupByPhase(
  rows: readonly ChecklistRow[],
  phaseOf: (id: string) => Phase | undefined,
): LogGroup[] {
  const out: LogGroup[] = [];
  for (const r of rows) {
    const phase = phaseOf(r.id);
    if (!phase) continue;
    let g = out[out.length - 1];
    if (!g || g.phase !== phase) {
      g = { phase, rows: [] };
      out.push(g);
    }
    g.rows.push(r);
  }
  return out;
}

export interface LogCard {
  /** Opens the page. `announce: false` when a message was just announced (the dialog still names itself). */
  open(opts?: { announce?: boolean }): void;
  close(): void;
  isOpen(): boolean;
}

export function createLogCard(ctx: FeatureContext, hooks: { onClose?(): void } = {}): LogCard {
  const { t } = ctx;
  let handle: ModalHandle | null = null;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const build = () => {
    const s = ctx.store.getState();
    const phases = new Map(ctx.config.objectives.map((o) => [o.id as string, o.phase as Phase]));
    const groups = groupByPhase(checklist(s, ctx.config), (id) => phases.get(id));
    const wrap = el('div', 'cth-modal');
    wrap.dataset.panel = 'servicelog';
    const page = el('div', 'cth-card lg-page');
    const titleId = `lg-title-${Math.random().toString(36).slice(2, 8)}`;
    const h = el('h2', undefined, t('servicelog.title'));
    h.id = titleId;
    wrap.setAttribute('aria-labelledby', titleId);
    const close = el('button', 'cth-btn cth-btn--paper', t('ui.close'));
    close.type = 'button';
    close.setAttribute('data-log-close', '');
    close.addEventListener('click', () => handle?.close());
    const head = el('div', 'cth-head');
    head.append(h, close);
    page.append(head, el('p', 'lg-lead', t('servicelog.lead')));
    const body = el('div', 'lg-body');
    for (const g of groups) {
      const sec = el('section', 'lg-sec');
      sec.append(el('h3', undefined, t(`phases.${g.phase}`)));
      const ul = el('ul', 'lg-rows');
      for (const r of g.rows) {
        const li = el('li');
        li.dataset.row = r.id;
        li.dataset.status = r.status;
        const box = el('span', 'lg-box');
        box.setAttribute('aria-hidden', 'true');
        const txt = el('span', 'lg-txt');
        txt.append(el('strong', undefined, t(r.titleKey)));
        const ins = t(`objectives.${r.id}.instruction`);
        if (ins !== `objectives.${r.id}.instruction`) txt.append(el('span', 'lg-ins', ins));
        const st = el('span', 'cth-sr', t(`ui.notebook.status.${r.status}`));
        li.append(box, txt, st);
        ul.append(li);
      }
      sec.append(ul);
      body.append(sec);
    }
    page.append(body);
    const foot = el('div', 'cth-row');
    const c2 = el('button', 'cth-btn cth-btn--paper cth-btn--primary', t('ui.close'));
    c2.type = 'button';
    c2.addEventListener('click', () => handle?.close());
    foot.append(c2);
    page.append(foot);
    wrap.append(page);
    return { wrap, close };
  };

  return {
    open(opts) {
      if (handle?.isOpen()) return;
      const { wrap, close } = build();
      handle = ctx.ui.modal(wrap, {
        initialFocus: close,
        onClose() {
          handle = null;
          hooks.onClose?.();
        },
      });
      ctx.disposer.add(() => handle?.close());
      if (opts?.announce !== false) ctx.ui.announce(`${t('servicelog.title')}. ${t('servicelog.lead')}`);
    },
    close() {
      handle?.close();
    },
    isOpen: () => handle?.isOpen() ?? false,
  };
}
