import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const game = (page: Page) => page.locator('.cth');
export const hud = (page: Page, name: string) =>
  page.locator(`[data-hud="${name}"]`);
export const panel = (page: Page, name: string) =>
  page.locator(`[data-panel="${name}"]`);

/** Open /garage/, get past the wall with Escape, leave the CTA ready. */
export async function openPage(page: Page) {
  await page.goto('/garage/');
  const wall = page.locator('#brick-wall');
  if (await wall.count()) {
    await page.keyboard.press('Escape');
    await expect(wall).toHaveCount(0);
  }
  await expect(page.locator('[data-garage-enter]')).toBeVisible();
}

/** Click the CTA and wait for the start screen. */
export async function enter(page: Page) {
  await page.locator('[data-garage-enter]').click();
  await expect(game(page)).toHaveAttribute('data-state', 'ready');
  await expect(panel(page, 'start')).toBeVisible();
}

/** Start a new run (confirming the overwrite when a saved run exists). */
export async function startNew(page: Page) {
  await page.locator('[data-start="new"]').click();
  const yes = page.locator('[data-confirm="yes"]');
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await expect(game(page)).toHaveAttribute('data-state', 'playing');
  await expect(panel(page, 'start')).toHaveCount(0);
}

export async function openAndStart(page: Page) {
  await openPage(page);
  await enter(page);
  await startNew(page);
}

/** Travel with the station list. `kind` picks a station or a point of interest. */
export async function travel(page: Page, kind: 'station' | 'poi', id: string) {
  await hud(page, 'stations').click();
  await expect(panel(page, 'stations')).toBeVisible();
  await page.locator(`[data-${kind}="${id}"]`).click();
  await expect(panel(page, 'stations')).toHaveCount(0);
  // With a mouse the aim is the pointer, and the stand point faces the object at the centre of the view:
  // park the pointer there, so the result does not depend on where the list button happened to be.
  const vp = page.viewportSize();
  if (vp) await page.mouse.move(vp.width / 2, vp.height / 2);
}

export async function exitFromPause(page: Page) {
  await hud(page, 'pause').click();
  await page.locator('[data-pause="exit"]').click();
  await expect(page.locator('.garage-layer')).toHaveCount(0);
}

/** Page state that must be back to normal after the game is gone. */
export async function expectPageRestored(page: Page) {
  await expect(page.locator('.garage-layer')).toHaveCount(0);
  await expect(page.locator('.cth')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.querySelectorAll('[inert]').length),
  ).toBe(0);
  expect(
    await page.evaluate(() =>
      document.documentElement.classList.contains('garage-lock'),
    ),
  ).toBe(false);
  expect(
    await page.evaluate(
      () => getComputedStyle(document.documentElement).overflow,
    ),
  ).not.toBe('hidden');
  await expect(page.locator('[data-garage-enter]')).toBeFocused();
}

/**
 * Page instrumentation for the lifecycle test. Installed before any page
 * script runs. Lives in the test, not in the product.
 */
export function installProbes() {
  const w = window as unknown as { __probe: Record<string, unknown> };
  let listeners = 0;
  let rafCalls = 0;
  const audio: AudioContext[] = [];
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  const seen = new WeakMap<object, Map<string, Set<unknown>>>();
  const key = (type: string, opts: unknown) =>
    `${type}|${typeof opts === 'boolean' ? opts : !!(opts as AddEventListenerOptions | undefined)?.capture}`;
  const drop = (target: object, k: string, fn: unknown) => {
    const set = seen.get(target)?.get(k);
    if (set?.delete(fn)) listeners--;
  };
  EventTarget.prototype.addEventListener = function (
    type: string,
    fn: unknown,
    opts?: unknown,
  ) {
    const o =
      typeof opts === 'object' && opts
        ? (opts as AddEventListenerOptions)
        : undefined;
    if (fn && !o?.once && !(o?.signal && o.signal.aborted)) {
      const k = key(type, opts);
      let map = seen.get(this);
      if (!map) seen.set(this, (map = new Map()));
      let set = map.get(k);
      if (!set) map.set(k, (set = new Set()));
      if (!set.has(fn)) {
        set.add(fn);
        listeners++;
        if (o?.signal)
          add.call(o.signal, 'abort', () => drop(this, k, fn), { once: true });
      }
    }
    return add.call(
      this,
      type,
      fn as EventListener,
      opts as AddEventListenerOptions,
    );
  };
  EventTarget.prototype.removeEventListener = function (
    type: string,
    fn: unknown,
    opts?: unknown,
  ) {
    drop(this, key(type, opts), fn);
    return remove.call(
      this,
      type,
      fn as EventListener,
      opts as EventListenerOptions,
    );
  };
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  // rAF callbacks requested and not yet run or cancelled: one per live loop. Unlike a
  // frame rate it does not depend on how fast the machine draws.
  const pending = new Set<number>();
  window.requestAnimationFrame = (cb) => {
    rafCalls++;
    const id: number = raf((t) => {
      pending.delete(id);
      cb(t);
    });
    pending.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    pending.delete(id);
    caf(id);
  };
  const AC = window.AudioContext;
  if (AC) {
    window.AudioContext = class extends AC {
      constructor(o?: AudioContextOptions) {
        super(o);
        audio.push(this);
      }
    };
  }
  w.__probe = {
    listeners: () => listeners,
    rafCalls: () => rafCalls,
    rafPending: () => pending.size,
    audioOpen: () => audio.filter((a) => a.state !== 'closed').length,
    audioTotal: () => audio.length,
  };
}

export interface ProbeSample {
  listeners: number;
  rafPerHalfSecond: number;
  /** rAF callbacks waiting right now (live loops). */
  rafPending: number;
  audioOpen: number;
  audioTotal: number;
  canvases: number;
  gameNodes: number;
  styles: number;
}

export async function sample(page: Page): Promise<ProbeSample> {
  return page.evaluate(async () => {
    const p = (window as unknown as { __probe: Record<string, () => number> })
      .__probe;
    const before = p.rafCalls();
    await new Promise((r) => setTimeout(r, 500));
    return {
      listeners: p.listeners(),
      rafPerHalfSecond: p.rafCalls() - before,
      rafPending: p.rafPending(),
      audioOpen: p.audioOpen(),
      audioTotal: p.audioTotal(),
      canvases: document.querySelectorAll('canvas').length,
      gameNodes: document.querySelectorAll('.cth, .cth *, .garage-layer')
        .length,
      styles: document.querySelectorAll('style').length,
    };
  });
}

/**
 * Game frames simulated and drawn since the game started (read only hook on
 * the game root, `.cth.__cthFrames`). Counts the game loop, not page rAF, so it
 * is the same on a GPU and on a software renderer. null when no game is mounted.
 */
export async function gameFrames(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const el = document.querySelector('.cth') as
      (HTMLElement & { __cthFrames?: () => number }) | null;
    return el?.__cthFrames ? el.__cthFrames() : null;
  });
}

/**
 * Wait until the focus camera has arrived (read only hook `.cth.__cthCamera`).
 * Task gestures attach on arrival and no input is accepted while the camera
 * moves, so a test that starts a pointer gesture right after opening a task
 * waits here first.
 */
export async function cameraArrived(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const el = document.querySelector('.cth') as
            (HTMLElement & { __cthCamera?: () => { moving: boolean } }) | null;
          return el?.__cthCamera ? !el.__cthCamera().moving : false;
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
  // One more beat: the arrival callback runs inside the frame that finishes the move.
  await page.waitForTimeout(100);
}

/** Read the service log from the focus panel: the one action commits INSPECT and opens the page, which is closed again here. */
export async function readLog(page: Page) {
  await page.locator('[data-step="read"]').click();
  await page.locator('[data-log-close]').click();
  await expect(page.locator('[data-panel="servicelog"]')).toHaveCount(0);
}
