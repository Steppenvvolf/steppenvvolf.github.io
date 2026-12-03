import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { beforeServiceState, seed } from './wash-helpers.ts';
import {
  enter,
  game,
  hud,
  openAndStart,
  openPage,
  panel,
  travel,
} from './helpers.ts';

/*
 * 3C: camera, controls, aim. The camera is read through the read-only
 * `__cthCamera` hook (same idea as `__cthStats`): pose, FOV, the task zoom
 * window and the focus blend of the frame that was just drawn.
 */

interface Cam {
  frame: number;
  fov: number;
  aspect: number;
  pos: number[];
  quat: number[];
  yaw: number;
  pitch: number;
  zoom: number;
  shift: number[] | null;
  blend: number;
}
interface Sample extends Cam {
  t: number;
}

const cam = (page: Page): Promise<Cam> =>
  game(page).evaluate(
    (el) =>
      (el as unknown as { __cthCamera(): Cam }).__cthCamera(),
  );
const horFov = (c: Cam) =>
  ((2 * Math.atan(Math.tan((c.fov * Math.PI) / 360) * c.aspect)) / Math.PI) *
  180;

/** Record the camera of every drawn frame until stopRecording(). */
async function startRecording(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __rec: Sample[]; __recRaf: number };
    const el = document.querySelector('.cth') as unknown as {
      __cthCamera(): Cam;
    };
    w.__rec = [];
    const loop = (now: number) => {
      const s = el.__cthCamera() as Sample;
      s.t = now;
      const last = w.__rec[w.__rec.length - 1];
      if (!last || last.frame !== s.frame) w.__rec.push(s);
      w.__recRaf = requestAnimationFrame(loop);
    };
    w.__recRaf = requestAnimationFrame(loop);
  });
}
async function stopRecording(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __rec: Sample[]; __recRaf: number };
    cancelAnimationFrame(w.__recRaf);
    return w.__rec;
  });
}

const quatAngleDeg = (a: number[], b: number[]) => {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return ((2 * Math.acos(Math.min(1, d))) / Math.PI) * 180;
};
const rollDeg = (q: number[]) => {
  const [x, y, z, w] = q;
  return (
    (Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z)) * 180) / Math.PI
  );
};

const isTouch = (name: string) => name === 'touch-landscape';

test.describe('camera and controls', () => {
  test('A2: horizontal FOV equals the setting at 16:9, no jump across aspect 2.0, portrait stays tall enough', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'viewport is set by the test');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openAndStart(page);
    const c = await cam(page);
    expect(horFov(c)).toBeCloseTo(90, 1);
    // Resize through aspect 2.0: the FOV changes smoothly (the old rule jumped from 68 to 60 here).
    const fovs: number[] = [];
    for (const w of [1800, 1900, 1990, 2010, 2100, 2300]) {
      await page.setViewportSize({ width: w, height: 1000 });
      await expect
        .poll(async () => Math.round((await cam(page)).aspect * 1000))
        .toBe(Math.round((w / 1000) * 1000));
      fovs.push((await cam(page)).fov);
    }
    for (let i = 1; i < fovs.length; i++)
      expect(Math.abs(fovs[i] - fovs[i - 1])).toBeLessThan(0.8);
    const around = [1990, 2010].map((_, i) => fovs[2 + i]);
    expect(Math.abs(around[0] - around[1])).toBeLessThan(0.05);
    // Phone portrait: vertical FOV is wide enough to show the bike (capped at 90).
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(async () => Math.round((await cam(page)).aspect * 100))
      .toBe(46);
    const p = await cam(page);
    expect(p.fov).toBeGreaterThan(80);
    expect(p.fov).toBeLessThanOrEqual(90.01);
  });

  test('A2 + A9 + A10: field of view, look sensitivity and camera shake are settings and persist', async ({
    page,
  }, info) => {
    // The panel lists the look sensitivity of the device in use: touch on a phone, mouse on a desktop.
    const sens = isTouch(info.project.name) ? 'touchLookSensitivity' : 'lookSensitivity';
    await openAndStart(page);
    await hud(page, 'pause').click();
    await page.locator('[data-pause="settings"]').click();
    const set = (name: string, v: string) =>
      page
        .locator(`[data-setting="${name}"]`)
        .evaluate((el, value) => {
          (el as HTMLInputElement).value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }, v);
    await set('fov', '70');
    await expect(page.locator('[data-setting="fov"]')).toHaveAttribute('aria-valuetext', '70\u00b0');
    await expect(page.locator('.cth-field:has([data-setting="fov"]) .cth-field-value')).toHaveText('70\u00b0');
    await set(sens, '2');
    await page.locator('[data-setting="cameraShake"]').uncheck();
    // The touch landscape project frames a different aspect: the exact field of view is checked on the desktop one.
    if (!isTouch(info.project.name)) expect(horFov(await cam(page))).toBeCloseTo(70, 0);
    const stored = await page.evaluate(() =>
      JSON.parse(
        localStorage.getItem('cth:stefan-malinovic:v1:settings') ?? '{}',
      ),
    );
    expect(stored.fov).toBe(70);
    expect(stored[sens]).toBe(2);
    expect(stored.cameraShake).toBe(false);
  });

  test('A10: the reduced motion class follows the system setting live', async ({
    page,
  }) => {
    await openAndStart(page);
    await expect(game(page)).not.toHaveClass(/cth--rm/);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(game(page)).toHaveClass(/cth--rm/);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(game(page)).not.toHaveClass(/cth--rm/);
  });

  test('A6: walking speed ramps up and down instead of stepping', async ({
    page,
  }) => {
    await openAndStart(page);
    await page.waitForTimeout(500);
    await startRecording(page);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(2500);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(1500);
    const s = await stopRecording(page);
    const speeds: number[] = [];
    for (let i = 1; i < s.length; i++) {
      // Only consecutive game frames count (a slow machine can skip some between two samples).
      if (s[i].frame !== s[i - 1].frame + 1) continue;
      const dt = Math.min(0.05, (s[i].t - s[i - 1].t) / 1000);
      if (dt <= 0) continue;
      speeds.push(
        Math.hypot(s[i].pos[0] - s[i - 1].pos[0], s[i].pos[2] - s[i - 1].pos[2]) /
          dt,
      );
    }
    const first = speeds.findIndex((v) => v > 0.01);
    expect(first).toBeGreaterThan(-1);
    // The first moving frame is well under full speed (2 m/s), and it gets there in steps.
    // An in-between speed was drawn: the walk did not jump from 0 to full speed.
    expect(speeds.some((v) => v > 0.05 && v < 1.9)).toBe(true);
    expect(Math.max(...speeds)).toBeGreaterThan(1.8);
    expect(Math.max(...speeds)).toBeLessThan(2.2);
    // After the release it slows over several frames: the frame after the peak is not zero.
    const peak = speeds.lastIndexOf(Math.max(...speeds));
    const after = speeds.slice(peak + 1).find((v) => v < 1.9);
    expect(after).toBeGreaterThan(0.05);
  });

  test('A7: Left and Right arrows turn the view, A and D strafe, a keyboard-only player can look around', async ({
    page,
  }) => {
    await openAndStart(page);
    await page.waitForTimeout(500);
    const y0 = (await cam(page)).yaw;
    let ref = y0;
    await page.keyboard.down('ArrowLeft');
    await expect
      .poll(async () => ((await cam(page)).yaw - ref), { timeout: 20_000 })
      .toBeGreaterThan(0.9);
    await page.keyboard.up('ArrowLeft');
    await page.waitForTimeout(300);
    const y1 = (await cam(page)).yaw;
    ref = y1;
    await page.keyboard.down('ArrowRight');
    await expect
      .poll(async () => -((await cam(page)).yaw - ref), { timeout: 20_000 })
      .toBeGreaterThan(0.9);
    await page.keyboard.up('ArrowRight');
    await page.waitForTimeout(300);
    // The arrows no longer strafe: position does not change while turning.
    const p0 = (await cam(page)).pos;
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(400);
    await page.keyboard.up('ArrowLeft');
    await page.waitForTimeout(200);
    const p1 = (await cam(page)).pos;
    expect(Math.hypot(p1[0] - p0[0], p1[2] - p0[2])).toBeLessThan(0.01);
    // A and D strafe: position changes, yaw does not.
    const yawBefore = (await cam(page)).yaw;
    await page.keyboard.down('KeyD');
    await expect
      .poll(
        async () => {
          const c = await cam(page);
          return Math.hypot(c.pos[0] - p1[0], c.pos[2] - p1[2]);
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0.3);
    await page.keyboard.up('KeyD');
    await page.waitForTimeout(300);
    const after = await cam(page);
    expect(Math.hypot(after.pos[0] - p1[0], after.pos[2] - p1[2])).toBeGreaterThan(
      0.3,
    );
    expect(Math.abs(after.yaw - yawBefore)).toBeLessThan(0.001);
  });

  test('A1 + A4: entering and leaving a task eases the zoom with the camera, roll stays 0, no fast whip', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'one project is enough for the pose maths');
    await seed(page, beforeServiceState(), { reducedMotion: 'off' });
    await openPage(page);
    await enter(page);
    await page.locator('[data-start="resume"]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    await travel(page, 'station', 'bike');
    await expect(hud(page, 'prompt')).toContainText('Service the oil and filter');
    await page.waitForTimeout(500);
    await startRecording(page);
    await hud(page, 'prompt').click();
    await expect(game(page)).toHaveAttribute('data-mode', 'focus');
    await page.waitForTimeout(1800);
    await page.keyboard.press('KeyQ');
    await expect(game(page)).toHaveAttribute('data-mode', 'explore');
    await page.waitForTimeout(1800);
    const s = await stopRecording(page);
    let maxTurn = 0;
    let maxRoll = 0;
    let maxZoomStep = 0;
    let rising = 0;
    let falling = 0;
    for (let i = 1; i < s.length; i++) {
      const dt = Math.min(0.05, (s[i].t - s[i - 1].t) / 1000);
      if (dt <= 0) continue;
      maxTurn = Math.max(maxTurn, quatAngleDeg(s[i].quat, s[i - 1].quat) / dt);
      maxRoll = Math.max(maxRoll, Math.abs(rollDeg(s[i].quat)));
      maxZoomStep = Math.max(maxZoomStep, Math.abs(s[i].zoom - s[i - 1].zoom));
      // The zoom follows the focus blend frame for frame.
      expect(Math.abs((s[i].zoom - 1) / 0.4 - s[i].blend)).toBeLessThan(0.02);
      if (s[i].blend > s[i - 1].blend + 1e-6) rising++;
      if (s[i].blend < s[i - 1].blend - 1e-6) falling++;
    }
    expect(maxRoll).toBeLessThan(0.01);
    expect(maxTurn).toBeLessThan(200);
    // Several frames on the way in and out (a jump would be one frame), and no big single step.
    expect(rising).toBeGreaterThan(3);
    expect(falling).toBeGreaterThan(3);
    expect(maxZoomStep).toBeLessThan(0.12);
    expect(s[s.length - 1].zoom).toBe(1);
    expect(s[s.length - 1].shift).toBeNull();
  });

  test('A8: the centre dot hides while the mouse is the aim; prompt sits 48 px below the aim point', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'mouse aim');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openAndStart(page);
    const dot = page.locator('.cth-reticle');
    const box = await dot.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(10);
    expect(box?.width).toBeLessThanOrEqual(12);
    await travel(page, 'poi', 'service_log');
    await page.waitForTimeout(600);
    // Using the mouse on the canvas makes the cursor the aim (a click on empty floor first).
    await page.mouse.click(300, 1000);
    await page.mouse.move(960, 520);
    await page.mouse.move(962, 522);
    await expect(hud(page, 'prompt')).toBeVisible();
    await expect(dot).toBeHidden();
    // The prompt hangs 48 px under the targeted object's projected point (the CSS variable), cursor or not.
    const gap = () =>
      page.evaluate(() => {
        const root = document.querySelector('.cth') as HTMLElement;
        const p = document.querySelector('[data-hud="prompt"]') as HTMLElement;
        const y = parseFloat(p.style.getPropertyValue('--aim-y'));
        return p.getBoundingClientRect().top - root.getBoundingClientRect().top - y;
      });
    expect(Math.abs((await gap()) - 48)).toBeLessThan(3);
    // Moving the pointer onto the prompt freezes it: same place, same target, still pressable.
    const before = await hud(page, 'prompt').boundingBox();
    const text = await hud(page, 'prompt').textContent();
    const pr = before as { x: number; y: number; width: number; height: number };
    await page.mouse.move(pr.x + pr.width / 2, pr.y + pr.height / 2, { steps: 4 });
    await page.waitForTimeout(500);
    const after = await hud(page, 'prompt').boundingBox();
    expect(Math.abs((after?.y ?? 0) - pr.y)).toBeLessThan(2);
    expect(Math.abs((after?.x ?? 0) - pr.x)).toBeLessThan(2);
    expect(await hud(page, 'prompt').textContent()).toBe(text);
    // Keyboard: the dot is back (one aim point, the centre) and shows the targeted state.
    await page.mouse.move(300, 1000);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await expect(dot).toBeVisible();
    await expect(dot).toHaveClass(/is-target/);
    await expect(hud(page, 'prompt')).toBeVisible();
    expect(Math.abs((await gap()) - 48)).toBeLessThan(3);
    // The prompt never covers what it names: its top edge is below the aim dot (the object sits at the centre).
    const dotBox = await dot.boundingBox();
    const promptBox = await hud(page, 'prompt').boundingBox();
    expect(promptBox?.y ?? 0).toBeGreaterThan(
      (dotBox?.y ?? 0) + (dotBox?.height ?? 0),
    );
  });

  test('A11: no focus ring on the canvas after a mouse click, a ring after Tab; "Service log" is capitalised in Stations', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'keyboard and mouse only');
    await openAndStart(page);
    await page.mouse.click(700, 600);
    await page.locator('canvas.cth-canvas').focus();
    expect(
      await page
        .locator('canvas.cth-canvas')
        .evaluate((el) => getComputedStyle(el).outlineStyle),
    ).toBe('none');
    await page.keyboard.press('Tab');
    await expect(game(page)).toHaveClass(/cth--kb/);
    await page.mouse.click(700, 600);
    await expect(game(page)).not.toHaveClass(/cth--kb/);
    await hud(page, 'stations').click();
    await expect(panel(page, 'stations')).toBeVisible();
    await expect(page.locator('[data-poi="service_log"]')).toHaveText(
      'Service log',
    );
  });

  test('A11: the page viewport allows safe-area insets while the game is up and is restored after', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'host page check');
    await openPage(page);
    const meta = () =>
      page.evaluate(
        () =>
          document
            .querySelector('meta[name="viewport"]')
            ?.getAttribute('content') ?? '',
      );
    const before = await meta();
    expect(before).not.toContain('viewport-fit');
    await enter(page);
    expect(await meta()).toContain('viewport-fit=cover');
    await page.locator('[data-start="exit"]').click();
    await expect(page.locator('.garage-layer')).toHaveCount(0);
    expect(await meta()).toBe(before);
  });

  test('A3: portrait phone, the objective box is full width and not squeezed', async ({
    page,
  }, info) => {
    test.skip(isTouch(info.project.name), 'viewport is set by the test');
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page, beforeServiceState(), { reducedMotion: 'on' });
    await openPage(page);
    await enter(page);
    await page.locator('[data-start="resume"]').click();
    await expect(game(page)).toHaveAttribute('data-state', 'playing');
    // Touch layout: the thumb controls sit at the bottom, the objective box above them.
    await game(page).evaluate((el) => el.classList.add('cth--touch'));
    const portrait = page.locator('[data-panel="portrait"] button').first();
    if (await portrait.isVisible().catch(() => false)) await portrait.click();
    const b = await page.locator('.cth-bottom').boundingBox();
    expect(b?.width ?? 0).toBeGreaterThan(300);
    const hint = await hud(page, 'hint').boundingBox();
    const text = await page.locator('[data-hud="objective"]').boundingBox();
    expect((text?.x ?? 0) + (text?.width ?? 0)).toBeLessThanOrEqual(
      (hint?.x ?? 0) + 1,
    );
  });
});
