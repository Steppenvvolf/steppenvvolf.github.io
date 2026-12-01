import { test, expect } from '@playwright/test';
import {
  enter,
  game,
  hud,
  openPage,
  panel,
  startNew,
  travel,
} from './helpers.ts';

// Screenshots for the QA report. Run with EVIDENCE=1 so a normal test run
// does not rewrite the images.
const OUT = 'docs/garage/qa/m1';

test('evidence screenshots', async ({ page }, info) => {
  test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
  const shot = async (name: string) => {
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/${info.project.name}-${name}.png` });
  };
  await openPage(page);
  await shot('00-landing-cta');
  await enter(page);
  await shot('01-start');
  await startNew(page);
  await expect(hud(page, 'caption')).toBeVisible();
  await shot('02-explore-entry');
  await travel(page, 'station', 'bike');
  await shot('03-explore-bike');
  await hud(page, 'stations').click();
  await expect(panel(page, 'stations')).toBeVisible();
  await shot('04-station-list');
  await page.locator('[data-poi="service_log"]').click();
  await expect(hud(page, 'prompt')).toBeVisible();
  await shot('05-bench-prompt');
  await hud(page, 'prompt').click();
  await expect(hud(page, 'focus')).toBeVisible();
  await shot('06-focus-log');
  await page.locator('[data-step="read"]').click();
  await shot('07-focus-log-read');
  await page.locator('[data-focus="back"]').click();
  await expect(game(page)).toHaveAttribute('data-mode', 'explore');
  await travel(page, 'station', 'bike');
  await shot('08-bike-marked-regions');
  await hud(page, 'notebook').click();
  await expect(panel(page, 'notebook')).toBeVisible();
  await shot('09-notebook');
  await page.keyboard.press('Escape');
  await travel(page, 'poi', 'family_drawing');
  await hud(page, 'prompt').click();
  await shot('10-story-family-drawing');
  await page.locator('[data-focus="back"]').click();
  for (const id of ['wash', 'packing', 'music', 'desk', 'memory', 'map']) {
    await travel(page, 'station', id);
    await shot(`11-station-${id}`);
  }
  await hud(page, 'pause').click();
  await expect(panel(page, 'pause')).toBeVisible();
  await shot('12-pause');
  await page.locator('[data-pause="settings"]').click();
  await expect(panel(page, 'settings')).toBeVisible();
  await shot('13-settings');
});
