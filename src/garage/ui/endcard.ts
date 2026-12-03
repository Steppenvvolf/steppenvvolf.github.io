/*
 * Finale stub: the full screen comic end card shown once the run is complete
 * (finaleCommitted). A real dialog on the shared modal stack, so focus is
 * trapped, the rest of the game is inert and Escape means "back". The slam-in
 * runs on the game clock through GSAP and is skipped under reduced motion.
 */
import type { gsap as Gsap } from 'gsap';
import type { Ui } from './ui.ts';
import type { ModalHandle } from './modal.ts';
import { nextId } from './dom.ts';
import type { Translate } from '../types.ts';

export interface EndCardSpec {
  /** Display title, exactly as written in the copy ("...CHASE THE HORIZON!"). */
  title: string;
  /** One short line about the chosen route. */
  routeLine: string;
  /** Titles of the finished tasks, in order. */
  tasks: readonly string[];
  /** Escape and the first button. */
  onBack(): void;
  /** The second button. The caller asks for confirmation before it resets. */
  onAgain(): void;
}

export interface EndCard {
  open(spec: EndCardSpec): ModalHandle;
  /** Start fetching and decoding the panel art (idempotent). */
  preload(): void;
  close(): void;
  isOpen(): boolean;
}

export interface EndCardDeps {
  ui: Ui;
  t: Translate;
  gsap: typeof Gsap;
  reducedMotion(): boolean;
  assetBaseUrl: string;
}

export function createEndCard(deps: EndCardDeps): EndCard {
  const { ui, t, gsap, assetBaseUrl } = deps;
  const { h, button } = ui.dom;
  let handle: ModalHandle | null = null;
  let tl: gsap.core.Timeline | null = null;

  const killTween = () => {
    tl?.kill();
    tl = null;
  };

  // Served by device pixels: the browser picks 960, 1600 or 2560 wide from the size the art is
  // drawn at (object-fit cover, so the longer side of a 16:9 box around the screen).
  const ART_WIDTHS = [960, 1600, 2560] as const;
  const artSrcset = () =>
    ART_WIDTHS.map((w) => `${assetBaseUrl}ui/end-panel-${w}.webp ${w}w`).join(
      ', ',
    );
  const ART_SIZES = 'max(100vw, calc(100vh * 1.778))';
  const artUrl = () => `${assetBaseUrl}ui/end-panel-1600.webp`;
  let preloaded: HTMLImageElement | null = null;

  const close = () => {
    killTween();
    handle?.close();
    handle = null;
  };

  return {
    isOpen: () => handle?.isOpen() ?? false,
    preload() {
      if (preloaded) return;
      preloaded = new Image();
      preloaded.decoding = 'async';
      preloaded.sizes = ART_SIZES;
      preloaded.srcset = artSrcset();
      preloaded.src = artUrl();
    },
    close,
    open(spec) {
      close();
      const id = nextId('cth-end');
      const art = h('img', {
        class: 'cth-end-art',
        attrs: {
          src: artUrl(),
          srcset: artSrcset(),
          sizes: ART_SIZES,
          alt: '',
          decoding: 'async',
          draggable: 'false',
        },
      });
      // Words stay real words (line breaks only between them), letters pop one by one.
      const letters: HTMLElement[] = [];
      const title = h('h2', { class: 'cth-end-title', id });
      spec.title.split(' ').forEach((word, wi, all) => {
        const w = h('span', { class: 'cth-end-word' });
        for (const ch of word) {
          const l = h('span', { class: 'cth-end-letter', text: ch });
          letters.push(l);
          w.append(l);
        }
        title.append(w);
        if (wi < all.length - 1) title.append(' ');
      });
      const route = h('p', { class: 'cth-end-route', text: spec.routeLine });
      const tasks = h(
        'ul',
        {
          class: 'cth-end-tasks',
          attrs: { 'aria-label': t('end.tasksLabel') },
        },
        ...spec.tasks.map((x) => h('li', { text: x })),
      );
      const back = button(t('end.back'), spec.onBack, {
        class: 'cth-btn--primary',
        attrs: { 'data-end': 'back' },
      });
      const again = button(t('end.again'), spec.onAgain, {
        attrs: { 'data-end': 'again' },
      });
      const actions = h(
        'div',
        { class: 'cth-row cth-end-actions' },
        back,
        again,
      );
      const info = h('div', { class: 'cth-end-info' }, route, tasks, actions);
      const el = h(
        'div',
        {
          class: 'cth-modal cth-end',
          attrs: { 'aria-labelledby': id, 'data-panel': 'end' },
        },
        art,
        h('div', { class: 'cth-end-shade', attrs: { 'aria-hidden': 'true' } }),
        title,
        info,
      );

      handle = ui.modals.open(el, {
        dismissable: false,
        onEscape: spec.onBack,
        initialFocus: back,
        onClose: killTween,
      });

      if (deps.reducedMotion()) {
        el.dataset.anim = 'none';
      } else {
        el.dataset.anim = 'slam';
        tl = gsap.timeline();
        tl.fromTo(
          art,
          { scale: 1.3, rotation: -3, opacity: 0 },
          {
            scale: 1,
            rotation: 0,
            opacity: 1,
            duration: 0.6,
            ease: 'power4.out',
          },
          0,
        )
          // Tiny shake right after the slam lands.
          .fromTo(
            el,
            { x: 0 },
            {
              x: 0,
              keyframes: { x: [0, -7, 6, -3, 0] },
              duration: 0.26,
              ease: 'none',
            },
            0.5,
          )
          .fromTo(
            letters,
            {
              y: -70,
              scale: 0.2,
              rotation: (i: number) => (i % 2 ? 16 : -16),
              opacity: 0,
            },
            {
              y: 0,
              scale: 1,
              rotation: 0,
              opacity: 1,
              duration: 0.42,
              ease: 'back.out(2.6)',
              stagger: 0.035,
            },
            0.4,
          )
          .fromTo(
            info,
            { y: 28, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out' },
            1.25,
          );
      }
      return handle;
    },
  };
}
