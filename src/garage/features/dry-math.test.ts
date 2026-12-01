import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAMP_LEVEL,
  TICK_BATCH,
  createDryClock,
  dryProgress,
  flicker,
  lampMode,
  rampLevel,
  secondsLeft,
  wetness,
  wipeProgress,
} from './dry-math.ts';

const D = (activated: boolean, elapsed: number, complete = false) => ({
  activated,
  elapsed,
  complete,
});

test('progress and wetness follow the committed clock', () => {
  assert.equal(dryProgress(D(false, 0), 12), 0);
  assert.equal(dryProgress(D(true, 3), 12), 0.25);
  assert.equal(dryProgress(D(true, 99), 12), 1);
  assert.equal(dryProgress(D(true, 2, true), 12), 1);
  assert.equal(wetness(D(true, 6), 12), 0.5);
  assert.equal(wetness(D(true, 0, true), 12), 0);
  assert.equal(wetness(D(false, 0), 12), 1);
});

test('seconds left rounds up and ends at zero', () => {
  assert.equal(secondsLeft(D(false, 0), 12), 12);
  assert.equal(secondsLeft(D(true, 0.25), 12), 12);
  assert.equal(secondsLeft(D(true, 11.75), 12), 1);
  assert.equal(secondsLeft(D(true, 12), 12), 0);
  assert.equal(secondsLeft(D(true, 3, true), 12), 0);
});

test('lamp mode: off until the switch, on while drying, standby when done, off by choice', () => {
  assert.equal(lampMode(D(false, 0), false), 'off');
  assert.equal(lampMode(D(true, 4), false), 'on');
  assert.equal(lampMode(D(true, 4), true), 'on');
  assert.equal(lampMode(D(true, 12, true), false), 'standby');
  assert.equal(lampMode(D(true, 12, true), true), 'off');
  assert.ok(LAMP_LEVEL.on > LAMP_LEVEL.standby && LAMP_LEVEL.standby > 0);
});

test('ramp moves toward the target without overshoot', () => {
  assert.equal(rampLevel(0, 1, 0.1, 2), 0.2);
  assert.equal(rampLevel(0.9, 1, 1, 2), 1);
  assert.equal(rampLevel(1, 0.2, 0.2, 2), 0.6);
  assert.equal(rampLevel(0.3, 0.2, 5, 2), 0.2);
  assert.equal(rampLevel(0.5, 0.5, 1, 2), 0.5);
  assert.equal(rampLevel(0.5, 1, -1, 2), 0.5);
});

test('flicker is slight, bounded and deterministic', () => {
  let lo = 2;
  let hi = 0;
  for (let i = 0; i < 4000; i++) {
    const f = flicker(i * 0.013);
    lo = Math.min(lo, f);
    hi = Math.max(hi, f);
    assert.equal(f, flicker(i * 0.013));
  }
  assert.ok(lo >= 0.85, `low ${lo}`);
  assert.ok(hi <= 1, `high ${hi}`);
  assert.ok(hi - lo > 0.05, 'it must actually move');
});

test('clock hands out batches only once enough frame time has gathered', () => {
  const c = createDryClock();
  c.feed(0.1);
  assert.equal(c.take(), null);
  c.feed(0.1);
  assert.equal(c.take(), null);
  c.feed(0.1);
  assert.equal(c.take(), TICK_BATCH);
  assert.equal(c.take(), null);
  assert.ok(Math.abs(c.pending() - 0.05) < 1e-9);
});

test('clock keeps the remainder across a long frame and never loses time', () => {
  const c = createDryClock();
  let sum = 0;
  c.feed(0.7);
  for (let t = c.take(); t !== null; t = c.take()) sum += t;
  assert.ok(Math.abs(sum + c.pending() - 0.7) < 1e-9);
  assert.equal(sum, TICK_BATCH * 2);
});

test('clock ignores junk and a frozen game feeds nothing', () => {
  const c = createDryClock();
  c.feed(Number.NaN);
  c.feed(-1);
  c.feed(Number.POSITIVE_INFINITY);
  assert.equal(c.pending(), 0);
  assert.equal(c.take(), null);
});

test('cloth credit is paid out faster than real time, and only while frames run', () => {
  const c = createDryClock(TICK_BATCH, 2);
  c.credit(2);
  assert.equal(c.bonusLeft(), 2);
  // Nothing is paid without frame time (pause).
  assert.equal(c.take(), null);
  assert.equal(c.bonusLeft(), 2);
  let total = 0;
  let real = 0;
  while (c.bonusLeft() > 0 || c.pending() >= TICK_BATCH) {
    c.feed(0.1);
    real += 0.1;
    for (let t = c.take(); t !== null; t = c.take()) total += t;
  }
  assert.ok(total >= 2.2 - 0.3, `paid ${total}`);
  assert.ok(real < total, 'the cloth must make it faster than the clock');
  c.reset();
  assert.equal(c.bonusLeft(), 0);
  assert.equal(c.pending(), 0);
});

test('wipe progress needs a short stroke over the pad, no more', () => {
  assert.equal(wipeProgress(0, 40), 0);
  assert.equal(wipeProgress(60, 40), 0.5);
  assert.equal(wipeProgress(500, 40), 1);
  assert.equal(wipeProgress(-3, 40), 0);
});
