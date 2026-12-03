import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  CUT,
  LANCE_BASE,
  ORIGIN,
  TIP,
} from '../../src/garage/features/wash-hand-math.ts';
import { isTouch, postServiceState, seed, startWash } from './wash-helpers.ts';

const SHOT = 'test-results/wash-aim';

/** Visible aim rect as fractions: the edges, the right side and the four corners count. */
const SPOTS: Array<[string, number, number]> = [
  ['centre', 0.45, 0.5],
  ['top-left', 0.03, 0.04],
  ['top-right', 0.97, 0.04],
  ['bottom-left', 0.03, 0.96],
  ['bottom-right', 0.97, 0.96],
  ['right-middle', 0.97, 0.5],
  ['right-upper', 0.88, 0.22],
  ['right-lower', 0.85, 0.7],
  ['left-middle', 0.03, 0.5],
  ['top-middle', 0.5, 0.04],
];

interface Measure {
  /** Angle between the lance axis and the line from the tip to the ring, degrees. */
  error: number;
  /** The jet leaves the tip toward the ring (not back over the hand). */
  forward: boolean;
  /** Every point of the cut sleeve edge is outside the visible rect. */
  cutHidden: boolean;
  rot: number;
}

/** Everything is read from the DOM: layout box, transform, ring and the visible rect (same maths as wash-hand-math.ts). */
async function measure(page: Page): Promise<Measure> {
  return page.evaluate(
    ({ origin, tip, base, cut }) => {
      const hand = document.querySelector<HTMLElement>('[data-wash="hand"]')!;
      const layer = document.querySelector<HTMLElement>('[data-wash="layer"]')!;
      const ring = document
        .querySelector('[data-wash="ring"]')!
        .getBoundingClientRect();
      const lr = layer.getBoundingClientRect();
      const box = {
        left: lr.left + hand.offsetLeft,
        top: lr.top + hand.offsetTop,
        width: hand.offsetWidth,
        height: hand.offsetHeight,
      };
      const m = new DOMMatrix(getComputedStyle(hand).transform);
      const o = {
        x: box.left + box.width * origin.x,
        y: box.top + box.height * origin.y,
      };
      const pt = (p: { x: number; y: number }) => {
        const dx = box.left + box.width * p.x - o.x;
        const dy = box.top + box.height * p.y - o.y;
        return {
          x: o.x + m.a * dx + m.c * dy + m.e,
          y: o.y + m.b * dx + m.d * dy + m.f,
        };
      };
      const t = pt(tip);
      const b = pt(base);
      const r = {
        x: ring.left + ring.width / 2,
        y: ring.top + ring.height / 2,
      };
      const lance = Math.atan2(t.y - b.y, t.x - b.x);
      const want = Math.atan2(r.y - t.y, r.x - t.x);
      let d = ((lance - want) * 180) / Math.PI;
      d = ((((d + 180) % 360) + 360) % 360) - 180;
      const panel = document.querySelector<HTMLElement>('.cth-focus');
      const pr = panel?.getBoundingClientRect();
      const side = pr && pr.width < lr.width * 0.8;
      const right = side ? pr!.left : lr.right;
      const bottom = pr && !side ? pr.top : lr.bottom;
      const hidden = cut.every((c) => {
        const q = pt(c);
        return q.x >= right - 0.5 || q.y >= bottom - 0.5;
      });
      return {
        error: Math.abs(d),
        forward: (r.x - t.x) * (t.x - b.x) + (r.y - t.y) * (t.y - b.y) > 0,
        cutHidden: hidden,
        rot: (Math.atan2(m.b, m.a) * 180) / Math.PI,
      };
    },
    { origin: ORIGIN, tip: TIP, base: LANCE_BASE, cut: [...CUT] },
  );
}

// The lance follows the aim ring over the whole visible rect, including the right side and the corners:
// within 5 degrees, the jet never bends back, and the cut sleeve edge never shows.
test('wash: the lance points at the aim ring everywhere in the view', async ({
  page,
}, info) => {
  const touch = isTouch(info.project.name);
  await seed(page, postServiceState());
  await startWash(page, touch);
  // The visible rect: the view without the focus panel and the top bar.
  const rect = await page.evaluate(() => {
    const lr = document
      .querySelector('[data-wash="layer"]')!
      .getBoundingClientRect();
    const pr = document.querySelector('.cth-focus')!.getBoundingClientRect();
    const side = pr.width < lr.width * 0.8;
    const top = document.querySelector('.cth-top')!.getBoundingClientRect();
    return {
      left: lr.left + 8,
      top: lr.top + top.height + 8,
      right: (side ? pr.left : lr.right) - 8,
      bottom: (side ? lr.bottom : pr.top) - 8,
    };
  });
  const worst: Record<string, number> = {};
  for (const [name, fx, fy] of SPOTS) {
    const x = rect.left + (rect.right - rect.left) * fx;
    const y = rect.top + (rect.bottom - rect.top) * fy;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 1, y + 1);
    await page.waitForTimeout(1100);
    const m = await measure(page);
    worst[name] = m.error;
    await page.screenshot({
      path: `${SHOT}/${info.project.name}-${name}.png`,
    });
    expect(
      m.error,
      `${name}: aim error ${m.error.toFixed(2)} deg`,
    ).toBeLessThan(5);
    expect(m.forward, `${name}: jet bends back`).toBe(true);
    expect(m.cutHidden, `${name}: cut sleeve edge visible`).toBe(true);
    await page.mouse.up();
  }
  info.annotations.push({
    type: 'worst-aim-error-deg',
    description: JSON.stringify(worst),
  });
});

// The hand turns between aim spots: rotation differs left to right and stays inside the allowed range.
test('wash: the hand follows the aim ring', async ({ page }, info) => {
  const touch = isTouch(info.project.name);
  await seed(page, postServiceState());
  await startWash(page, touch);
  const vp = page.viewportSize()!;
  const spots: Array<[string, number, number]> = [
    ['left', 0.1, 0.3],
    ['right', 0.5, 0.2],
  ];
  const rots: number[] = [];
  for (const [, fx, fy] of spots) {
    const x = vp.width * fx;
    const y = vp.height * fy;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 2, y + 2);
    await page.waitForTimeout(900);
    rots.push((await measure(page)).rot);
    await page.mouse.up();
  }
  for (const r of rots) {
    expect(r).toBeGreaterThan(-47);
    expect(r).toBeLessThan(102);
  }
  expect(Math.abs(rots[0]! - rots[1]!)).toBeGreaterThan(2);
});
