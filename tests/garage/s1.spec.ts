import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { initialState, reduce } from '../../src/garage/state/reducer.ts';
import { gameConfig } from '../../src/garage/content/garage.ts';
import { enter, game, hud, openPage, travel } from './helpers.ts';

/*
 * S1: the air cleaner and the spark plugs. Runs on both projects (desktop,
 * touch landscape). Saves are built with the real reducer, never written by
 * hand. Most paths run with reduced motion on, so every animation ends at once
 * and the test only waits for state; the pointer tests run with motion on.
 */

const RUN_KEY = `cth:${gameConfig.brandId}:v1:run`;
const SETTINGS_KEY = `cth:${gameConfig.brandId}:v1:settings`;
const SHOTS = 'docs/garage/qa/m3';
type Steps = Record<string, readonly string[]>;
const ALL = gameConfig.serviceSteps as Steps;
const AIR = ALL.air_cleaner as readonly string[];
const PLUGS = ALL.spark_plugs as readonly string[];

/** A valid saved run: inspect done and the given steps committed. */
function seedRun(
  commit: { task: string; steps: readonly string[] }[],
  inspect = true,
): string {
  let s = initialState(gameConfig, 's1-seed');
  const events = [
    { type: 'ENTER' },
    ...(inspect ? [{ type: 'INSPECT', target: 'service_log' }] : []),
    ...(inspect
      ? commit.flatMap((c) =>
          c.steps.map((step) => ({ type: 'COMMIT_STEP', task: c.task, step })),
        )
      : []),
  ] as Parameters<typeof reduce>[1][];
  for (const e of events) {
    const r = reduce(s, e, gameConfig);
    if (!r.ok) throw new Error(`seed failed: ${JSON.stringify(r)}`);
    s = r.state;
  }
  return JSON.stringify(s);
}

interface BootOptions {
  air?: number;
  plugs?: readonly string[];
  inspect?: boolean;
  assisted?: boolean;
  motion?: boolean;
}

/** Open the garage with a seeded run (only when none is saved yet, so a reload keeps real progress). */
async function boot(page: Page, o: BootOptions = {}) {
  const settings = JSON.stringify({
    reducedMotion: o.motion ? 'off' : 'on',
    assisted: o.assisted ?? false,
    // E2E_FOV=60 or 110 runs the spec at the extremes of the setting: it must never crop a task.
    ...(process.env.E2E_FOV ? { fov: Number(process.env.E2E_FOV) } : {}),
  });
  const run = seedRun(
    [
      { task: 'air_cleaner', steps: AIR.slice(0, o.air ?? 0) },
      { task: 'spark_plugs', steps: o.plugs ?? [] },
    ],
    o.inspect ?? true,
  );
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

const doBtn = (page: Page) => page.locator('[data-step="do"]');
const flipBtn = (page: Page) => page.locator('[data-step="flip"]');
const chip = (page: Page, id: string) => page.locator(`[data-tray="${id}"]`);
const toast = (page: Page) => page.locator('.cth-toast').last();
const live = (page: Page) => hud(page, 'live');

/** Committed steps of a task in the live game state is mirrored in a data attribute; the save is debounced. */
async function committed(page: Page, task: string): Promise<string[]> {
  return page.evaluate(
    ([key, t]) => {
      const raw = localStorage.getItem(key as string);
      const run = raw ? JSON.parse(raw) : null;
      return (run?.steps?.[t as string] as string[] | undefined) ?? [];
    },
    [RUN_KEY, task],
  );
}

/** Centre of a DOM element in client pixels. */
async function centre(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error('element has no box');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Frames the game has drawn so far (the clock is slow in headless, so waiting is counted in frames). */
const frames = (page: Page) =>
  page.evaluate(() =>
    (
      document.querySelector('.cth') as unknown as { __cthFrames(): number }
    ).__cthFrames(),
  );

/**
 * Wait until an element has stopped moving: three readings in a row at the same spot, each after at least
 * one new frame (a slow software renderer can show the same pixel for seconds while a camera move waits for its frame).
 */
async function settled(loc: Locator) {
  const page = loc.page();
  let last = await centre(loc);
  let lastFrame = await frames(page);
  let same = 0;
  for (let i = 0; i < 600 && same < 3; i++) {
    await page.waitForTimeout(100);
    const f = await frames(page);
    if (f === lastFrame) continue;
    lastFrame = f;
    const now = await centre(loc);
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

/* ====================================================================== */
/* air cleaner                                                            */
/* ====================================================================== */

const airStep = (page: Page, id: string, timeout = 60_000) =>
  expect(game(page)).toHaveAttribute('data-air-step', id, { timeout });
const airIdle = (page: Page, timeout = 60_000) =>
  expect(game(page)).toHaveAttribute('data-air-busy', '0', { timeout });
const airVisual = (page: Page) => game(page).getAttribute('data-air-visual');
const airPos = (page: Page) => game(page).getAttribute('data-air-pos');
/** Click the glowing ring and wait until the step machine has moved on (the clock is slow in headless). */
async function airTap(page: Page) {
  const before = await airPos(page);
  const p = await settled(airTarget(page).first());
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => airPos(page), { timeout: 60_000 }).not.toBe(before);
  await airIdle(page);
}
const airTarget = (page: Page) =>
  page.locator('[data-svc-key="air"][data-svc="target"].is-on');

async function openAir(page: Page) {
  await travel(page, 'poi', 'air_cleaner');
  await expect(hud(page, 'prompt')).toContainText('Service the air cleaner');
  await hud(page, 'prompt').click();
  await expect(game(page)).toHaveAttribute('data-mode', 'focus');
  await expect(game(page)).toHaveAttribute('data-air-step', /.+/);
}

test.describe('air cleaner', () => {
  test.setTimeout(240_000);

  test('locked until the service log is read: the focus view says why and offers nothing', async ({
    page,
  }) => {
    await boot(page, { inspect: false });
    await travel(page, 'poi', 'air_cleaner');
    await hud(page, 'prompt').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'Check the service log first.',
    );
    await expect(doBtn(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });

  test('full task with the keyboard: orientation is rejected neutrally, R turns it, four steps', async ({
    page,
  }) => {
    await boot(page);
    await openAir(page);
    await expect(doBtn(page)).toBeFocused();
    await airStep(page, 'cover_open');
    await expect.poll(() => airVisual(page)).toContain('cover:on old:0');
    // Two latch flips and the pull: the whole step with Enter.
    await page.keyboard.press('Enter');
    await airStep(page, 'old_removed');
    await airIdle(page);
    await expect.poll(() => airVisual(page)).toMatch(/cover:off old:1 new:0/);
    await expect(live(page)).toContainText(
      'The cover is off and resting in the tray.',
    );
    await expect(chip(page, 'cover')).toBeVisible();
    await page.keyboard.press('Enter');
    await airStep(page, 'new_seated');
    await airIdle(page);
    await expect(chip(page, 'filter_old')).toBeVisible();
    // Side by side: the old and the clean element with a caption.
    await expect(page.locator('[data-svc="compare"]')).toBeVisible();
    await expect(page.locator('[data-svc="compare"]')).toContainText(
      'Dark and dusty',
    );
    // The clean element starts turned over: the first try is turned back with a ghost.
    await expect.poll(() => airVisual(page)).toContain('flip:1');
    await doBtn(page).focus();
    await page.keyboard.press('Enter');
    await expect(toast(page)).toContainText('Try it the other way round');
    await airIdle(page);
    await airStep(page, 'new_seated');
    await expect(game(page)).toHaveAttribute('data-air-done', '2');
    // R turns it over; Enter fits it.
    await page.keyboard.press('KeyR');
    await expect.poll(() => airVisual(page)).toContain('flip:0');
    await doBtn(page).focus();
    await page.keyboard.press('Enter');
    await airStep(page, 'cover_closed');
    await airIdle(page);
    await expect.poll(() => airVisual(page)).toMatch(/cover:off old:0 new:1/);
    // The cover goes on and the latches close.
    await page.keyboard.press('Enter');
    await airStep(page, 'done');
    await airIdle(page);
    await expect
      .poll(() => airVisual(page))
      .toMatch(/cover:on old:0 new:0 flip:\d latch:shut,shut/);
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'The air cleaner is done.',
    );
    await expect.poll(() => committed(page, 'air_cleaner')).toHaveLength(4);
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });

  test('assisted: one tap on a glowing ring plays one move, aligning the element', async ({
    page,
  }) => {
    await boot(page, { assisted: true });
    await openAir(page);
    await airStep(page, 'cover_open');
    await airIdle(page);
    const gesture = async () => game(page).getAttribute('data-air-gesture');
    // A tap away from the rings only nudges.
    await page.mouse.click(40, 200);
    await expect(toast(page)).toContainText('Tap the glowing ring');
    expect(await gesture()).toBe('latch');
    for (const expected of ['latch', 'latch', 'pull_cover']) {
      expect(await gesture()).toBe(expected);
      await airTap(page);
    }
    await airStep(page, 'old_removed');
    expect(await gesture()).toBe('lift_old');
    await airTap(page);
    await airStep(page, 'new_seated');
    // Turned over at the start; assist aligns it and fits it in one tap.
    await expect.poll(() => airVisual(page)).toContain('flip:1');
    await airTap(page);
    await airStep(page, 'cover_closed');
    for (const expected of ['place_cover', 'latch', 'latch']) {
      expect(await gesture()).toBe(expected);
      await airTap(page);
    }
    await airStep(page, 'done');
    await expect.poll(() => airVisual(page)).toMatch(/cover:on/);
    await expect.poll(() => committed(page, 'air_cleaner')).toHaveLength(4);
  });

  test('pointer path with motion: latch taps, pull, drag out, wrong way round rejected, ghost, right way fits', async ({
    page,
  }) => {
    await boot(page, { motion: true });
    await openAir(page);
    await airStep(page, 'cover_open');
    // Two latches: tap each glowing ring.
    await airTap(page);
    await airTap(page);
    await expect.poll(() => airVisual(page)).toContain('latch:open,open');
    // Pull the cover: drag away from the housing.
    let p = await settled(airTarget(page).first());
    await dragTo(page, p, { x: p.x - 140, y: p.y - 60 });
    await airStep(page, 'old_removed');
    await airIdle(page);
    await expect.poll(() => airVisual(page)).toMatch(/cover:off old:1/);
    // Drag the old element out and down to the tray.
    p = await settled(airTarget(page).first());
    const tray = await centre(
      chip(page, 'filter_old').or(chip(page, 'filter_new')).first(),
    );
    await dragTo(page, p, tray);
    await airStep(page, 'new_seated');
    await airIdle(page);
    // The worn element is never the one to fit: dragging it is refused neutrally.
    const old = await centre(chip(page, 'filter_old'));
    await dragTo(page, old, { x: old.x + 5, y: old.y - 120 });
    await expect(toast(page)).toContainText('That one is worn');
    // New element, turned over: dropped on the housing it is rejected and the ghost shows.
    const neu = await centre(chip(page, 'filter_new'));
    p = await settled(airTarget(page).first());
    await dragTo(page, neu, p);
    await expect.poll(() => airVisual(page)).toContain('ghost:1');
    await expect(toast(page)).toContainText('Try it the other way round');
    await airIdle(page);
    await airStep(page, 'new_seated');
    await expect(game(page)).toHaveAttribute('data-air-done', '2');
    await page.screenshot({ path: `${SHOTS}/s1-air-ghost.png` });
    // Flip with the button, drag it in the right way round.
    await flipBtn(page).click();
    await expect.poll(() => airVisual(page)).toContain('flip:0');
    await airIdle(page);
    await dragTo(page, await centre(chip(page, 'filter_new')), p);
    await airStep(page, 'cover_closed');
    await airIdle(page);
    // Cover from the tray onto the housing, then two latch taps.
    p = await settled(airTarget(page).first());
    await dragTo(page, await centre(chip(page, 'cover')), p);
    await expect
      .poll(() => game(page).getAttribute('data-air-gesture'))
      .toBe('latch');
    await airIdle(page);
    await airTap(page);
    await airTap(page);
    await airStep(page, 'done');
    await airIdle(page);
    await expect.poll(() => committed(page, 'air_cleaner')).toHaveLength(4);
  });

  test('reload in the middle restores the visuals from the committed steps', async ({
    page,
  }) => {
    await boot(page, { air: 2 });
    await openAir(page);
    await airStep(page, 'new_seated');
    await expect.poll(() => airVisual(page)).toMatch(/cover:off old:0 new:0/);
    // Fit the element, then reload before the cover goes on.
    await page.keyboard.press('KeyR');
    await doBtn(page).focus();
    await page.keyboard.press('Enter');
    await airStep(page, 'cover_closed');
    await airIdle(page);
    await expect.poll(() => committed(page, 'air_cleaner')).toHaveLength(3);
    await page.reload();
    await resume(page);
    await openAir(page);
    await airStep(page, 'cover_closed');
    await expect.poll(() => airVisual(page)).toMatch(/cover:off old:0 new:1/);
    await expect(chip(page, 'cover')).toBeVisible();
    await expect(chip(page, 'filter_old')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/s1-air-reload.png` });
    // Leaving mid task keeps the safe state: back out and in again changes nothing.
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await openAir(page);
    await airStep(page, 'cover_closed');
    await expect.poll(() => airVisual(page)).toMatch(/cover:off old:0 new:1/);
  });
});

/* ====================================================================== */
/* spark plugs                                                            */
/* ====================================================================== */

const LEFT = PLUGS.slice(0, 3);
const RIGHT = PLUGS.slice(3);
const plugPos = (page: Page) => game(page).getAttribute('data-plug-pos');
const plugVisual = (page: Page) => game(page).getAttribute('data-plug-visual');
const plugIdle = (page: Page, timeout = 60_000) =>
  expect(game(page)).toHaveAttribute('data-plug-busy', '0', { timeout });
const plugDone = (page: Page, n: number) =>
  expect(game(page)).toHaveAttribute('data-plug-done', String(n), {
    timeout: 60_000,
  });
const plugTarget = (page: Page) =>
  page.locator('[data-svc-key="plugs"][data-svc="target"].is-on');
const plugGesture = (page: Page) =>
  game(page).getAttribute('data-plug-gesture');

async function openPlugs(page: Page) {
  await travel(page, 'poi', 'spark_plugs');
  await expect(hud(page, 'prompt')).toContainText('Service the spark plugs');
  await hud(page, 'prompt').click();
  await expect(game(page)).toHaveAttribute('data-mode', 'focus');
  await expect(game(page)).toHaveAttribute('data-plug-pos', /.+/);
}

/** Tap the glowing ring and wait until the step machine has moved on. */
async function plugTap(page: Page) {
  const before = await plugPos(page);
  const p = await settled(plugTarget(page));
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => plugPos(page), { timeout: 60_000 }).not.toBe(before);
  await plugIdle(page);
}

/** Circle the glowing target: the centre is read again at every step, because the target moves with the camera. */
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
  await page.mouse.up();
}

test.describe('spark plugs', () => {
  test.setTimeout(300_000);

  test('locked until the service log is read: the focus view says why and offers nothing', async ({
    page,
  }) => {
    await boot(page, { inspect: false });
    await travel(page, 'poi', 'spark_plugs');
    await hud(page, 'prompt').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'Check the service log first.',
    );
    await expect(doBtn(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });

  test('full task with the keyboard: both cylinders, six steps, the view follows the work', async ({
    page,
  }) => {
    await boot(page);
    await openPlugs(page);
    await expect(doBtn(page)).toBeFocused();
    await expect(
      page.locator('[data-svc="tray"] [data-tray]:visible'),
    ).toHaveCount(4);
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:1 new:0 boot:on]');
    const live = hud(page, 'live');
    for (let i = 0; i < 3; i++) {
      await expect(game(page)).toHaveAttribute('data-plug-side', 'left');
      await doBtn(page).focus();
      await page.keyboard.press('Enter');
      await plugDone(page, i + 1);
      await plugIdle(page);
      await expect(live).toContainText(
        [
          'The left plug is out.',
          'The new left plug is in.',
          'The left lead is back on.',
        ][i] as string,
      );
    }
    // The left cylinder is finished: the view moves to the right one by itself.
    await expect(game(page)).toHaveAttribute('data-plug-side', 'right');
    await expect.poll(() => plugPos(page)).toBe('right:removed:0');
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:1 boot:on]');
    await expect
      .poll(() => plugVisual(page))
      .toContain('right[old:1 new:0 boot:on]');
    for (let i = 0; i < 3; i++) {
      await doBtn(page).focus();
      await page.keyboard.press('Enter');
      await plugDone(page, 4 + i);
      await plugIdle(page);
    }
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'Both cylinders are done.',
    );
    await expect.poll(() => committed(page, 'spark_plugs')).toHaveLength(6);
    expect(await committed(page, 'spark_plugs')).toEqual([...PLUGS]);
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });

  test('cylinders are independent: the right one first, then the left', async ({
    page,
  }) => {
    await boot(page);
    await openPlugs(page);
    await page.locator('[data-cyl="right"]').click();
    await expect(game(page)).toHaveAttribute('data-plug-side', 'right');
    await expect.poll(() => plugPos(page)).toBe('right:removed:0');
    for (let i = 0; i < 3; i++) {
      await doBtn(page).focus();
      await page.keyboard.press('Enter');
      await plugDone(page, i + 1);
      await plugIdle(page);
    }
    await expect.poll(() => committed(page, 'spark_plugs')).toEqual([...RIGHT]);
    // The right one is done: the view goes to the left one, which is untouched.
    await expect(game(page)).toHaveAttribute('data-plug-side', 'left');
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:1 new:0 boot:on]');
    await expect
      .poll(() => plugVisual(page))
      .toContain('right[old:0 new:1 boot:on]');
    for (let i = 0; i < 3; i++) {
      await doBtn(page).focus();
      await page.keyboard.press('Enter');
      await plugDone(page, 4 + i);
      await plugIdle(page);
    }
    await expect.poll(() => committed(page, 'spark_plugs')).toHaveLength(6);
  });

  test('wrong parts are turned away neutrally: wide socket, long plug, worn plug, wrong moment', async ({
    page,
  }) => {
    await boot(page);
    await openPlugs(page);
    // The socket chip plays the whole first step: lead off, socket on, plug out.
    await chip(page, 'socket_plug').focus();
    await page.keyboard.press('Enter');
    await plugDone(page, 1);
    await plugIdle(page);
    // The lead is off, the plug is in, now the tool matters: the wide socket is turned away.
    await chip(page, 'socket_wide').focus();
    await page.keyboard.press('Enter');
    await expect(toast(page)).toContainText('Try the matching part.');
    await plugIdle(page);
    await expect(game(page)).toHaveAttribute('data-plug-done', '1');
    // Finish the left cylinder's first step: the worn plug is in the tray now.
    await chip(page, 'plug_old').focus();
    await page.keyboard.press('Enter');
    await expect(toast(page)).toContainText('That plug is worn out.');
    // New plug step: the long plug is a look alike and is turned away; the card shows what to match.
    await chip(page, 'plug_long').focus();
    await page.keyboard.press('Enter');
    await expect(toast(page)).toContainText('Try the matching part.');
    await expect(page.locator('[data-svc="compare"]')).toBeVisible();
    await expect(game(page)).toHaveAttribute('data-plug-done', '1');
    await expect.poll(() => plugPos(page)).toBe('left:replaced:0');
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:0 boot:off]');
    // The right one fits and plays the step.
    await chip(page, 'plug_new').focus();
    await page.keyboard.press('Enter');
    await plugDone(page, 2);
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:1 boot:off]');
  });

  test('assisted: one tap on the glowing ring plays one move, six moves per cylinder', async ({
    page,
  }) => {
    await boot(page, { assisted: true });
    await openPlugs(page);
    await expect.poll(() => plugPos(page)).toBe('left:removed:0');
    await page.mouse.click(40, 200);
    await expect(toast(page)).toContainText('Tap the glowing ring');
    const order = [
      'pull_lead',
      'equip',
      'unscrew',
      'place_new',
      'screw_in',
      'connect_lead',
    ];
    for (const g of order) {
      expect(await plugGesture(page)).toBe(g);
      await plugTap(page);
    }
    await plugDone(page, 3);
    await expect(game(page)).toHaveAttribute('data-plug-side', 'right');
    for (const g of order) {
      expect(await plugGesture(page)).toBe(g);
      await plugTap(page);
    }
    await plugDone(page, 6);
    await expect.poll(() => committed(page, 'spark_plugs')).toHaveLength(6);
  });

  test('pointer path with motion: pull the boot, drag the socket, circle the plug, wrong plug, new plug, circle, snap the lead', async ({
    page,
  }, info) => {
    await boot(page, { motion: true });
    await openPlugs(page);
    await expect.poll(() => plugPos(page)).toBe('left:removed:0');
    // Pull the boot off: drag it straight out.
    let p = await settled(plugTarget(page));
    await page.screenshot({
      path: `${SHOTS}/s1-plug-start-${info.project.name}.png`,
    });
    await dragTo(page, p, { x: p.x - 150, y: p.y + 20 });
    await expect
      .poll(() => plugPos(page), { timeout: 60_000 })
      .toBe('left:removed:1');
    await plugIdle(page);
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:1 new:0 boot:off]');
    // The wide socket is turned away, the plug socket goes on.
    p = await settled(plugTarget(page));
    await dragTo(page, await centre(chip(page, 'socket_wide')), p);
    await expect(toast(page)).toContainText('Try the matching part.');
    await plugIdle(page);
    await expect.poll(() => plugPos(page)).toBe('left:removed:1');
    await dragTo(page, await centre(chip(page, 'socket_plug')), p);
    await expect
      .poll(() => plugPos(page), { timeout: 60_000 })
      .toBe('left:removed:2');
    await plugIdle(page);
    // Turn the plug out: counter clockwise, a round and a half.
    p = await settled(plugTarget(page));
    await page.screenshot({
      path: `${SHOTS}/s1-plug-turn-${info.project.name}.png`,
    });
    await circle(page, plugTarget(page), 1.7, false);
    await plugDone(page, 1);
    await plugIdle(page);
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:0 boot:off]');
    await expect(chip(page, 'plug_old')).toBeVisible();
    // The look alike is turned away; the matching plug goes to the seat.
    p = await settled(plugTarget(page));
    // In the short landscape column the tray scrolls above the pinned step row: bring the tile to the middle first.
    await chip(page, 'plug_long').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await dragTo(page, await centre(chip(page, 'plug_long')), p);
    await expect(toast(page)).toContainText('Try the matching part.');
    await plugIdle(page);
    await expect.poll(() => plugPos(page)).toBe('left:replaced:0');
    await page.screenshot({
      path: `${SHOTS}/s1-plug-compare-${info.project.name}.png`,
    });
    await dragTo(page, await centre(chip(page, 'plug_new')), p);
    await expect
      .poll(() => plugPos(page), { timeout: 60_000 })
      .toBe('left:replaced:1');
    await plugIdle(page);
    // Turn it in: clockwise.
    await circle(page, plugTarget(page), 1.7, true);
    await plugDone(page, 2);
    await plugIdle(page);
    // Push the boot back on: drag it to the plug.
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:1 boot:off]');
    const boot0 = await settled(plugTarget(page));
    await page.screenshot({
      path: `${SHOTS}/s1-plug-lead-${info.project.name}.png`,
    });
    // The ring sits on the hanging boot; the ghost boot shows where it goes: the seat, read from the page.
    const seat = (await game(page).getAttribute('data-plug-seat')) ?? '0,0';
    const [sx, sy] = seat.split(',').map(Number) as [number, number];
    await dragTo(page, boot0, { x: sx, y: sy });
    await plugDone(page, 3);
    await plugIdle(page);
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:1 boot:on]');
    await expect(game(page)).toHaveAttribute('data-plug-side', 'right');
  });

  test('reload in the middle restores each cylinder from its committed steps', async ({
    page,
  }) => {
    await boot(page, {
      plugs: ['left_removed', 'left_replaced', 'right_removed'],
    });
    await openPlugs(page);
    await expect.poll(() => plugPos(page)).toBe('left:lead_connected:0');
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:1 boot:off]');
    await expect
      .poll(() => plugVisual(page))
      .toContain('right[old:0 new:0 boot:off]');
    await expect(chip(page, 'plug_old')).toBeVisible();
    // Finish the left lead, then reload with the right cylinder half done.
    await doBtn(page).focus();
    await page.keyboard.press('Enter');
    await plugDone(page, 4);
    await plugIdle(page);
    await expect.poll(() => committed(page, 'spark_plugs')).toHaveLength(4);
    await page.reload();
    await resume(page);
    await openPlugs(page);
    await expect(game(page)).toHaveAttribute('data-plug-side', 'right');
    await expect.poll(() => plugPos(page)).toBe('right:replaced:0');
    await expect
      .poll(() => plugVisual(page))
      .toContain('left[old:0 new:1 boot:on]');
    await expect
      .poll(() => plugVisual(page))
      .toContain('right[old:0 new:0 boot:off]');
    await page.screenshot({ path: `${SHOTS}/s1-plug-reload.png` });
    // Leaving mid task keeps the safe state.
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await openPlugs(page);
    await expect
      .poll(() => plugVisual(page))
      .toContain('right[old:0 new:0 boot:off]');
  });
});
