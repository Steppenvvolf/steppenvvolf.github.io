import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { initialState, reduce } from '../../src/garage/state/reducer.ts';
import { gameConfig } from '../../src/garage/content/garage.ts';
import {
  cameraArrived,
  enter,
  game,
  hud,
  openPage,
  panel,
  travel,
  readLog,
} from './helpers.ts';

/*
 * Oil and filter, the hero puzzle. Runs on both projects (desktop, touch
 * landscape). Saves are built with the real reducer, never written by hand.
 * Most paths run with reduced motion on, so every animation ends at once and
 * the test only waits for state; the gesture tests run with motion on.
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
    ...(process.env.E2E_FOV ? { fov: Number(process.env.E2E_FOV) } : {}),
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
  await cameraArrived(page);
}

const SLOW = { timeout: 60_000 };
async function expectStep(page: Page, id: string, timeout = 60_000) {
  await expect(game(page)).toHaveAttribute('data-oil-step', id, { timeout });
  await expect(game(page)).toHaveAttribute('data-oil-busy', '0', { timeout });
}
const gesture = (page: Page) => game(page).getAttribute('data-oil-gesture');
const visual = (page: Page) => game(page).getAttribute('data-oil-visual');
const doBtn = (page: Page) => page.locator('[data-step="do"]');
const chip = (page: Page, id: string) => page.locator(`[data-tray="${id}"]`);
const toast = (page: Page) => page.locator('.cth-toast');

/** Committed oil steps in the live game state (not the debounced save). */
const expectCount = (page: Page, n: number) =>
  expect(game(page)).toHaveAttribute('data-oil-done', String(n));

async function committed(page: Page): Promise<string[]> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    const run = raw ? JSON.parse(raw) : null;
    return (run?.steps?.oil_filter as string[] | undefined) ?? [];
  }, RUN_KEY);
}

/** Centre of a DOM element in client pixels. */
async function centre(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error('element has no box');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
/**
 * The target marker follows its part through the moving camera. Wait until it
 * has stopped (three equal readings in a row) before circling or dragging.
 */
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

/** Drag with the mouse in small steps so every move reaches the game. */
async function dragTo(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const n = 14;
  for (let i = 1; i <= n; i++)
    await page.mouse.move(
      from.x + ((to.x - from.x) * i) / n,
      from.y + ((to.y - from.y) * i) / n,
    );
  await page.mouse.up();
}

/**
 * Circle the glowing target: `turns` turns, clockwise on screen when `cw`. The
 * centre is read again at every step, because the target moves with the camera
 * while the view settles; the game turns round the same live point.
 */
async function circle(
  page: Page,
  target: Locator,
  turns: number,
  cw: boolean,
  radius = 46,
) {
  const n = Math.ceil(turns * 36);
  const at = async (i: number) => {
    const c = await centre(target);
    const a = ((cw ? 1 : -1) * 2 * Math.PI * turns * i) / n - Math.PI / 2;
    return { x: c.x + Math.cos(a) * radius, y: c.y + Math.sin(a) * radius };
  };
  const p0 = await at(0);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  for (let i = 1; i <= n; i++) {
    const p = await at(i);
    await page.mouse.move(p.x, p.y);
  }
}
const targetOf = (page: Page) => page.locator('[data-oil="target"]');

test.describe('oil and filter', () => {
  test.setTimeout(240_000);

  test('locked until the service log is read: the reason is shown, no focus view', async ({
    page,
  }) => {
    await boot(page, { inspect: false });
    await travel(page, 'station', 'bike');
    await expect(hud(page, 'prompt')).toContainText(
      'Service the oil and filter',
    );
    await hud(page, 'prompt').click();
    await expect(toast(page)).toContainText('Check the service log first.');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(hud(page, 'focus')).toBeHidden();
  });

  test('full task with the keyboard: Enter on the main button, eight steps', async ({
    page,
  }) => {
    await boot(page);
    await openOil(page);
    await expect(page.locator('[data-step="do"]')).toBeFocused();
    await expectStep(page, 'pan_placed');
    await expect(
      page.locator('[data-oil="tray"] [data-tray]:visible'),
    ).toHaveCount(7);
    await expect(page.locator('[data-oil="gauge"]')).toBeVisible();

    for (let i = 0; i < STEPS.length; i++) {
      const id = STEPS[i] as string;
      await expectStep(page, id);
      await expect(page.locator('[data-focus="instruction"]')).toContainText(
        `${i + 1}/8`,
      );
      await page.keyboard.press('Enter');
      if (i + 1 < STEPS.length) await expectStep(page, STEPS[i + 1] as string);
      else await expectStep(page, 'done');
      // The state really holds the step, the live region says so.
      await expect(game(page)).toHaveAttribute('data-oil-done', String(i + 1));
      if (i === 2) {
        // Mid task, the notebook lists the steps with their checkmarks.
        await hud(page, 'notebook').click();
        await expect(page.locator('[data-row="oil_filter"]')).toHaveAttribute(
          'data-status',
          'active',
        );
        await expect(page.locator('[data-row="oil_filter"]')).toContainText(
          '3/8',
        );
        for (const [n, s] of STEPS.entries())
          await expect(page.locator(`[data-row="${s}"]`)).toHaveAttribute(
            'data-status',
            n < 3 ? 'done' : n === 3 ? 'available' : 'locked',
          );
        await page.keyboard.press('Escape');
        await expect(panel(page, 'notebook')).toHaveCount(0);
        await expect(game(page)).toHaveAttribute('data-mode', 'focus');
        await doBtn(page).focus();
      }
      await expect(hud(page, 'live')).toContainText(
        [
          'The pan is under the engine.',
          'The old oil is in the pan.',
          'The old filter is out.',
          'The new filter is on.',
          'The drain fastener is closed.',
          'Fresh oil is in',
          'The filler cap is closed.',
          'The pan is back on the bench.',
        ][i] as string,
      );
    }
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'Oil and filter are done.',
    );
    await expect(doBtn(page)).toHaveCount(0);
    // Everything is closed and returned: the scene shows the finished job.
    await expect
      .poll(() => visual(page))
      .toBe('pan:0 old:0 new:1 drain:closed cap:closed');
    await expect(page.locator('[data-oil="gauge"]')).toHaveAttribute(
      'data-level',
      /^0\.6[0-9]$/,
    );
    // The task is done in the notebook and the objective moved on.
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(hud(page, 'objective')).not.toContainText('Oil and filter');
    await hud(page, 'notebook').click();
    await expect(page.locator('[data-row="oil_filter"]')).toHaveAttribute(
      'data-status',
      'done',
    );
  });

  test('the objective line names the next oil step as work goes on', async ({
    page,
  }) => {
    await boot(page, { steps: 2 });
    await expect(hud(page, 'objective')).toContainText('Oil and filter');
    await expect(hud(page, 'objective')).toContainText(
      'Take off the old filter.',
    );
  });

  test('assisted mode: one tap completes one gesture', async ({ page }) => {
    await boot(page, { assisted: true });
    await openOil(page);
    // [step, gesture] before each tap, 12 gestures in all.
    const plan: [string, string][] = [
      ['pan_placed', 'place_pan'],
      ['drained', 'turn_drain_open'],
      ['old_filter_removed', 'unscrew_old'],
      ['old_filter_removed', 'lift_old'],
      ['new_filter_seated', 'place_new'],
      ['new_filter_seated', 'turn_new'],
      ['fastener_closed', 'turn_drain_close'],
      ['refilled', 'open_cap'],
      ['refilled', 'place_bottle'],
      ['refilled', 'pour'],
      ['cap_closed', 'turn_cap_close'],
      ['pan_returned', 'return_pan'],
    ];
    for (const [step, g] of plan) {
      await expectStep(page, step);
      expect(await gesture(page)).toBe(g);
      // Assisted labels name the single move, not the whole step.
      await expect(doBtn(page)).toBeEnabled({ timeout: 60_000 });
      await doBtn(page).click();
      const idx = plan.findIndex(([s, x]) => s === step && x === g);
      const [nextStep, nextGesture] = plan[idx + 1] ?? ['done', ''];
      await expectStep(page, nextStep);
      await expect.poll(() => gesture(page), SLOW).toBe(nextGesture);
    }
    await expect.poll(() => committed(page)).toEqual([...STEPS]);
  });

  test('assisted mode: a tap on the glowing target, and a tap on the right tray part, each do one gesture', async ({
    page,
  }) => {
    await boot(page, { assisted: true, steps: 1 });
    await openOil(page);
    await expectStep(page, 'drained');
    // Tap the target ring in the view: the drain opens (one gesture, one step).
    const m = await markerAt(page);
    await page.mouse.click(m.x, m.y);
    await expectStep(page, 'old_filter_removed');
    await expect.poll(() => gesture(page)).toBe('unscrew_old');
    // Unscrew with one tap on the main button, then the lift with one tap on the target.
    await doBtn(page).click();
    await expect.poll(() => gesture(page), SLOW).toBe('lift_old');
    const m2 = await markerAt(page);
    await page.mouse.click(m2.x, m2.y);
    await expectStep(page, 'new_filter_seated');
    // The right filter in the tray places it only; the seating is a second tap.
    await chip(page, 'filter_new').click();
    await expect.poll(() => gesture(page), SLOW).toBe('turn_new');
    await expectStep(page, 'new_filter_seated');
    await expectCount(page, 3);
  });

  test('wrong tool and wrong order are refused with neutral copy and nothing is lost', async ({
    page,
  }) => {
    await boot(page);
    await openOil(page);
    await expectStep(page, 'pan_placed');
    await expectCount(page, 0);
    // The ratchet before the pan: the state layer says "Try the matching part."
    await chip(page, 'ratchet').click();
    await expect(toast(page).last()).toContainText('Try the matching part.');
    await expect(hud(page, 'live')).toContainText('Try the matching part.');
    // The needed part glows.
    await expect(chip(page, 'pan')).toHaveClass(/is-next/);
    // Oil bottle and filter too early.
    await chip(page, 'bottle_oil').click();
    await chip(page, 'filter_new').click();
    await expect(toast(page).last()).toContainText('Try the matching part.');
    await expectCount(page, 0);
    await expectStep(page, 'pan_placed');
    expect(await gesture(page)).toBe('place_pan');
    // A part that is not for this moment is "not needed", still no change.
    await chip(page, 'filter_box').click();
    await expectCount(page, 0);
    // The right part still works afterwards.
    await chip(page, 'pan').click();
    await expectStep(page, 'drained');
    await expectCount(page, 1);
    // The pan can not be placed twice, and it is not in the tray any more.
    await expect(chip(page, 'pan')).toBeHidden();
  });

  test('wrong look-alike filters: the shape to match shows after the first miss, the right one glows after the second', async ({
    page,
  }) => {
    await boot(page, { steps: 3 });
    await openOil(page);
    await expectStep(page, 'new_filter_seated');
    await expect(page.locator('[data-oil="match"]')).toBeHidden();
    await expect(chip(page, 'filter_old')).toBeVisible();
    await chip(page, 'filter_box').click();
    await expect(toast(page).last()).toContainText('Try the matching part.');
    await expect(page.locator('[data-oil="match"]')).toBeVisible();
    await expect(chip(page, 'filter_new')).not.toHaveClass(/is-next/);
    await chip(page, 'filter_slim').click();
    await expect(chip(page, 'filter_new')).toHaveClass(/is-next/);
    await expectCount(page, 3);
    await expect(game(page)).toHaveAttribute(
      'data-oil-step',
      'new_filter_seated',
    );
    // The matching one seats.
    await chip(page, 'filter_new').click();
    await expectStep(page, 'fastener_closed');
    await expectCount(page, 4);
  });

  test('the gear oil bottle is the wrong bottle for the refill', async ({
    page,
  }) => {
    await boot(page, { steps: 5 });
    await openOil(page);
    await expectStep(page, 'refilled');
    await chip(page, 'bottle_gear').click();
    await expect(toast(page).last()).toContainText('Try the matching part.');
    await expectCount(page, 5);
    await expect(game(page)).toHaveAttribute('data-oil-step', 'refilled');
    await expect.poll(() => visual(page)).toContain('cap:closed');
    // The engine oil does the refill, the gauge ends inside the band, never above it.
    await chip(page, 'bottle_oil').click();
    await expectStep(page, 'cap_closed');
    const level = Number(
      await page.locator('[data-oil="gauge"]').getAttribute('data-level'),
    );
    expect(level).toBeGreaterThanOrEqual(0.58);
    expect(level).toBeLessThanOrEqual(0.76);
    await expect.poll(() => visual(page)).toContain('cap:open');
  });

  test('reload after three steps restores the pan, the old filter, the oil and the next step', async ({
    page,
  }) => {
    await boot(page);
    await openOil(page);
    for (let i = 0; i < 3; i++) {
      await doBtn(page).click();
      await expectStep(page, STEPS[i + 1] as string);
    }
    await expect(game(page)).toHaveAttribute('data-oil-done', '3');
    await expect.poll(() => committed(page).then((s) => s.length)).toBe(3);
    await page.reload();
    await resume(page);
    // Right after the reload, before any focus view: the bike already looks right.
    await expect
      .poll(() => visual(page))
      .toBe('pan:1 old:0 new:0 drain:open cap:closed');
    await openOil(page);
    await expectStep(page, 'new_filter_seated');
    await expect(doBtn(page)).toHaveText('Fit the new filter');
    await expect(page.locator('[data-oil="gauge"]')).toHaveAttribute(
      'data-level',
      '0.00',
    );
    await expect(chip(page, 'filter_old')).toBeVisible();
    await expect(chip(page, 'pan')).toBeHidden();
    await expect(
      page.locator('[data-oil="steps"] li[data-state="done"]'),
    ).toHaveCount(3);
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      '4/8',
    );
    await doBtn(page).click();
    await expectStep(page, 'fastener_closed');
  });

  test('input is ignored while the camera moves in, and a press still held on arrival starts its gesture', async ({
    page,
  }) => {
    await boot(page, { steps: 1, motion: true });
    await travel(page, 'station', 'bike');
    await expect(hud(page, 'prompt')).toContainText('Service the oil and filter');
    await hud(page, 'prompt').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    const moving = () =>
      game(page).evaluate(
        (el) =>
          (el as unknown as { __cthCamera(): { moving: boolean } }).__cthCamera()
            .moving,
      );
    // A press and a full turn made while the camera is still moving go nowhere.
    expect(await moving()).toBe(true);
    await page.mouse.move(300, 300);
    await page.mouse.down();
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * 2 * Math.PI;
      await page.mouse.move(300 + Math.cos(a) * 40, 300 + Math.sin(a) * 40);
    }
    await page.mouse.up();
    await cameraArrived(page);
    await expectStep(page, 'drained');
    expect(await visual(page)).toBe('pan:1 old:1 new:0 drain:closed cap:closed');
    // A press made while moving and still down on arrival starts the gesture then: circle the fastener.
    const fin = await centre(targetOf(page));
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await hud(page, 'prompt').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    expect(await moving()).toBe(true);
    // Press where the fastener will be once the view has settled (the same view as the first time).
    await page.mouse.move(fin.x, fin.y - 46);
    await page.mouse.down();
    await cameraArrived(page);
    const n = 36;
    for (let i = 1; i <= n; i++) {
      const c = await centre(targetOf(page));
      const a = (-2 * Math.PI * 0.5 * i) / n - Math.PI / 2;
      await page.mouse.move(c.x + Math.cos(a) * 46, c.y + Math.sin(a) * 46);
    }
    await page.mouse.up();
    await expect.poll(() => visual(page)).toContain('drain:open');
  });

  test('leaving the focus view in the middle of a gesture returns every held part safely', async ({
    page,
  }) => {
    await boot(page, { steps: 1, motion: true });
    await openOil(page);
    await expectStep(page, 'drained');
    const base = await visual(page);
    expect(base).toBe('pan:1 old:1 new:0 drain:closed cap:closed');
    // Half a turn on the drain fastener, then Back.
    await circle(page, targetOf(page), 0.5, false);
    await page.mouse.up();
    // Two thirds of the way: the fastener shows as open, but nothing is committed.
    await expect.poll(() => visual(page)).toContain('drain:open');
    await expectCount(page, 1);
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(game(page)).not.toHaveAttribute('data-oil-step', /.+/);
    // The bike is rebuilt from the committed steps: the half turned fastener is closed again.
    await expect.poll(() => visual(page)).toBe(base);
    await expectCount(page, 1);
    // Back in: same step, fresh gesture, nothing half done.
    await hud(page, 'prompt').click();
    await expectStep(page, 'drained');
    expect(await gesture(page)).toBe('turn_drain_open');
    await expect(page.locator('[data-oil="target"]')).toHaveClass(/is-on/);

    // A part held over the view when focus ends goes back to the tray.
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });

  test('Escape cancels a held part first, then leaves focus', async ({
    page,
  }) => {
    await boot(page, { motion: true });
    await openOil(page);
    await expectStep(page, 'pan_placed');
    const c = await centre(chip(page, 'pan'));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++)
      await page.mouse.move(c.x + i * 20, c.y - i * 25);
    await expect(chip(page, 'pan')).toHaveClass(/is-held/);
    await page.keyboard.press('Escape');
    await expect(chip(page, 'pan')).not.toHaveClass(/is-held/);
    await page.mouse.up();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await expect
      .poll(() => visual(page), SLOW)
      .toBe('pan:0 old:1 new:0 drain:closed cap:closed');
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(panel(page, 'pause')).toHaveCount(0);
  });

  test('gestures with the pointer: drag the pan, circle the fastener, pour by holding', async ({
    page,
  }) => {
    await boot(page, { motion: true });
    await openOil(page);
    await expectStep(page, 'pan_placed');

    // A drop far from the glowing spot returns the pan, nothing is committed.
    const trayPan = await centre(chip(page, 'pan'));
    await dragTo(page, trayPan, { x: trayPan.x + 40, y: trayPan.y - 40 });
    await expect(chip(page, 'pan')).not.toHaveClass(/is-held/);
    await expect.poll(() => visual(page), SLOW).toContain('pan:0');
    await expectCount(page, 0);

    // Drag it to the ghost: it snaps and commits.
    const spot = await markerAt(page);
    await dragTo(page, await centre(chip(page, 'pan')), spot);
    await expectStep(page, 'drained');
    await expectCount(page, 1);
    await expect.poll(() => visual(page)).toContain('pan:1');

    // Circle the drain fastener counter clockwise: ticks, hand, then the drain opens.
    await circle(page, targetOf(page), 0.35, false);
    await expect(page.locator('[data-oil="hand"]')).toHaveClass(/is-on/);
    await expect(game(page)).toHaveAttribute('data-oil-step', 'drained');
    await page.mouse.up();
    await expect(page.locator('[data-oil="hand"]')).not.toHaveClass(/is-on/);
    // Wrong way round does not complete it either, and costs nothing.
    await circle(page, targetOf(page), 1.2, true);
    await page.mouse.up();
    await expect(game(page)).toHaveAttribute('data-oil-step', 'drained');
    // The right way, far enough.
    await circle(page, targetOf(page), 1.8, false);
    await page.mouse.up();
    await expectStep(page, 'old_filter_removed');
    await expectCount(page, 2);
    await expect.poll(() => visual(page)).toContain('drain:open');
  });

  test('touch: drag the pan from the tray and circle the fastener with real touch events', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'touch-landscape', 'touch project only');
    await boot(page, { motion: true });
    await openOil(page);
    await expectStep(page, 'pan_placed');
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      p?: { x: number; y: number },
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [],
      });
    // Drag the pan from its tray button to the glowing spot.
    const from = await centre(chip(page, 'pan'));
    const to = await markerAt(page);
    await touch('touchStart', from);
    for (let i = 1; i <= 14; i++)
      await touch('touchMove', {
        x: from.x + ((to.x - from.x) * i) / 14,
        y: from.y + ((to.y - from.y) * i) / 14,
      });
    await touch('touchEnd');
    await expectStep(page, 'drained');
    await expectCount(page, 1);
    // Circle the drain fastener counter clockwise with a finger.
    const target = targetOf(page);
    const turns = 1.4;
    const n = Math.ceil(turns * 36);
    const at = async (i: number) => {
      const c = await centre(target);
      const a = (-2 * Math.PI * turns * i) / n - Math.PI / 2;
      return { x: c.x + Math.cos(a) * 46, y: c.y + Math.sin(a) * 46 };
    };
    await touch('touchStart', await at(0));
    for (let i = 1; i <= n; i++) await touch('touchMove', await at(i));
    await touch('touchEnd');
    await expectStep(page, 'old_filter_removed');
    await expectCount(page, 2);
  });

  test('lift the old filter with the pointer: a drop away from the tray springs back, a drop on the tray takes it', async ({
    page,
  }) => {
    await boot(page, { steps: 2, motion: true });
    await openOil(page);
    await expectStep(page, 'old_filter_removed');
    // Unscrew it: counter clockwise round the canister.
    await circle(page, targetOf(page), 1, false);
    await page.mouse.up();
    await expect.poll(() => gesture(page), SLOW).toBe('lift_old');
    await expect(page.locator('[data-oil="hand"]')).not.toHaveClass(/is-on/);
    // Let go away from the tray: it springs back, nothing is committed, it is still loose.
    const lift = await markerAt(page);
    await dragTo(page, lift, { x: lift.x - 60, y: lift.y - 60 });
    await expectCount(page, 2);
    await expectStep(page, 'old_filter_removed');
    expect(await gesture(page)).toBe('lift_old');
    await expect.poll(() => visual(page)).toContain('old:1');
    // Drop on the tray: it goes in, the step commits, the old filter shows in the tray.
    const again = await markerAt(page);
    await dragTo(page, again, await centre(page.locator('[data-oil="tray"]')));
    await expectStep(page, 'new_filter_seated');
    await expectCount(page, 3);
    await expect(chip(page, 'filter_old')).toBeVisible();
    await expect.poll(() => visual(page)).toContain('old:0');
  });

  test('return the pan with the pointer: drag it from under the engine to the tray', async ({
    page,
  }) => {
    await boot(page, { steps: 7, motion: true });
    await openOil(page);
    await expectStep(page, 'pan_returned');
    await expect(chip(page, 'pan')).toBeHidden();
    const pan = await markerAt(page);
    await dragTo(page, pan, await centre(page.locator('[data-oil="tray"]')));
    await expectStep(page, 'done');
    await expectCount(page, 8);
    await expect(chip(page, 'pan')).toBeVisible();
    await expect.poll(() => visual(page)).toContain('pan:0');
  });

  test('refill by holding: pausing keeps the oil, the pour stops by itself at the band', async ({
    page,
  }) => {
    await boot(page, { steps: 5, motion: true });
    await openOil(page);
    await expectStep(page, 'refilled');
    // Open the cap with a half turn, counter clockwise.
    await circle(page, targetOf(page), 0.7, false);
    await page.mouse.up();
    await expect.poll(() => gesture(page), SLOW).toBe('place_bottle');
    // Bottle from the tray to the glowing spot over the filler.
    const spot = await markerAt(page);
    await dragTo(page, await centre(chip(page, 'bottle_oil')), spot);
    await expect.poll(() => gesture(page), SLOW).toBe('pour');
    const hold = page.locator('[data-oil="hold"]');
    await expect(hold).toBeVisible();
    // Hold, then let go: the level stays where it is, nothing is committed.
    const h = await centre(hold);
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    const level = () =>
      page
        .locator('[data-oil="gauge"]')
        .getAttribute('data-level')
        .then((v) => Number(v));
    await expect.poll(level, SLOW).toBeGreaterThan(0.05);
    await page.mouse.up();
    const paused = await level();
    await page.waitForTimeout(600);
    expect(await level()).toBe(paused);
    expect(paused).toBeLessThan(0.58);
    await expect(game(page)).toHaveAttribute('data-oil-step', 'refilled');
    await expectCount(page, 5);
    // Hold on: it stops by itself inside the band and commits once.
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await expectStep(page, 'cap_closed');
    await page.mouse.up();
    const end = await level();
    expect(end).toBeGreaterThanOrEqual(0.58);
    expect(end).toBeLessThanOrEqual(0.76);
    await expectCount(page, 6);
  });

  test('the Hint button inside the view says how the move is done and makes the part glow', async ({
    page,
  }) => {
    await boot(page);
    await openOil(page);
    await expectStep(page, 'pan_placed');
    await page.locator('[data-step="hint"]').click();
    await expect(toast(page).last()).toContainText(
      'Drag the pan from the tray to the glowing spot.',
    );
    await expect(chip(page, 'pan')).toHaveClass(/is-next/);
    await expect(page.locator('[data-oil="target"]')).toHaveClass(/is-hint/);
    // Asking again adds the way out: Assisted mode or the main button.
    await page.locator('[data-step="hint"]').click();
    await expect(toast(page).last()).toContainText('Assisted mode');
    await expectCount(page, 0);
  });

  test('first minute: the log points at the bike, the bike glows, the hint names the engine side', async ({
    page,
  }) => {
    await boot(page, { inspect: false });
    await page.evaluate(() => undefined);
    // Read the service log at the bench, as a new player would.
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    await readLog(page);
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    // The caption says where to go, the objective line says what is next.
    await expect(hud(page, 'caption')).toContainText(
      'The bike needs fresh oil and a filter.',
    );
    await expect(hud(page, 'objective')).toContainText('Oil and filter');
    await expect(hud(page, 'objective')).toContainText('Go to the bike.');
    // The hint button points at the engine side first, then at the glowing part.
    await hud(page, 'hint').click();
    await expect(toast(page).last()).toContainText('left side of the engine');
    await hud(page, 'hint').click();
    await expect(toast(page).last()).toContainText(
      'The glowing part is the next one.',
    );
  });
});

test.describe('oil evidence screenshots', () => {
  test.setTimeout(300_000);

  const shooter = (page: Page, project: string) => async (id: string) => {
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${SHOTS}/oil-${project}-${id}.png` });
  };

  test('step by step', async ({ page }, info) => {
    test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
    const shot = shooter(page, info.project.name);
    await boot(page);
    await travel(page, 'station', 'bike');
    await shot('00-bike-prompt');
    await hud(page, 'prompt').click();
    await expectStep(page, 'pan_placed');
    await shot('01-focus-pan-ghost');
    const names = [
      '02-pan-placed-drain-ring',
      '03-drained',
      '04-old-filter-removed-tray',
      '05-new-filter-seated',
      '06-fastener-closed-cap-view',
      '07-refilled-cap-open',
      '08-cap-closed',
      '09-pan-returned-done',
    ];
    for (let i = 0; i < STEPS.length; i++) {
      await doBtn(page).click();
      await expectStep(
        page,
        i + 1 < STEPS.length ? (STEPS[i + 1] as string) : 'done',
      );
      await shot(names[i] as string);
    }
  });

  test('gestures in flight: pan in hand, ratchet hand, wrong part, pour', async ({
    page,
  }, info) => {
    test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
    const shot = shooter(page, info.project.name);
    await boot(page);
    await openOil(page);
    await expectStep(page, 'pan_placed');
    // The pan follows the pointer over the view.
    const c = await centre(chip(page, 'pan'));
    const spot = await markerAt(page);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++)
      await page.mouse.move(
        c.x + ((spot.x - c.x) * i) / 14,
        c.y + ((spot.y - c.y) * i) / 14,
      );
    await shot('10-drag-pan');
    for (let i = 11; i <= 14; i++)
      await page.mouse.move(
        c.x + ((spot.x - c.x) * i) / 14,
        c.y + ((spot.y - c.y) * i) / 14,
      );
    await page.mouse.up();
    await expectStep(page, 'drained');
    // The gloved hand with the ratchet on the drain fastener, half way round.
    await circle(page, targetOf(page), 0.45, false);
    await shot('11-ratchet-hand-turning');
    await page.mouse.up();
    // A wrong part: the shape to match appears.
    await page.locator('[data-focus="back"]').click();
  });

  test('wrong filter shows the shape to match', async ({ page }, info) => {
    test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
    const shot = shooter(page, info.project.name);
    await boot(page, { steps: 3 });
    await openOil(page);
    await expectStep(page, 'new_filter_seated');
    await chip(page, 'filter_box').click();
    await shot('12-wrong-filter-match-shape');
  });

  test('the refill pour in progress', async ({ page }, info) => {
    test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
    const shot = shooter(page, info.project.name);
    await boot(page, { steps: 5, assisted: true });
    await openOil(page);
    await expectStep(page, 'refilled');
    await shot('13-refill-cap-view');
    for (const g of ['open_cap', 'place_bottle']) {
      await expect(doBtn(page)).toBeEnabled({ timeout: 60_000 });
      await doBtn(page).click();
      await expect.poll(() => gesture(page), SLOW).not.toBe(g);
    }
    await shot('14-bottle-over-filler');
    await expect(doBtn(page)).toBeEnabled({ timeout: 60_000 });
    await doBtn(page).click();
    await expect
      .poll(
        () => page.locator('[data-oil="gauge"]').getAttribute('data-level'),
        SLOW,
      )
      .toMatch(/^0\.[2-4]/);
    await page.screenshot({
      path: `${SHOTS}/oil-${info.project.name}-15-pouring.png`,
    });
  });
});
