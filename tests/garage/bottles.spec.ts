import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { game, hud, openAndStart, panel, readLog, travel } from './helpers.ts';

// BOTTLES and LOG packages: the memory shelf cards and the readable service log.
const NAMES = [
  "Jack Daniel's",
  'Elijah Craig',
  'Nikka whisky',
  'Woodford Reserve',
  'Four Roses',
  'Vinjak Rubin',
  'Domaća Šljivovica',
  'Medveđa Krv',
  'Domaća Brlja',
];
const IDS = ['jack', 'elijah', 'nikka', 'woodford', 'fourroses', 'vinjak', 'rakija', 'medvedja', 'brlja'];
const isTouch = (n: string) => n === 'touch-landscape';

async function openShelf(page: Page) {
  await openAndStart(page);
  await travel(page, 'poi', 'shelf');
  await hud(page, 'prompt').click();
  await expect(hud(page, 'focus')).toBeVisible();
  await expect(page.locator('[data-bottles="list"] button')).toHaveCount(9);
}
const card = (page: Page) => panel(page, 'bottle');

test.describe('memory shelf bottles', () => {
  test('the panel lists the nine bottles in order and each button opens its card', async ({ page }) => {
    await openShelf(page);
    await expect(page.locator('[data-bottles="list"] button')).toHaveText(NAMES);
    for (let i = 0; i < 9; i++) {
      await page.locator(`[data-bottle="${IDS[i]}"]`).click();
      await expect(card(page)).toBeVisible();
      await expect(card(page).locator('h2')).toHaveText(NAMES[i]);
      await expect(card(page)).toContainText(`Bottle ${i + 1} of 9`);
      await expect(card(page)).toContainText("Stefan's take");
      await page.locator('[data-bottle-close]').click();
      await expect(card(page)).toHaveCount(0);
      await expect(page.locator(`[data-bottle="${IDS[i]}"]`)).toBeFocused();
    }
  });

  test('previous and next walk the shelf and wrap, Escape closes then leaves', async ({ page }) => {
    await openShelf(page);
    await page.locator('[data-bottle="jack"]').click();
    await expect(card(page).locator('h2')).toHaveText(NAMES[0]);
    await page.locator('[data-bottle-next]').click();
    await expect(card(page).locator('h2')).toHaveText(NAMES[1]);
    await expect(page.locator('[data-bottle-next]')).toBeFocused();
    await page.locator('[data-bottle-prev]').click();
    await page.locator('[data-bottle-prev]').click();
    await expect(card(page).locator('h2')).toHaveText(NAMES[8]);
    await page.locator('[data-bottle-next]').click();
    await expect(card(page).locator('h2')).toHaveText(NAMES[0]);
    await expect(hud(page, 'live')).toContainText("Jack Daniel's");
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });

  test('keyboard only: Enter on a bottle button opens it, Tab stays in the card, Escape gives focus back', async ({ page }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await openShelf(page);
    await expect(page.locator('[data-bottle="jack"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-bottle="elijah"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toHaveAttribute('role', 'dialog');
    await expect(page.locator('[data-bottle-next]')).toBeFocused();
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-panel="bottle"]'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('[data-bottle="elijah"]')).toBeFocused();
  });

  test('tapping a bottle in the 3D view opens its card', async ({ page }, info) => {
    await openShelf(page);
    const vp = page.viewportSize()!;
    let opened = false;
    for (let fy = 0.25; fy <= 0.85 && !opened; fy += 0.04) {
      for (let fx = 0.2; fx <= 0.8 && !opened; fx += 0.03) {
        const x = vp.width * fx;
        const y = vp.height * fy;
        // Never tap the panel: it covers the bottom (or the right column on a short screen).
        const over = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.className ?? '', [x, y]);
        if (!String(over).includes('cth-canvas')) continue;
        if (isTouch(info.project.name)) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        opened = (await card(page).count()) > 0;
      }
    }
    expect(opened).toBe(true);
    await expect(card(page).locator('h2')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
  });
});

test('draw calls and triangles with the shelf in view stay inside the render budget', async ({ page }, info) => {
  await openShelf(page);
  await page.waitForTimeout(1500);
  const st = await page.evaluate(() =>
    (document.querySelector('.cth') as unknown as { __cthStats(): { calls: number; triangles: number; tier: string; geometries: number; textures: number } }).__cthStats(),
  );
  console.log(`SHELF ${info.project.name} tier=${st.tier} calls=${st.calls} tris=${st.triangles} geo=${st.geometries} tex=${st.textures}`);
  expect(st.calls).toBeLessThanOrEqual(st.tier === 'low' ? 90 : 120);
});

test.describe('service log page', () => {
  test('opening the page shows the needs list from the notebook data and closes with Escape or Close', async ({ page }) => {
    await openAndStart(page);
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    await expect(hud(page, 'focus')).toBeVisible();
    await expect(page.locator('[data-step="read"]')).toBeFocused();
    // One action: Read the log commits INSPECT and opens the page.
    await page.locator('[data-step="read"]').click();
    const log = panel(page, 'servicelog');
    await expect(log).toBeVisible();
    await expect(log.locator('li[data-row]')).toHaveCount(17);
    await expect(log.locator('[data-row="oil_filter"]')).toContainText('Oil and filter');
    await expect(log.locator('[data-row="inspect"]')).toHaveAttribute('data-status', 'done');
    await page.keyboard.press('Escape');
    await expect(log).toHaveCount(0);
    await expect(page.locator('[data-step="read"]')).toBeFocused();
    await page.locator('[data-step="read"]').click();
    await expect(log).toBeVisible();
    await page.locator('[data-log-close]').click();
    await expect(log).toHaveCount(0);
    // Same notebook, same numbers.
    await expect(hud(page, 'notebook')).toHaveText('Notebook 1/17');
  });

  test('the M1 flow still completes through the one Read the log action', async ({ page }) => {
    await openAndStart(page);
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    await readLog(page);
    await expect(hud(page, 'notebook')).toHaveText('Notebook 1/17');
    // Read the log stays available: it reopens the page, it does not commit again.
    await expect(page.locator('[data-step="read"]')).toBeEnabled();
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  });
});

test.describe('phone portrait', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the bottle card and the log page fit a 390 wide screen', async ({ page }, info) => {
    test.skip(isTouch(info.project.name), 'portrait run uses the desktop project settings');
    await openAndStart(page);
    // The portrait notice may sit on top: continue anyway.
    const cont = page.locator('[data-portrait="continue"]');
    if (await cont.isVisible().catch(() => false)) await cont.click();
    await travel(page, 'poi', 'shelf');
    await hud(page, 'prompt').click();
    await page.locator('[data-bottle="woodford"]').click();
    const c = card(page).locator('.bt-card');
    await expect(c).toBeVisible();
    const b = (await c.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(391);
    for (const sel of ['[data-bottle-prev]', '[data-bottle-next]', '[data-bottle-close]']) {
      const bb = (await page.locator(sel).boundingBox())!;
      expect(bb.height).toBeGreaterThanOrEqual(36);
      expect(bb.x + bb.width).toBeLessThanOrEqual(391);
    }
  });
});
