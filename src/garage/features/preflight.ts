/*
 * The walk-around card: one page of the notebook that gathers the whole
 * checklist. A line that is not done says exactly what is missing and carries
 * a link that takes the player to the right station. The card never commits
 * anything itself: the departure feature owns the session and the buttons.
 */
import type { FeatureContext } from './api.ts';
import type { CheckGroup, PreflightReport } from './depart-model.ts';

export interface PreflightCard {
  el: HTMLElement;
  /** Rebuild the rows. With `animate` the marks are inked in one after another. */
  render(report: PreflightReport, animate: boolean): void;
  /** Slam the READY stamp (or just show it). */
  stamp(animate: boolean): void;
  show(on: boolean): void;
  /** Names of everything missing, for the instruction line and the announcer. */
  missingText(report: PreflightReport): string;
}

export interface PreflightCardHooks {
  /** A "Go to" link was used. */
  onGo(group: CheckGroup): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function createPreflightCard(
  ctx: FeatureContext,
  host: HTMLElement,
  signal: AbortSignal,
  hooks: PreflightCardHooks,
): PreflightCard {
  const { t, gsap } = ctx;
  const card = el('section', 'dp-card');
  card.hidden = true;
  card.dataset.depart = 'card';
  card.setAttribute('aria-label', t('preflight.title'));
  const title = el('h3', '', t('preflight.title'));
  const intro = el('p', 'dp-card-intro');
  intro.dataset.card = 'intro';
  const rows = el('ul', 'dp-rows');
  const stamp = el('div', 'dp-stamp', t('preflight.stamp'));
  stamp.hidden = true;
  stamp.setAttribute('aria-hidden', 'true');
  card.append(title, intro, rows, stamp);
  host.append(card);

  const names = (g: CheckGroup) =>
    g.items
      .filter((i) => !i.done)
      .map((i) => t(i.titleKey))
      .join(', ');

  const missingText = (report: PreflightReport) =>
    report.groups
      .filter((g) => !g.ok)
      .map((g) =>
        g.total === 1
          ? t(`preflight.todo.${g.id}`)
          : `${t(`preflight.groups.${g.id}`)}: ${names(g)}`,
      )
      .join('. ');

  let marks: HTMLElement[] = [];

  return {
    el: card,
    missingText,
    show(on) {
      card.hidden = !on;
      if (!on) gsap.killTweensOf([card, stamp, ...marks]);
    },
    render(report, animate) {
      gsap.killTweensOf(marks);
      marks = [];
      intro.textContent = report.signed
        ? t('preflight.introSigned')
        : report.ready
          ? t('preflight.introReady')
          : t(
              report.missing.length === 1
                ? 'preflight.introMissingOne'
                : 'preflight.introMissing',
              {
                count: report.missing.length,
              },
            );
      intro.dataset.state = report.signed
        ? 'signed'
        : report.ready
          ? 'ready'
          : 'missing';
      const out: HTMLElement[] = [];
      for (const g of report.groups) {
        const li = el('li', 'dp-row');
        li.dataset.group = g.id;
        li.dataset.ok = String(g.ok);
        const mark = el('span', 'dp-mark', g.ok ? '✓' : '✗');
        mark.setAttribute('aria-hidden', 'true');
        marks.push(mark);
        const name = el('span', 'dp-row-name', t(`preflight.groups.${g.id}`));
        const count = el(
          'span',
          'dp-row-count',
          g.total > 1 ? `${g.done}/${g.total}` : '',
        );
        const sr = el(
          'span',
          'cth-sr',
          g.ok ? t('preflight.srDone') : t('preflight.srMissing'),
        );
        li.append(mark, name, count, sr);
        if (!g.ok) {
          const what = el(
            'span',
            'dp-row-missing',
            g.total === 1
              ? t(`preflight.todo.${g.id}`)
              : t('preflight.missing', { list: names(g) }),
          );
          what.dataset.missing = g.id;
          const go = el(
            'button',
            'cth-btn cth-btn--paper dp-go',
            t('preflight.go', { station: t(`stations.${g.station}`) }),
          );
          go.type = 'button';
          go.dataset.go = g.id;
          go.addEventListener('click', () => hooks.onGo(g), { signal });
          li.append(what, go);
        }
        out.push(li);
      }
      rows.replaceChildren(...out);
      stamp.hidden = !report.signed;
      if (animate && !ctx.reducedMotion()) {
        gsap.fromTo(
          card,
          { y: -26, rotation: 4, opacity: 0 },
          {
            y: 0,
            rotation: 0.6,
            opacity: 1,
            duration: 0.34,
            ease: 'back.out(1.6)',
          },
        );
        gsap.fromTo(
          marks,
          { scale: 0, rotation: -40 },
          {
            scale: 1,
            rotation: 0,
            duration: 0.22,
            ease: 'back.out(3)',
            stagger: 0.07,
            delay: 0.22,
          },
        );
      } else {
        gsap.set(card, { clearProps: 'transform,opacity' });
      }
    },
    stamp(animate) {
      stamp.hidden = false;
      if (animate && !ctx.reducedMotion())
        gsap.fromTo(
          stamp,
          { scale: 3.2, rotation: -28, opacity: 0 },
          {
            scale: 1,
            rotation: -11,
            opacity: 0.88,
            duration: 0.26,
            ease: 'power4.in',
          },
        );
      else gsap.set(stamp, { clearProps: 'transform,opacity' });
    },
  };
}
