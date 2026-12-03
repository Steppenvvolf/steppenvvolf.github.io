import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { gameConfig } from '../../src/garage/content/garage.ts';
import { settingsKey } from '../../src/garage/state/save.ts';
import { ROOM_ANCHORS } from '../../src/garage/world/anchors.ts';
import { POIS, STATIONS } from '../../src/garage/world/layout.ts';
import {
  enter,
  expectPageRestored,
  game,
  hud,
  openAndStart,
  openPage,
  panel,
  travel,
} from './helpers.ts';

// Room spec: the baked GLB interior loads, keeps the node contract, stays
// inside the draw call budgets and falls back to the procedural room.
const OUT = 'docs/garage/qa/m2';
const BRAND = gameConfig.brandId;

interface Stats {
  calls: number;
  triangles: number;
  textures: number;
  geometries: number;
  tier: string;
  bike: string;
  meshes: { bike: number; room: number; hulls: number; casters: number };
  names: string[];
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

/**
 * Non bike draw calls: the scene's calls minus the bike's meshes. Ink hulls are frustum culled now,
 * so the visible hull count in the stats is no longer a count of draws and cannot be subtracted.
 * This is room, props and every hull that is on screen (bike hulls included): an upper bound for
 * the room. Measured at the start view: 40 high, 25 low.
 */
const roomCalls = (s: Stats) => s.calls - s.meshes.bike;

test('room GLB loads, no errors, no missing nodes', async ({ page }) => {
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'warning' && m.text().includes('[garage]'))
      warnings.push(m.text());
  });
  let roomBytes = 0;
  page.on('response', async (r) => {
    if (r.url().endsWith('/garage/models/room.glb'))
      roomBytes = (await r.body()).length;
  });
  await openAndStart(page);
  await expect(game(page)).toHaveAttribute('data-room', 'glb');
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
  expect(warnings.filter((w) => /missing|room\.glb/.test(w))).toEqual([]);
  // File size budget: 4 MB.
  expect(roomBytes).toBeGreaterThan(100_000);
  expect(roomBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  expect(ROOM_ANCHORS.length).toBeGreaterThan(0);
});

test('room budgets: draw calls per tier', async ({ page }, info) => {
  await seedSettings(page, { quality: 'high' });
  await openAndStart(page);
  await page.waitForTimeout(1500);
  const high = await stats(page);
  console.log(
    `ROOM ${info.project.name} high calls=${high.calls} tris=${high.triangles} room=${roomCalls(high)} bike=${high.meshes.bike} hulls=${high.meshes.hulls} tex=${high.textures} geo=${high.geometries}`,
  );
  console.log(
    `ROOM names high ${high.names.filter((n) => n.startsWith('R:')).join(' ')}`,
  );
  expect(high.tier).toBe('high');
  expect(roomCalls(high)).toBeLessThanOrEqual(46);
  // Measured 104 at the start view (164 before hull culling and merged route emblems), see PF01 in docs/garage/DECISIONS.md.
  expect(high.calls).toBeLessThanOrEqual(108);

  await page.goto('about:blank');
  const lowPage = await page.context().newPage();
  await lowPage.addInitScript(
    ([key, p]) => localStorage.setItem(key as string, JSON.stringify(p)),
    [settingsKey(BRAND), { quality: 'low' }] as const,
  );
  await openAndStart(lowPage);
  await lowPage.waitForTimeout(1500);
  const low = await stats(lowPage);
  console.log(
    `ROOM ${info.project.name} low calls=${low.calls} tris=${low.triangles} room=${roomCalls(low)} bike=${low.meshes.bike} hulls=${low.meshes.hulls} tex=${low.textures}`,
  );
  expect(low.tier).toBe('low');
  expect(roomCalls(low)).toBeLessThanOrEqual(31);
  // Whole scene target on the low tier is 80 (doc 07). Measured 89 (2026-12-02): the LOD1 bike is 63
  // meshes plus 6 hulls, the rest is the room (about 26), the props and the route emblems. This fails
  // if it gets worse; ratchet it down when the bike merges parts that share a material.
  expect(low.calls).toBeLessThanOrEqual(90);
  await lowPage.close();
});

test('every station and point of interest is still reachable in the GLB room', async ({
  page,
}) => {
  await openAndStart(page);
  await expect(game(page)).toHaveAttribute('data-room', 'glb');
  for (const s of STATIONS) {
    await travel(page, 'station', s.id);
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
  }
  for (const p of POIS) {
    await travel(page, 'poi', p.id);
    // Standing at the stand point, the object is in reach and in line of sight: the prompt offers it.
    await expect(hud(page, 'prompt')).toBeVisible();
    await hud(page, 'prompt').click();
    await expect(hud(page, 'focus')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(hud(page, 'focus')).toBeHidden();
  }
});

test('failed room GLB falls back to the procedural room and the game still plays', async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text());
  });
  await page.route('**/garage/models/room.glb', (route) => route.abort());
  await openAndStart(page);
  await expect(game(page)).toHaveAttribute('data-room', 'proxy');
  expect(warnings.some((w) => w.includes('procedural room'))).toBe(true);
  await travel(page, 'poi', 'service_log');
  await expect(hud(page, 'prompt')).toBeVisible();
});

test('context loss and restore: the baked room draws again', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openAndStart(page);
  await page.waitForTimeout(800);
  const before = await stats(page);
  await page.evaluate(() => {
    const c = document.querySelector('canvas.cth-canvas') as HTMLCanvasElement;
    const gl = (c.getContext('webgl2') ??
      c.getContext('webgl')) as WebGLRenderingContext;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    (window as unknown as { __ext: WEBGL_lose_context }).__ext = ext;
    ext.loseContext();
  });
  await expect(panel(page, 'pause')).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { __ext: WEBGL_lose_context }).__ext.restoreContext(),
  );
  await expect(page.locator('.cth-toast').last()).toContainText(
    'Graphics restored',
  );
  await page.locator('[data-pause="resume"]').click();
  await expect(panel(page, 'pause')).toHaveCount(0);
  await page.waitForTimeout(1200);
  const after = await stats(page);
  await expect(game(page)).toHaveAttribute('data-room', 'glb');
  // Same scene, drawn again: the lightmaps and the atlas were uploaded a second time.
  expect(after.meshes.room).toBe(before.meshes.room);
  expect(after.calls).toBeGreaterThan(20);
  expect(after.textures).toBeGreaterThanOrEqual(3);
  expect(errors).toEqual([]);
  await page.screenshot({
    path: 'test-results/room-after-context-restore.png',
  });
});

test('leaving while the room downloads aborts the fetch and leaves nothing behind', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  let aborted = false;
  page.on('requestfailed', (r) => {
    if (r.url().endsWith('/garage/models/room.glb')) aborted = true;
  });
  await page.route('**/garage/models/room.glb', async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await openPage(page);
  // Leave only once the room request is really on the wire (the engine chunk loads first).
  const asked = page.waitForRequest('**/garage/models/room.glb');
  await page.locator('[data-garage-enter]').click();
  await asked;
  await expect(game(page)).toHaveAttribute('data-state', 'loading');
  await game(page).getByRole('button', { name: 'Exit' }).click();
  await expectPageRestored(page);
  await expect
    .poll(() => aborted, { message: 'the room request was cancelled' })
    .toBe(true);
  release();
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
  // A second visit still gets the full room.
  await page.unroute('**/garage/models/room.glb');
  await enter(page);
  await expect(game(page)).toHaveAttribute('data-room', 'glb');
});

test('screenshots of the room', async ({ page }, info) => {
  test.setTimeout(240_000);
  await seedSettings(page, { quality: 'high' });
  await openAndStart(page);
  await page.waitForTimeout(2500);
  const shot = async (name: string) => {
    await page.waitForTimeout(1600);
    await page.screenshot({
      path: `${OUT}/room-${info.project.name}-${name}.png`,
    });
  };
  await shot('entry');
  for (const id of [
    'bench',
    'desk',
    'music',
    'wash',
    'packing',
    'memory',
    'map',
    'bike',
  ]) {
    await travel(page, 'station', id);
    await shot(id);
  }
});
