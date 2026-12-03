import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  apply,
  dryDone,
  serviceDone,
  washDone,
} from '../../src/garage/state/testkit.ts';
import { reduce } from '../../src/garage/state/reducer.ts';
import { gameConfig } from '../../src/garage/content/garage.ts';
import type { GameEvent, RunState } from '../../src/garage/state/types.ts';
import { seed, RUN_KEY } from './wash-helpers.ts';
import {
  cameraArrived,
  enter,
  game,
  gameFrames,
  hud,
  openPage,
  travel,
} from './helpers.ts';

/*
 * Dry and equip. Runs on both projects (desktop, touch landscape). Saves are
 * built with the real reducer: post-wash for the drying tests, post-dry for the
 * equip tests. Most paths run with reduced motion on, so every animation ends
 * at once and the test only waits for state; the gesture tests run with motion.
 */

const SHOTS = 'docs/garage/qa/m3';
const PARTS = [
  'crash_bar',
  'support_left',
  'support_right',
  'bag_left',
  'bag_right',
  'rear_rack',
] as const;
const NODE: Record<string, string> = {
  crash_bar: 'crash_bar',
  support_left: 'support_l',
  support_right: 'support_r',
  bag_left: 'bag_l',
  bag_right: 'bag_r',
  rear_rack: 'rear_rack',
};

const install = (s: RunState, ...parts: string[]): RunState =>
  parts.reduce(
    (cur, part) => apply(cur, { type: 'INSTALL', part } as GameEvent),
    s,
  );

interface Boot {
  motion?: boolean;
  assisted?: boolean;
}

/** Open the garage with a seeded run (seeded once per tab, so a reload keeps real progress) and press Resume. */
async function boot(page: Page, run: RunState, o: Boot = {}) {
  await seed(page, run, {
    reducedMotion: o.motion ? 'off' : 'on',
    assisted: o.assisted ?? false,
    // E2E_FOV=60 or 110 runs the spec at the extremes of the setting: it must never crop a task.
    ...(process.env.E2E_FOV ? { fov: Number(process.env.E2E_FOV) } : {}),
  });
  await resume(page);
}

async function resume(page: Page) {
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
}

const num = async (page: Page, attr: string) =>
  parseFloat((await game(page).getAttribute(attr)) ?? 'NaN');
const elapsed = (page: Page) => num(page, 'data-dry-elapsed');
const toast = (page: Page) => page.locator('.cth-toast');
/** Toasts stack for a moment: look for the one that says it. */
const toastSays = (page: Page, text: string) =>
  page.locator('.cth-toast').filter({ hasText: text }).last();
const doBtn = (page: Page) => page.locator('[data-step="do"]');
const chip = (page: Page, id: string) => page.locator(`[data-tray="${id}"]`);
const mount = (page: Page, id: string) => page.locator(`[data-mount="${id}"]`);
const finishBtn = (page: Page) => page.locator('[data-dry="finish"]');

async function savedRun(page: Page): Promise<RunState> {
  return page.evaluate((k) => {
    const raw = localStorage.getItem(k);
    return JSON.parse(raw ?? 'null') as RunState;
  }, RUN_KEY);
}

/**
 * Read a published aim point (fractions of the view) once the walk has ended: the value is refreshed four
 * times a second, so four equal readings in a row, inside the view, mean the camera has stopped.
 */
async function settledAim(page: Page, attr: string): Promise<[number, number]> {
  let last = '';
  let same = 0;
  for (let i = 0; i < 80; i++) {
    const now = (await game(page).getAttribute(attr)) ?? '';
    const [x = -1, y = -1] = now.split(',').map(Number);
    // Only a reading inside the view counts: before the walk starts the aim point is somewhere else.
    const inView = x > 0.02 && x < 0.98 && y > 0.02 && y < 0.98;
    same = inView && now === last ? same + 1 : 0;
    last = now;
    if (same >= 4) break;
    await page.waitForTimeout(200);
  }
  const [fx, fy] = last.split(',').map(Number) as [number, number];
  expect(fx, `${attr} x`).toBeGreaterThan(0.02);
  expect(fx, `${attr} x`).toBeLessThan(0.98);
  expect(fy, `${attr} y`).toBeGreaterThan(0.02);
  expect(fy, `${attr} y`).toBeLessThan(0.98);
  return [fx, fy];
}

/** Walk to the wash bay, aim at the wall switch and click it (the aim point is published as a plain data attribute). */
async function pressSwitch(page: Page) {
  await travel(page, 'station', 'wash');
  const [fx, fy] = await settledAim(page, 'data-dry-switch-at');
  const box = (await page.locator('canvas.cth-canvas').boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.click(box.x + fx * box.width, box.y + fy * box.height);
}

async function startDrying(page: Page) {
  await pressSwitch(page);
  await expect(game(page)).toHaveAttribute('data-dry-active', '1');
  await expect(page.locator('[data-dry="hud"]')).toBeVisible();
}

/** Walk to the packing bench and click the rack where a player would (its aim point is a plain data attribute). */
async function clickRack(page: Page) {
  await travel(page, 'station', 'packing');
  const [fx, fy] = await settledAim(page, 'data-equip-rack-at');
  const box = (await page.locator('canvas.cth-canvas').boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.click(box.x + fx * box.width, box.y + fy * box.height);
}

async function openRack(page: Page) {
  await clickRack(page);
  await expect(game(page)).toHaveAttribute('data-mode', 'focus');
  await expect(game(page)).toHaveAttribute('data-equip-phase', 'idle');
  await cameraArrived(page);
}

async function fitted(page: Page, n: number) {
  await expect(game(page)).toHaveAttribute('data-equip-fitted', String(n), {
    timeout: 60_000,
  });
  await expect(game(page)).toHaveAttribute('data-equip-busy', '0', {
    timeout: 60_000,
  });
}

/** Tap path: tap the part, tap its mount, press the main button until the fasteners are done. */
async function fitByTap(page: Page, part: string, n: number) {
  await chip(page, part).click();
  await expect(game(page)).toHaveAttribute('data-equip-selected', part);
  await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
  await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
  await mount(page, part).click();
  await expect(game(page)).toHaveAttribute('data-equip-phase', 'fasten');
  await doBtn(page).click();
  await fitted(page, n);
}

async function accessories(page: Page) {
  return page.evaluate(() => {
    const el = document.querySelector('.cth') as
      | (HTMLElement & {
          __cthStats?: () => {
            accessories: { name: string; visible: boolean }[];
          };
        })
      | null;
    return el?.__cthStats?.().accessories ?? [];
  });
}

async function centre(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error('element has no box');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test.describe('dry', () => {
  test.setTimeout(120_000);

  test('the switch is the next step after the wash; drying starts, the HUD shows progress, Finish appears (reduced motion)', async ({
    page,
  }) => {
    await boot(page, washDone());
    await expect(page.locator('[data-dry="hud"]')).toBeHidden();
    await startDrying(page);
    await expect(page.locator('[data-dry="time"]')).toContainText(/\d+ s left/);
    await expect(finishBtn(page)).toBeVisible();
    await expect(page.locator('[data-dry="bar"]')).toHaveAttribute(
      'aria-valuenow',
      /\d+/,
    );
    // The lamp is on at once with reduced motion, the clock moves.
    await expect(game(page)).toHaveAttribute('data-dry-lamp', '1.00');
    await expect
      .poll(() => elapsed(page), { timeout: 30_000 })
      .toBeGreaterThan(0.5);
  });

  test('the switch is not offered before the wash is done', async ({
    page,
  }) => {
    await boot(page, serviceDone());
    await pressSwitch(page);
    await page.waitForTimeout(800);
    await expect(game(page)).toHaveAttribute('data-dry-active', '0');
    await expect(page.locator('[data-dry="hud"]')).toBeHidden();
    await expect(toast(page)).toHaveCount(0);
  });

  test('Q14: drying advances only while the game runs; pause and a hidden tab freeze it', async ({
    page,
  }) => {
    await boot(page, washDone());
    await startDrying(page);
    await expect
      .poll(() => elapsed(page), { timeout: 30_000 })
      .toBeGreaterThan(0.75);

    // Pause: the clock and the game loop stand still.
    await hud(page, 'pause').click();
    await expect(page.locator('[data-pause="resume"]')).toBeVisible();
    const e1 = await elapsed(page);
    const f1 = await gameFrames(page);
    await page.waitForTimeout(1800);
    expect(await elapsed(page)).toBe(e1);
    expect(await gameFrames(page)).toBe(f1);
    await page.locator('[data-pause="resume"]').click();
    await expect
      .poll(() => elapsed(page), { timeout: 30_000 })
      .toBeGreaterThan(e1 + 0.5);

    // A hidden tab pauses the game too.
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.locator('[data-pause="resume"]')).toBeVisible();
    const e2 = await elapsed(page);
    const f2 = await gameFrames(page);
    await page.waitForTimeout(1800);
    expect(await elapsed(page)).toBe(e2);
    expect(await gameFrames(page)).toBe(f2);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // Coming back does not resume by itself: the player decides.
    await page.waitForTimeout(600);
    expect(await elapsed(page)).toBe(e2);
    await page.locator('[data-pause="resume"]').click();
    await expect
      .poll(() => elapsed(page), { timeout: 30_000 })
      .toBeGreaterThan(e2 + 0.5);
  });

  test('Finish drying: complete at once, lamp dims, the switch turns it off and on', async ({
    page,
  }) => {
    await boot(page, washDone());
    await startDrying(page);
    await finishBtn(page).click();
    await expect(game(page)).toHaveAttribute('data-dry-complete', '1');
    expect(await elapsed(page)).toBe(12);
    await expect(game(page)).toHaveAttribute('data-dry-lamp', '0.20');
    await expect(finishBtn(page)).toBeHidden();
    await expect(toastSays(page, 'The bike is dry')).toBeVisible();
    await expect
      .poll(async () => (await savedRun(page)).dry.complete, {
        timeout: 10_000,
      })
      .toBe(true);
    const run = await savedRun(page);
    expect(run.completed).toContain('dry');

    // The player switches the lamp off, and on again.
    await pressSwitch(page);
    await expect(game(page)).toHaveAttribute('data-dry-lamp', '0.00');
    await pressSwitch(page);
    await expect(game(page)).toHaveAttribute('data-dry-lamp', '0.20');
  });

  test('reload in the middle of drying restores the progress and the lamp', async ({
    page,
  }) => {
    await boot(page, washDone());
    await startDrying(page);
    await expect
      .poll(() => elapsed(page), { timeout: 30_000 })
      .toBeGreaterThan(1.5);
    // Let the debounced save land, then reload.
    await expect
      .poll(async () => (await savedRun(page)).dry.elapsed, { timeout: 10_000 })
      .toBeGreaterThan(1);
    const saved = (await savedRun(page)).dry.elapsed;
    await page.reload();
    await resume(page);
    await expect(game(page)).toHaveAttribute('data-dry-active', '1');
    await expect(game(page)).toHaveAttribute('data-dry-complete', '0');
    // At least what was saved, and not a reset to zero.
    expect(await elapsed(page)).toBeGreaterThanOrEqual(saved - 0.01);
    await expect(game(page)).toHaveAttribute('data-dry-lamp', '1.00');
    await expect(page.locator('[data-dry="hud"]')).toBeVisible();
    await expect(finishBtn(page)).toBeVisible();
    await expect
      .poll(() => elapsed(page), { timeout: 30_000 })
      .toBeGreaterThan(saved + 0.5);
  });

  test('the cloth: two delicate parts, by buttons, speed the clock up', async ({
    page,
  }) => {
    await boot(page, washDone());
    await startDrying(page);
    await page.locator('[data-dry="cloth"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await expect(game(page)).toHaveAttribute('data-dry-cloth', 'on');
    await expect(page.locator('[data-dry="pad"]')).toHaveCount(2);
    const before = await elapsed(page);
    await page.locator('[data-step="wipe_headlight"]').click();
    await expect(
      page.locator('[data-dry="pad"][data-zone="headlight"]'),
    ).toHaveClass(/is-done/);
    await page.locator('[data-step="wipe_dial"]').click();
    // Both done: the view leaves by itself and the cloth button is gone.
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(page.locator('[data-dry="cloth"]')).toBeHidden();
    // Four seconds of credit are paid out on top of the clock.
    await expect
      .poll(() => elapsed(page), { timeout: 60_000 })
      .toBeGreaterThan(before + 3.5);
  });

  test('the cloth by dragging across a glowing spot (motion on)', async ({
    page,
  }) => {
    await boot(page, washDone(), { motion: true });
    await startDrying(page);
    await page.locator('[data-dry="cloth"]').click();
    await expect(page.locator('[data-dry="pad"]')).toHaveCount(2);
    const pad = page.locator('[data-dry="pad"][data-zone="headlight"]');
    await expect(pad).toBeVisible();
    // Wait for the camera to settle on the pad (it is hidden while it is still behind the moving camera).
    let last = { x: -999, y: -999 };
    let same = 0;
    for (let i = 0; i < 80 && same < 4; i++) {
      await page.waitForTimeout(150);
      const box = await pad.boundingBox();
      if (!box) {
        same = 0;
        continue;
      }
      const now = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      same = Math.hypot(now.x - last.x, now.y - last.y) < 0.6 ? same + 1 : 0;
      last = now;
    }
    expect(same).toBeGreaterThanOrEqual(4);
    const c = await centre(pad);
    await page.mouse.move(c.x - 40, c.y);
    await page.mouse.down();
    for (let k = 0; k < 6; k++) {
      await page.mouse.move(c.x + 40, c.y + 4, { steps: 8 });
      await page.mouse.move(c.x - 40, c.y - 4, { steps: 8 });
    }
    await page.mouse.up();
    await expect(pad).toHaveClass(/is-done/);
  });

  test('screenshots: switch, lamp on with the timer, cloth', async ({
    page,
  }, info) => {
    await boot(page, washDone(), { motion: true });
    await travel(page, 'station', 'wash');
    await page.waitForTimeout(1200);
    await page.screenshot({
      path: `${SHOTS}/de-${info.project.name}-dry-switch.png`,
    });
    await startDrying(page);
    await page.waitForTimeout(1800);
    await travel(page, 'station', 'bike');
    await page.waitForTimeout(1800);
    await page.screenshot({
      path: `${SHOTS}/de-${info.project.name}-dry-lamp-on.png`,
    });
    await page.locator('[data-dry="cloth"]').click();
    await expect(page.locator('[data-dry="pad"]')).toHaveCount(2);
    await page.waitForTimeout(1800);
    await page.screenshot({
      path: `${SHOTS}/de-${info.project.name}-dry-cloth.png`,
    });
  });
});

test.describe('equip', () => {
  test.setTimeout(180_000);

  test('the rack is locked until the bike is dry: the reason is shown, no focus view', async ({
    page,
  }) => {
    await boot(page, washDone());
    await clickRack(page);
    await expect(toastSays(page, 'Let the bike dry first.')).toBeVisible();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(hud(page, 'focus')).toBeHidden();
    // All six copies hang on the rack.
    await expect(game(page)).toHaveAttribute(
      'data-equip-rack',
      PARTS.join(','),
    );
  });

  test('every part by tap: pick, tap the mount, secure; order obeys the supports', async ({
    page,
  }) => {
    await boot(page, dryDone());
    await openRack(page);
    await expect(
      page.locator('[data-equip="tray"] [data-tray]:visible'),
    ).toHaveCount(6);
    const order = [
      'crash_bar',
      'support_left',
      'support_right',
      'bag_left',
      'bag_right',
      'rear_rack',
    ];
    for (const [i, part] of order.entries()) await fitByTap(page, part, i + 1);
    await expect(game(page)).toHaveAttribute('data-equip-rack', '');
    await expect(
      page.locator('[data-equip="tray"] [data-tray]:visible'),
    ).toHaveCount(0);
    await expect
      .poll(async () => (await savedRun(page)).installed.length, {
        timeout: 10_000,
      })
      .toBe(6);
    const run = await savedRun(page);
    expect([...run.installed].sort()).toEqual([...PARTS].sort());
    expect(new Set(run.installed).size).toBe(6);
    // The real accessory nodes are on the bike.
    const acc = await accessories(page);
    for (const part of PARTS)
      expect(acc.find((a) => a.name === NODE[part])?.visible, part).toBe(true);
  });

  test('keyboard path: Enter picks, Enter on the mount fits, R secures each fastener', async ({
    page,
  }) => {
    await boot(page, dryDone());
    await openRack(page);
    await chip(page, 'crash_bar').focus();
    await page.keyboard.press('Enter');
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await mount(page, 'crash_bar').focus();
    await page.keyboard.press('Enter');
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'fasten');
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    // Two symbolic fasteners: R turns the first, then the second.
    await expect(page.locator('[data-equip="fastener"]')).toContainText(
      '1 of 2',
    );
    await page.keyboard.press('KeyR');
    await expect(page.locator('[data-equip="fastener"]')).toContainText(
      '2 of 2',
    );
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await page.keyboard.press('KeyR');
    await fitted(page, 1);
    await expect(toastSays(page, 'Crash bar fitted.')).toBeVisible();
  });

  test('assisted: one tap per move on the glowing spots', async ({ page }) => {
    await boot(page, dryDone(), { assisted: true });
    await openRack(page);
    await chip(page, 'crash_bar').click();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await mount(page, 'crash_bar').click();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'fasten');
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    // The main button plays one move: one fastener, then the second.
    await doBtn(page).click();
    await expect(page.locator('[data-equip="fastener"]')).toContainText(
      '2 of 2',
    );
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await doBtn(page).click();
    await fitted(page, 1);
  });

  test('the main button fits the next free part with one press', async ({
    page,
  }) => {
    await boot(page, dryDone());
    await openRack(page);
    await expect(doBtn(page)).toContainText('Fit Crash bar');
    await doBtn(page).click();
    await fitted(page, 1);
    await expect(doBtn(page)).toContainText('Fit Left support');
    await doBtn(page).click();
    await fitted(page, 2);
    // A bag only appears as "next" once its support is on.
    await doBtn(page).click();
    await fitted(page, 3);
    await expect(doBtn(page)).toContainText('Fit Left bag');
  });

  test('wrong side: turned down neutrally, the part goes back, nothing is saved', async ({
    page,
  }) => {
    await boot(page, dryDone());
    await openRack(page);
    await chip(page, 'support_left').click();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await mount(page, 'support_right').click();
    await expect(toastSays(page, 'other side')).toBeVisible();
    await expect(toastSays(page, 'Try the matching part')).toBeVisible();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'idle');
    await expect(game(page)).toHaveAttribute('data-equip-selected', '');
    await fitted(page, 0);
    // The part is still on offer, and still goes on its own side.
    await expect(chip(page, 'support_left')).toBeVisible();
    await fitByTap(page, 'support_left', 1);
    const run = await savedRun(page);
    expect(run.installed).not.toContain('support_right');
  });

  test('a bag needs its support first: rejected, then accepted after the support', async ({
    page,
  }) => {
    await boot(page, dryDone());
    await openRack(page);
    await expect(chip(page, 'bag_left')).toHaveClass(/is-locked/);
    await chip(page, 'bag_left').click();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await mount(page, 'bag_left').click();
    await expect(toastSays(page, 'Fit the left support first.')).toBeVisible();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'idle');
    await fitted(page, 0);
    // The right support does not unlock the left bag.
    await fitByTap(page, 'support_right', 1);
    await chip(page, 'bag_left').click();
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await mount(page, 'bag_left').click();
    await expect(toastSays(page, 'Fit the left support first.')).toBeVisible();
    await fitted(page, 1);
    await expect(chip(page, 'bag_right')).not.toHaveClass(/is-locked/);
    await fitByTap(page, 'support_left', 2);
    await expect(chip(page, 'bag_left')).not.toHaveClass(/is-locked/);
    await fitByTap(page, 'bag_left', 3);
  });

  test('a part cannot be installed twice (the rack and the reducer both refuse)', async ({
    page,
  }) => {
    const run = install(dryDone(), 'crash_bar', 'support_left');
    // The reducer: duplicate, and a bag before its support, are plain rejections.
    const dup = reduce(run, { type: 'INSTALL', part: 'crash_bar' }, gameConfig);
    expect(dup.ok).toBe(false);
    expect(!dup.ok && dup.reason.code).toBe('duplicate');
    const early = reduce(
      run,
      { type: 'INSTALL', part: 'bag_right' },
      gameConfig,
    );
    expect(!early.ok && early.reason.code).toBe('locked');
    // The game: fitted parts are gone from the rack and the list.
    await boot(page, run);
    await expect(game(page)).toHaveAttribute(
      'data-equip-rack',
      'support_right,bag_left,bag_right,rear_rack',
    );
    await openRack(page);
    await expect(chip(page, 'crash_bar')).toHaveCount(0);
    await expect(mount(page, 'crash_bar')).toBeHidden();
    await expect(
      page.locator('[data-equip="tray"] [data-tray]:visible'),
    ).toHaveCount(4);
    await expect(game(page)).toHaveAttribute('data-equip-fitted', '2');
  });

  test('Q15: accessories are visible after a reload, and only the fitted ones', async ({
    page,
  }) => {
    await boot(page, dryDone());
    await openRack(page);
    await fitByTap(page, 'crash_bar', 1);
    await fitByTap(page, 'support_left', 2);
    await fitByTap(page, 'bag_left', 3);
    await expect
      .poll(async () => (await savedRun(page)).installed.length, {
        timeout: 10_000,
      })
      .toBe(3);
    await page.reload();
    await resume(page);
    await expect
      .poll(async () => (await accessories(page)).length, { timeout: 10_000 })
      .toBeGreaterThan(0);
    const acc = await accessories(page);
    const want = new Set(['crash_bar', 'support_l', 'bag_l']);
    for (const name of Object.values(NODE))
      expect(acc.find((a) => a.name === name)?.visible, name).toBe(
        want.has(name),
      );
    // The rack shows exactly what is still to fit.
    await expect(game(page)).toHaveAttribute(
      'data-equip-rack',
      'support_right,bag_right,rear_rack',
    );
  });

  test('a drag from the list to the mount fits the part (pointer path)', async ({
    page,
  }) => {
    await boot(page, dryDone(), { motion: true });
    await openRack(page);
    const c = await centre(chip(page, 'crash_bar'));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x, c.y - 70, { steps: 5 });
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
    await expect(chip(page, 'crash_bar')).toHaveClass(/is-held/);
    // Settle the camera, then carry the part to its ring.
    let m = await centre(mount(page, 'crash_bar'));
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(120);
      const now = await centre(mount(page, 'crash_bar'));
      if (Math.hypot(now.x - m.x, now.y - m.y) < 0.6 && i > 4) break;
      m = now;
    }
    await page.mouse.move(m.x, m.y, { steps: 12 });
    await page.mouse.up();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'fasten', {
      timeout: 30_000,
    });
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0', {
      timeout: 30_000,
    });
    await expect(page.locator('[data-equip="fastener"]')).toContainText(
      '1 of 2',
    );
  });

  test('a drag released over nothing sends the part back in 180 ms', async ({
    page,
  }) => {
    await boot(page, dryDone(), { motion: true });
    await openRack(page);
    // In the short landscape column the tray scrolls above the pinned step row: bring the tile to the middle first.
    await chip(page, 'rear_rack').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const c = await centre(chip(page, 'rear_rack'));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x, c.y - 80, { steps: 5 });
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
    // Release in a corner of the view, far from any mount.
    await page.mouse.move(60, 120, { steps: 8 });
    await page.mouse.up();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'idle', {
      timeout: 15_000,
    });
    await expect(game(page)).toHaveAttribute('data-equip-fitted', '0');
    await expect(chip(page, 'rear_rack')).toBeVisible();
  });

  test('fasteners by circling the glowing ring with the pointer', async ({
    page,
  }) => {
    await boot(page, dryDone(), { motion: true });
    await openRack(page);
    await chip(page, 'bag_left').waitFor();
    await fitByTapNoSecure(page, 'support_left');
    const marker = page.locator('[data-equip="marker"]');
    for (let i = 0; i < 2; i++) {
      await expect(marker).toHaveClass(/is-on/);
      await expect(game(page)).toHaveAttribute('data-equip-fast', String(i));
      // A player who misses the ring tries again: so does the test (at most three tries per fastener).
      for (let attempt = 0; attempt < 3; attempt++) {
        await markerStable(page, marker);
        await circleOn(page, marker, 1.1);
        await page.mouse.up();
        const moved = await game(page)
          .evaluate(
            (el, want) =>
              new Promise<boolean>((resolve) => {
                const t0 = performance.now();
                const tick = () => {
                  const f = el.getAttribute('data-equip-fast');
                  const n = el.getAttribute('data-equip-fitted');
                  if (want === 0 ? f === '1' : n === '1') resolve(true);
                  else if (performance.now() - t0 > 2500) resolve(false);
                  else setTimeout(tick, 100);
                };
                tick();
              }),
            i,
          )
          .catch(() => false);
        if (moved) break;
      }
    }
    await fitted(page, 1);
  });

  test('screenshots: rack, part in hand, fastening, everything fitted', async ({
    page,
  }, info) => {
    await boot(page, dryDone(), { motion: true });
    await travel(page, 'station', 'packing');
    await page.waitForTimeout(1500);
    await page.screenshot({
      path: `${SHOTS}/de-${info.project.name}-equip-rack.png`,
    });
    await clickRack(page);
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'idle');
    await chip(page, 'support_left').click();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
    await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
    await page.waitForTimeout(1500);
    await page.screenshot({
      path: `${SHOTS}/de-${info.project.name}-equip-held.png`,
    });
    await mount(page, 'support_left').click();
    await expect(game(page)).toHaveAttribute('data-equip-phase', 'fasten');
    await page.locator('[data-equip="marker"]').waitFor();
    await page.waitForTimeout(400);
    await doBtn(page).click();
    await page.waitForTimeout(250);
    await page.screenshot({
      path: `${SHOTS}/de-${info.project.name}-equip-fastening.png`,
    });
    await fitted(page, 1);
    for (let n = 2; n <= 6; n++) {
      await doBtn(page).click();
      await fitted(page, n);
    }
    await page.waitForTimeout(1200);
    await page.screenshot({
      path: `${SHOTS}/de-${info.project.name}-equip-done.png`,
    });
  });
});

async function fitByTapNoSecure(page: Page, part: string) {
  await chip(page, part).click();
  await expect(game(page)).toHaveAttribute('data-equip-phase', 'held');
  // One tap, right after the pick, while the part is still flying in: the game keeps it.
  await mount(page, part).click();
  await expect(game(page)).toHaveAttribute('data-equip-phase', 'fasten');
  await expect(game(page)).toHaveAttribute('data-equip-busy', '0');
}

async function markerStable(page: Page, marker: Locator) {
  let last = await centre(marker);
  let same = 0;
  for (let i = 0; i < 300 && same < 3; i++) {
    await page.waitForTimeout(120);
    const now = await centre(marker);
    same = Math.hypot(now.x - last.x, now.y - last.y) < 0.6 ? same + 1 : 0;
    last = now;
  }
}

/** Circle the marker clockwise on screen, reading its centre again at every step. */
async function circleOn(page: Page, target: Locator, turns: number) {
  const radius = 46;
  const n = Math.ceil(turns * 36);
  const at = async (i: number) => {
    const c = await centre(target);
    const a = (2 * Math.PI * turns * i) / n - Math.PI / 2;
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
