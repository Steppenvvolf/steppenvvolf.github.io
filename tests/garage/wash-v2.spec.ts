import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { enter, game, gameFrames, openPage, travel } from './helpers.ts';
import {
  ZONES,
  isTouch,
  postServiceState,
  seed,
  takeGun,
} from './wash-helpers.ts';

const SHOT = 'docs/garage/qa/m2';

/** Let the game run n frames (it runs slowly on software GL, and tweens follow game time, not wall time). */
async function frames(page: Page, n: number) {
  const f0 = (await gameFrames(page)) ?? 0;
  await expect
    .poll(async () => (await gameFrames(page)) ?? 0, { timeout: 120_000 })
    .toBeGreaterThanOrEqual(f0 + n);
}

// Before and after pictures of the dirt look. Quality is set to High on purpose, so the
// renderer is not scaled down for software GL. EVIDENCE=1 to capture, never in a normal run.
test('wash v2 dirt look: before, mid reveal, after', async ({ page }, info) => {
  test.skip(!process.env.EVIDENCE, 'set EVIDENCE=1 to capture');
  test.setTimeout(240_000);
  const touch = isTouch(info.project.name);
  const tag = touch ? 'touch' : 'desktop';
  await seed(page, postServiceState(), { quality: 'high' });
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
  await travel(page, 'station', 'bike');
  await frames(page, 70);
  await page.screenshot({ path: `${SHOT}/wash-v2-${tag}-1-room-bike.png` });
  await travel(page, 'station', 'wash');
  await takeGun(page, touch);
  await frames(page, 70);
  await page.screenshot({ path: `${SHOT}/wash-v2-${tag}-2-right-dirty.png` });
  // Left side of the bike, then the front.
  await page.keyboard.press('Period');
  await page.keyboard.press('Period');
  await frames(page, 70);
  await page.screenshot({ path: `${SHOT}/wash-v2-${tag}-3-left-dirty.png` });
  await page.keyboard.press('Comma');
  await page.keyboard.press('Comma');
  await frames(page, 40);
  for (const zone of ZONES.slice(0, 3)) {
    const btn = page.locator(`[data-clean="${zone}"]`);
    if (touch) await btn.tap();
    else await btn.click();
  }
  await frames(page, 6);
  await page.screenshot({ path: `${SHOT}/wash-v2-${tag}-4-mid-reveal.png` });
  await frames(page, 70);
  await page.screenshot({ path: `${SHOT}/wash-v2-${tag}-5-three-clean.png` });
  for (const zone of ZONES.slice(3)) {
    const btn = page.locator(`[data-clean="${zone}"]`);
    if (touch) await btn.tap();
    else await btn.click();
  }
  await expect(page.locator('[data-wash="pop"]')).toBeVisible();
  await frames(page, 6);
  await page.screenshot({
    path: `${SHOT}/wash-v2-${tag}-6-complete-shine.png`,
  });
  await expect(game(page)).toHaveAttribute('data-mode', 'explore', {
    timeout: 20_000,
  });
  await frames(page, 70);
  await page.screenshot({ path: `${SHOT}/wash-v2-${tag}-7-after-wet.png` });
});
