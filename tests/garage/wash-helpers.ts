import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { apply, entered, serviceDone } from '../../src/garage/state/testkit.ts';
import { defaultSettings } from '../../src/garage/state/settings.ts';
import type { RunState, Settings } from '../../src/garage/state/types.ts';
import { enter, game, hud, openPage, panel, travel } from './helpers.ts';

export const RUN_KEY = 'cth:stefan-malinovic:v1:run';
export const SETTINGS_KEY = 'cth:stefan-malinovic:v1:settings';
export const ZONES = [
  'front_fender',
  'rear_fender',
  'tank',
  'left_body',
  'right_body',
  'exterior_trim',
] as const;

export const isTouch = (name: string) => name === 'touch-landscape';

/** A valid post-service save, built with the real reducer. */
export function postServiceState(): RunState {
  return serviceDone(entered());
}
export function beforeServiceState(): RunState {
  return apply(entered(), { type: 'INSPECT', target: 'service_log' });
}

/** Seed storage once per tab (a reload keeps what the game saved). */
export async function seed(
  page: Page,
  run: RunState,
  settings?: Partial<Settings>,
) {
  const payload = {
    run: JSON.stringify(run),
    settings: settings
      ? JSON.stringify({ ...defaultSettings, ...settings })
      : null,
    runKey: RUN_KEY,
    settingsKey: SETTINGS_KEY,
  };
  await page.addInitScript((p) => {
    try {
      if (sessionStorage.getItem('__seeded')) return;
      sessionStorage.setItem('__seeded', '1');
      localStorage.setItem(p.runKey, p.run);
      if (p.settings) localStorage.setItem(p.settingsKey, p.settings);
    } catch {
      /* storage blocked */
    }
  }, payload);
}

export async function resumeToWash(page: Page, touch: boolean) {
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
  await travel(page, 'station', 'wash');
  await expect(hud(page, 'prompt')).toHaveText(/spray gun|Spray the bike/i);
  void touch;
}

export async function takeGun(page: Page, touch: boolean) {
  await expect(hud(page, 'prompt')).toHaveText(/spray gun|Spray the bike/i);
  if (touch) await page.locator('[data-hud="interact"]').tap();
  else await page.keyboard.press('KeyE');
  await expect(hud(page, 'focus')).toBeVisible();
  await expect(page.locator('[data-wash="layer"]')).toBeVisible();
}

export async function startWash(page: Page, touch: boolean) {
  await resumeToWash(page, touch);
  await takeGun(page, touch);
}

export const row = (page: Page, zone: string) =>
  page.locator(`[data-wash="zones"] li[data-zone="${zone}"]`);

export async function percents(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const out: Record<string, number> = {};
    document
      .querySelectorAll<HTMLElement>('[data-wash="zones"] li')
      .forEach((li) => {
        out[li.dataset.zone ?? ''] = parseInt(
          li.querySelector('[data-pct]')?.textContent ?? '0',
          10,
        );
      });
    return out;
  });
}

export async function savedWash(page: Page) {
  return page.evaluate((k) => {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as RunState) : null;
  }, RUN_KEY);
}

export { panel };
