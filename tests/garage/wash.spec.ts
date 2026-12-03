import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { hud, openPage, enter, game, travel } from './helpers.ts';
import {
  ZONES,
  beforeServiceState,
  isTouch,
  percents,
  postServiceState,
  resumeToWash,
  row,
  savedWash,
  seed,
  startWash,
  takeGun,
} from './wash-helpers.ts';

const SHOT = 'docs/garage/qa/m2';
const maxPct = async (page: Page) =>
  Math.max(0, ...Object.values(await percents(page)));

/**
 * Fractions of the viewport where parts of the bike sit from the right hand camera (desktop).
 * Measured on the hybrid bike (its tank is shorter than the tank of the Blender v3 bike and sits further left).
 */
const AREA = {
  bike: { x0: 0.36, x1: 0.82, y0: 0.3, y1: 0.66 },
  tank: { x0: 0.49, x1: 0.58, y0: 0.38, y1: 0.465 },
  tankLeft: { x0: 0.4, x1: 0.54, y0: 0.37, y1: 0.5 },
  frontFender: { x0: 0.63, x1: 0.72, y0: 0.5, y1: 0.57 },
};
type Area = (typeof AREA)['bike'];
const px = (page: Page, a: Area) => {
  const vp = page.viewportSize()!;
  return {
    x0: vp.width * a.x0,
    x1: vp.width * a.x1,
    y0: vp.height * a.y0,
    y1: vp.height * a.y1,
  };
};
const bikeRegion = (page: Page) => px(page, AREA.bike);

/** The loop runs slowly on software GL: give every move at least one frame. */
const FRAME_MS = 260;

/** Serpentine sweep with the left button held over an area, until `until` is true or time runs out. */
async function mouseSweep(
  page: Page,
  area: Area,
  until: () => Promise<boolean>,
  budgetMs = 90_000,
) {
  const r = px(page, area);
  const t0 = Date.now();
  await page.mouse.move(r.x0, r.y0);
  await page.mouse.down();
  try {
    let dir = 1;
    for (let pass = 0; Date.now() - t0 < budgetMs; pass++) {
      const y = r.y0 + ((pass * 26) % Math.max(30, r.y1 - r.y0));
      const xs = dir > 0 ? [r.x0, r.x1] : [r.x1, r.x0];
      for (let k = 0; k <= 4; k++) {
        await page.mouse.move(xs[0]! + ((xs[1]! - xs[0]!) * k) / 4, y);
        await page.waitForTimeout(FRAME_MS);
      }
      dir = -dir;
      if (await until()) return true;
    }
    return false;
  } finally {
    await page.mouse.up();
  }
}

async function sprayAt(page: Page, x: number, y: number, ms: number) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(FRAME_MS);
  await page.mouse.down();
  for (let t = 0; t < ms; t += FRAME_MS) {
    await page.mouse.move(x + ((t / FRAME_MS) % 2 ? 6 : -6), y);
    await page.waitForTimeout(FRAME_MS);
  }
  await page.mouse.up();
}

test.describe('wash', () => {
  test('locked before the service is finished', async ({ page }, info) => {
    const touch = isTouch(info.project.name);
    await seed(page, beforeServiceState());
    await resumeToWash(page, touch);
    if (touch) await page.locator('[data-hud="interact"]').tap();
    else await page.keyboard.press('KeyE');
    await expect(page.locator('.cth-toasts')).toContainText(
      'Finish the service first.',
    );
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(page.locator('[data-wash="layer"]')).toHaveCount(0);
  });

  test('tap path: Clean buttons wash all six zones, hose returns, drying is next', async ({
    page,
  }, info) => {
    const touch = isTouch(info.project.name);
    const tag = touch ? 'touch' : 'desktop';
    await seed(page, postServiceState());
    await startWash(page, touch);
    await expect(page.locator('[data-wash="zones"] li')).toHaveCount(6);
    await expect(page.locator('[data-focus="back"]')).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOT}/wash-${tag}-1-before.png` });

    for (const zone of ZONES.slice(0, 3)) {
      const btn = page.locator(`[data-clean="${zone}"]`);
      if (touch) await btn.tap();
      else await btn.click();
      await expect(row(page, zone)).toHaveAttribute('data-state', 'done');
      await expect(row(page, zone).locator('[data-pct]')).toHaveText('100%');
    }
    await expect(hud(page, 'live')).toContainText('is clean');
    await page.screenshot({ path: `${SHOT}/wash-${tag}-2-during.png` });

    for (const zone of ZONES.slice(3)) {
      const btn = page.locator(`[data-clean="${zone}"]`);
      if (touch) await btn.tap();
      else await btn.click();
    }
    await expect(page.locator('[data-wash="pop"]')).toBeVisible();
    await page.screenshot({ path: `${SHOT}/wash-${tag}-3-complete.png` });
    // The beat ends by itself: wash mode closes, the objective moves on.
    await expect(game(page)).toHaveAttribute('data-mode', 'explore', {
      timeout: 15_000,
    });
    await expect(page.locator('[data-wash="layer"]')).toHaveCount(0);
    await expect(hud(page, 'objective')).toContainText('Let it dry');
    await expect
      .poll(async () => (await savedWash(page))?.completed ?? [], {
        timeout: 8000,
      })
      .toContain('wash');
    await page.screenshot({ path: `${SHOT}/wash-${tag}-4-after.png` });

    // Cosmetic re-spray is offered but never undoes anything.
    await expect(hud(page, 'prompt')).toHaveText(/Spray the bike again/);
    await takeGun(page, touch);
    await expect(
      page.locator('[data-wash="zones"] li[data-state="done"]'),
    ).toHaveCount(6);
    await page.locator('[data-focus="back"]').click();
    expect((await savedWash(page))?.completed).toContain('wash');
  });

  test('per-zone reachable cells on the real bike are logged and usable', async ({
    page,
  }, info) => {
    const touch = isTouch(info.project.name);
    await seed(page, postServiceState());
    await startWash(page, touch);
    const counts = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-wash="zones"] li')].map(
        (li) => ({
          zone: li.dataset.zone,
          covered: Number(li.dataset.covered),
          reach: Number(li.dataset.reach),
          free: Number(li.dataset.free),
          // Cells each wash camera alone sees with real occlusion: front/right/rear/left.
          sides: (li.dataset.reachSides ?? '').split('/').map(Number),
        }),
      ),
    );
    console.log(
      'wash cells (of 1024, reach = seen by a camera with occlusion, sides = front/right/rear/left):',
      JSON.stringify(counts),
    );
    expect(counts).toHaveLength(6);
    for (const c of counts) {
      expect(c.covered + c.free).toBe(1024);
      expect(c.sides).toHaveLength(4);
      expect(c.reach, `${c.zone} has reachable cells`).toBeGreaterThan(40);
      expect(c.reach).toBeLessThanOrEqual(c.covered);
      // A camera sees at most what the union sees, and the union is at least the best single side.
      expect(Math.max(...c.sides)).toBeLessThanOrEqual(c.reach);
      expect(c.sides.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(
        c.reach,
      );
    }
    // Spraying is completable without the tap path: the cells no camera can see fold in as soon as
    // enough visible ones are clean, so the zone always reaches the 85 percent bar. `need` is that share.
    for (const c of counts) {
      const need =
        (Math.ceil(0.85 * 1024) - c.free - (c.covered - c.reach)) / c.reach;
      console.log(
        `${c.zone}: ${((100 * c.reach) / c.covered).toFixed(0)} percent of covered cells seen by a camera, ${(
          need * 100
        ).toFixed(0)} percent of those must be sprayed`,
      );
      expect(need).toBeLessThanOrEqual(0.9);
    }
  });

  test('Q13: tap path works on the low tier with reduced motion', async ({
    page,
  }, info) => {
    const touch = isTouch(info.project.name);
    await seed(page, postServiceState(), {
      quality: 'low',
      reducedMotion: 'on',
    });
    await startWash(page, touch);
    for (const zone of ZONES) {
      const btn = page.locator(`[data-clean="${zone}"]`);
      if (touch) await btn.tap();
      else await btn.click();
    }
    await expect(game(page)).toHaveAttribute('data-mode', 'explore', {
      timeout: 15_000,
    });
    await expect(hud(page, 'objective')).toContainText('Let it dry');
  });

  test('mouse: hold and sweep cleans a zone, never through the bike (Q12)', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'mouse path');
    test.setTimeout(300_000);
    await seed(page, postServiceState());
    await startWash(page, false);
    const r = bikeRegion(page);
    await page.mouse.move((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
    await page.screenshot({ path: `${SHOT}/wash-desktop-5-aim.png` });

    let shot = false;
    const tankPct = async () => (await percents(page)).tank!;
    // Right hand side first: only the near half of the tank can be reached.
    await mouseSweep(
      page,
      AREA.tank,
      async () => {
        if (!shot && (await maxPct(page)) > 10) {
          shot = true;
          await page.screenshot({
            path: `${SHOT}/wash-desktop-6-spraying.png`,
          });
        }
        return (await tankPct()) >= 35;
      },
      70_000,
    );
    expect(await tankPct()).toBeGreaterThanOrEqual(20);
    // Sweep the whole bike too. The far side is behind the bike: its outer face cannot be reached from
    // here, only the top surfaces of the left half that the right camera really sees (see the reach
    // numbers). The game now runs 3x faster on software GL, so the sweep lays down many more samples.
    await mouseSweep(page, AREA.bike, async () => false, 25_000);
    const p = await percents(page);
    expect(
      p.left_body,
      'the hidden face of the left side stays dirty',
    ).toBeLessThanOrEqual(25);
    await expect(row(page, 'left_body')).not.toHaveAttribute(
      'data-state',
      'done',
    );
    // Walk round to the left side and finish the tank there.
    await page.locator('[data-step="next"]').click();
    await page.locator('[data-step="next"]').click();
    await page.waitForTimeout(1500);
    const done = await mouseSweep(
      page,
      AREA.tankLeft,
      () =>
        row(page, 'tank')
          .getAttribute('data-state')
          .then((v) => v === 'done'),
      90_000,
    );
    expect(done, 'the tank reached 100 percent by spraying').toBe(true);
    await page.screenshot({ path: `${SHOT}/wash-desktop-7-zone-clean.png` });
    await expect
      .poll(async () => {
        const saved = await savedWash(page);
        return saved ? saved.wash.tank !== saved.wash.rear_fender : false;
      })
      .toBe(true);
  });

  test('same patch again counts once, protected part blocks cleaning (Q12)', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'mouse path');
    test.setTimeout(170_000);
    await seed(page, postServiceState());
    await startWash(page, false);
    const ring = page.locator('[data-wash="ring"]');
    const r = bikeRegion(page);

    // Hover (no button), bottom up (pipes and wheels), until the ring warns about a delicate part.
    let found = false;
    for (let y = r.y1; y >= r.y0 && !found; y -= 36) {
      for (let x = r.x0; x <= r.x1; x += 48) {
        await page.mouse.move(x, y);
        await page.waitForTimeout(FRAME_MS + 120);
        if ((await ring.getAttribute('data-state')) === 'blocked') {
          found = true;
          break;
        }
      }
    }
    expect(found, 'ring turned amber over a protected part').toBe(true);
    const before = await percents(page);
    await page.mouse.down();
    await page.waitForTimeout(2500);
    await expect(page.locator('.cth-caption')).toContainText(
      'Use a cloth here.',
    );
    await page.screenshot({ path: `${SHOT}/wash-desktop-8-blocked.png` });
    await page.mouse.up();
    expect(await percents(page)).toEqual(before);

    // Same patch over and over: coverage settles, each cell counts once.
    const t = px(page, AREA.tank);
    const cx = (t.x0 + t.x1) / 2;
    const cy = (t.y0 + t.y1) / 2;
    await sprayAt(page, cx, cy, 2500);
    expect(await maxPct(page)).toBeGreaterThan(0);
    await sprayAt(page, cx, cy, 2500);
    const a = await percents(page);
    await sprayAt(page, cx, cy, 2500);
    const b = await percents(page);
    expect(b.tank! - a.tank!).toBeLessThanOrEqual(2);
  });

  test('touch: Spray hold button with a drag on the scene cleans dirt', async ({
    page,
  }, info) => {
    test.skip(!isTouch(info.project.name), 'touch path');
    test.setTimeout(170_000);
    await seed(page, postServiceState());
    await startWash(page, true);
    const spray = page.locator('[data-wash="spray"]');
    await expect(spray).toBeVisible();
    await page.screenshot({ path: `${SHOT}/wash-touch-5-aim.png` });
    const sb = (await spray.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const pt = (id: number, x: number, y: number) => ({ id, x, y });
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      points: { id: number; x: number; y: number }[],
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : points,
      });
    const hold = pt(1, sb.x + sb.width / 2, sb.y + sb.height / 2);
    const vp = page.viewportSize()!;
    const x0 = vp.width * 0.2;
    const x1 = vp.width * 0.55;
    const y0 = vp.height * 0.3;
    await touch('touchStart', [hold, pt(2, x0, y0)]);
    let shot = false;
    let ok = false;
    const t0 = Date.now();
    try {
      let dir = 1;
      for (let pass = 0; Date.now() - t0 < 60_000 && !ok; pass++) {
        const y = y0 + ((pass * 18) % (vp.height * 0.3));
        for (let k = 0; k <= 12; k++) {
          const x =
            dir > 0 ? x0 + ((x1 - x0) * k) / 12 : x1 - ((x1 - x0) * k) / 12;
          await touch('touchMove', [hold, pt(2, x, y)]);
          await page.waitForTimeout(45);
        }
        dir = -dir;
        if (!shot && (await maxPct(page)) > 10) {
          shot = true;
          await page.screenshot({ path: `${SHOT}/wash-touch-6-spraying.png` });
        }
        ok = (await maxPct(page)) >= 25;
      }
    } finally {
      await touch('touchEnd', []);
    }
    // One side reaches the near half of a zone; the mouse test finishes a zone over two sides.
    expect(ok, 'the hold button and a scene drag cleaned part of a zone').toBe(
      true,
    );
    await page.screenshot({ path: `${SHOT}/wash-touch-7-zone-clean.png` });
  });

  test('keyboard: Space sprays, arrows nudge the aim, comma and period change side', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await seed(page, postServiceState());
    await startWash(page, false);
    const ring = page.locator('[data-wash="ring"]');
    await expect(ring).toHaveAttribute('data-state', 'idle');
    const pos = () =>
      ring.evaluate((el) => (el as HTMLElement).style.transform);
    const p0 = await pos();
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(400);
    await page.keyboard.up('ArrowRight');
    expect(await pos()).not.toBe(p0);
    await page.keyboard.down('Space');
    await expect(ring).toHaveAttribute('data-state', /spray|blocked/);
    await page.keyboard.up('Space');
    await expect(ring).toHaveAttribute('data-state', /idle|blocked/);
    await page.keyboard.press('Period');
    await expect(hud(page, 'live')).toContainText('rear');
    await page.keyboard.press('Comma');
    await page.keyboard.press('Comma');
    await expect(hud(page, 'live')).toContainText('front');
    await page.locator('[data-step="next"]').click();
    await expect(hud(page, 'live')).toContainText('right');
  });

  test('assisted mode: one press cleans the zone under the aim', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'mouse path');
    test.setTimeout(90_000);
    await seed(page, postServiceState(), { assisted: true });
    await startWash(page, false);
    // Spots on the tank seen from the right hand camera: one press on the zone is enough.
    const vp = page.viewportSize()!;
    for (const [fx, fy] of [
      [0.56, 0.44],
      [0.58, 0.43],
      [0.6, 0.45],
      [0.55, 0.45],
    ] as const) {
      await page.mouse.move(vp.width * fx, vp.height * fy);
      await page.waitForTimeout(FRAME_MS + 500);
      await page.mouse.down();
      await page.waitForTimeout(200);
      await page.mouse.up();
      await page.waitForTimeout(1500);
      if ((await row(page, 'tank').getAttribute('data-state')) === 'done')
        break;
    }
    await expect(row(page, 'tank')).toHaveAttribute('data-state', 'done');
  });

  test('reload mid-wash keeps what was committed', async ({ page }, info) => {
    test.skip(isTouch(info.project.name), 'mouse path');
    test.setTimeout(170_000);
    await seed(page, postServiceState());
    await startWash(page, false);
    // Finish one zone by tap, spray a little elsewhere.
    await page.locator('[data-clean="tank"]').click();
    await expect(row(page, 'tank')).toHaveAttribute('data-state', 'done');
    const f = px(page, AREA.frontFender);
    await mouseSweep(
      page,
      AREA.frontFender,
      async () => {
        const p = await percents(page);
        return Object.entries(p).some(([z, v]) => z !== 'tank' && v > 15);
      },
      60_000,
    );
    void f;
    await page.waitForTimeout(500);
    const before = await percents(page);
    expect(before.tank).toBe(100);
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await page.waitForTimeout(500);
    await page.reload();
    await openPage(page).catch(() => {});
    await enter(page);
    await page.locator('[data-start="resume"]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    await travel(page, 'station', 'wash');
    await takeGun(page, false);
    const after = await percents(page);
    expect(after).toEqual(before);
    await expect(hud(page, 'objective')).toContainText('Wash the bike');
    await page.screenshot({ path: `${SHOT}/wash-desktop-9-reloaded.png` });
  });
});
