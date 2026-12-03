import { test, expect } from '@playwright/test';
import type { Request } from '@playwright/test';
import {
  enter,
  exitFromPause,
  expectPageRestored,
  game,
  gameFrames,
  hud,
  installProbes,
  openAndStart,
  openPage,
  panel,
  sample,
  startNew,
  travel,
  readLog,
} from './helpers.ts';

const isTouch = (name: string) => name === 'touch-landscape';
const PROMPT = /Inspect service log/;

test.describe('host integration', () => {
  test('Q01: no game or engine bytes before the CTA click', async ({
    page,
  }) => {
    const before = new Set<string>();
    const after = new Set<string>();
    let clicked = false;
    // Judge by content, not by file name: the bundler names the engine chunk
    // after whatever module it contains (for example RoundedBoxGeometry.*.js).
    const bodies: Promise<{ url: string; text: string }>[] = [];
    let jsBytesBefore = 0;
    page.on('request', (r: Request) => {
      if (r.resourceType() !== 'script' && !r.url().endsWith('.js')) return;
      (clicked ? after : before).add(new URL(r.url()).pathname);
    });
    page.on('response', (res) => {
      if (clicked || !res.url().endsWith('.js')) return;
      bodies.push(
        res.text().then((text) => {
          jsBytesBefore += text.length;
          return { url: res.url(), text };
        }),
      );
    });
    await openPage(page);
    await page.waitForLoadState('networkidle');
    const loaded = await Promise.all(bodies);
    expect(loaded.length).toBeGreaterThan(0);
    expect(
      loaded
        .filter((b) => /WebGLRenderer|WebGLProgram/.test(b.text))
        .map((b) => b.url),
      'no engine code before the click',
    ).toEqual([]);
    expect(
      loaded
        .filter((b) => /startGame|cth-canvas/.test(b.text))
        .map((b) => b.url),
      'no game code before the click',
    ).toEqual([]);
    // The engine alone is far bigger than everything the page needs on its own.
    expect(jsBytesBefore).toBeLessThan(250_000);
    expect(await page.locator('canvas.cth-canvas').count()).toBe(0);
    clicked = true;
    await enter(page);
    const gameChunks = [...after].filter((u) => /\/_astro\/game\./.test(u));
    expect(gameChunks.length).toBeGreaterThan(0);
    // Nothing the click pulled in had been requested earlier.
    expect([...after].filter((u) => before.has(u))).toEqual([]);
  });

  test('CTA mounts a full viewport layer, page behind is inert and scroll locked', async ({
    page,
  }) => {
    await openPage(page);
    await enter(page);
    const box = await page.locator('.garage-layer').boundingBox();
    const vp = page.viewportSize()!;
    expect(box).toEqual({ x: 0, y: 0, width: vp.width, height: vp.height });
    const state = await page.evaluate(() => ({
      inertSiblings: Array.from(document.body.children)
        .filter(
          (el) =>
            !el.classList.contains('garage-layer') && !el.hasAttribute('inert'),
        )
        .map((el) => el.tagName),
      locked: getComputedStyle(document.documentElement).overflow,
      h1: document.querySelectorAll('h1').length,
    }));
    expect(state.inertSiblings).toEqual([]);
    expect(state.locked).toBe('hidden');
    expect(state.h1).toBe(1);
    // The start card no longer carries the "Prototype art" note (decision G04a).
    await expect(page.getByText('Prototype art', { exact: false })).toHaveCount(0);
  });

  test('punching through the wall opens the game; leaving lands back on the garage page', async ({
    page,
  }) => {
    await page.goto('/garage/');
    const stage = page.locator('#brick-wall .bw-stage');
    await expect(stage).toBeVisible();
    // Three hits, keyboard route (Enter on the focused wall), one swing at a time.
    await stage.focus();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(450);
    }
    await expect(page.locator('#brick-wall')).toHaveCount(0, { timeout: 10_000 });
    await expect(game(page)).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
    await expect(panel(page, 'start')).toBeVisible();
    await page.locator('[data-start="exit"]').click();
    await expectPageRestored(page);
  });

  test('skipping the wall shows the garage page and loads no game', async ({
    page,
  }) => {
    await openPage(page);
    await page.waitForTimeout(500);
    await expect(page.locator('.garage-layer')).toHaveCount(0);
  });

  test('exit from the start screen and from pause restores the page', async ({
    page,
  }) => {
    await openPage(page);
    await enter(page);
    await page.locator('[data-start="exit"]').click();
    await expectPageRestored(page);
    await enter(page);
    await startNew(page);
    await exitFromPause(page);
    await expectPageRestored(page);
  });

  test('Q03: no WebGL shows a plain fallback that says it is not the game', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (/webgl/i.test(type)) return null;
        return (real as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof real;
    });
    const scripts: string[] = [];
    page.on('request', (r) => scripts.push(r.url()));
    await openPage(page);
    await page.locator('[data-garage-enter]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'unsupported');
    await expect(game(page)).toContainText('This screen is not the game');
    expect(scripts.filter((u) => /\/_astro\/game\./.test(u))).toEqual([]);
    await game(page).getByRole('button', { name: 'Exit to portfolio' }).click();
    await expectPageRestored(page);
  });

  test('Q03: a failed engine download offers Retry and Exit, Retry recovers', async ({
    page,
  }) => {
    await openPage(page);
    await page.route(/\/_astro\/game\..*\.js/, (route) => route.abort());
    await page.locator('[data-garage-enter]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'error');
    await expect(
      game(page).getByRole('button', { name: 'Retry' }),
    ).toBeFocused();
    await expect(
      game(page).getByRole('button', { name: 'Exit to portfolio' }),
    ).toBeVisible();
    await page.unroute(/\/_astro\/game\..*\.js/);
    await game(page).getByRole('button', { name: 'Retry' }).click();
    await expect(game(page)).toHaveAttribute('data-state', 'ready');
    await page.locator('[data-start="exit"]').click();
    await expectPageRestored(page);
  });

  test('Q03: WebGL 1 only counts as unsupported and downloads no engine', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (type === 'webgl2') return null;
        return (real as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof real;
    });
    const scripts: string[] = [];
    page.on('request', (r) => scripts.push(r.url()));
    await openPage(page);
    await page.locator('[data-garage-enter]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'unsupported');
    expect(scripts.filter((u) => /\/_astro\/game\./.test(u))).toEqual([]);
    await expect(game(page).getByRole('button', { name: 'Retry' })).toHaveCount(
      0,
    );
  });

  test('Q03: a renderer the browser refuses shows the unsupported screen, not a connection error', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        // The cheap probe passes on a scratch canvas; the game canvas is refused.
        if (/webgl/i.test(type) && this.classList.contains('cth-canvas'))
          return null;
        return (real as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof real;
    });
    await openPage(page);
    await page.locator('[data-garage-enter]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'unsupported');
    await expect(game(page)).toContainText('This screen is not the game');
    await expect(game(page).getByRole('button', { name: 'Retry' })).toHaveCount(
      0,
    );
    expect(await page.locator('canvas.cth-canvas').count()).toBe(0);
    await game(page).getByRole('button', { name: 'Exit to portfolio' }).click();
    await expectPageRestored(page);
  });

  test('a start that throws releases listeners, the GL context and page keys; Retry recovers', async ({
    page,
  }) => {
    await page.addInitScript(installProbes);
    await page.addInitScript(() => {
      const real = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (
        this: HTMLElement,
        ...a: Parameters<typeof real>
      ) {
        const w = window as unknown as { __failStart?: boolean };
        // The first modal gets focus late in startGame, long after the runtime exists.
        if (
          w.__failStart &&
          this.closest('.cth-modals') &&
          document.querySelector('.cth')?.getAttribute('data-state') ===
            'loading'
        )
          throw new Error('boom');
        return real.apply(this, a);
      };
    });
    await openPage(page);
    await page.waitForLoadState('networkidle');
    const base = await sample(page);
    await page.evaluate(() => {
      (window as unknown as { __failStart: boolean }).__failStart = true;
    });
    let failures = 0;
    page.on('console', (m) => {
      if (m.text().includes('failed to start')) failures++;
    });
    await page.locator('[data-garage-enter]').click();
    await expect.poll(() => failures).toBe(1);
    await expect(game(page)).toHaveAttribute('data-state', 'error');
    const failed = await sample(page);
    expect(failed.canvases).toBe(0);
    // The game's window listener is gone: nothing owns the arrow keys any more.
    const free = await page.evaluate(() =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          code: 'ArrowDown',
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(free).toBe(true);
    // Retry stacks nothing: fail again, then succeed, then leave.
    await game(page).getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => failures).toBe(2);
    await expect(game(page)).toHaveAttribute('data-state', 'error');
    await page.evaluate(() => {
      (window as unknown as { __failStart: boolean }).__failStart = false;
    });
    await game(page).getByRole('button', { name: 'Retry' }).click();
    await expect(game(page)).toHaveAttribute('data-state', 'ready');
    await page.locator('[data-start="exit"]').click();
    await expectPageRestored(page);
    const after = await sample(page);
    expect(after.listeners).toBe(base.listeners);
    expect(after.canvases).toBe(0);
  });

  test('host loader: Exit and Escape work while loading, a late result is ignored', async ({
    page,
  }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route(/\/_astro\/index\.[\w-]+\.js/, async (route) => {
      await gate;
      await route.continue();
    });
    await openPage(page);
    const exit = page.locator('[data-garage-host="exit"]');
    await page.locator('[data-garage-enter]').click();
    await expect(page.getByText('Loading the garage...')).toBeVisible();
    await expect(exit).toBeFocused();
    await exit.click();
    await expectPageRestored(page);
    await page.locator('[data-garage-enter]').click();
    await expect(exit).toBeVisible();
    await page.keyboard.press('Escape');
    await expectPageRestored(page);
    release();
    await page.waitForTimeout(1000);
    await expectPageRestored(page);
    expect(await page.locator('canvas').count()).toBe(0);
  });
});

test.describe('play', () => {
  test('start shows the first caption, the objective and the prototype note', async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' || m.text().includes('[garage]'))
        problems.push(`${m.type()}: ${m.text()}`);
    });
    await openPage(page);
    await enter(page);
    await expect(page.locator('[data-start="resume"]')).toHaveCount(0);
    await startNew(page);
    await expect(hud(page, 'caption')).toHaveText(
      'Every journey starts somewhere.',
    );
    await expect(hud(page, 'objective')).toHaveText(
      'Find out what the bike needs.',
    );
    await expect(hud(page, 'notebook')).toHaveText('Notebook 0/17');
    await expect(page.locator('canvas.cth-canvas')).toHaveCount(1);
    await page.waitForTimeout(500);
    // No runtime errors and no "missing required nodes" warning from the anchor validator.
    expect(problems).toEqual([]);
  });

  test('Q04: walking away loses the prompt, walking back is stopped by the bench', async ({
    page,
  }, info) => {
    test.skip(
      isTouch(info.project.name),
      'keyboard walking is the desktop path',
    );
    await openAndStart(page);
    await travel(page, 'station', 'bench');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    await page.keyboard.down('KeyS');
    await expect(hud(page, 'prompt')).toBeHidden({ timeout: 20_000 });
    await page.keyboard.up('KeyS');
    // Walk forward for much longer than the gap: the bench collider must hold the player.
    await page.keyboard.down('ArrowUp');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT, { timeout: 20_000 });
    await page.waitForTimeout(2500);
    await page.keyboard.up('ArrowUp');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
  });

  test('Q06: blur pauses and releases a held key, so the player does not keep walking', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await openAndStart(page);
    await travel(page, 'station', 'bench');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    await page.keyboard.down('KeyS');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    // Inactive window: paused, and coming back does not resume by itself.
    await expect(panel(page, 'pause')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(panel(page, 'pause')).toBeVisible();
    await page.locator('[data-pause="resume"]').click();
    await page.waitForTimeout(3000);
    // The key is still physically down, but the game dropped it at blur.
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    await page.keyboard.up('KeyS');
  });

  test('Q06: Meta keydown drops held keys (macOS sends no keyup under Cmd)', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await openAndStart(page);
    await travel(page, 'station', 'bench');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    await page.keyboard.down('KeyS');
    await page.keyboard.down('Meta');
    await page.keyboard.up('Meta');
    await page.waitForTimeout(3000);
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    await page.keyboard.up('KeyS');
  });

  test('page level keys belong to the page once the player clicked outside the game', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await openAndStart(page);
    const press = () =>
      page.evaluate(() => {
        const init = { key: 'ArrowDown', code: 'ArrowDown', bubbles: true };
        // false means something called preventDefault, which is what the game does to own the key.
        const free = document.body.dispatchEvent(
          new KeyboardEvent('keydown', { ...init, cancelable: true }),
        );
        document.body.dispatchEvent(new KeyboardEvent('keyup', init));
        return free;
      });
    await page.evaluate(() => document.body.focus());
    expect(await press(), 'overlay case: the game owns page level keys').toBe(
      false,
    );
    await page.evaluate(() =>
      document.dispatchEvent(new Event('pointerdown', { bubbles: true })),
    );
    expect(await press(), 'embed case: the page keeps its arrows').toBe(true);
    await page
      .locator('canvas.cth-canvas')
      .click({ position: { x: 5, y: 200 } });
    expect(await press()).toBe(false);
  });

  test('Q07: keyboard only, station list to the bench, read the log, notebook fills', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await openPage(page);
    await page.locator('[data-garage-enter]').focus();
    await page.keyboard.press('Enter');
    await expect(panel(page, 'start')).toBeVisible();
    await expect(page.locator('[data-start="new"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    await expect(page.locator('canvas.cth-canvas')).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(hud(page, 'stations')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel(page, 'stations')).toBeVisible();
    for (let i = 0; i < 30; i++) {
      if (
        await page
          .locator('[data-poi="service_log"]')
          .evaluate((el) => el === document.activeElement)
      )
        break;
      await page.keyboard.press('Tab');
    }
    await expect(page.locator('[data-poi="service_log"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(hud(page, 'prompt')).toHaveText('[E] Inspect service log');

    await page.keyboard.press('KeyE');
    await expect(hud(page, 'focus')).toBeVisible();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await expect(page.locator('[data-step="read"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-focus="instruction"]')).toContainText(
      'Service tasks added to the notebook',
    );
    await expect(hud(page, 'live')).toContainText(
      'Service tasks added to the notebook',
    );
    // The one action also opens the page; Escape closes it and the focus returns to the action.
    await expect(panel(page, 'servicelog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel(page, 'servicelog')).toHaveCount(0);
    await expect(page.locator('[data-step="read"]')).toBeFocused();
    await expect(hud(page, 'notebook')).toHaveText('Notebook 1/17');

    // N opens the notebook from the keyboard, Tab stays native.
    await page.keyboard.press('KeyN');
    await expect(panel(page, 'notebook')).toBeVisible();
    await expect(page.locator('[data-notebook="rows"] > li')).toHaveCount(17);
    await expect(page.locator('[data-row="inspect"]')).toHaveAttribute(
      'data-status',
      'done',
    );
    await expect(page.locator('[data-row="oil_filter"]')).toHaveAttribute(
      'data-status',
      'available',
    );
    await expect(page.locator('[data-row="wash"]')).toHaveAttribute(
      'data-status',
      'locked',
    );
    await page.keyboard.press('Escape');
    await expect(panel(page, 'notebook')).toHaveCount(0);
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');

    // Escape order: leave focus first, pause second.
    await page.keyboard.press('Escape');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await expect(panel(page, 'pause')).toHaveCount(0);
    await expect(hud(page, 'objective')).toContainText('Oil and filter');
    await page.keyboard.press('Escape');
    await expect(panel(page, 'pause')).toBeVisible();
    await expect(page.locator('[data-pause="resume"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel(page, 'pause')).toHaveCount(0);
    await page.keyboard.press('KeyP');
    await expect(panel(page, 'pause')).toBeVisible();
  });

  test('touch or mouse: station list, Interact, read the log, Back', async ({
    page,
  }, info) => {
    const touch = isTouch(info.project.name);
    const press = (sel: string) =>
      touch ? page.locator(sel).tap() : page.locator(sel).click();
    await openPage(page);
    await press('[data-garage-enter]');
    await expect(game(page)).toHaveAttribute('data-state', 'ready');
    await press('[data-start="new"]');
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    await press('[data-hud="stations"]');
    await press('[data-poi="service_log"]');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    if (touch) {
      await expect(hud(page, 'stick')).toBeVisible();
      await expect(hud(page, 'interact')).toBeEnabled();
      await press('[data-hud="interact"]');
    } else {
      await press('[data-hud="prompt"]');
    }
    await expect(hud(page, 'focus')).toBeVisible();
    await expect(hud(page, 'stick')).toBeHidden();
    await press('[data-step="read"]');
    await expect(hud(page, 'notebook')).toHaveText('Notebook 1/17');
    await press('[data-log-close]');
    await press('[data-focus="back"]');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await press('[data-hud="notebook"]');
    await expect(page.locator('[data-notebook="rows"] > li')).toHaveCount(17);
  });

  test('tapping or clicking the object in the 3D view interacts with it', async ({
    page,
  }, info) => {
    await openAndStart(page);
    await travel(page, 'poi', 'service_log');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    const vp = page.viewportSize()!;
    // The stand point faces the log, so it sits at the centre of the view.
    if (isTouch(info.project.name))
      await page.touchscreen.tap(vp.width / 2, vp.height / 2);
    else await page.mouse.click(vp.width / 2, vp.height / 2);
    await expect(hud(page, 'focus')).toBeVisible();
    await expect(page.locator('.cth-focus-title')).toHaveText('Service log');
  });

  test('story objects show their line and count as found, the stereo toggles', async ({
    page,
  }) => {
    await openAndStart(page);
    const lines: Record<string, string> = {
      design_desk:
        "If it feels harder than it should, there's probably a better way.",
      family_drawing: 'This is who all of it is for.',
      notebook: 'Take care of what is yours to do. Let the road be the road.',
      map: 'Three ways out. Pick the one that feels right.',
      shelf: 'Sealed bottles and a flask. For after the ride.',
      stereo:
        'A tape of original tracks. The first one is called Long Way Round.',
    };
    for (const [id, line] of Object.entries(lines)) {
      await travel(page, 'poi', id);
      await expect(hud(page, 'prompt')).toBeVisible();
      await hud(page, 'prompt').click();
      await expect(page.locator('.cth-focus-quote')).toHaveText(line);
      if (id === 'stereo') {
        const music = page.locator('[data-step="music"]');
        await expect(music).toHaveAttribute('aria-pressed', 'false');
        await music.click();
        await expect(music).toHaveAttribute('aria-pressed', 'true');
        await expect(music).toHaveText('Stop');
        await expect(music).toBeFocused();
        await music.click();
        await expect(music).toHaveAttribute('aria-pressed', 'false');
      }
      await page.locator('[data-focus="back"]').click();
      await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    }
    await hud(page, 'notebook').click();
    await expect(panel(page, 'notebook')).toContainText('Things found: 6 of 6');
  });

  test('every station is reachable from the list and announced', async ({
    page,
  }) => {
    await openAndStart(page);
    const names: Record<string, string> = {
      entry: 'Entry',
      bench: 'Mechanical bench',
      bike: 'Bike bay',
      wash: 'Wash and dry',
      packing: 'Packing bench',
      music: 'Music corner',
      desk: 'Design desk',
      memory: 'Memory shelf',
      map: 'Map and door',
    };
    await hud(page, 'stations').click();
    await expect(page.locator('[data-station]')).toHaveCount(9);
    await page.keyboard.press('Escape');
    for (const [id, name] of Object.entries(names)) {
      await travel(page, 'station', id);
      await expect(hud(page, 'live')).toHaveText(`You are at: ${name}`);
    }
  });

  test('hint button cycles hints for the current objective', async ({
    page,
  }) => {
    await openAndStart(page);
    await hud(page, 'hint').click();
    await expect(page.locator('.cth-toast').last()).toHaveText(
      'Something on the bench catches the light.',
    );
    await hud(page, 'hint').click();
    await expect(page.locator('.cth-toast').last()).toHaveText(
      'The service log sits on the mechanical bench.',
    );
  });
});

test.describe('pause, settings, save', () => {
  test('Q21: settings persist across a reload, independent from the run', async ({
    page,
  }, info) => {
    await openAndStart(page);
    await hud(page, 'pause').click();
    await expect(panel(page, 'pause')).not.toContainText('Prototype art');
    await page.locator('[data-pause="settings"]').click();
    await expect(panel(page, 'settings')).toBeVisible();
    await page.locator('[data-setting="textScale"]').selectOption('1.3');
    await page.locator('[data-setting="invertY"]').check();
    await page.locator('[data-setting="reducedMotion"]').selectOption('on');
    await page.locator('[data-setting="muted"]').check();
    await page.locator('[data-setting="quality"]').selectOption('low');
    expect(
      await game(page).evaluate((el) =>
        el.style.getPropertyValue('--cth-scale'),
      ),
    ).toBe('1.3');
    await expect(game(page)).toHaveClass(/cth--rm/);
    await page.locator('[data-panel="settings"] [data-close]').click();
    await page.locator('[data-pause="resume"]').click();
    await expect(hud(page, 'sound')).toHaveText('Sound: off');

    await page.reload();
    await openPage(page);
    await enter(page);
    await expect(page.locator('[data-start="resume"]')).toBeVisible();
    await page.locator('[data-start="resume"]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    expect(
      await game(page).evaluate((el) =>
        el.style.getPropertyValue('--cth-scale'),
      ),
    ).toBe('1.3');
    await expect(hud(page, 'sound')).toHaveText('Sound: off');
    await hud(page, 'pause').click();
    await page.locator('[data-pause="settings"]').click();
    await expect(page.locator('[data-setting="textScale"]')).toHaveValue('1.3');
    await expect(page.locator('[data-setting="invertY"]')).toBeChecked();
    await expect(page.locator('[data-setting="reducedMotion"]')).toHaveValue(
      'on',
    );
    await expect(page.locator('[data-setting="quality"]')).toHaveValue('low');
    // Mouse look with pointer lock is a mouse option: it is not offered on a touch screen.
    if (isTouch(info.project.name))
      await expect(page.locator('[data-setting="pointerLock"]')).toHaveCount(0);
    else
      await expect(
        page.locator('[data-setting="pointerLock"]'),
      ).not.toBeChecked();
  });

  test('Q21: progress resumes after exit, New run and Restart ask first', async ({
    page,
  }) => {
    await openAndStart(page);
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    await readLog(page);
    await expect(hud(page, 'notebook')).toHaveText('Notebook 1/17');
    await page.locator('[data-focus="back"]').click();
    await exitFromPause(page);

    await enter(page);
    await page.locator('[data-start="resume"]').click();
    await expect(hud(page, 'notebook')).toHaveText('Notebook 1/17');
    await expect(hud(page, 'objective')).toContainText('Oil and filter');

    // Restart: Cancel keeps the run, confirm clears it.
    await hud(page, 'pause').click();
    await page.locator('[data-pause="restart"]').click();
    await expect(panel(page, 'confirm')).toBeVisible();
    await expect(page.locator('[data-confirm="cancel"]')).toBeFocused();
    await page.locator('[data-confirm="cancel"]').click();
    await expect(panel(page, 'pause')).toBeVisible();
    await page.locator('[data-pause="restart"]').click();
    await page.locator('[data-confirm="yes"]').click();
    await expect(panel(page, 'pause')).toHaveCount(0);
    await expect(hud(page, 'notebook')).toHaveText('Notebook 0/17');
    await expect(hud(page, 'objective')).toHaveText(
      'Find out what the bike needs.',
    );

    // New run over a saved run asks before overwriting.
    await exitFromPause(page);
    await enter(page);
    await page.locator('[data-start="new"]').click();
    await expect(panel(page, 'confirm')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel(page, 'start')).toBeVisible();
  });

  test('Q22: blocked storage falls back to memory with a plain notice', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('blocked', 'SecurityError');
        },
      });
    });
    await openPage(page);
    await enter(page);
    await expect(page.locator('[data-start="notice"]')).toHaveText(
      'Progress is only saved for this visit.',
    );
    await startNew(page);
    await expect(page.locator('.cth-toast').first()).toHaveText(
      'Progress is only saved for this visit.',
    );
  });

  test('Saved only flashes after a real write; a failing write shows the memory notice once', async ({
    page,
  }) => {
    await openAndStart(page);
    const saved = page.locator('.cth-saved');
    // A dispatch alone (debounced write not done yet) must not claim "Saved".
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    await readLog(page);
    await expect(saved).toHaveClass(/is-on/);
    await page.locator('[data-focus="back"]').click();
    // Now storage starts refusing writes.
    await page.evaluate(() => {
      Storage.prototype.setItem = function () {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    await travel(page, 'poi', 'map');
    await hud(page, 'prompt').click();
    const note = page
      .locator('.cth-toast')
      .filter({ hasText: 'Progress is only saved for this visit.' });
    await expect(note).toHaveCount(1);
    await expect(saved).not.toHaveClass(/is-on/);
    await page.locator('[data-focus="back"]').click();
    await travel(page, 'poi', 'shelf');
    await hud(page, 'prompt').click();
    await page.waitForTimeout(1500);
    await expect(
      page
        .locator('.cth-toast')
        .filter({ hasText: 'only saved for this visit' }),
      'announced once, not on every dispatch',
    ).toHaveCount(1);
    await expect(saved).not.toHaveClass(/is-on/);
  });

  test('hidden tab pauses the game and drops input', async ({ page }) => {
    await openAndStart(page);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(panel(page, 'pause')).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // Coming back does not resume on its own.
    await expect(panel(page, 'pause')).toBeVisible();
    await page.locator('[data-pause="resume"]').click();
    await expect(panel(page, 'pause')).toHaveCount(0);
  });

  test('Q24: WebGL context loss pauses, restore keeps the game usable', async ({
    page,
  }) => {
    await openAndStart(page);
    await page.evaluate(() => {
      const c = document.querySelector(
        'canvas.cth-canvas',
      ) as HTMLCanvasElement;
      const gl = (c.getContext('webgl2') ??
        c.getContext('webgl')) as WebGLRenderingContext;
      const ext = gl.getExtension('WEBGL_lose_context')!;
      (window as unknown as { __ext: WEBGL_lose_context }).__ext = ext;
      ext.loseContext();
    });
    await expect(panel(page, 'pause')).toBeVisible();
    await expect(page.locator('[data-pause="notice"]')).toContainText(
      'graphics context was lost',
    );
    await page.evaluate(() =>
      (
        window as unknown as { __ext: WEBGL_lose_context }
      ).__ext.restoreContext(),
    );
    await expect(page.locator('.cth-toast').last()).toContainText(
      'Graphics restored',
    );
    await page.locator('[data-pause="resume"]').click();
    await travel(page, 'poi', 'service_log');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
  });
});

test.describe('context loss order', () => {
  test('Q24: lose, pause, Resume while lost, then restore: the game runs again', async ({
    page,
  }) => {
    await page.addInitScript(installProbes);
    await openAndStart(page);
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    await expect(hud(page, 'focus')).toBeVisible();
    await page.evaluate(() => {
      const c = document.querySelector(
        'canvas.cth-canvas',
      ) as HTMLCanvasElement;
      const gl = (c.getContext('webgl2') ??
        c.getContext('webgl')) as WebGLRenderingContext;
      const ext = gl.getExtension('WEBGL_lose_context')!;
      (window as unknown as { __ext: WEBGL_lose_context }).__ext = ext;
      ext.loseContext();
    });
    await expect(panel(page, 'pause')).toBeVisible();
    // The focus session ended with the context: no stranded panel behind the pause menu.
    await expect(hud(page, 'focus')).toBeHidden();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    // Resume while the context is still lost, then the browser restores it.
    await page.locator('[data-pause="resume"]').click();
    await expect(panel(page, 'pause')).toHaveCount(0);
    await page.evaluate(() =>
      (
        window as unknown as { __ext: WEBGL_lose_context }
      ).__ext.restoreContext(),
    );
    await expect(page.locator('.cth-toast').last()).toContainText(
      'Graphics restored',
    );
    await expect
      .poll(async () => (await sample(page)).rafPerHalfSecond, {
        message: 'render loop is running again',
      })
      .toBeGreaterThan(3);
    await travel(page, 'poi', 'service_log');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
  });
});

test.describe('input edge cases', () => {
  test('Q05: denied pointer lock falls back to drag look, keys keep working', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'pointer lock is a mouse option');
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.requestPointerLock = function () {
        return Promise.reject(new DOMException('denied', 'NotAllowedError'));
      } as typeof HTMLCanvasElement.prototype.requestPointerLock;
    });
    await openAndStart(page);
    await hud(page, 'pause').click();
    await page.locator('[data-pause="settings"]').click();
    await page.locator('[data-setting="pointerLock"]').check();
    await page.locator('[data-panel="settings"] [data-close]').click();
    await page.locator('[data-pause="resume"]').click();
    const vp = page.viewportSize()!;
    await page.mouse.click(vp.width / 2, vp.height * 0.4);
    await expect(page.locator('.cth-toast').last()).toHaveText(
      'Pointer lock is not available here. Drag to look instead.',
    );
    expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
    await travel(page, 'station', 'bench');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    // Drag look still turns the view: dragging far to the side loses the target.
    await page.mouse.move(vp.width / 2, vp.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(vp.width / 2 + 500, vp.height * 0.3, { steps: 12 });
    await page.mouse.up();
    await expect(hud(page, 'prompt')).toBeHidden();
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(400);
    await page.keyboard.up('KeyS');
  });

  test('Q06: joystick and look use separate pointers, cancel clears both', async ({
    page,
  }, info) => {
    test.skip(!isTouch(info.project.name), 'touch only');
    await openAndStart(page);
    await travel(page, 'station', 'bench');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    const stick = (await hud(page, 'stick').boundingBox())!;
    const sx = stick.x + stick.width / 2;
    const sy = stick.y + stick.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: string,
      points: { x: number; y: number; id: number }[],
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: points,
      });
    // Finger 1 pulls the stick back, finger 2 drags on the right side at the same time.
    await touch('touchStart', [{ x: sx, y: sy, id: 1 }]);
    await touch('touchMove', [{ x: sx, y: sy + 45, id: 1 }]);
    await expect(hud(page, 'stick')).toHaveClass(/is-held/);
    await touch('touchStart', [
      { x: sx, y: sy + 45, id: 1 },
      { x: 600, y: 180, id: 2 },
    ]);
    await touch('touchMove', [
      { x: sx, y: sy + 45, id: 1 },
      { x: 640, y: 180, id: 2 },
    ]);
    await expect(hud(page, 'stick')).toHaveClass(/is-held/);
    await expect(hud(page, 'prompt')).toBeHidden({ timeout: 20_000 });
    // The browser cancels every touch (call, gesture, rotation): nothing may stay held.
    await touch('touchCancel', []);
    await expect(hud(page, 'stick')).not.toHaveClass(/is-held/);
    await travel(page, 'station', 'bench');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    await page.waitForTimeout(2500);
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
  });

  test('Q06: portrait on touch suggests rotating, with Continue anyway and Exit', async ({
    page,
  }, info) => {
    test.skip(!isTouch(info.project.name), 'touch only');
    await page.setViewportSize({ width: 390, height: 844 });
    await openAndStart(page);
    await expect(panel(page, 'portrait')).toBeVisible();
    await expect(page.locator('[data-portrait="continue"]')).toBeFocused();
    await expect(page.locator('[data-portrait="exit"]')).toBeVisible();
    // Rotating to landscape removes the notice by itself.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(panel(page, 'portrait')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel(page, 'portrait')).toBeVisible();
    await page.locator('[data-portrait="continue"]').tap();
    await expect(panel(page, 'portrait')).toHaveCount(0);
    await expect(hud(page, 'stations')).toBeVisible();
    expect(await page.evaluate(() => screen.orientation.type)).toBeTruthy();
  });

  test('game keys are ignored while a settings field has focus', async ({
    page,
  }) => {
    await openAndStart(page);
    await hud(page, 'pause').click();
    await page.locator('[data-pause="settings"]').click();
    await page.locator('[data-setting="textScale"]').focus();
    await page.keyboard.press('KeyN');
    await page.keyboard.press('KeyP');
    await expect(panel(page, 'notebook')).toHaveCount(0);
    await expect(panel(page, 'settings')).toBeVisible();
  });
});

test.describe('accessibility basics', () => {
  test('Q27: touch targets are at least 44 px and body text at least 16 px', async ({
    page,
  }) => {
    await openAndStart(page);
    const check = async () =>
      page.evaluate(() => {
        const bad: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(
          '.cth button, .cth select, .cth input',
        )) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const isBox =
            el instanceof HTMLInputElement && el.type === 'checkbox';
          const target = isBox
            ? (el.parentElement as HTMLElement).getBoundingClientRect()
            : r;
          if (target.height < 43.5 || target.width < 43.5)
            bad.push(
              `${el.outerHTML.slice(0, 70)} ${Math.round(target.width)}x${Math.round(target.height)}`,
            );
        }
        const small: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(
          '.cth p, .cth button, .cth label, .cth li, .cth h2',
        )) {
          if (el.getClientRects().length === 0) continue;
          const px = parseFloat(getComputedStyle(el).fontSize);
          const supporting =
            el.classList.contains('cth-note') ||
            el.classList.contains('cth-saved');
          if (px < (supporting ? 14 : 16) - 0.01)
            small.push(`${el.className} ${px}`);
        }
        return { bad, small };
      });
    expect(await check()).toEqual({ bad: [], small: [] });
    await hud(page, 'stations').click();
    expect(await check()).toEqual({ bad: [], small: [] });
    await page.keyboard.press('Escape');
    await hud(page, 'pause').click();
    await page.locator('[data-pause="settings"]').click();
    expect(await check()).toEqual({ bad: [], small: [] });
  });

  test('Q27: modals trap focus, label themselves and return focus', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await openAndStart(page);
    await hud(page, 'notebook').focus();
    await page.keyboard.press('Enter');
    const dialog = panel(page, 'notebook');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelled = await dialog.getAttribute('aria-labelledby');
    await expect(page.locator(`#${labelled}`)).toHaveText('Notebook');
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(
        await page.evaluate(
          () => !!document.activeElement?.closest('[data-panel="notebook"]'),
        ),
      ).toBe(true);
    }
    expect(
      await page.evaluate(() =>
        document.querySelector('.cth-hud')?.hasAttribute('inert'),
      ),
    ).toBe(true);
    await page.keyboard.press('Escape');
    await expect(hud(page, 'notebook')).toBeFocused();
    expect(
      await page.evaluate(() =>
        document.querySelector('.cth-hud')?.hasAttribute('inert'),
      ),
    ).toBe(false);
  });

  test('Q27: reduced motion preference is honoured from the system setting', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/garage/');
    await expect(page.locator('[data-garage-enter]')).toBeVisible();
    await enter(page);
    await startNew(page);
    await expect(game(page)).toHaveClass(/cth--rm/);
    await travel(page, 'poi', 'service_log');
    await expect(hud(page, 'prompt')).toHaveText(PROMPT);
    await hud(page, 'prompt').click();
    await expect(hud(page, 'focus')).toBeVisible();
  });
});

test.describe('lifecycle', () => {
  test('Q25 + Q23: 10 mount and unmount cycles leave nothing behind', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    await page.addInitScript(installProbes);
    await openPage(page);
    await page.waitForLoadState('networkidle');
    // Wake the site's own pointer driven effects first, so the baseline includes them.
    if (!isTouch(info.project.name)) {
      await page.mouse.move(300, 300);
      await page.mouse.move(420, 360, { steps: 5 });
      await page.locator('[data-garage-enter]').hover();
    }
    const base = await sample(page);
    expect(base.canvases).toBe(0);
    expect(base.audioTotal).toBe(0);

    const samples = [];
    for (let i = 0; i < 10; i++) {
      await enter(page);
      // Mounting alone must not create an audio context.
      expect((await sample(page)).audioTotal).toBe(i);
      await startNew(page);
      await travel(page, 'poi', 'stereo');
      await hud(page, 'prompt').click();
      await page.locator('[data-step="music"]').click();
      const live = await sample(page);
      expect(live.canvases).toBe(1);
      expect(live.audioOpen).toBe(1);
      // The game loop is running: its own frame counter advances (not a page rAF rate).
      const f0 = (await gameFrames(page)) ?? 0;
      await expect
        .poll(async () => (await gameFrames(page)) ?? 0, { timeout: 30_000 })
        .toBeGreaterThan(f0);
      await page.locator('[data-focus="back"]').click();
      await exitFromPause(page);
      await expectPageRestored(page);
      samples.push(await sample(page));
    }
    console.log('Q25 baseline', JSON.stringify(base));
    console.log('Q25 after cycle 1', JSON.stringify(samples[0]));
    console.log('Q25 after cycle 10', JSON.stringify(samples[9]));
    for (const s of samples) {
      expect(s.canvases).toBe(0);
      expect(s.gameNodes).toBe(0);
      expect(s.audioOpen).toBe(0);
      expect(s.styles).toBe(base.styles);
      expect(s.listeners).toBe(base.listeners);
      // No game loop left behind: pending rAF callbacks are back to the idle site's own.
      expect(s.rafPending).toBeLessThanOrEqual(base.rafPending);
    }
    expect(samples[9].audioTotal).toBe(10);
    expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
  });

  test('pausing stops the render loop, resuming restarts it', async ({
    page,
  }) => {
    await page.addInitScript(installProbes);
    await openAndStart(page);
    // Running: the game frame counter advances.
    const f0 = (await gameFrames(page)) ?? 0;
    await expect
      .poll(async () => (await gameFrames(page)) ?? 0, { timeout: 30_000 })
      .toBeGreaterThan(f0);
    await hud(page, 'pause').click();
    await expect(panel(page, 'pause')).toBeVisible();
    // Paused: no game frame at all over a second, and no game rAF chain is pending.
    const paused0 = await gameFrames(page);
    await page.waitForTimeout(1000);
    expect(await gameFrames(page)).toBe(paused0);
    const idle = await sample(page);
    expect(await gameFrames(page)).toBe(paused0);
    await page.locator('[data-pause="resume"]').click();
    await expect
      .poll(async () => (await gameFrames(page)) ?? 0, { timeout: 30_000 })
      .toBeGreaterThan(paused0 ?? 0);
    expect((await sample(page)).rafPending).toBeGreaterThan(idle.rafPending);
  });
});

test.describe('review fixes', () => {
  test('holding Escape closes one layer only, and Shift+Tab from the dialog container stays inside', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard path');
    await openAndStart(page);
    await hud(page, 'pause').click();
    await page.locator('[data-pause="settings"]').click();
    await expect(panel(page, 'settings')).toBeVisible();
    // Playwright marks the second and third down of a held key as auto repeat.
    await page.keyboard.down('Escape');
    await expect(panel(page, 'settings')).toHaveCount(0);
    await page.keyboard.down('Escape');
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await expect(panel(page, 'pause')).toBeVisible();
    // Focus on the container itself (a click on card text does this).
    await page.evaluate(() =>
      (document.querySelector('[data-panel="pause"]') as HTMLElement).focus(),
    );
    await page.keyboard.press('Shift+Tab');
    const state = await page.evaluate(() => {
      const el = document.querySelector('[data-panel="pause"]') as HTMLElement;
      return {
        inside: el.contains(document.activeElement),
        isContainer: document.activeElement === el,
      };
    });
    expect(state).toEqual({ inside: true, isContainer: false });
  });

  test('Q05: a denied pointer lock stays off until the setting is toggled', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'pointer lock is a mouse option');
    await page.addInitScript(() => {
      const w = window as unknown as { __lockCalls: number };
      w.__lockCalls = 0;
      HTMLCanvasElement.prototype.requestPointerLock = function () {
        w.__lockCalls++;
        return Promise.reject(new DOMException('denied', 'NotAllowedError'));
      } as typeof HTMLCanvasElement.prototype.requestPointerLock;
    });
    await openAndStart(page);
    const calls = () =>
      page.evaluate(
        () => (window as unknown as { __lockCalls: number }).__lockCalls,
      );
    const toggle = async () => {
      await hud(page, 'pause').click();
      await page.locator('[data-pause="settings"]').click();
      const box = page.locator('[data-setting="pointerLock"]');
      if (await box.isChecked()) await box.uncheck();
      else await box.check();
      await page.locator('[data-panel="settings"] [data-close]').click();
      await page.locator('[data-pause="resume"]').click();
    };
    await toggle();
    const vp = page.viewportSize()!;
    await page.mouse.click(vp.width / 2, vp.height * 0.4);
    await expect(page.locator('.cth-toast').last()).toContainText(
      'Pointer lock is not available here',
    );
    expect(await calls()).toBe(1);
    await page.waitForTimeout(1700);
    await page.mouse.click(vp.width / 2, vp.height * 0.4);
    expect(await calls(), 'a lock that never worked is not retried').toBe(1);
    // Off, then on again: the player asked for it, so try again.
    await toggle();
    await toggle();
    await page.mouse.click(vp.width / 2, vp.height * 0.4);
    await expect.poll(calls).toBe(2);
  });

  test('the site cursor is hidden and native cursors are used while the game is mounted', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'mouse only');
    await openPage(page);
    await page.mouse.move(300, 300);
    await page.mouse.move(420, 360, { steps: 5 });
    const siteCursor = () =>
      page.evaluate(() => ({
        drawn: getComputedStyle(document.querySelector('.cur')!).display,
        native: getComputedStyle(document.body).cursor,
        open: document.documentElement.classList.contains('garage-open'),
      }));
    const before = await siteCursor();
    expect(before.open).toBe(false);
    await enter(page);
    await startNew(page);
    const during = await siteCursor();
    expect(during.open).toBe(true);
    expect(during.drawn).toBe('none');
    const canvas = page.locator('canvas.cth-canvas');
    const cursorOf = () => canvas.evaluate((c) => getComputedStyle(c).cursor);
    expect(await cursorOf()).toBe('grab');
    const vp = page.viewportSize()!;
    await page.mouse.move(vp.width / 2, vp.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(vp.width / 2 + 60, vp.height * 0.4, { steps: 4 });
    await expect(canvas).toHaveClass(/is-dragging/);
    expect(await cursorOf()).toBe('grabbing');
    await page.mouse.up();
    await expect(canvas).not.toHaveClass(/is-dragging/);
    await exitFromPause(page);
    await expectPageRestored(page);
    expect((await siteCursor()).open).toBe(false);
  });

  test('travel never offers the previous object while the view is still fading', async ({
    page,
  }) => {
    await openAndStart(page);
    await travel(page, 'poi', 'shelf');
    await hud(page, 'prompt').click();
    await expect(page.locator('.cth-focus-title')).toContainText(/shelf/i);
    await page.locator('[data-focus="back"]').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await hud(page, 'stations').click();
    await page.locator('[data-poi="stereo"]').click();
    // From the moment the list closes until the view arrives, no prompt for the old spot.
    const labels = await page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const seen: string[] = [];
          const t0 = performance.now();
          const tick = () => {
            const p = document.querySelector<HTMLElement>(
              '[data-hud="prompt"]',
            );
            if (p && !p.hidden && p.textContent) seen.push(p.textContent);
            if (performance.now() - t0 < 900) requestAnimationFrame(tick);
            else resolve(seen);
          };
          tick();
        }),
    );
    expect(labels.filter((l) => /shelf/i.test(l))).toEqual([]);
  });

  test('on a short landscape screen the focus panel is a slim column and the centre stays clear', async ({
    page,
  }, info) => {
    await openAndStart(page);
    await travel(page, 'poi', 'service_log');
    await hud(page, 'prompt').click();
    const focus = hud(page, 'focus');
    await expect(focus).toBeVisible();
    await expect(page.locator('[data-step="read"]')).toBeVisible();
    const vp = page.viewportSize()!;
    const box = (await focus.boundingBox())!;
    if (isTouch(info.project.name)) {
      expect(vp.height).toBeLessThanOrEqual(450);
      expect(box.x).toBeGreaterThanOrEqual(vp.width * 0.55);
      expect(box.width).toBeLessThanOrEqual(345);
      const centre = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.className ?? '',
        [vp.width / 2, vp.height / 2],
      );
      expect(centre).toContain('cth-canvas');
      for (const sel of ['[data-step="read"]', '[data-focus="back"]']) {
        const b = (await page.locator(sel).boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width).toBeLessThanOrEqual(vp.width + 1);
      }
    } else {
      // Desktop layout is unchanged: a bar across the bottom.
      expect(box.x).toBe(0);
      expect(box.width).toBe(vp.width);
      expect(box.y + box.height).toBeCloseTo(vp.height, 0);
    }
  });
});
