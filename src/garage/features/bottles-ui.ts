/*
 * The bottle card: a dialog on the modal stack (inert background, Tab trap,
 * Escape closes, focus goes back to where it was). Name, type, origin, a few
 * sentences and "Stefan's take". Previous and Next walk the shelf in order and
 * wrap. All words come from strings.en.bottles in content/garage.ts.
 */
import type { FeatureContext } from './api.ts';
import type { ModalHandle } from '../ui/modal.ts';
import { BOTTLE_COUNT, BOTTLE_IDS, stepBottle } from './bottles-model.ts';

export interface BottleCard {
  open(index: number): void;
  close(): void;
  isOpen(): boolean;
  index(): number;
}

export function createBottleCard(
  ctx: FeatureContext,
  labelArt: (index: number, px: number) => HTMLCanvasElement | null,
  hooks: { onShow?(index: number): void; onClose?(): void } = {},
): BottleCard {
  const { t } = ctx;
  let handle: ModalHandle | null = null;
  let cur = 0;
  let els: {
    title: HTMLElement;
    count: HTMLElement;
    art: HTMLElement;
    type: HTMLElement;
    origin: HTMLElement;
    about: HTMLElement;
    take: HTMLElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
  } | null = null;

  const mk = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const btn = (label: string, attr: string, onClick: () => void, cls = '') => {
    const b = mk('button', `cth-btn ${cls}`.trim(), label);
    b.type = 'button';
    b.setAttribute(attr, '');
    b.addEventListener('click', onClick);
    return b;
  };

  const show = (i: number) => {
    if (!els) return;
    cur = ((i % BOTTLE_COUNT) + BOTTLE_COUNT) % BOTTLE_COUNT;
    const id = BOTTLE_IDS[cur];
    const k = (f: string) => t(`bottles.${id}.${f}`);
    els.title.textContent = k('name');
    els.count.textContent = t('bottles.ui.count', { n: cur + 1, total: BOTTLE_COUNT });
    els.type.textContent = k('type');
    els.origin.textContent = k('origin');
    els.about.textContent = k('about');
    els.take.textContent = k('take');
    els.art.replaceChildren();
    const c = labelArt(cur, 220);
    if (c) {
      c.className = 'bt-art-img';
      c.setAttribute('aria-hidden', 'true');
      els.art.append(c);
    }
    els.prev.setAttribute(
      'aria-label',
      t('bottles.ui.prevNamed', { name: t(`bottles.${BOTTLE_IDS[stepBottle(cur, -1)]}.name`) }),
    );
    els.next.setAttribute(
      'aria-label',
      t('bottles.ui.nextNamed', { name: t(`bottles.${BOTTLE_IDS[stepBottle(cur, 1)]}.name`) }),
    );
    ctx.ui.announce(`${k('name')}. ${k('type')}. ${k('origin')}. ${k('about')} ${t('bottles.ui.take')} ${k('take')}`);
    hooks.onShow?.(cur);
  };

  const go = (dir: 1 | -1) => show(stepBottle(cur, dir));

  const api: BottleCard = {
    open(index) {
      if (handle?.isOpen()) {
        show(index);
        return;
      }
      const wrap = mk('div', 'cth-modal');
      wrap.dataset.panel = 'bottle';
      const card = mk('div', 'cth-card bt-card');
      const titleId = `bt-title-${Math.random().toString(36).slice(2, 8)}`;
      const title = mk('h2');
      title.id = titleId;
      wrap.setAttribute('aria-labelledby', titleId);
      title.setAttribute('data-bottle', 'title');
      const close = btn(t('ui.close'), 'data-bottle-close', () => handle?.close());
      const head = mk('div', 'cth-head');
      head.append(title, close);
      const count = mk('p', 'cth-note bt-count');
      const art = mk('div', 'bt-art');
      const dl = mk('dl', 'bt-facts');
      const type = mk('dd');
      const origin = mk('dd');
      const row = (label: string, dd: HTMLElement) => {
        const dt = mk('dt', undefined, label);
        const g = mk('div');
        g.append(dt, dd);
        return g;
      };
      dl.append(row(t('bottles.ui.type'), type), row(t('bottles.ui.origin'), origin));
      const about = mk('p', 'bt-about');
      const takeBox = mk('div', 'bt-take');
      const takeLabel = mk('h3', undefined, t('bottles.ui.take'));
      const take = mk('p');
      takeBox.append(takeLabel, take);
      const prev = btn(t('bottles.ui.prev'), 'data-bottle-prev', () => go(-1));
      const next = btn(t('bottles.ui.next'), 'data-bottle-next', () => go(1), 'cth-btn--primary');
      const nav = mk('div', 'cth-row bt-nav');
      nav.append(prev, next);
      const text = mk('div', 'bt-text');
      text.append(count, dl, about, takeBox);
      const body = mk('div', 'bt-body');
      body.append(art, text);
      card.append(head, body, nav);
      wrap.append(card);
      els = { title, count, art, type, origin, about, take, prev, next };
      handle = ctx.ui.modal(wrap, {
        initialFocus: next,
        onClose() {
          handle = null;
          els = null;
          hooks.onClose?.();
        },
      });
      ctx.disposer.add(() => handle?.close());
      show(index);
    },
    close() {
      handle?.close();
    },
    isOpen: () => handle?.isOpen() ?? false,
    index: () => cur,
  };
  return api;
}
