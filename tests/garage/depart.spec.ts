import { test, expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { gameConfig } from '../../src/garage/content/garage.ts';
import {
  runKey,
  serializeRun,
  settingsKey,
} from '../../src/garage/state/save.ts';
import {
  apply,
  equipDone,
  finished,
  packDone,
  preflightDone,
} from '../../src/garage/state/testkit.ts';
import type { DepartProbe } from '../../src/garage/features/depart.ts';
import {
  enter,
  exitFromPause,
  expectPageRestored,
  game,
  hud,
  installProbes,
  openPage,
  panel,
} from './helpers.ts';

/*
 * Walk-around and departure (Q18, Q19, Q20). Runs on both projects. Saves are
 * built with the real reducer. Reduced motion is switched through the media
 * query, so a test can run the set-up instantly and still watch the ride.
 */

const SHOTS = 'docs/garage/qa/m3';
const BRAND = gameConfig.brandId;
const RUN = runKey(BRAND);
const SETTINGS = settingsKey(BRAND);
const SLOW = { timeout: 120_000 };

const SAVES = {
  /** Gear fitted, nothing packed, nothing worn. */
  missing: serializeRun(equipDone()),
  /** Everything done, then the helmet came off again. */
  noHelmet: serializeRun(apply(packDone(), { type: 'UNWEAR', item: 'helmet' })),
  /** All done before the walk-around, route chosen. */
  ready: serializeRun(
    apply(packDone(), { type: 'CHOOSE_ROUTE', route: 'mountains' }),
  ),
  signed: serializeRun(preflightDone()),
  finished: serializeRun(finished()),
};

interface Boot {
  /** Media query for reduced motion at the start. Default: reduce (clips end at once). */
  motion?: boolean;
  probes?: boolean;
}

/** Seed a save once per tab (a reload keeps the real progress), then resume it. */
async function boot(page: Page, save: string, o: Boot = {}) {
  await page.emulateMedia({
    reducedMotion: o.motion ? 'no-preference' : 'reduce',
  });
  if (o.probes) await page.addInitScript(installProbes);
  await page.addInitScript(
    ([rk, rv, sk]) => {
      if (sessionStorage.getItem('dp-seeded')) return;
      sessionStorage.setItem('dp-seeded', '1');
      localStorage.setItem(rk as string, rv as string);
      localStorage.setItem(
        sk as string,
        JSON.stringify({ reducedMotion: 'system' }),
      );
    },
    [RUN, save, SETTINGS],
  );
  await resume(page);
}

async function resume(page: Page) {
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
}

const probe = (page: Page) =>
  page.evaluate(() =>
    (
      document.querySelector('.cth') as unknown as { __cthDepart(): unknown }
    ).__cthDepart(),
  ) as Promise<DepartProbe>;

const chip = (page: Page) => page.locator('[data-depart="open"]');
const card = (page: Page) => page.locator('[data-depart="card"]');
const main = (page: Page) => page.locator('.cth-focus [data-step="do"]');
const skipBtn = (page: Page) => page.locator('[data-depart="skip"]');
const instruction = (page: Page) => page.locator('[data-focus="instruction"]');
const beat = (page: Page, name: string, o = SLOW) =>
  expect(game(page)).toHaveAttribute('data-depart-beat', name, o);
const touch = (info: TestInfo) => info.project.name === 'touch-landscape';

/** Tap on the touch project, click on the desktop one. */
async function press(page: Page, info: TestInfo, loc = main(page)) {
  await expect(loc).not.toHaveAttribute('aria-disabled', 'true', SLOW);
  if (touch(info)) await loc.tap();
  else await loc.click();
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({
    path: `${SHOTS}/depart-${info.project.name}-${name}.png`,
  });
}

async function openCard(page: Page, info: TestInfo) {
  await expect(chip(page)).toBeVisible();
  await press(page, info, chip(page));
  await beat(page, 'walk');
  await expect(card(page)).toBeVisible();
}

/** From the card to the saddle with the door open (instant under reduced motion). */
async function toReady(page: Page, info: TestInfo) {
  await openCard(page, info);
  const where = async () =>
    `${await game(page).getAttribute('data-depart-beat')}|${
      (await main(page)
        .textContent()
        .catch(() => '')) ?? ''
    }`;
  for (let i = 0; i < 8; i++) {
    const before = await where();
    if (before.startsWith('ready|')) return;
    await press(page, info);
    await expect.poll(where, SLOW).not.toBe(before);
  }
  await beat(page, 'ready');
}

const savedRun = (page: Page) =>
  page.evaluate((k) => {
    // The store debounces: read what is in storage right now.
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as { state?: unknown }) : null;
  }, RUN);

/** finaleCommitted and the number of `depart` entries, wherever the save keeps the state. */
async function finale(page: Page) {
  const raw = (await savedRun(page)) as Record<string, unknown> | null;
  const state = (raw && 'state' in raw ? raw.state : raw) as {
    finaleCommitted?: boolean;
    completed?: string[];
  } | null;
  return {
    committed: state?.finaleCommitted === true,
    departs: (state?.completed ?? []).filter((x) => x === 'depart').length,
  };
}

test.describe('walk-around', () => {
  test('missing items: the card says exactly what, no ignition is offered, links travel (Q18)', async ({
    page,
  }, info) => {
    await boot(page, SAVES.missing);
    await expect(chip(page)).toContainText('Final walk-around');
    await expect(chip(page)).toContainText('left');
    await openCard(page, info);

    // Done lines are ticked, missing ones name the thing.
    await expect(card(page).locator('[data-group="service"]')).toHaveAttribute(
      'data-ok',
      'true',
    );
    await expect(card(page).locator('[data-group="equip"]')).toHaveAttribute(
      'data-ok',
      'true',
    );
    for (const g of ['pack', 'strap', 'helmet', 'gloves'])
      await expect(card(page).locator(`[data-group="${g}"]`)).toHaveAttribute(
        'data-ok',
        'false',
      );
    await expect(card(page).locator('[data-missing="helmet"]')).toHaveText(
      'Helmet is not worn',
    );
    await expect(card(page).locator('[data-missing="gloves"]')).toHaveText(
      'Gloves are not worn',
    );
    await expect(card(page).locator('[data-missing="strap"]')).toHaveText(
      'The rack is not strapped down',
    );
    await expect(card(page).locator('[data-missing="pack"]')).toContainText(
      'Missing:',
    );
    await expect(card(page).locator('[data-missing="pack"]')).toContainText(
      'Water',
    );
    await expect(card(page).locator('[data-card="intro"]')).toContainText(
      'Not yet',
    );

    // Explicit copy in the panel, and nothing to start the bike with.
    await expect(instruction(page)).toContainText('No ignition yet');
    if (touch(info)) {
      // Short landscape: the page sits in the panel column, the line only counts.
      await expect(instruction(page)).toContainText('10 things are missing');
      await expect(
        page.locator('.cth-focus [data-depart="card"]'),
      ).toBeVisible();
    } else {
      await expect(instruction(page)).toContainText('Helmet is not worn');
      await expect(instruction(page)).toContainText('Gloves are not worn');
    }
    await expect(main(page)).toHaveCount(0);
    const p = await probe(page);
    expect(p.engine).toBe(false);
    expect(p.seated).toBe(false);
    expect(p.door).toBe(0);
    await shot(page, info, '01-card-missing');

    // The link of a missing line walks the player to the right station.
    const go = card(page).locator('[data-go="helmet"]');
    await expect(go).toHaveText('Go to Packing bench');
    await press(page, info, go);
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(card(page)).toBeHidden();
    await expect(hud(page, 'live')).toContainText('Packing bench');
    expect((await probe(page)).beat).toBe('idle');
    expect((await finale(page)).committed).toBe(false);
  });

  test('one thing missing: only that line blocks', async ({ page }, info) => {
    await boot(page, SAVES.noHelmet);
    await openCard(page, info);
    await expect(card(page).locator('[data-group="helmet"]')).toHaveAttribute(
      'data-ok',
      'false',
    );
    await expect(card(page).locator('[data-group="gloves"]')).toHaveAttribute(
      'data-ok',
      'true',
    );
    await expect(card(page).locator('[data-group="pack"]')).toHaveAttribute(
      'data-ok',
      'true',
    );
    await expect(instruction(page)).toContainText('No ignition yet');
    await expect(card(page).locator('[data-missing="helmet"]')).toHaveText(
      'Helmet is not worn',
    );
    await expect(card(page).locator('[data-missing="gloves"]')).toHaveCount(0);
    if (!touch(info)) {
      await expect(instruction(page)).toContainText('Helmet is not worn');
      await expect(instruction(page)).not.toContainText('Gloves');
    }
    await expect(main(page)).toHaveCount(0);
  });

  test('all done: the page is signed off once and the stamp stays', async ({
    page,
  }, info) => {
    await boot(page, SAVES.ready);
    await expect(chip(page)).toContainText('ready');
    await openCard(page, info);
    for (const g of [
      'service',
      'wash',
      'dry',
      'equip',
      'pack',
      'strap',
      'helmet',
      'gloves',
    ])
      await expect(card(page).locator(`[data-group="${g}"]`)).toHaveAttribute(
        'data-ok',
        'true',
      );
    await expect(card(page).locator('[data-go]')).toHaveCount(0);
    await expect(main(page)).toHaveText('Sign off the final walk-around');
    await shot(page, info, '02-card-ready');
    await press(page, info);
    await expect(main(page)).toHaveText('Mount the bike');
    await expect(card(page).locator('.dp-stamp')).toBeVisible();
    await expect(instruction(page)).toContainText('Signed off');
    await shot(page, info, '03-card-signed');

    // Leaving and coming back: still signed, straight to Mount.
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await openCard(page, info);
    await expect(main(page)).toHaveText('Mount the bike');
    await expect(card(page).locator('.dp-stamp')).toBeVisible();
  });
});

test.describe('departure', () => {
  test('full sequence by keyboard, reduced motion: instant panels, no camera ride (Q19)', async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await boot(page, SAVES.ready);
    await chip(page).focus();
    await page.keyboard.press('Enter');
    await beat(page, 'walk');
    // The action button holds the keyboard from here to the end.
    const order: [string, string][] = [
      ['Sign off the final walk-around', 'walk'],
      ['Mount the bike', 'key'],
      ['Turn the key', 'run'],
      ['Flip the run switch', 'start'],
      ['Press the starter', 'door'],
      ['Press the door remote', 'ready'],
    ];
    for (const [label, next] of order) {
      await expect(main(page)).toHaveText(label);
      await expect(main(page)).toBeFocused();
      await page.keyboard.press('Enter');
      await beat(page, next);
    }
    const ready = await probe(page);
    expect(ready.door).toBe(1);
    expect(ready.latched).toBe(true);
    expect(ready.engine).toBe(true);
    expect(ready.seated).toBe(true);
    expect(ready.bikeZ).toBe(0);
    await expect(instruction(page)).toContainText('Door open and clear');
    // No shake, no pops, nothing moving on its own.
    await expect(page.locator('.dp-pop')).toHaveCount(0);
    await shot(page, info, '20-reduced-ready');

    await expect(main(page)).toHaveText('Ride out');
    await expect(main(page)).toBeFocused();
    await page.keyboard.press('Enter');
    // Straight to the card: the cinematic never starts.
    await expect(panel(page, 'end')).toBeVisible();
    await expect(panel(page, 'end')).toHaveAttribute('data-anim', 'none');
    await expect(panel(page, 'end')).toHaveCount(1);
    await expect(page.locator('.cth-end-title')).toHaveText(
      '…CHASE THE HORIZON!',
    );
    await expect(page.locator('.cth-end-route')).toContainText('Mountains');
    const end = await probe(page);
    expect(end.cinematic).toBe(false);
    expect(end.ends).toBe(1);
    expect(end.doorAtRide).toBe(1);
    expect(end.voices).toBe(0);
    expect(end.door).toBe(0);
    expect(end.bikeZ).toBe(0);
    await expect
      .poll(() => finale(page))
      .toEqual({ committed: true, departs: 1 });
    await shot(page, info, '21-reduced-end');
    expect(errors).toEqual([]);
  });

  test('full sequence by pointer with motion: every beat, door open before the bike moves (Q19)', async ({
    page,
  }, info) => {
    test.setTimeout(420_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await boot(page, SAVES.signed, { motion: true });
    await openCard(page, info);
    await expect(main(page)).toHaveText('Mount the bike');

    await press(page, info);
    await beat(page, 'mount', { timeout: 20_000 });
    await beat(page, 'key');
    expect((await probe(page)).seated).toBe(true);
    await shot(page, info, '04-seated');

    await press(page, info);
    await beat(page, 'run');
    await expect(instruction(page)).toContainText('Neutral is green');
    await shot(page, info, '05-key-on');

    await press(page, info);
    await beat(page, 'start');
    await shot(page, info, '06-run-switch');

    // One press, one crank, one start.
    await press(page, info);
    await expect(page.locator('.dp-pop', { hasText: 'VRRRM!' })).toBeVisible(
      SLOW,
    );
    await shot(page, info, '07-ignition-pop');
    expect((await probe(page)).engine).toBe(true);
    await beat(page, 'door');
    await shot(page, info, '08-idle');

    // The door: the bike holds still, Ride out is not on offer until the latch drops.
    await press(page, info);
    await beat(page, 'opening', { timeout: 20_000 });
    await expect(main(page)).toHaveText('Wait for the door');
    await expect(main(page)).toHaveAttribute('aria-disabled', 'true');
    await main(page).click({ force: true });
    await expect
      .poll(async () => (await probe(page)).door, SLOW)
      .toBeGreaterThan(0.25);
    const mid = await probe(page);
    expect(mid.latched).toBe(false);
    expect(mid.bikeZ).toBe(0);
    expect(mid.beat).toBe('opening');
    expect(mid.doorAtRide).toBe(-1);
    await shot(page, info, '09-door-rising');
    await beat(page, 'ready');
    const open = await probe(page);
    expect(open.door).toBe(1);
    expect(open.latched).toBe(true);
    expect(open.bikeZ).toBe(0);
    await shot(page, info, '10-door-open');

    // Ride out: committed first, then the cinematic. Skip is there the whole way.
    await press(page, info);
    await beat(page, 'ride', { timeout: 20_000 });
    await expect
      .poll(() => finale(page), { timeout: 20_000 })
      .toEqual({ committed: true, departs: 1 });
    await expect(skipBtn(page)).toBeVisible();
    await expect(panel(page, 'end')).toHaveCount(0);
    expect((await probe(page)).doorAtRide).toBe(1);
    let n = 11;
    for (const [z, name] of [
      [0.4, 'ride-rolling'],
      [3.2, 'ride-door'],
      [6, 'ride-outside'],
      [10.5, 'ride-bend'],
    ] as const) {
      await expect
        .poll(async () => -(await probe(page)).bikeZ, SLOW)
        .toBeGreaterThan(z);
      // Still riding, still skippable (unless the slow renderer already reached the card).
      if ((await probe(page)).cinematic)
        await expect(skipBtn(page)).toBeVisible();
      await shot(page, info, `${n++}-${name}`);
    }
    await expect(panel(page, 'end')).toBeVisible(SLOW);
    await expect(panel(page, 'end')).toHaveCount(1);
    await expect(skipBtn(page)).toBeHidden();
    const end = await probe(page);
    expect(end.ends).toBe(1);
    expect(end.cinematic).toBe(false);
    expect(end.bikeZ).toBe(0);
    expect(end.door).toBe(0);
    await page.waitForTimeout(1500);
    await shot(page, info, '15-end-card');
    expect(errors).toEqual([]);
  });

  for (const at of ['start', 'door', 'outside', 'escape'] as const) {
    test(`skip (${at}): lands on the summary exactly once (Q20)`, async ({
      page,
    }, info) => {
      test.setTimeout(240_000);
      await boot(page, SAVES.signed);
      await toReady(page, info);
      // Motion back on for the ride only.
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await press(page, info);
      await beat(page, 'ride', { timeout: 20_000 });
      await expect(skipBtn(page)).toBeVisible();
      expect((await probe(page)).cinematic).toBe(true);
      if (at === 'door')
        await expect
          .poll(async () => -(await probe(page)).bikeZ, SLOW)
          .toBeGreaterThan(2.5);
      if (at === 'outside')
        await expect
          .poll(async () => -(await probe(page)).bikeZ, SLOW)
          .toBeGreaterThan(7);
      if (at === 'escape') await page.keyboard.press('Escape');
      else await press(page, info, skipBtn(page));
      await expect(panel(page, 'end')).toBeVisible();
      await expect(panel(page, 'end')).toHaveCount(1);
      const p = await probe(page);
      expect(p.ends).toBe(1);
      expect(p.cinematic).toBe(false);
      expect(p.voices).toBe(0);
      expect(p.bikeZ).toBe(0);
      expect(p.door).toBe(0);
      expect(p.engine).toBe(false);
      await expect(skipBtn(page)).toBeHidden();
      await expect
        .poll(() => finale(page))
        .toEqual({ committed: true, departs: 1 });
      // Nothing left over from the ride on screen, and no second card later.
      await page.waitForTimeout(800);
      await expect(panel(page, 'end')).toHaveCount(1);
      expect((await probe(page)).ends).toBe(1);
      if (at === 'door') await shot(page, info, '16-skipped');
    });
  }

  test('reload in the middle of the finale: summary once, no second completion (Q20)', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    await boot(page, SAVES.signed);
    await toReady(page, info);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await press(page, info);
    await beat(page, 'ride', { timeout: 20_000 });
    await expect
      .poll(async () => -(await probe(page)).bikeZ, SLOW)
      .toBeGreaterThan(0.2);
    await expect(panel(page, 'end')).toHaveCount(0);

    await page.reload();
    await resume(page);
    // Not the saddle, not the engine: the card.
    await expect(panel(page, 'end')).toBeVisible();
    await expect(panel(page, 'end')).toHaveCount(1);
    await expect(page.locator('.cth-end-title')).toHaveText(
      '…CHASE THE HORIZON!',
    );
    const p = await probe(page);
    expect(p.beat).toBe('idle');
    expect(p.engine).toBe(false);
    expect(p.ends).toBe(0);
    expect(p.voices).toBe(0);
    expect(await finale(page)).toEqual({ committed: true, departs: 1 });
    await expect(chip(page)).toBeHidden();
    await shot(page, info, '17-reload-summary');

    // And again: still one card, still one completion.
    await page.reload();
    await resume(page);
    await expect(panel(page, 'end')).toHaveCount(1);
    expect(await finale(page)).toEqual({ committed: true, departs: 1 });
  });

  test('a finished save opens on the summary and offers no walk-around', async ({
    page,
  }) => {
    await boot(page, SAVES.finished);
    await expect(panel(page, 'end')).toBeVisible();
    await expect(panel(page, 'end')).toHaveCount(1);
    await expect(chip(page)).toBeHidden();
    expect((await probe(page)).beat).toBe('idle');
  });

  test('stepping off shuts everything down: engine, door, sound', async ({
    page,
  }, info) => {
    await boot(page, SAVES.signed);
    await toReady(page, info);
    const on = await probe(page);
    expect(on.engine).toBe(true);
    expect(on.door).toBe(1);
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    const off = await probe(page);
    expect(off).toMatchObject({
      beat: 'idle',
      engine: false,
      seated: false,
      door: 0,
      latched: false,
      voices: 0,
      ends: 0,
      bikeZ: 0,
    });
    expect((await finale(page)).committed).toBe(false);
    await expect(panel(page, 'end')).toHaveCount(0);
    // Back on: the sequence starts again from the key.
    await openCard(page, info);
    await press(page, info);
    await beat(page, 'key');
  });

  test('audio: the engine is one held voice, and nothing sounds after exit (Q19, Q23)', async ({
    page,
  }, info) => {
    await boot(page, SAVES.signed, { probes: true });
    await openCard(page, info);
    for (const next of ['key', 'run', 'start', 'door']) {
      await press(page, info);
      await beat(page, next);
    }
    const audio = () =>
      page.evaluate(() => {
        const p = (
          window as unknown as { __probe: Record<string, () => number> }
        ).__probe;
        return { open: p.audioOpen(), total: p.audioTotal() };
      });
    expect((await audio()).total).toBe(1);
    const idle = await probe(page);
    expect(idle.engine).toBe(true);
    info.annotations.push({
      type: 'audio',
      description: `${idle.audio}, voices ${idle.voices}`,
    });
    // With a running context the idling engine is exactly one held voice (starter and prime are gone).
    if (idle.audio === 'running') expect(idle.voices).toBe(1);
    else expect(idle.voices).toBe(0);

    // The door motor is a second voice while it runs and is released at the latch.
    await press(page, info);
    await beat(page, 'ready');
    const open = await probe(page);
    if (open.audio === 'running') expect(open.voices).toBe(1);
    console.log(
      `[depart audio] ${info.project.name}: context ${idle.audio}, voices at idle ${idle.voices}, after door ${open.voices}`,
    );

    await exitFromPause(page);
    await expectPageRestored(page);
    expect(await audio()).toEqual({ open: 0, total: 1 });
  });
});
