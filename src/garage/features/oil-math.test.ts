import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OIL_BAND,
  OIL_STOP,
  TAU,
  approach,
  angleAround,
  inBand,
  inRect,
  nearestSnap,
  pourStep,
  rayPlane,
  snapRadiusPx,
  strokeAngleDeg,
  tickIndex,
  ticksCrossed,
  turnMove,
  turnProgress,
  turnRegrab,
  turnStart,
  validateSnap,
  wrapAngle,
} from './oil-math.ts';
import type { TurnConfig, TurnState } from './oil-math.ts';

const cfg: TurnConfig = { dir: 1, total: TAU, deadZone: 10, maxStep: 1.6 };
const near = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

/** Walk a pointer around the origin from angle a0 to a1 in `n` equal steps. */
function sweep(
  s: TurnState,
  c: TurnConfig,
  a0: number,
  a1: number,
  n: number,
  r = 80,
): TurnState {
  let cur = s;
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    cur = turnMove(cur, c, Math.cos(a) * r, Math.sin(a) * r, 0, 0);
  }
  return cur;
}

test('wrapAngle folds into (-PI, PI]', () => {
  near(wrapAngle(0), 0);
  near(wrapAngle(Math.PI), Math.PI);
  near(wrapAngle(-Math.PI), Math.PI);
  near(wrapAngle(3 * Math.PI), Math.PI);
  near(wrapAngle(TAU + 0.3), 0.3);
  near(wrapAngle(-TAU - 0.3), -0.3);
  assert.equal(wrapAngle(Number.NaN), 0);
  assert.equal(wrapAngle(Infinity), 0);
});

test('angleAround uses screen coordinates (y down, clockwise positive)', () => {
  near(angleAround(10, 0, 0, 0), 0);
  near(angleAround(0, 10, 0, 0), Math.PI / 2);
  near(angleAround(-10, 0, 0, 0), Math.PI);
  near(angleAround(0, -10, 0, 0), -Math.PI / 2);
});

test('turn accumulates a quarter turn in the advancing direction', () => {
  const s = sweep(turnStart(), cfg, 0, Math.PI / 2, 20);
  near(turnProgress(s, cfg), 0.25, 1e-3);
});

test('turn: counter clockwise advances when dir is -1', () => {
  const ccw: TurnConfig = { ...cfg, dir: -1 };
  const s = sweep(turnStart(), ccw, 0, -Math.PI, 40);
  near(turnProgress(s, ccw), 0.5, 1e-3);
  const wrong = sweep(turnStart(), ccw, 0, Math.PI, 40);
  assert.equal(turnProgress(wrong, ccw), 0);
});

test('turn survives the wrap-around at +-PI', () => {
  // Start just before the wrap and cross it: one continuous clockwise motion.
  const s = sweep(turnStart(), cfg, Math.PI - 0.4, Math.PI + 0.4, 16);
  near(s.rad, 0.8, 1e-3);
  const back = sweep(turnStart(), cfg, -Math.PI + 0.4, -Math.PI - 0.4, 16);
  assert.equal(back.rad, 0);
});

test('turn: a full circle of samples reaches 1 and stays clamped', () => {
  let s = sweep(turnStart(), cfg, 0, TAU, 60);
  near(turnProgress(s, cfg), 1, 1e-9);
  s = sweep(s, cfg, TAU, TAU * 2, 60);
  assert.equal(turnProgress(s, cfg), 1);
  assert.equal(s.rad, cfg.total);
});

test('turn: reversing takes progress back but never below 0 and never penalises', () => {
  let s = sweep(turnStart(), cfg, 0, Math.PI, 30);
  near(turnProgress(s, cfg), 0.5, 1e-3);
  s = sweep(s, cfg, Math.PI, Math.PI / 2, 30);
  near(turnProgress(s, cfg), 0.25, 1e-3);
  s = sweep(s, cfg, Math.PI / 2, -Math.PI, 60);
  assert.equal(turnProgress(s, cfg), 0);
  // Going forward again works at once from 0: no debt left behind.
  s = sweep(turnRegrab(s), cfg, 0, Math.PI / 2, 20);
  near(turnProgress(s, cfg), 0.25, 1e-3);
});

test('turn: pointer inside the dead zone is ignored', () => {
  const s0 = turnMove(turnStart(), cfg, 50, 0, 0, 0);
  const s1 = turnMove(s0, cfg, 3, 3, 0, 0);
  // No progress is made or lost; only the reference angle is dropped.
  assert.equal(s1.rad, s0.rad);
  assert.equal(s1.last, null);
  const s2 = turnMove(turnStart(), cfg, 4, 4, 0, 0);
  assert.equal(s2.last, null);
});

test('turn: a swipe straight through the pivot is not a turn (review item 5)', () => {
  // Pointer comes in from the left, crosses the pivot and leaves on the right, in a few samples.
  let s = turnStart();
  for (const x of [-60, -40, -20, -6, 0, 6, 20, 40, 60])
    s = turnMove(s, cfg, x, 2, 0, 0);
  assert.equal(turnProgress(s, cfg), 0);
  assert.equal(s.rad, 0);
});

test('turn: a swipe through the pivot keeps progress already made and only re-learns the angle', () => {
  let s = sweep(turnStart(), cfg, 0, Math.PI / 2, 20);
  const before = s.rad;
  s = turnMove(s, cfg, 3, 1, 0, 0); // dead zone: reference forgotten
  assert.equal(s.last, null);
  s = turnMove(s, cfg, -50, 0, 0, 0); // first sample outside only sets the reference
  assert.equal(s.rad, before);
  s = turnMove(s, cfg, -50 * Math.cos(0.3), -50 * Math.sin(0.3), 0, 0);
  assert.ok(Math.abs(s.rad - before) < 0.31);
});

test('turn: a real circle that passes close to the dead zone still counts', () => {
  const small: TurnConfig = { ...cfg, deadZone: 10 };
  let s = turnStart();
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * TAU;
    s = turnMove(s, small, 14 * Math.cos(a), 14 * Math.sin(a), 0, 0);
  }
  near(turnProgress(s, small), 1, 1e-3);
});

test('turn: a single huge jump is clipped, not trusted', () => {
  const a = turnMove(turnStart(), cfg, 80, 0, 0, 0);
  const b = turnMove(a, cfg, -80, 1, 0, 0); // about PI in one event
  assert.ok(b.rad <= cfg.maxStep + 1e-9);
});

test('turn: first sample only sets the reference, a regrab keeps progress', () => {
  const s = sweep(turnStart(), cfg, 0, Math.PI / 2, 10);
  const g = turnRegrab(s);
  assert.equal(g.last, null);
  assert.equal(g.rad, s.rad);
  const g2 = turnMove(g, cfg, 0, 80, 0, 0);
  assert.equal(g2.rad, s.rad);
  assert.notEqual(g2.last, null);
});

test('turn does not mutate its input', () => {
  const s = Object.freeze(turnStart());
  const out = turnMove(s, cfg, 40, 40, 0, 0);
  assert.notEqual(out, s);
  assert.equal(s.last, null);
});

test('tickIndex and ticksCrossed count forward ticks only', () => {
  assert.equal(tickIndex(0, 8), 0);
  assert.equal(tickIndex(0.124, 8), 0);
  assert.equal(tickIndex(0.125, 8), 1);
  assert.equal(tickIndex(1, 8), 8);
  assert.equal(tickIndex(7.5, 8), 8);
  assert.equal(tickIndex(-1, 8), 0);
  assert.equal(ticksCrossed(0, 1, 8), 8);
  assert.equal(ticksCrossed(0.1, 0.3, 8), 2);
  assert.equal(ticksCrossed(0.3, 0.1, 8), 0);
  assert.equal(ticksCrossed(0.2, 0.2, 8), 0);
  assert.equal(ticksCrossed(0.99, 1, 8), 1);
});

test('walking a full turn produces exactly `ticks` clicks', () => {
  const ticks = 10;
  let s = turnStart();
  let prev = 0;
  let clicks = 0;
  for (let i = 0; i <= 200; i++) {
    const a = (TAU * i) / 200;
    s = turnMove(s, cfg, Math.cos(a) * 90, Math.sin(a) * 90, 0, 0);
    const p = turnProgress(s, cfg);
    clicks += ticksCrossed(prev, p, ticks);
    prev = p;
  }
  assert.equal(clicks, ticks);
});

test('strokeAngleDeg sweeps and flicks back', () => {
  near(strokeAngleDeg(0, 1, 60), -30);
  near(strokeAngleDeg(0.5, 1, 60), 0);
  near(strokeAngleDeg(0.999, 1, 60), 29.94, 0.01);
  near(strokeAngleDeg(1, 1, 60), -30);
  near(strokeAngleDeg(-0.25, 1, 60), 15);
  assert.equal(strokeAngleDeg(3, 0, 60), 0);
});

test('validateSnap: inside, on the edge and outside the radius', () => {
  assert.equal(validateSnap({ x: 10, y: 10 }, { x: 10, y: 10 }, 40).ok, true);
  assert.equal(validateSnap({ x: 40, y: 0 }, { x: 0, y: 0 }, 40).ok, true);
  assert.equal(validateSnap({ x: 41, y: 0 }, { x: 0, y: 0 }, 40).ok, false);
  assert.equal(
    validateSnap({ x: Number.NaN, y: 0 }, { x: 0, y: 0 }, 40).ok,
    false,
  );
  near(validateSnap({ x: 3, y: 4 }, { x: 0, y: 0 }, 40).dist, 5);
});

test('nearestSnap picks the closest target that is in reach', () => {
  const targets = [
    { at: { x: 100, y: 100 }, radius: 50 },
    { at: { x: 160, y: 100 }, radius: 50 },
  ];
  assert.equal(nearestSnap({ x: 140, y: 100 }, targets), 1);
  assert.equal(nearestSnap({ x: 120, y: 100 }, targets), 0);
  assert.equal(nearestSnap({ x: 500, y: 500 }, targets), -1);
  assert.equal(nearestSnap({ x: 0, y: 0 }, []), -1);
});

test('snapRadiusPx is clamped for tiny and huge viewports', () => {
  assert.equal(snapRadiusPx(844, 390), 46);
  assert.equal(snapRadiusPx(1366, 768), 84.48);
  assert.equal(snapRadiusPx(3840, 2160), 96);
  assert.equal(snapRadiusPx(200, 100), 46);
});

test('inRect with padding', () => {
  const r = { left: 10, top: 10, right: 20, bottom: 20 };
  assert.equal(inRect({ x: 15, y: 15 }, r), true);
  assert.equal(inRect({ x: 5, y: 15 }, r), false);
  assert.equal(inRect({ x: 5, y: 15 }, r, 6), true);
});

test('rayPlane hits a horizontal plane and rejects parallel or backward rays', () => {
  const hit = rayPlane([0, 2, 0], [0, -1, 1], [0, 0.5, 0], [0, 1, 0]);
  assert.ok(hit);
  near(hit![1], 0.5);
  near(hit![2], 1.5);
  assert.equal(rayPlane([0, 2, 0], [1, 0, 0], [0, 0.5, 0], [0, 1, 0]), null);
  assert.equal(rayPlane([0, 2, 0], [0, 1, 0], [0, 0.5, 0], [0, 1, 0]), null);
});

test('pourStep rises, stops inside the band and never overfills', () => {
  assert.ok(OIL_STOP > OIL_BAND.lo && OIL_STOP < OIL_BAND.hi);
  let level = 0;
  let done = false;
  let frames = 0;
  while (!done && frames < 1000) {
    ({ level, done } = pourStep(level, 1 / 60, 0.4));
    frames++;
  }
  assert.equal(done, true);
  assert.equal(level, OIL_STOP);
  assert.equal(inBand(level), true);
  // Pouring more changes nothing: overfill is impossible.
  const more = pourStep(level, 10, 100);
  assert.equal(more.level, OIL_STOP);
  assert.equal(more.done, true);
});

test('pourStep: pausing (dt 0), bad input and a level above the stop are safe', () => {
  assert.deepEqual(pourStep(0.3, 0, 0.4), { level: 0.3, done: false });
  assert.deepEqual(pourStep(0.3, 0.1, 0), { level: 0.3, done: false });
  assert.deepEqual(pourStep(0.3, -1, 0.4), { level: 0.3, done: false });
  assert.equal(pourStep(0.99, 0.1, 0.4).level, OIL_STOP);
  assert.equal(pourStep(Number.NaN, 0.1, 0.4).level <= OIL_STOP, true);
  assert.equal(inBand(0.2), false);
  assert.equal(inBand(0.95), false);
});

test('approach is frame rate independent and does not overshoot', () => {
  const one = approach(0, 1, 0.1, 10);
  const two = approach(approach(0, 1, 0.05, 10), 1, 0.05, 10);
  near(one, two, 1e-9);
  assert.ok(one > 0 && one < 1);
  assert.equal(approach(0.4, 1, 0, 10), 0.4);
});
