import { test } from '@playwright/test';
import fs from 'node:fs';
import { hud, openAndStart, panel, travel } from './helpers.ts';

// Review screenshots of the shelf, a bottle card and the service log page. Only with SHOTS_DIR set.
const DIR = process.env.SHOTS_DIR;
const SIZES = [
  { n: '1920x1080', w: 1920, h: 1080 },
  { n: '844x390', w: 844, h: 390 },
  { n: '390x844', w: 390, h: 844 },
];

for (const s of SIZES) {
  test(`shots ${s.n}`, async ({ page }, info) => {
    test.skip(!DIR || info.project.name !== (s.w === 844 ? 'touch-landscape' : 'desktop'), 'review shots only');
    fs.mkdirSync(DIR!, { recursive: true });
    if (info.project.name === 'desktop') await page.setViewportSize({ width: s.w, height: s.h });
    await openAndStart(page);
    const cont = page.locator('[data-portrait="continue"]');
    if (await cont.isVisible().catch(() => false)) await cont.click();
    await travel(page, 'poi', 'shelf');
    await hud(page, 'prompt').click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${DIR}/shelf-${s.n}.png` });
    await page.locator('[data-bottle="woodford"]').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${DIR}/card-woodford-${s.n}.png` });
    await page.locator('[data-bottle-next]').click();
    await page.locator('[data-bottle-next]').click();
    await page.locator('[data-bottle-next]').click();
    await page.locator('[data-bottle-next]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${DIR}/card-vinjak-${s.n}.png` });
    await page.locator('[data-bottle-next]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${DIR}/card-rakija-${s.n}.png` });
    await page.locator('[data-bottle-next]').click();
    await page.locator('[data-bottle-next]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${DIR}/card-brlja-${s.n}.png` });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    await page.waitForTimeout(1200);
    await page.locator('[data-step="read"]').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${DIR}/servicelog-${s.n}.png` });
    await panel(page, 'servicelog').locator('.lg-body').evaluate((e) => (e.parentElement!.scrollTop = 9999));
    await page.screenshot({ path: `${DIR}/servicelog-scrolled-${s.n}.png` });
      // Flask chooser with a filled flask (the pack feature's own station).
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await travel(page, 'station', 'memory');
    await page.waitForTimeout(1500);
    await hud(page, 'prompt').click();
    if (await page.locator('.pk-opt').count()) {
      await page.locator('.pk-opt', { hasText: 'Medveđa Krv' }).click();
      await page.waitForTimeout(2800);
      await page.screenshot({ path: `${DIR}/flask-${s.n}.png` });
    }
  });
}
