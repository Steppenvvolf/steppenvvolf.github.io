import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { gameConfig } from '../../src/garage/content/garage.ts';
import { equipDone, apply } from '../../src/garage/state/testkit.ts';
import { reduce } from '../../src/garage/state/reducer.ts';
import type { GameEvent, RunState } from '../../src/garage/state/types.ts';
import { enter, game, hud, openPage, travel } from './helpers.ts';

const RUN_KEY = `cth:${gameConfig.brandId}:v1:run`;
const SETTINGS_KEY = `cth:${gameConfig.brandId}:v1:settings`;
const SHOTS = 'docs/garage/qa/m3';

/** A valid post-equip run built with the real reducer: service, wash, dry and all six parts fitted. */
function seed(extra: GameEvent[] = []): string {
  let s: RunState = equipDone();
  for (const e of extra) s = apply(s, e);
  return JSON.stringify(s);
}

interface Boot {
  extra?: GameEvent[];
  motion?: boolean;
  assisted?: boolean;
}

async function boot(page: Page, o: Boot = {}) {
  const settings = JSON.stringify({
    reducedMotion: o.motion ? 'off' : 'on',
    ...(process.env.E2E_FOV ? { fov: Number(process.env.E2E_FOV) } : {}),
    assisted: o.assisted ?? false,
  });
  const run = seed(o.extra ?? []);
  await page.addInitScript(
    ([rk, rv, sk, sv]) => {
      if (!localStorage.getItem(rk as string)) localStorage.setItem(rk as string, rv as string);
      localStorage.setItem(sk as string, sv as string);
    },
    [RUN_KEY, run, SETTINGS_KEY, settings],
  );
  await openPage(page);
  await enter(page);
  await page.locator('[data-start="resume"]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
}

async function openPack(page: Page) {
  await travel(page, 'station', 'packing');
  await expect(hud(page, 'prompt')).toBeVisible();
  await hud(page, 'prompt').click();
  await expect(game(page)).toHaveAttribute('data-mode', 'focus');
  await expect(page.locator('[data-pack="overlay"]')).toBeVisible();
  // Opening from an item on the bench preselects it: start every test with nothing selected.
  const pre = page.locator('.pk-chip[aria-pressed="true"]');
  if (await pre.count()) await pre.first().click();
  await expect(page.locator('.pk-chip[aria-pressed="true"]')).toHaveCount(0);
}


const ESSENTIAL_BAG = ['water', 'first_aid', 'tool_roll', 'map_journal', 'food', 'rain_layer'];
const WORN = ['helmet', 'gloves'];

const pk = (page: Page, name: string) => page.locator(`[data-pack="${name}"]`);
const chip = (page: Page, id: string) => page.locator(`.pk-chip[data-item="${id}"]`);
const placed = (page: Page, id: string) => page.locator(`.pk-placed[data-item="${id}"]`);
const cell = (page: Page, zone: string, x: number, y: number) =>
  page.locator(`.pk-cell[data-zone="${zone}"][data-x="${x}"][data-y="${y}"]`);
const notice = (page: Page) => pk(page, 'notice');
const bench = async (page: Page): Promise<string[]> =>
  (await game(page).getAttribute('data-bench-items'))!.split(',').filter(Boolean);
const run = (page: Page) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) as string) as Record<string, any>, RUN_KEY);
const pollRun = (page: Page, pick: (s: Record<string, any>) => unknown) =>
  expect.poll(async () => pick(await run(page)), { timeout: 10_000 });

/** Keyboard select, safe to repeat: focus the control and press Enter until it reports selected. */
async function keySelect(page: Page, el: Locator) {
  await expect(async () => {
    if ((await el.getAttribute('aria-pressed')) !== 'true') {
      await el.focus();
      await page.keyboard.press('Enter');
    }
    await expect(el).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 });
  }).toPass({ timeout: 20_000 });
  await el.focus();
}

/** Keyboard: select a chip, then Enter places at the cursor. */
async function keyPlace(page: Page, id: string) {
  await keySelect(page, chip(page, id));
  await page.keyboard.press('Enter');
}

/** Tap: tap the item, then a highlighted square. */
async function tapPlace(page: Page, id: string, zone: string, x: number, y: number) {
  await chip(page, id).click();
  await expect(chip(page, id)).toHaveAttribute('aria-pressed', 'true');
  await cell(page, zone, x, y).click();
}

/** Mouse drag from a locator to the middle of a cell. */
async function dragTo(page: Page, from: Locator, zone: string, x: number, y: number, dx = 0, dy = 0) {
  const a = (await from.boundingBox())!;
  const b = (await cell(page, zone, x, y).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 6 });
  return async () => page.mouse.up();
}

const NEUTRAL = /^(That does not go there|That does not fit there|Something is already there|That one does not turn|Fit that bag first|That one is worn)/;

test.describe('pack overlay', () => {
  test('bench props and the overlay open from the packing station', async ({ page }) => {
    await boot(page);
    await travel(page, 'station', 'packing');
    expect((await bench(page)).length).toBe(18);
    await expect(hud(page, 'prompt')).toContainText('Look at');
    await hud(page, 'prompt').click();
    await expect(pk(page, 'overlay')).toBeVisible();
    await expect(game(page)).toHaveAttribute('data-pack-open', '');
    // Grids: 12 + 12 + 8 cells, two worn slots, 9 essentials, 9 optional.
    await expect(page.locator('.pk-cell')).toHaveCount(32);
    await expect(page.locator('.pk-slot')).toHaveCount(2);
    await expect(page.locator('[data-pack="essentials"] .pk-chip')).toHaveCount(9);
    await expect(page.locator('[data-pack="optional"] .pk-chip')).toHaveCount(9);
    // Optional chips are marked as optional for assistive tech too.
    await expect(chip(page, 'coffee')).toHaveAttribute('aria-label', /optional/);
    // Escape leaves focus and removes the overlay.
    await page.keyboard.press('Escape');
    await expect(pk(page, 'overlay')).toHaveCount(0);
    await expect(game(page)).not.toHaveAttribute('data-pack-open', '');
  });

  test('touch targets are at least 44 px on every control', async ({ page }) => {
    await boot(page);
    await openPack(page);
    const small = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('.pk button')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.width < 43.5 || r.height < 43.5) out.push(`${el.className} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
      }
      return out;
    });
    expect(small).toEqual([]);
  });

  test('pack every essential by keyboard, wear the gear, pull the strap', async ({ page }) => {
    await boot(page);
    await openPack(page);
    for (const id of [...ESSENTIAL_BAG, 'bedroll']) {
      await keyPlace(page, id);
      await expect(placed(page, id)).toBeVisible();
      await expect.poll(async () => (await bench(page)).includes(id)).toBe(false);
    }
    for (const id of WORN) {
      await keySelect(page, chip(page, id));
      await page.keyboard.press('Enter');
      await expect(chip(page, id)).toHaveAttribute('data-done', 'true');
    }
    await expect(pk(page, 'count')).toHaveText('All essentials ready');
    await expect(pk(page, 'strap')).toBeVisible();
    await pk(page, 'strap').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.pk-strap')).toHaveClass(/is-done/);
    await expect(page.locator('.pk-pop')).toHaveText('STRAP!');
    await expect(notice(page)).toContainText('Rack is secure');
    await pollRun(page, (s) => s.rackSecured && s.completed.includes('pack')).toBe(true);
    await page.screenshot({ path: `${SHOTS}/pack-complete-${test.info().project.name}.png` });
  });

  test('arrow keys move the footprint, hop between grids, Enter places, Delete unpacks', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await keySelect(page, chip(page, 'water'));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'left', 2, 1)).toHaveClass(/is-ok/);
    await expect(cell(page, 'left', 2, 2)).toHaveClass(/is-ok/);
    await page.keyboard.press('Enter');
    await expect(placed(page, 'water')).toHaveAttribute('style', /left: 50%.*top: 33\.3/);
    // Another item hops from the left bag to the right bag with ArrowRight.
    await keySelect(page, chip(page, 'patch'));
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.locator('.pk-grid[data-grid="right"] .pk-placed[data-item="patch"]')).toBeVisible();
    // Delete unpacks the selected packed item.
    await keySelect(page, placed(page, 'water'));
    await page.keyboard.press('Delete');
    await expect(placed(page, 'water')).toHaveCount(0);
    await expect(notice(page)).toContainText('back on the bench');
  });

  test('tap an item, then a highlighted square, packs all essentials; rotate turns it', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await chip(page, 'water').click();
    // Valid squares are highlighted before the tap.
    await expect(cell(page, 'left', 0, 0)).toHaveClass(/is-open/);
    await expect(cell(page, 'rack', 0, 0)).not.toHaveClass(/is-open/);
    await expect(cell(page, 'left', 3, 0)).toHaveClass(/is-open/);
    await expect(cell(page, 'left', 0, 2)).not.toHaveClass(/is-open/);
    // R turns it: the footprint changes shape (1x2 to 2x1), the highlighted squares follow.
    await page.keyboard.press('r');
    await expect(cell(page, 'left', 0, 2)).toHaveClass(/is-open/);
    await expect(cell(page, 'left', 3, 0)).not.toHaveClass(/is-open/);
    await cell(page, 'left', 0, 0).click();
    await expect(placed(page, 'water')).toHaveAttribute('style', /width: 50%.*height: 33\.3/);
    // The Rotate button turns a packed item in place when there is room.
    await placed(page, 'water').click();
    await pk(page, 'rotate').click();
    await expect(placed(page, 'water')).toHaveAttribute('style', /width: 25%.*height: 66\.6/);
    // The rest by tap: row by row.
    const spots: [string, string, number, number][] = [
      ['first_aid', 'left', 1, 0],
      ['tool_roll', 'left', 1, 1],
      ['map_journal', 'left', 3, 1],
      ['food', 'right', 0, 0],
      ['rain_layer', 'right', 2, 0],
    ];
    for (const [id, z, x, y] of spots) {
      await tapPlace(page, id, z, x, y);
      await expect(placed(page, id)).toBeVisible();
    }
    await tapPlace(page, 'bedroll', 'rack', 0, 0);
    await expect(placed(page, 'bedroll')).toBeVisible();
    await expect(page.locator('[data-pack="essentials"] .pk-chip[data-done="true"]')).toHaveCount(7);
    // Worn slots by tap.
    await page.locator('.pk-slot[data-slot="helmet"]').click();
    await page.locator('.pk-slot[data-slot="gloves"]').click();
    await expect(pk(page, 'count')).toHaveText('All essentials ready');
    await page.locator('.pk-slot[data-slot="gloves"]').click();
    await expect(chip(page, 'gloves')).toHaveAttribute('data-done', 'false');
    await expect(notice(page)).toContainText('off');
  });

  test('overlap and out of bounds drops are rejected with neutral copy and the item stays put', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await tapPlace(page, 'first_aid', 'left', 0, 0);
    // Overlap: drag food onto first aid.
    let up = await dragTo(page, chip(page, 'food'), 'left', 0, 0);
    await expect(cell(page, 'left', 0, 0)).toHaveClass(/is-bad/);
    await up();
    await expect(notice(page)).toHaveText(/Something is already there/);
    await expect(placed(page, 'food')).toHaveCount(0);
    await expect(chip(page, 'food')).toHaveAttribute('data-done', 'false');
    // Out of bounds: the 2x2 rain layer dropped on the last cell of the bag.
    up = await dragTo(page, chip(page, 'rain_layer'), 'left', 3, 2);
    await expect(cell(page, 'left', 3, 2)).toHaveClass(/is-bad/);
    await up();
    await expect(notice(page)).toHaveText(/That does not fit there/);
    await expect(placed(page, 'rain_layer')).toHaveCount(0);
    await expect(notice(page)).toHaveText(NEUTRAL);
    // The rack takes only the bedroll: a bag item dropped there is refused.
    up = await dragTo(page, chip(page, 'water'), 'rack', 0, 0);
    await up();
    await expect(notice(page)).toHaveText(/That does not go there/);
    await expect(placed(page, 'water')).toHaveCount(0);
    // A good drop works, and moving a packed item to another square works too.
    up = await dragTo(page, chip(page, 'food'), 'left', 2, 2);
    await expect(cell(page, 'left', 2, 2)).toHaveClass(/is-ok/);
    await up();
    await expect(placed(page, 'food')).toBeVisible();
    up = await dragTo(page, placed(page, 'food'), 'right', 0, 0);
    await up();
    await expect(page.locator('.pk-grid[data-grid="right"] .pk-placed[data-item="food"]')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/pack-drag-${test.info().project.name}.png` });
  });

  test('undo reverts a pack, a move, a worn item and an auto-fit', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await expect(pk(page, 'undo')).toHaveAttribute('aria-disabled', 'true');
    await tapPlace(page, 'tool_roll', 'left', 0, 0);
    await expect(placed(page, 'tool_roll')).toBeVisible();
    await pk(page, 'undo').click();
    await expect(placed(page, 'tool_roll')).toHaveCount(0);
    await expect(notice(page)).toContainText('Undone');
    // Move then undo: back at the first spot.
    await tapPlace(page, 'tool_roll', 'left', 0, 0);
    await placed(page, 'tool_roll').click();
    await cell(page, 'left', 2, 2).click();
    await expect(placed(page, 'tool_roll')).toHaveAttribute('style', /left: 50%/);
    await pk(page, 'undo').click();
    await expect(placed(page, 'tool_roll')).toHaveAttribute('style', /left: 0%/);
    // Worn.
    await page.locator('.pk-slot[data-slot="helmet"]').click();
    await expect(chip(page, 'helmet')).toHaveAttribute('data-done', 'true');
    await pk(page, 'undo').click();
    await expect(chip(page, 'helmet')).toHaveAttribute('data-done', 'false');
    // Auto-fit then undo restores the earlier layout.
    await pk(page, 'auto').click();
    await expect(pk(page, 'count')).toHaveText('All essentials ready');
    await pk(page, 'undo').click();
    await expect(pk(page, 'count')).toHaveText(/essentials to go/);
    await expect(placed(page, 'tool_roll')).toHaveAttribute('style', /left: 0%/);
    await expect(placed(page, 'bedroll')).toHaveCount(0);
  });

  test('unpack returns the item to the bench; the bench loses it only after a placement', async ({ page }) => {
    await boot(page);
    await openPack(page);
    expect(await bench(page)).toContain('book');
    // A rejected placement leaves the item on the bench.
    await tapPlace(page, 'bedroll', 'rack', 0, 0);
    await tapPlace(page, 'book', 'left', 0, 0);
    await expect.poll(async () => (await bench(page)).includes('book')).toBe(false);
    await expect.poll(async () => (await bench(page)).includes('bedroll')).toBe(false);
    await placed(page, 'book').click();
    await pk(page, 'unpack').click();
    await expect.poll(async () => (await bench(page)).includes('book')).toBe(true);
    await expect(placed(page, 'book')).toHaveCount(0);
    // Worn gear leaves the bench and comes back too.
    await page.locator('.pk-slot[data-slot="helmet"]').click();
    await expect.poll(async () => (await bench(page)).includes('helmet')).toBe(false);
    await page.locator('.pk-slot[data-slot="helmet"]').click();
    await expect.poll(async () => (await bench(page)).includes('helmet')).toBe(true);
    // Nothing is ever lost: 18 items either on the bench or placed.
    await expect
      .poll(async () => {
        const s = await run(page);
        return (await bench(page)).length + Object.keys(s.packed).length + s.worn.length;
      })
      .toBe(18);
  });

  test('auto-fit keeps optional choices when it can and lists the returned extras', async ({ page }) => {
    const extra: GameEvent[] = [
      { type: 'PACK', item: 'camp_pot', zone: 'left', x: 0, y: 0, rotation: 0 },
      { type: 'PACK', item: 'book', zone: 'left', x: 2, y: 0, rotation: 0 },
      { type: 'PACK', item: 'coffee', zone: 'right', x: 3, y: 2, rotation: 0 },
    ];
    // What the state layer will return, computed with the real reducer.
    let s = equipDone();
    for (const e of extra) s = apply(s, e);
    const r = reduce(s, { type: 'AUTO_PACK' }, gameConfig);
    if (!r.ok) throw new Error('auto pack failed');
    const returned = r.returned ?? [];
    expect(returned.length).toBeGreaterThan(0);
    await boot(page, { extra });
    await openPack(page);
    await expect(placed(page, 'camp_pot')).toBeVisible();
    await pk(page, 'auto').click();
    await expect(pk(page, 'count')).toHaveText('All essentials ready');
    await expect(notice(page)).toContainText('Essentials placed.');
    await expect(notice(page)).toContainText('Back on the bench to make room');
    const names: Record<string, string> = { camp_pot: 'Camp pot', book: 'Book', coffee: 'Coffee' };
    for (const id of returned) {
      await expect(notice(page)).toContainText(names[id]!);
      await expect(placed(page, id)).toHaveCount(0);
      expect(await bench(page)).toContain(id);
    }
    // Optional items that still fit stay where they were.
    for (const id of Object.keys(names).filter((x) => !returned.includes(x))) await expect(placed(page, id)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/pack-autofit-${test.info().project.name}.png` });
  });

  test('secure the rack: only after the bedroll, by a pull or a tap', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await expect(page.locator('.pk-strap')).not.toHaveClass(/is-ready/);
    // The button is aria-disabled, not disabled: a press explains instead of doing nothing.
    await pk(page, 'secure').click({ force: true });
    await expect(notice(page)).toContainText('Put the bedroll on the rack first');
    await tapPlace(page, 'bedroll', 'rack', 0, 0);
    await expect(page.locator('.pk-strap')).toHaveClass(/is-ready/);
    // A short pull springs back and commits nothing.
    const h = (await pk(page, 'strap').boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2 + 14, { steps: 3 });
    await page.mouse.up();
    await expect(page.locator('.pk-strap')).not.toHaveClass(/is-done/);
    expect((await run(page)).rackSecured).toBe(false);
    // A full pull tightens it.
    const h2 = (await pk(page, 'strap').boundingBox())!;
    await page.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
    await page.mouse.down();
    await page.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2 + 80, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.pk-strap')).toHaveClass(/is-done/);
    await expect(page.locator('.pk-pop')).toHaveText('STRAP!');
    await pollRun(page, (s) => s.rackSecured).toBe(true);
    // Taking the bedroll off the rack undoes the strap (state rule), the pull is offered again.
    await placed(page, 'bedroll').click();
    await pk(page, 'unpack').click();
    await expect(page.locator('.pk-strap')).not.toHaveClass(/is-done/);
    await pollRun(page, (s) => s.rackSecured).toBe(false);
  });

  test('un-completion: removing an essential reopens the pack objective (Q16, Q17)', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await pk(page, 'auto').click();
    await pk(page, 'secure').click();
    await pollRun(page, (s) => s.completed.includes('pack')).toBe(true);
    await expect(notice(page)).toContainText('Everything is packed');
    // Take off the helmet: not complete any more (and the state layer loosens the strap).
    await page.locator('.pk-slot[data-slot="helmet"]').click();
    await pollRun(page, (s) => s.completed.includes('pack')).toBe(false);
    await pollRun(page, (s) => s.rackSecured).toBe(false);
    // Put it back on and pull the strap again: complete again.
    await page.locator('.pk-slot[data-slot="helmet"]').click();
    await expect(pk(page, 'secure')).toHaveAttribute('aria-disabled', 'false');
    await pollRun(page, (s) => s.completed.includes('pack')).toBe(false);
    await pk(page, 'secure').click();
    await pollRun(page, (s) => s.completed.includes('pack')).toBe(true);
    // Unpack the food: not complete, and the unpacked item is back on the bench.
    await placed(page, 'food').click();
    await pk(page, 'unpack').click();
    await pollRun(page, (s) => s.completed.includes('pack')).toBe(false);
    await expect.poll(async () => (await bench(page)).includes('food')).toBe(true);
    // Pack it again and secure: complete. No all-item gate: the optional items were never needed.
    await keyPlace(page, 'food');
    await expect(pk(page, 'secure')).toHaveAttribute('aria-disabled', 'false');
    await pk(page, 'secure').click();
    await pollRun(page, (s) => s.completed.includes('pack')).toBe(true);
    expect(Object.keys((await run(page)).packed)).not.toContain('coffee');
  });

  test('a reload keeps the layout and the bench shows only what is not packed', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await tapPlace(page, 'water', 'left', 0, 0);
    await page.locator('.pk-slot[data-slot="gloves"]').click();
    await pollRun(page, (s) => Object.keys(s.packed).includes('water') && s.worn.includes('gloves')).toBe(true);
    await page.reload();
    await openPage(page);
    await enter(page);
    await page.locator('[data-start="resume"]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    await expect.poll(async () => (await bench(page)).length).toBe(16);
    expect(await bench(page)).not.toContain('water');
    expect(await bench(page)).not.toContain('gloves');
    await openPack(page);
    await expect(placed(page, 'water')).toBeVisible();
    await expect(chip(page, 'gloves')).toHaveAttribute('data-done', 'true');
  });

  test('balance meter is advice only', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await expect(pk(page, 'balance')).toContainText('Nicely even');
    await tapPlace(page, 'rain_layer', 'left', 0, 0);
    await expect(pk(page, 'balance')).toContainText('more on the left');
    await expect(pk(page, 'balance')).toContainText('Advice only');
    // Lopsided packing never blocks anything: finish with everything on the left side as far as it fits.
    await pk(page, 'auto').click();
    await expect(pk(page, 'count')).toHaveText('All essentials ready');
  });

  test('assisted mode needs no gesture: the same taps work', async ({ page }) => {
    await boot(page, { assisted: true });
    await openPack(page);
    await tapPlace(page, 'first_aid', 'left', 0, 0);
    await expect(placed(page, 'first_aid')).toBeVisible();
  });

  test('screenshots of the packing overlay', async ({ page }) => {
    await boot(page);
    await travel(page, 'station', 'packing');
    await page.screenshot({ path: `${SHOTS}/pack-bench-${test.info().project.name}.png` });
    await hud(page, 'prompt').click();
    await chip(page, 'rain_layer').click();
    await cell(page, 'left', 1, 1).hover();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/pack-overlay-${test.info().project.name}.png` });
    await pk(page, 'auto').click();
    await pk(page, 'secure').click();
    await pk(page, 'view').click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${SHOTS}/pack-bags-${test.info().project.name}.png` });
  });
});

test.describe('flask and route', () => {
  test('flask: fill it, pack it empty, or skip it: never required, never drunk', async ({ page }) => {
    await boot(page);
    await travel(page, 'station', 'memory');
    // Aim the centre at a bottle: the prompt names the flask station.
    await expect(hud(page, 'prompt')).toContainText('Look at');
    await hud(page, 'prompt').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await expect(page.locator('.cth-focus')).toContainText('For after the ride.');
    for (const name of ["Jack Daniel's", 'Elijah Craig', 'Nikka whisky', 'Woodford Reserve', 'Four Roses', 'Vinjak Rubin', 'Domaća Šljivovica', 'Medveđa Krv', 'Domaća Brlja', 'Water', 'Keep it empty'])
      await expect(page.locator('.pk-opt', { hasText: name })).toBeVisible();
    const text = await page.locator('.cth-focus').innerText();
    expect(text).not.toMatch(/drink|sip|cheers/i);
    await page.locator('.pk-opt', { hasText: 'Elijah Craig' }).click();
    await expect(page.locator('.pk-opt', { hasText: 'Elijah Craig' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.cth-focus')).toContainText('In the flask: Elijah Craig');
    await page.locator('.pk-opt', { hasText: 'Water' }).click();
    await expect(page.locator('.cth-focus')).toContainText('In the flask: Water');
    await page.locator('.pk-opt', { hasText: 'Keep it empty' }).click();
    await expect(page.locator('.cth-focus')).toContainText('The flask is empty.');
    await page.locator('.pk-opt', { hasText: 'Medveđa Krv' }).click();
    await page.waitForTimeout(2600);
    await page.screenshot({ path: `${SHOTS}/pack-flask-${test.info().project.name}.png` });
    await page.locator('[data-flask="pack"]').click();
    await pollRun(page, (s) => Object.keys(s.packed).includes('flask')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(game(page)).not.toHaveAttribute('data-mode', 'focus');
    // The flask counts as a packed optional item and the bench lost it.
    expect(await bench(page)).not.toContain('flask');
  });

  test('flask skipped: the pack objective completes without it', async ({ page }) => {
    await boot(page);
    await openPack(page);
    await pk(page, 'auto').click();
    await pk(page, 'secure').click();
    await pollRun(page, (s) => s.completed.includes('pack')).toBe(true);
    expect(Object.keys((await run(page)).packed)).not.toContain('flask');
    expect(await bench(page)).toContain('flask');
  });

  test('route choice: default Open road, three moods, persists after a reload', async ({ page }) => {
    await boot(page);
    expect((await run(page)).route).toBe('open-road');
    await travel(page, 'station', 'map');
    await expect(hud(page, 'prompt')).toContainText('Route map');
    await hud(page, 'prompt').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    const focus = page.locator('.cth-focus');
    await expect(focus.getByRole('button', { name: 'Open road' })).toHaveAttribute('aria-pressed', 'true');
    await expect(focus).toContainText('Long and straight');
    await focus.getByRole('button', { name: 'Mountains' }).click();
    await expect(focus).toContainText('Cold air and a long climb.');
    await expect(focus.getByRole('button', { name: 'Mountains' })).toHaveAttribute('aria-pressed', 'true');
    await focus.getByRole('button', { name: 'Forest' }).click();
    await expect(focus).toContainText('Green light through the trees.');
    await page.screenshot({ path: `${SHOTS}/pack-route-${test.info().project.name}.png` });
    await focus.getByRole('button', { name: 'Mountains' }).click();
    await pollRun(page, (s) => s.route).toBe('mountains');
    await page.reload();
    await openPage(page);
    await enter(page);
    await page.locator('[data-start="resume"]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    await travel(page, 'station', 'map');
    await hud(page, 'prompt').click();
    await expect(page.locator('.cth-focus').getByRole('button', { name: 'Mountains' })).toHaveAttribute('aria-pressed', 'true');
  });
});
