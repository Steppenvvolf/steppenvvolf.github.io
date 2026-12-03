import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FOCUS_CUT_DEG,
  FOCUS_MAX_S,
  FOV_PORTRAIT_MAX_VERT,
  FOV_ULTRAWIDE_HOR,
  FRAMING_VERT,
  blendFov,
  framingFov,
  portraitMaxVert,
  TURN_DEG_PER_S,
  angleDelta,
  cameraFov,
  focusDuration,
  focusEase,
  horFromVert,
  rampVec,
  vertFromHor,
} from './camera-math.ts';

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

test('horizontal FOV at 16:9 equals the setting', () => {
  for (const hor of [60, 75, 90, 100, 110]) {
    const v = cameraFov(hor, 16 / 9);
    assert.ok(near(horFromVert(v, 16 / 9), hor, 1e-6), `hor ${hor}`);
  }
});

test('default 90 degrees at 16:9 is about 58.7 vertical', () => {
  assert.ok(near(cameraFov(90, 16 / 9), 58.716, 0.01));
});

test('no step across aspect 2.0 or any other aspect', () => {
  let prev = cameraFov(90, 0.4);
  for (let a = 0.401; a <= 3.5; a += 0.001) {
    const v = cameraFov(90, a);
    assert.ok(Math.abs(v - prev) < 0.35, `jump ${prev} -> ${v} at ${a}`);
    prev = v;
  }
  assert.ok(near(cameraFov(90, 1.9999), cameraFov(90, 2.0001), 0.01));
});

test('ultra wide keeps the 16:9 height and stops at the cap', () => {
  const ref = cameraFov(90, 16 / 9);
  // 2.1:1 is still below the cap: same vertical FOV as 16:9.
  assert.ok(near(cameraFov(90, 2.1), ref, 1e-6));
  // 32:9 would be far past 105 horizontal: capped.
  const v = cameraFov(90, 32 / 9);
  assert.ok(near(horFromVert(v, 32 / 9), FOV_ULTRAWIDE_HOR, 1e-6));
  // A player who asks for 110 keeps 110 at the cap.
  assert.ok(near(horFromVert(cameraFov(110, 32 / 9), 32 / 9), 110, 1e-6));
});

test('portrait: vertical never above the limit, and the view is wider than the old 68 step', () => {
  const v = cameraFov(90, 390 / 844);
  assert.ok(near(v, FOV_PORTRAIT_MAX_VERT));
  assert.ok(horFromVert(v, 390 / 844) > 45);
  // Square keeps the horizontal setting while it fits.
  assert.ok(near(horFromVert(cameraFov(80, 1), 1), 80, 1e-6));
});

test('setting is clamped to 60..110', () => {
  assert.ok(near(cameraFov(10, 16 / 9), cameraFov(60, 16 / 9)));
  assert.ok(near(cameraFov(400, 16 / 9), cameraFov(110, 16 / 9)));
});

test('vertFromHor and horFromVert are inverse', () => {
  assert.ok(near(horFromVert(vertFromHor(95, 1.5), 1.5), 95, 1e-9));
});

test('focus ease runs 0..1, is monotone and symmetric', () => {
  assert.equal(focusEase(0), 0);
  assert.equal(focusEase(1), 1);
  assert.ok(near(focusEase(0.5), 0.5));
  let prev = 0;
  for (let t = 0; t <= 1; t += 0.01) {
    const e = focusEase(t);
    assert.ok(e >= prev - 1e-12);
    prev = e;
  }
  assert.equal(focusEase(-1), 0);
  assert.equal(focusEase(9), 1);
});

test('focus duration: distance term for small turns, turn term for big ones, capped', () => {
  assert.ok(near(focusDuration(0, 0), 0.25));
  assert.ok(near(focusDuration(10, 0), 0.45));
  assert.ok(near(focusDuration(0.5, 10), 0.25));
  const turn = 100 / TURN_DEG_PER_S;
  assert.ok(near(focusDuration(0.5, 100), turn));
  assert.equal(focusDuration(0.5, 500), FOCUS_MAX_S);
});

test('peak turn speed of a move below the cut angle stays near 200 deg per second', () => {
  for (let deg = 20; deg <= FOCUS_CUT_DEG; deg += 5) {
    const dur = focusDuration(0.5, deg);
    // peak slope of the sine ease is PI / 2
    const peak = ((deg / dur) * Math.PI) / 2;
    assert.ok(peak <= 215, `${deg} deg peaks at ${peak}`);
  }
});

test('angleDelta takes the short way round', () => {
  assert.ok(near(angleDelta(0.1, -0.1), -0.2));
  assert.ok(near(angleDelta(3, -3), 2 * Math.PI - 6));
  assert.ok(near(angleDelta(-3, 3), -(2 * Math.PI - 6)));
  assert.ok(near(angleDelta(0, 0), 0));
});

test('movement ramp reaches full speed in the ramp time and stops the same way', () => {
  let cur = { x: 0, z: 0 };
  const target = { x: 0, z: 1 };
  const samples: number[] = [];
  for (let i = 0; i < 8; i++) {
    cur = rampVec(cur, target, 0.016, 0.08);
    samples.push(cur.z);
  }
  // strictly rising, then flat at 1 after about 80 ms (5 frames)
  for (let i = 1; i < 5; i++) assert.ok(samples[i] > samples[i - 1]);
  assert.ok(near(samples[4], 1, 0.021));
  assert.equal(samples[7], 1);
  assert.ok(samples[0] > 0 && samples[0] < 0.25);
  const down: number[] = [];
  for (let i = 0; i < 8; i++) {
    cur = rampVec(cur, { x: 0, z: 0 }, 0.016, 0.08);
    down.push(cur.z);
  }
  for (let i = 1; i < 5; i++) assert.ok(down[i] < down[i - 1]);
  assert.equal(down[7], 0);
});

test('ramp never overshoots and a diagonal stays on the straight line', () => {
  const r = rampVec({ x: 0, z: 0 }, { x: 0.6, z: 0.8 }, 0.5, 0.08);
  assert.deepEqual(r, { x: 0.6, z: 0.8 });
  const half = rampVec({ x: 0, z: 0 }, { x: 0.6, z: 0.8 }, 0.04, 0.08);
  assert.ok(near(half.x / half.z, 0.75));
  assert.deepEqual(rampVec({ x: 1, z: 1 }, { x: 0, z: 0 }, 0.01, 0), {
    x: 0,
    z: 0,
  });
});

test('portrait cap scales with the setting, so the slider keeps working on a phone', () => {
  const a = 390 / 844;
  const fovs = [60, 75, 90, 100, 110].map((h) => cameraFov(h, a));
  for (let i = 1; i < fovs.length; i++) assert.ok(fovs[i] > fovs[i - 1] + 1);
  assert.ok(near(portraitMaxVert(90), 90));
  assert.ok(near(cameraFov(60, a), 60));
});

test('framing FOV is the authored 68 vertical up to 16:9 and does not depend on the setting', () => {
  assert.equal(framingFov(1.0), FRAMING_VERT);
  assert.equal(framingFov(16 / 9), FRAMING_VERT);
  assert.equal(framingFov(0.46), FRAMING_VERT);
  assert.ok(near(horFromVert(framingFov(32 / 9), 32 / 9), FOV_ULTRAWIDE_HOR, 1e-6));
  // continuous at 16:9 and across 2.0
  assert.ok(near(framingFov(16 / 9 + 1e-9), FRAMING_VERT, 1e-3));
  assert.ok(Math.abs(framingFov(2.001) - framingFov(1.999)) < 0.1);
});

test('blend moves from the player FOV to the framing FOV', () => {
  assert.equal(blendFov(58, 68, 0), 58);
  assert.equal(blendFov(58, 68, 1), 68);
  assert.ok(near(blendFov(58, 68, 0.5), 63));
  assert.equal(blendFov(58, 68, 5), 68);
});
