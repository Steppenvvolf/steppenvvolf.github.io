import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { initialState, reduce } from '../../src/garage/state/reducer.ts';
import { gameConfig } from '../../src/garage/content/garage.ts';
import { enter, game, hud, openPage, panel, travel } from './helpers.ts';

/*
 * Oil props and framing screenshots (EVIDENCE=1). Not a regression suite: it
 * parks the game at known moments (props held over the engine, the ratchet on
 * the fastener, each step) and writes docs/garage/qa/m2/oil-v2-*.png.
 */

const RUN_KEY = `cth:${gameConfig.brandId}:v1:run`;
const SETTINGS_KEY = `cth:${gameConfig.brandId}:v1:settings`;
const STEPS = gameConfig.serviceSteps.oil_filter;
const SHOTS = 'docs/garage/qa/m2';

/** A valid saved run: inspect done and the first `n` oil steps committed. */
function seedRun(n: number, inspect = true): string {
  let s = initialState(gameConfig, 'oil-seed');
  const events = [
    { type: 'ENTER' },
    ...(inspect ? [{ type: 'INSPECT', target: 'service_log' }] : []),
    ...STEPS.slice(0, inspect ? n : 0).map((step) => ({
      type: 'COMMIT_STEP',
      task: 'oil_filter',
      step,
    })),
  ] as Parameters<typeof reduce>[1][];
  for (const e of events) {
    const r = reduce(s, e, gameConfig);
    if (!r.ok) throw new Error(`seed failed: ${JSON.stringify(r)}`);
    s = r.state;
  }
  return JSON.stringify(s);
}

interface BootOptions {
  steps?: number;
  inspect?: boolean;
  assisted?: boolean;
  motion?: boolean;
}

/** Open the garage with a seeded run (only when none is saved yet, so a reload keeps real progress). */
async function boot(page: Page, o: BootOptions = {}) {
  const settings = JSON.stringify({
    reducedMotion: o.motion ? 'off' : 'on',
    assisted: o.assisted ?? false,
  });
  const run = seedRun(o.steps ?? 0, o.inspect ?? true);
  await page.addInitScript(
    ([rk, rv, sk, sv]) => {
      if (!localStorage.getItem(rk as string))
        localStorage.setItem(rk as string, rv as string);
      localStorage.setItem(sk as string, sv as string);
    },
    [RUN_KEY, run, SETTINGS_KEY, settings],
  );
  await resume(page);
}

async function resume(page: Page) {
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
}

/** Walk to the bike bay and open the oil focus view. */
async function openOil(page: Page) {
  await travel(page, 'station', 'bike');
  await expect(hud(page, 'prompt')).toContainText('Service the oil and filter');
  await hud(page, 'prompt').click();
  await expect(game(page)).toHaveAttribute('data-mode', 'focus');
  await expect(game(page)).toHaveAttribute('data-oil-step', /.+/);
}

const SLOW = { timeout: 60_000 };
const doBtn = (page: Page) => page.locator('[data-step="do"]');
const chip = (page: Page, id: string) => page.locator(`[data-tray="${id}"]`);
const gesture = (page: Page) => game(page).getAttribute('data-oil-gesture');

async function centre(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error('element has no box');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
async function markerAt(page: Page) {
  const marker = page.locator('[data-oil="target"]');
  await expect(marker).toHaveClass(/is-on/);
  let last = await centre(marker);
  let same = 0;
  for (let i = 0; i < 400 && same < 3; i++) {
    await page.waitForTimeout(120);
    const now = await centre(marker);
    same = Math.hypot(now.x - last.x, now.y - last.y) < 0.6 ? same + 1 : 0;
    last = now;
  }
  return last;
}
async function expectStep(page: Page, id: string) {
  await expect(game(page)).toHaveAttribute('data-oil-step', id, SLOW);
  await expect(game(page)).toHaveAttribute('data-oil-busy', '0', SLOW);
}

test.describe('oil v2 evidence', () => {
  test.setTimeout(300_000);
  test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');

  const shot = (page: Page, project: string) => async (id: string) => {
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${SHOTS}/oil-v2-${project}-${id}.png` });
  };

  /** Hold a tray part over `at` (mouse still down) and return. */
  async function hold(page: Page, part: string, at: { x: number; y: number }) {
    const c = await centre(chip(page, part));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    for (let i = 1; i <= 14; i++)
      await page.mouse.move(
        c.x + ((at.x - c.x) * i) / 14,
        c.y + ((at.y - c.y) * i) / 14,
      );
    await page.waitForTimeout(250);
  }

  test('framing, pan and ratchet', async ({ page }, info) => {
    const s = shot(page, info.project.name);
    await boot(page);
    await openOil(page);
    await s('01-frame-pan-ghost');
    const spot = await markerAt(page);
    await hold(page, 'pan', { x: spot.x - 60, y: spot.y + 80 });
    await s('02-pan-held');
    await page.mouse.move(spot.x, spot.y + 4);
    await page.mouse.up();
    await expectStep(page, 'drained');
    await s('03-pan-placed-frame');
    // The ratchet on the fastener.
    const m = await markerAt(page);
    await page.mouse.move(m.x + 46, m.y);
    await page.mouse.down();
    for (let i = 1; i <= 22; i++) {
      const a = (-i / 36) * 2 * Math.PI;
      const c = await centre(page.locator('[data-oil="target"]'));
      await page.mouse.move(c.x + Math.cos(a) * 46, c.y + Math.sin(a) * 46);
    }
    await s('04-ratchet-socket-on-fastener');
    await page.mouse.up();
  });

  test('look-alike filters and the right one', async ({ page }, info) => {
    const s = shot(page, info.project.name);
    await boot(page, { steps: 3 });
    await openOil(page);
    await expectStep(page, 'new_filter_seated');
    await s('05-frame-filter-step');
    const at = await markerAt(page);
    for (const [part, id] of [
      ['filter_box', '06-box-filter-held'],
      ['filter_slim', '07-slim-filter-held'],
      ['filter_new', '08-right-filter-held'],
    ] as const) {
      await hold(page, part, { x: at.x - 40, y: at.y - 30 });
      await s(id);
      await page.mouse.up();
      await page.waitForTimeout(500);
    }
  });

  test('bottles and the pour', async ({ page }, info) => {
    const s = shot(page, info.project.name);
    await boot(page, { steps: 5, assisted: true });
    await openOil(page);
    await expectStep(page, 'refilled');
    await s('09-frame-cap-view');
    const at = await markerAt(page);
    await hold(page, 'bottle_gear', { x: at.x - 70, y: at.y - 60 });
    await s('10-gear-bottle-held');
    await page.mouse.up();
    await page.waitForTimeout(500);
    for (const g of ['open_cap', 'place_bottle']) {
      await expect(doBtn(page)).toBeEnabled(SLOW);
      await doBtn(page).click();
      await expect.poll(() => gesture(page), SLOW).not.toBe(g);
    }
    await s('11-oil-bottle-docked');
    await doBtn(page).click();
    await expect
      .poll(
        () => page.locator('[data-oil="gauge"]').getAttribute('data-level'),
        SLOW,
      )
      .toMatch(/^0\.[2-4]/);
    await page.screenshot({
      path: `${SHOTS}/oil-v2-${info.project.name}-12-pouring.png`,
    });
  });

  test('canister seated and the drain pour', async ({ page }, info) => {
    const s = shot(page, info.project.name);
    await boot(page, { steps: 1, assisted: true });
    await openOil(page);
    await expectStep(page, 'drained');
    await doBtn(page).click();
    await page.waitForTimeout(900);
    await page.screenshot({
      path: `${SHOTS}/oil-v2-${info.project.name}-13-draining.png`,
    });
    await expectStep(page, 'old_filter_removed');
    await s('14-drained-frame');
  });
});
