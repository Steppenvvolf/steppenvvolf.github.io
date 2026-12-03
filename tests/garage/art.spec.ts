import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import fs from 'node:fs';
import { gameConfig } from '../../src/garage/content/garage.ts';
import {
  runKey,
  serializeRun,
  settingsKey,
} from '../../src/garage/state/save.ts';
import {
  apply,
  finished,
  preflightDone,
} from '../../src/garage/state/testkit.ts';
import {
  enter,
  expectPageRestored,
  game,
  hud,
  openAndStart,
  openPage,
  panel,
  startNew,
  travel,
} from './helpers.ts';

// ART developer spec: GLB bike, look pass budgets, end card.
const OUT = 'docs/garage/qa/m2';
const M1 = 'docs/garage/qa/m1';
const BRAND = gameConfig.brandId;

interface Stats {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  tier: string;
  bike: string;
  bikeMin: number[];
  bikeMax: number[];
  bikeCenter: number[];
  wheelFrontZ: number;
  wheelRearZ: number;
  focus: Record<string, { x: number; y: number; behind: boolean }>;
  accessories: { name: string; visible: boolean }[];
  meshes: Record<string, number>;
}
const stats = (page: Page) =>
  page.evaluate(
    () =>
      (
        document.querySelector('.cth') as unknown as {
          __cthStats(): unknown;
        }
      ).__cthStats() as unknown,
  ) as Promise<Stats>;

const seedSettings = (page: Page, patch: Record<string, unknown>) =>
  page.addInitScript(
    ([key, p]) => {
      localStorage.setItem(key as string, JSON.stringify(p));
    },
    [settingsKey(BRAND), patch] as const,
  );

const completedSave = () => {
  const s = apply(preflightDone(), {
    type: 'CHOOSE_ROUTE',
    route: 'mountains',
  });
  return serializeRun(finished(s));
};

test('bike GLB: orientation, ground, node contract, focus views, accessories', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openAndStart(page);
  await page.waitForTimeout(1200);
  const s = await stats(page);
  expect(s.bike).toBe('glb');
  // Wheels on the floor, nose toward -Z, centred left to right.
  expect(Math.abs(s.bikeMin[1])).toBeLessThan(0.02);
  expect(s.wheelFrontZ).toBeLessThan(s.wheelRearZ);
  expect(Math.abs(s.bikeCenter[0])).toBeLessThan(0.05);
  expect(Math.abs(s.bikeCenter[2])).toBeLessThan(0.3);
  // Every cam_* anchor looks at its target: the target lands at the screen centre.
  const names = Object.keys(s.focus);
  expect(names.length).toBeGreaterThanOrEqual(9);
  for (const n of names) {
    expect(s.focus[n].behind, n).toBe(false);
    expect(Math.abs(s.focus[n].x), n).toBeLessThan(0.05);
    expect(Math.abs(s.focus[n].y), n).toBeLessThan(0.05);
  }
  // Touring accessories stay hidden at the start of a run.
  expect(s.accessories.length).toBe(6);
  expect(s.accessories.every((a) => !a.visible)).toBe(true);
  expect(errors).toEqual([]);
});

test('seeded run with the gear installed shows the accessories', async ({
  page,
}) => {
  await page.addInitScript(
    ([key, v]) => localStorage.setItem(key as string, v as string),
    [runKey(BRAND), completedSave()] as const,
  );
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
  const s = await stats(page);
  expect(s.accessories.every((a) => a.visible)).toBe(true);
});

test('loading screen reports real progress, ends at 100', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __progress: string[] }).__progress = seen;
    new MutationObserver((list) => {
      for (const m of list) {
        const el = m.target as HTMLElement;
        if (
          el.dataset?.progress &&
          seen[seen.length - 1] !== el.dataset.progress
        )
          seen.push(el.dataset.progress);
      }
    }).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-progress'],
    });
  });
  await page.route('**/garage/models/bike*.glb', async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await openPage(page);
  await enter(page);
  const seen = await page.evaluate(
    () => (window as unknown as { __progress: string[] }).__progress,
  );
  const nums = seen.map(Number);
  expect(nums.length).toBeGreaterThan(1);
  expect(nums[0]).toBeLessThan(100);
  for (let i = 1; i < nums.length; i++)
    expect(nums[i]).toBeGreaterThanOrEqual(nums[i - 1]);
  expect(nums[nums.length - 1]).toBe(100);
});

test('failed GLB falls back to the procedural proxy and the game still plays', async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text());
  });
  await page.route('**/garage/models/bike*.glb', (route) => route.abort());
  await openAndStart(page);
  await expect(game(page)).toHaveAttribute('data-bike', 'proxy');
  expect(warnings.some((w) => w.includes('procedural bike proxy'))).toBe(true);
  const s = await stats(page);
  expect(s.bike).toBe('proxy');
});

test('render budget: draw calls and triangles per tier', async ({
  page,
}, info) => {
  await seedSettings(page, { quality: 'high' });
  await openAndStart(page);
  await page.waitForTimeout(1500);
  const high = await stats(page);
  console.log(`BUDGET ${info.project.name} high`, JSON.stringify(high));
  expect(high.tier).toBe('high');
  // Measured at the start view (2026-12-02): 104 calls, 187,349 triangles (was 164 calls before hulls
  // were frustum culled and the route emblems merged). Margin about 4 percent.
  expect(high.calls).toBeLessThanOrEqual(108);
  expect(high.triangles).toBeLessThanOrEqual(195_000);

  await page.goto('about:blank');
  const low = await page.context().newPage();
  await low.addInitScript(
    ([key, p]) => localStorage.setItem(key as string, JSON.stringify(p)),
    [settingsKey(BRAND), { quality: 'low' }] as const,
  );
  await openAndStart(low);
  await low.waitForTimeout(1500);
  const l = await stats(low);
  console.log(`BUDGET ${info.project.name} low`, JSON.stringify(l));
  expect(l.tier).toBe('low');
  // Target is 80. Measured 89 calls and 107,020 to 110,435 triangles at the start view (2026-12-02, the
  // bike file changed between builds). The low tier
  // draws the LOD1 bike (about 25k triangles, 63 meshes); the rest is the room, the props and the hulls.
  expect(l.calls).toBeLessThanOrEqual(90);
  expect(l.triangles).toBeLessThanOrEqual(113_000);
  await low.close();
});

test('end card: dialog, focus trap, Escape, ride again', async ({ page }) => {
  await page.addInitScript(
    ([key, v]) => localStorage.setItem(key as string, v as string),
    [runKey(BRAND), completedSave()] as const,
  );
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  const end = panel(page, 'end');
  await expect(end).toBeVisible();
  await expect(end).toHaveAttribute('role', 'dialog');
  await expect(end).toHaveAttribute('aria-modal', 'true');
  const title = end.locator('h2');
  await expect(title).toHaveText('…CHASE THE HORIZON!');
  await expect(end).toHaveAttribute(
    'aria-labelledby',
    (await title.getAttribute('id'))!,
  );
  await expect(end.locator('.cth-end-route')).toContainText('Mountains');
  expect(await end.locator('.cth-end-tasks li').count()).toBeGreaterThan(5);
  await expect(end.locator('[data-end="back"]')).toBeFocused();
  await expect(end.locator('[data-end="back"]')).toHaveText(
    'Back to the garage',
  );
  // Letters finish popping in.
  await expect(end.locator('.cth-end-letter').last()).toHaveCSS('opacity', '1');
  // Focus stays inside the dialog.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(
        () => document.activeElement?.closest('[data-panel="end"]') !== null,
      ),
    ).toBe(true);
  }

  // Ride again: confirm first, then everything is reset.
  await end.locator('[data-end="again"]').click();
  await expect(panel(page, 'confirm')).toBeVisible();
  await panel(page, 'confirm').locator('[data-confirm="cancel"]').click();
  await expect(end).toBeVisible();
  await end.locator('[data-end="again"]').click();
  await panel(page, 'confirm').locator('[data-confirm="yes"]').click();
  await expect(end).toHaveCount(0);
  await expect(hud(page, 'objective')).toBeVisible();
  const st = await page.evaluate(
    ([k]) => JSON.parse(localStorage.getItem(k as string) ?? '{}'),
    [runKey(BRAND)] as const,
  );
  expect(st.finaleCommitted).toBe(false);
});

test('end card: Escape goes back to the garage page', async ({ page }) => {
  await page.addInitScript(
    ([key, v]) => localStorage.setItem(key as string, v as string),
    [runKey(BRAND), completedSave()] as const,
  );
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(panel(page, 'end')).toBeVisible();
  await page.keyboard.press('Escape');
  await expectPageRestored(page);
});

test('end card: reduced motion shows everything at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(
    ([key, v]) => localStorage.setItem(key as string, v as string),
    [runKey(BRAND), completedSave()] as const,
  );
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  const end = panel(page, 'end');
  await expect(end).toHaveAttribute('data-anim', 'none');
  await expect(end.locator('.cth-end-letter').first()).toHaveCSS(
    'opacity',
    '1',
  );
  await expect(end.locator('[data-end="again"]')).toBeVisible();
});

// Before / after screenshots. EVIDENCE=1 only, so a normal run keeps the images.
test('art screenshots', async ({ page }, info) => {
  test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
  const p = info.project.name;
  const shot = async (name: string) => {
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/art-${p}-${name}.png` });
  };
  const before: [string, string][] = [
    ['entry', '02-explore-entry'],
    ['bike', '03-explore-bike'],
    ['bench', '05-bench-prompt'],
  ];
  for (const [n, f] of before)
    fs.copyFileSync(`${M1}/${p}-${f}.png`, `${OUT}/art-before-${p}-${n}.png`);
  await seedSettings(page, { quality: 'high' });
  await openPage(page);
  await enter(page);
  await startNew(page);
  await page.waitForTimeout(3000);
  await shot('after-entry');
  await travel(page, 'station', 'bike');
  await shot('after-bike');
  await travel(page, 'poi', 'service_log');
  await shot('after-bench');
  await page.close();
});

test('end card screenshot', async ({ page }, info) => {
  test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
  await page.addInitScript(
    ([key, v]) => localStorage.setItem(key as string, v as string),
    [runKey(BRAND), completedSave()] as const,
  );
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(panel(page, 'end')).toBeVisible();
  await expect(panel(page, 'end').locator('.cth-end-info')).toHaveCSS(
    'opacity',
    '1',
  );
  await page.waitForTimeout(800);
  await page.screenshot({
    path: `${OUT}/art-${info.project.name}-after-endcard.png`,
  });
});
