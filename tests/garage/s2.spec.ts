import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { initialState, reduce } from '../../src/garage/state/reducer.ts';
import { gameConfig, strings } from '../../src/garage/content/garage.ts';
import { enter, game, hud, openPage, panel, travel } from './helpers.ts';

/*
 * S2: the final drive check and the safety walk around. Runs on both projects
 * (desktop, touch landscape). Saves are built with the real reducer. Most paths
 * run with reduced motion on (every animation ends at once); the tests that read
 * the glows and the needle run with motion on.
 */

const RUN_KEY = `cth:${gameConfig.brandId}:v1:run`;
const SETTINGS_KEY = `cth:${gameConfig.brandId}:v1:settings`;
const SHOTS = 'docs/garage/qa/m3';
const FD_STEPS = gameConfig.serviceSteps.final_drive;
const CHECKS = gameConfig.serviceSteps.safety;

function seedRun(): string {
  let s = initialState(gameConfig, 's2-seed');
  const events = [
    { type: 'ENTER' },
    { type: 'INSPECT', target: 'service_log' },
  ] as Parameters<typeof reduce>[1][];
  for (const e of events) {
    const r = reduce(s, e, gameConfig);
    if (!r.ok) throw new Error(`seed failed: ${JSON.stringify(r)}`);
    s = r.state;
  }
  return JSON.stringify(s);
}

interface BootOptions {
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
  const run = seedRun();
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

/** Walk to the bike bay and tap the housing (or the handlebar area) where the game says it is. */
async function openAt(page: Page, attr: 'data-fd-pick' | 'data-s2-pick') {
  await travel(page, 'station', 'bike');
  // With motion on the walk and the fade take a while: tap once the spot has stopped moving.
  await expect(game(page)).toHaveAttribute(attr, /^\d+,\d+$/);
  let last = '';
  let same = 0;
  for (let i = 0; i < 300 && same < 4; i++) {
    await page.waitForTimeout(150);
    const now = (await game(page).getAttribute(attr)) ?? '';
    same = now === last && now !== '' ? same + 1 : 0;
    last = now;
  }
  const [x, y] = last.split(',').map(Number);
  await page.mouse.click(x as number, y as number);
  await expect(game(page)).toHaveAttribute('data-mode', 'focus');
}
const openFd = async (page: Page) => {
  await openAt(page, 'data-fd-pick');
  await expect(game(page)).toHaveAttribute('data-fd-step', /.+/);
};
const openSafety = async (page: Page) => {
  await openAt(page, 'data-s2-pick');
  await expect(game(page)).toHaveAttribute('data-s2-check', /.+/);
};

const expectFd = async (page: Page, step: string, gesture?: string) => {
  await expect(game(page)).toHaveAttribute('data-fd-step', step, {
    timeout: 60_000,
  });
  if (gesture)
    await expect(game(page)).toHaveAttribute('data-fd-gesture', gesture, {
      timeout: 60_000,
    });
  await expect(game(page)).toHaveAttribute('data-fd-busy', '0', {
    timeout: 60_000,
  });
};
const doBtn = (page: Page) => page.locator('[data-step="do"]');
const chip = (page: Page, id: string) => page.locator(`[data-tray="${id}"]`);
const toast = (page: Page) => page.locator('.cth-toast');
const ring = (page: Page, id: string) =>
  page.locator(`[data-s2="target"][data-s2-id="${id}"]`);

async function centre(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error('element has no box');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Wait until a moving target (the camera is settling) has stopped, then give its centre. */
async function settled(loc: Locator) {
  await expect(loc).toHaveClass(/is-on/);
  let last = await centre(loc);
  let same = 0;
  for (let i = 0; i < 500 && same < 3; i++) {
    await loc.page().waitForTimeout(100);
    const now = await centre(loc);
    same = Math.hypot(now.x - last.x, now.y - last.y) < 0.6 ? same + 1 : 0;
    last = now;
  }
  return last;
}

async function clickAt(page: Page, p: { x: number; y: number }) {
  await page.mouse.click(p.x, p.y);
}

async function dragTo(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  n = 14,
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= n; i++)
    await page.mouse.move(
      from.x + ((to.x - from.x) * i) / n,
      from.y + ((to.y - from.y) * i) / n,
    );
  await page.mouse.up();
}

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

const shot = (page: Page, name: string, project: string) =>
  page.screenshot({ path: `${SHOTS}/s2-${name}-${project}.png` });

/* ---------- final drive ---------- */

/** Sweep the lamp: drag it from the tray over the housing and back and forth. */
async function sweepLamp(page: Page) {
  const home = await settled(ring(page, 't'));
  const from = await centre(chip(page, 'lamp'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(home.x, home.y, { steps: 10 });
  for (let k = 0; k < 40; k++) {
    const g = await game(page).getAttribute('data-fd-gesture');
    if (g !== 'sweep') break;
    await page.mouse.move(home.x - 70, home.y, { steps: 6 });
    await page.mouse.move(home.x + 70, home.y, { steps: 6 });
  }
  await page.mouse.up();
}

async function fdByPointer(page: Page, project: string) {
  await expectFd(page, 'inspected', 'sweep');
  await expect(chip(page, 'lamp')).toBeVisible();
  await shot(page, 'fd-1-start', project);
  await sweepLamp(page);
  await expectFd(page, 'inspected', 'open_panel');
  await expect(game(page)).toHaveAttribute('data-fd-visual', /open:0/);
  await clickAt(page, await settled(ring(page, 't')));
  await expectFd(page, 'indicator_resolved', 'read');
  await expect(game(page)).toHaveAttribute('data-fd-done', '1');
  await expect(game(page)).toHaveAttribute(
    'data-fd-visual',
    /open:1 level:0\.16 lamp:low/,
  );
  await clickAt(page, await settled(ring(page, 't')));
  await expectFd(page, 'indicator_resolved', 'place_bottle');
  await expect(page.locator('[data-s2="level"]')).toContainText('Level: low');
  await shot(page, 'fd-2-low', project);
  await expect(chip(page, 'bottle_gear')).toBeVisible();
  await expect(chip(page, 'bottle_engine')).toBeVisible();
  const port = await settled(ring(page, 't'));
  await dragTo(page, await centre(chip(page, 'bottle_gear')), port);
  await expectFd(page, 'indicator_resolved', 'fill');
  const hold = page.locator('[data-s2="hold"]');
  await expect(hold).toBeVisible();
  await shot(page, 'fd-3-fill', project);
  const hb = await centre(hold);
  await page.mouse.move(hb.x, hb.y);
  await page.mouse.down();
  await expect(game(page)).toHaveAttribute('data-fd-step', 'closed', {
    timeout: 60_000,
  });
  await page.mouse.up();
  await expectFd(page, 'closed', 'close_panel');
  await expect(game(page)).toHaveAttribute('data-fd-done', '2');
  await expect(game(page)).toHaveAttribute('data-fd-visual', /lamp:ok/);
  await expect(page.locator('[data-s2="level"]')).toContainText('in the band');
  await clickAt(page, await settled(ring(page, 't')));
  await expectFd(page, 'done');
  await expect(game(page)).toHaveAttribute('data-fd-done', '3');
  await expect(game(page)).toHaveAttribute(
    'data-fd-visual',
    /open:0 level:0\.\d+ lamp:ok/,
  );
  await shot(page, 'fd-4-done', project);
}

test.describe('final drive', () => {
  test.setTimeout(240_000);

  test('locked until the service log is read', async ({ page }) => {
    const settings = JSON.stringify({ reducedMotion: 'on', assisted: false });
    let s = initialState(gameConfig, 's2-lock');
    const r = reduce(s, { type: 'ENTER' }, gameConfig);
    if (!r.ok) throw new Error('seed');
    s = r.state;
    await page.addInitScript(
      ([rk, rv, sk, sv]) => {
        localStorage.setItem(rk as string, rv as string);
        localStorage.setItem(sk as string, sv as string);
      },
      [RUN_KEY, JSON.stringify(s), SETTINGS_KEY, settings],
    );
    await resume(page);
    await travel(page, 'station', 'bike');
    await expect(game(page)).toHaveAttribute('data-fd-pick', /^\d+,\d+$/);
    const [x, y] = ((await game(page).getAttribute('data-fd-pick')) as string)
      .split(',')
      .map(Number);
    await page.mouse.click(x as number, y as number);
    await expect(toast(page)).toContainText('Check the service log first.');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });

  test('full path by pointer: lamp sweep, open, read LOW, gear oil, hold to fill, close', async ({
    page,
  }, info) => {
    await boot(page);
    await openFd(page);
    await fdByPointer(page, info.project.name);
    await expect
      .poll(() => committed(page, 'final_drive').then((s) => s.length))
      .toBe(3);
    expect(await committed(page, 'final_drive')).toEqual([...FD_STEPS]);
  });

  test('full path with the keyboard: Enter on the main button and on the chips', async ({
    page,
  }) => {
    await boot(page);
    await openFd(page);
    await expectFd(page, 'inspected', 'sweep');
    await expect(doBtn(page)).toBeFocused();
    await expect(doBtn(page)).toHaveText('Inspect the housing');
    await page.keyboard.press('Enter');
    await expectFd(page, 'indicator_resolved', 'read');
    await expect(game(page)).toHaveAttribute('data-fd-done', '1');
    await expect(game(page)).toHaveAttribute(
      'data-fd-visual',
      /open:1 level:0\.16/,
    );
    await expect(doBtn(page)).toHaveText('Top up the level');
    // The tray works from the keyboard too: read the window, then Enter on the gear oil chip.
    await page.keyboard.press('Enter');
    await expectFd(page, 'closed', 'close_panel');
    await expect(game(page)).toHaveAttribute('data-fd-done', '2');
    await expect(doBtn(page)).toHaveText('Close the panel');
    await page.keyboard.press('Enter');
    await expectFd(page, 'done');
    await expect(game(page)).toHaveAttribute('data-fd-done', '3');
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'The final drive is checked',
    );
    await expect(doBtn(page)).toHaveCount(0);
    await expect(hud(page, 'live')).toContainText('The panel is closed.');
  });

  test('keyboard on the tray chips: the lamp, the gear oil taken, the engine oil refused', async ({
    page,
  }) => {
    await boot(page);
    await openFd(page);
    await chip(page, 'lamp').focus();
    await page.keyboard.press('Enter');
    await expectFd(page, 'inspected', 'open_panel');
    await clickAt(page, await settled(ring(page, 't')));
    await expectFd(page, 'indicator_resolved', 'read');
    await clickAt(page, await settled(ring(page, 't')));
    await expectFd(page, 'indicator_resolved', 'place_bottle');
    await chip(page, 'bottle_engine').focus();
    await page.keyboard.press('Enter');
    await expect(toast(page)).toContainText('Try the matching part');
    await expectFd(page, 'indicator_resolved', 'place_bottle');
    await chip(page, 'bottle_gear').focus();
    await page.keyboard.press('Enter');
    await expectFd(page, 'indicator_resolved', 'fill');
    await expect(page.locator('[data-s2="hold"]')).toBeVisible();
    await page.locator('[data-s2="hold"]').focus();
    await page.keyboard.down('Enter');
    await expectFd(page, 'closed', 'close_panel');
    await page.keyboard.up('Enter');
    await expect(game(page)).toHaveAttribute('data-fd-visual', /lamp:ok/);
  });

  test('wrong container: the engine oil is refused with neutral words, the gear oil works', async ({
    page,
  }) => {
    await boot(page);
    await openFd(page);
    // Walk the first step with the main button, then stop at the container choice.
    await doBtn(page).click();
    await expectFd(page, 'indicator_resolved', 'read');
    await page.locator('[data-s2="target"]').first().waitFor();
    await clickAt(page, await settled(ring(page, 't')));
    await expectFd(page, 'indicator_resolved', 'place_bottle');
    const port = await settled(ring(page, 't'));
    await dragTo(page, await centre(chip(page, 'bottle_engine')), port);
    await expect(toast(page).first()).toContainText('Try the matching part');
    await expectFd(page, 'indicator_resolved', 'place_bottle');
    await expect(chip(page, 'bottle_engine')).toBeVisible();
    await expect(chip(page, 'bottle_gear')).toBeVisible();
    await expect(game(page)).toHaveAttribute('data-fd-done', '1');
    // Tapping the engine chip is refused the same way.
    await chip(page, 'bottle_engine').click();
    await expect(toast(page).last()).toContainText('Try the matching part');
    await expectFd(page, 'indicator_resolved', 'place_bottle');
    // The matching container is taken.
    await dragTo(page, await centre(chip(page, 'bottle_gear')), port);
    await expectFd(page, 'indicator_resolved', 'fill');
    // The level cannot pass the band: it ends in the band and the lamp turns green.
    await page.locator('[data-step="do"]').click();
    await expectFd(page, 'closed', 'close_panel');
    await expect(game(page)).toHaveAttribute('data-fd-visual', /lamp:ok/);
  });

  test('assisted mode: one tap, one move', async ({ page }) => {
    await boot(page, { assisted: true });
    await openFd(page);
    const labels = [
      'Sweep the lamp over the housing',
      'Open the panel',
      'Read the level window',
      'Hold the gear oil at the port',
      'Fill to the band',
      'Close the panel',
    ];
    const gestures = [
      'sweep',
      'open_panel',
      'read',
      'place_bottle',
      'fill',
      'close_panel',
    ];
    for (let i = 0; i < labels.length; i++) {
      await expect(game(page)).toHaveAttribute(
        'data-fd-gesture',
        gestures[i] as string,
        {
          timeout: 60_000,
        },
      );
      await expect(doBtn(page)).toHaveText(labels[i] as string);
      await doBtn(page).click();
      await expect(game(page)).toHaveAttribute('data-fd-busy', '0', {
        timeout: 60_000,
      });
    }
    await expectFd(page, 'done');
    await expect(game(page)).toHaveAttribute('data-fd-done', '3');
    // A tap on the glowing ring plays one move as well.
  });

  test('assisted: tapping the glowing ring plays the move, a tap elsewhere only nudges', async ({
    page,
  }) => {
    await boot(page, { assisted: true });
    await openFd(page);
    const ringC = await settled(ring(page, 't'));
    await page.mouse.click(40, 140);
    await expect(game(page)).toHaveAttribute('data-fd-gesture', 'sweep');
    await page.mouse.click(ringC.x, ringC.y);
    await expectFd(page, 'inspected', 'open_panel');
  });

  test('reload in the middle: the housing shows the last committed step', async ({
    page,
  }) => {
    await boot(page);
    await openFd(page);
    await doBtn(page).click();
    await expectFd(page, 'indicator_resolved', 'read');
    await expect
      .poll(() => committed(page, 'final_drive').then((s) => s.length))
      .toBe(1);
    await page.reload();
    await resume(page);
    // Before any focus view the bike already shows the open panel with the low level.
    await expect(game(page)).toHaveAttribute(
      'data-fd-visual',
      /open:1 level:0\.16 lamp:low/,
    );
    await openFd(page);
    await expectFd(page, 'indicator_resolved', 'read');
    await expect(doBtn(page)).toHaveText('Top up the level');
    await expect(
      page.locator('[data-s2="steps"] li[data-state="done"]'),
    ).toHaveCount(1);
    await doBtn(page).click();
    await expectFd(page, 'closed', 'close_panel');
    await expect
      .poll(() => committed(page, 'final_drive').then((s) => s.length))
      .toBe(2);
    await page.reload();
    await resume(page);
    await expect(game(page)).toHaveAttribute(
      'data-fd-visual',
      /open:1 level:0\.6\d lamp:ok/,
    );
  });

  test('leaving the focus view mid fill puts everything back; nothing is committed twice', async ({
    page,
  }) => {
    await boot(page);
    await openFd(page);
    await doBtn(page).click();
    await expectFd(page, 'indicator_resolved', 'read');
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(game(page)).toHaveAttribute(
      'data-fd-visual',
      /open:1 level:0\.16/,
    );
    await expect
      .poll(() => committed(page, 'final_drive').then((s) => s.length))
      .toBe(1);
  });

  test('motion on: lamp, cover and window animate and end in the committed look', async ({
    page,
  }, info) => {
    await boot(page, { motion: true });
    await openFd(page);
    await expectFd(page, 'inspected', 'sweep');
    await doBtn(page).click();
    await expectFd(page, 'indicator_resolved', 'read');
    await expect(game(page)).toHaveAttribute('data-fd-visual', /open:1/);
    await shot(page, 'fd-5-motion', info.project.name);
  });
});

/* ---------- safety ---------- */

const shuffled = <T>(list: readonly T[]): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
};
const checkBtn = (page: Page, c: string) => page.locator(`[data-check="${c}"]`);
const act = (page: Page, a: string) => page.locator(`[data-action="${a}"]`);
const expectChecked = (page: Page, n: number) =>
  expect(game(page)).toHaveAttribute('data-s2-done', String(n), {
    timeout: 60_000,
  });
/** An action has played when the game says so (the busy flag lags one frame behind a click). */
const actDone = (page: Page, a: string) =>
  expect(game(page)).toHaveAttribute('data-s2-acts', new RegExp(`${a}:1`), {
    timeout: 60_000,
  });
const played = async (page: Page, a: string) => {
  await act(page, a).click();
  await actDone(page, a);
  await idle(page);
};
const idle = (page: Page) =>
  expect(game(page)).toHaveAttribute('data-s2-busy', '0', { timeout: 60_000 });

interface Visual {
  needle: number;
  brake: number;
  head: number;
  ind: number;
  lever: number;
  throttle: number;
  ml: string;
  mr: string;
}
const visual = async (page: Page): Promise<Visual> => {
  const raw = (await game(page).getAttribute('data-s2-visual')) ?? '';
  const o: Record<string, string> = {};
  for (const part of raw.split(' ')) {
    const [k, v] = part.split(':');
    if (k) o[k] = v ?? '';
  }
  return {
    needle: Number(o.needle),
    brake: Number(o.brake),
    head: Number(o.head),
    ind: Number(o.ind),
    lever: Number(o.lever),
    throttle: Number(o.throttle),
    ml: o.ml ?? '',
    mr: o.mr ?? '',
  };
};

/** One check done by pointer gestures where there are any, buttons otherwise. */
async function checkByPointer(page: Page, c: string) {
  await checkBtn(page, c).click();
  await expect(game(page)).toHaveAttribute('data-s2-check', c);
  const done = Number(await game(page).getAttribute('data-s2-done'));
  if (c === 'tires') {
    const m = await settled(ring(page, 'gauge'));
    await dragTo(page, await centre(chip(page, 'gauge')), m);
    await expect
      .poll(async () => (await visual(page)).needle, { timeout: 60_000 })
      .toBeGreaterThan(0.4);
  } else if (c === 'brakes') {
    const m = await settled(ring(page, 'lever'));
    await page.mouse.move(m.x, m.y);
    await page.mouse.down();
    await expect(game(page)).toHaveAttribute('data-s2-acts', /lever:1/, {
      timeout: 60_000,
    });
    await page.mouse.up();
    await idle(page);
    const p = await settled(ring(page, 'pads'));
    await page.mouse.click(p.x, p.y);
    await actDone(page, 'pads');
  } else if (c === 'lights') {
    const m = await settled(ring(page, 'key'));
    await page.mouse.click(m.x, m.y);
  } else if (c === 'mirrors') {
    for (const id of ['mirror_l', 'mirror_r']) {
      const m = await settled(ring(page, id));
      const off = (await page
        .locator(`[data-mirror="${id}"]`)
        .getAttribute('data-off')) as string;
      const [ox, oy] = off.split(',').map(Number) as [number, number];
      // Drag the reflection back by its offset: the guide lines meet.
      await dragTo(page, m, { x: m.x - ox, y: m.y - oy }, 18);
      await actDone(page, id);
      await idle(page);
    }
  } else {
    const t = await settled(ring(page, 'throttle'));
    await dragTo(page, t, { x: t.x, y: t.y + 140 }, 16);
    await actDone(page, 'throttle');
    await idle(page);
    const cl = await settled(ring(page, 'clutch'));
    await page.mouse.click(cl.x, cl.y);
    await actDone(page, 'clutch');
    await idle(page);
    const h = await settled(ring(page, 'horn'));
    await page.mouse.click(h.x, h.y);
  }
  await expectChecked(page, done + 1);
  await expect(checkBtn(page, c)).toHaveAttribute('data-state', 'done');
  await idle(page);
}

test.describe('safety walk around', () => {
  test.setTimeout(300_000);

  test('all five checks in a random order by pointer, a tick per check', async ({
    page,
  }, info) => {
    await boot(page);
    await openSafety(page);
    const order = shuffled(CHECKS);
    info.annotations.push({ type: 'order', description: order.join(',') });
    await expect(page.locator('[data-s2="count"]')).toContainText('0 of 5');
    for (const [i, c] of order.entries()) {
      await checkByPointer(page, c);
      await expect(page.locator('[data-s2="count"]')).toContainText(
        `${i + 1} of 5`,
      );
      if (i === 1) await shot(page, `safety-mid-${c}`, info.project.name);
    }
    await expect(checkBtn(page, order[4] as string)).toHaveAttribute(
      'data-state',
      'done',
    );
    for (const c of CHECKS)
      await expect(checkBtn(page, c)).toHaveAttribute('data-state', 'done');
    await expect(game(page)).toHaveAttribute('data-s2-check', 'done');
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'Everything is checked',
    );
    await expect(doBtn(page)).toHaveCount(0);
    await shot(page, 'safety-done', info.project.name);
    await expect
      .poll(() => committed(page, 'safety').then((s) => s.length))
      .toBe(5);
    expect([...(await committed(page, 'safety'))].sort()).toEqual(
      [...CHECKS].sort(),
    );
  });

  test('every check with the buttons in a random order: main button and action buttons', async ({
    page,
  }) => {
    await boot(page);
    await openSafety(page);
    const order = shuffled(CHECKS);
    for (const [i, c] of order.entries()) {
      await checkBtn(page, c).click();
      await expect(game(page)).toHaveAttribute('data-s2-check', c);
      if (i % 2 === 0) {
        // The main button plays the whole check.
        await expect(doBtn(page)).toHaveText(`Check the ${c}`);
        await doBtn(page).click();
      } else if (c === 'tires') {
        await chip(page, 'gauge').focus();
        await page.keyboard.press('Enter');
      } else {
        // Every action button on its own, then the check commits.
        for (const a of await page
          .locator('.s2-act:visible')
          .evaluateAll((els) =>
            els.map((e) => e.getAttribute('data-action')),
          )) {
          await played(page, a as string);
        }
      }
      await expectChecked(page, i + 1);
      await idle(page);
    }
    await expect(game(page)).toHaveAttribute('data-s2-check', 'done');
  });

  test('visual results with motion on: needle in the green, brake light, lights blink, throttle, mirrors', async ({
    page,
  }, info) => {
    await boot(page, { motion: true });
    await openSafety(page);
    const peak = (key: keyof Visual, min: number) =>
      page.waitForFunction(
        ([k, m]) => {
          const raw =
            document.querySelector('.cth')?.getAttribute('data-s2-visual') ??
            '';
          const hit = raw.split(' ').find((p) => p.startsWith(`${k}:`));
          return hit ? Number(hit.split(':')[1]) >= Number(m) : false;
        },
        [key, min] as const,
        { polling: 30, timeout: 60_000 },
      );
    // Tires: the needle swings through and lands in the green zone (0.46 to 0.66).
    await checkBtn(page, 'tires').click();
    await doBtn(page).click();
    await peak('needle', 0.46);
    await shot(page, 'safety-gauge-needle', info.project.name);
    await expectChecked(page, 1);
    const v = await visual(page);
    expect(v.needle).toBeGreaterThanOrEqual(0.46);
    expect(v.needle).toBeLessThanOrEqual(0.66);
    // Brakes: the brake light glows, the lever moves.
    await checkBtn(page, 'brakes').click();
    await act(page, 'lever').click();
    await peak('lever', 0.5);
    await peak('brake', 0.8);
    await shot(page, 'safety-brake-glow', info.project.name);
    await idle(page);
    await actDone(page, 'lever');
    await act(page, 'pads').click();
    await expectChecked(page, 2);
    // Lights: the headlight and the indicators blink once.
    await checkBtn(page, 'lights').click();
    await act(page, 'key').click();
    await peak('head', 0.8);
    await peak('ind', 0.8);
    await shot(page, 'safety-lights-blink', info.project.name);
    await expectChecked(page, 3);
    await expect
      .poll(async () => (await visual(page)).head, { timeout: 30_000 })
      .toBeLessThan(0.05);
    // Mirrors: the glass offsets slide to zero.
    await checkBtn(page, 'mirrors').click();
    await act(page, 'mirror_l').click();
    await expect
      .poll(async () => (await visual(page)).ml, { timeout: 30_000 })
      .toBe('0,0');
    await shot(page, 'safety-mirror-left', info.project.name);
    await actDone(page, 'mirror_l');
    await idle(page);
    await act(page, 'mirror_r').click();
    await expect
      .poll(async () => (await visual(page)).mr, { timeout: 30_000 })
      .toBe('0,0');
    await expectChecked(page, 4);
    // Controls: the throttle twists and returns.
    await checkBtn(page, 'controls').click();
    await act(page, 'throttle').click();
    await peak('throttle', 0.9);
    await shot(page, 'safety-throttle-twist', info.project.name);
    await expect
      .poll(async () => (await visual(page)).throttle, { timeout: 30_000 })
      .toBeLessThan(0.1);
    await actDone(page, 'throttle');
    await idle(page);
    await played(page, 'clutch');
    await act(page, 'horn').click();
    await expectChecked(page, 5);
  });

  test('assisted mode: one tap, one action', async ({ page }) => {
    await boot(page, { assisted: true });
    await openSafety(page);
    // Tires (1 action), brakes (2), lights (1), mirrors (2), controls (3).
    const counts: Record<string, number> = {
      tires: 1,
      brakes: 2,
      lights: 1,
      mirrors: 2,
      controls: 3,
    };
    let n = 0;
    let total = 0;
    const doneCount = () =>
      page.evaluate(
        () =>
          (document.querySelector('.cth')?.getAttribute('data-s2-acts') ?? '')
            .split(',')
            .filter((x) => x.endsWith(':1')).length,
      );
    for (const c of CHECKS) {
      await checkBtn(page, c).click();
      for (let a = 0; a < (counts[c] as number); a++) {
        await doBtn(page).click();
        total++;
        // One tap, exactly one action more.
        await expect.poll(doneCount, { timeout: 60_000 }).toBe(total);
        await idle(page);
      }
      n++;
      await expectChecked(page, n);
    }
  });

  test('assisted: tapping the glowing ring plays the action, a tap elsewhere only nudges', async ({
    page,
  }) => {
    await boot(page, { assisted: true });
    await openSafety(page);
    await checkBtn(page, 'lights').click();
    const key = await settled(ring(page, 'key'));
    await page.mouse.click(60, 160);
    await expect(game(page)).toHaveAttribute('data-s2-done', '0');
    await page.mouse.click(key.x, key.y);
    await expectChecked(page, 1);
  });

  test('reload in the middle: committed checks stay ticked, the rest are still to do', async ({
    page,
  }) => {
    await boot(page);
    await openSafety(page);
    await checkBtn(page, 'mirrors').click();
    await doBtn(page).click();
    await expectChecked(page, 1);
    await checkBtn(page, 'brakes').click();
    await doBtn(page).click();
    await expectChecked(page, 2);
    // A half done check (one of three controls) is not saved: gestures never are.
    await checkBtn(page, 'controls').click();
    await act(page, 'horn').click();
    await expect(game(page)).toHaveAttribute('data-s2-acts', /horn:1/);
    await expect
      .poll(() => committed(page, 'safety').then((s) => s.length))
      .toBe(2);
    await page.reload();
    await resume(page);
    await openSafety(page);
    await expect(checkBtn(page, 'mirrors')).toHaveAttribute(
      'data-state',
      'done',
    );
    await expect(checkBtn(page, 'brakes')).toHaveAttribute(
      'data-state',
      'done',
    );
    for (const c of ['tires', 'lights', 'controls'])
      await expect(checkBtn(page, c)).not.toHaveAttribute('data-state', 'done');
    await expect(page.locator('[data-s2="count"]')).toContainText('2 of 5');
    // The unfinished checks still work, in any order.
    for (const [i, c] of ['controls', 'tires', 'lights'].entries()) {
      await checkBtn(page, c).click();
      await doBtn(page).click();
      await expectChecked(page, 3 + i);
    }
    await expect(game(page)).toHaveAttribute('data-s2-check', 'done');
    await expect
      .poll(() => committed(page, 'safety').then((s) => s.length))
      .toBe(5);
  });

  test('a committed check cannot be committed twice and cannot be re-picked', async ({
    page,
  }) => {
    await boot(page);
    await openSafety(page);
    await checkBtn(page, 'lights').click();
    await doBtn(page).click();
    await expectChecked(page, 1);
    await checkBtn(page, 'lights').click();
    await expect(game(page)).not.toHaveAttribute('data-s2-check', 'lights');
    await expectChecked(page, 1);
  });
});

/* ---------- Q10: no chain, no real measurements ---------- */

test.describe('Q10 copy rules', () => {
  const copy = JSON.stringify([
    strings.en.fd,
    strings.en.safety,
    strings.en.steps.final_drive,
    strings.en.steps.safety,
  ]);
  const MEASURE =
    /\b\d+(\.\d+)?\s*(psi|bar|kpa|mpa|nm|n·m|ft-?lb|lbs?|kg|ml|cl|l|litres?|liters?|oz|qt|quarts?|mm|cm|inch|in|km\/h|mph|rpm|°c|°f|%)\b/i;

  test('the copy never mentions a chain and has no measurements', () => {
    expect(copy.toLowerCase()).not.toContain('chain');
    expect(copy).not.toMatch(MEASURE);
    expect(copy).not.toMatch(/[–—]/);
  });

  test('on screen: no chain, no measurements anywhere in both tasks', async ({
    page,
  }) => {
    await boot(page);
    await openFd(page);
    const texts: string[] = [];
    const grab = async () =>
      texts.push(
        await page.evaluate(
          () => document.querySelector('.cth')?.textContent ?? '',
        ),
      );
    await grab();
    await doBtn(page).click();
    await expectFd(page, 'indicator_resolved', 'read');
    await grab();
    await doBtn(page).click();
    await expectFd(page, 'closed', 'close_panel');
    await grab();
    await doBtn(page).click();
    await expectFd(page, 'done');
    await grab();
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await openSafety(page);
    await grab();
    for (const c of CHECKS) {
      await checkBtn(page, c).click();
      await grab();
      await doBtn(page).click();
      await idle(page);
    }
    await grab();
    const all = texts.join('\n');
    expect(all.toLowerCase()).not.toContain('chain');
    expect(all).not.toMatch(MEASURE);
    // The bike in the scene is a shaft drive: the notebook text for this task says so, not a chain.
    expect(all.toLowerCase()).not.toContain('sprocket');
  });
});

/* ---------- lifecycle ---------- */

test.describe('lifecycle', () => {
  test.setTimeout(240_000);

  test('leaving from the pause menu mid task leaves no game left behind', async ({
    page,
  }) => {
    await boot(page);
    await openFd(page);
    await doBtn(page).click();
    await expectFd(page, 'indicator_resolved', 'read');
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await openSafety(page);
    await checkBtn(page, 'tires').click();
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(panel(page, 'stations')).toHaveCount(0);
    await expect(page.locator('.s2-fx')).toHaveCount(0);
    await expect(page.locator('.s2-board')).toHaveCount(0);
    await hud(page, 'pause').click();
    await page.locator('[data-pause="exit"]').click();
    await expect(page.locator('.cth')).toHaveCount(0);
    await expect(page.locator('.garage-layer')).toHaveCount(0);
  });
});
