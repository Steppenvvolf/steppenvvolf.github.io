import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameConfig } from '../content/garage.ts';
import { advance, nextStep } from './task-kit/steps.ts';
import {
  FD_BAND,
  FD_GESTURES,
  FD_LOW,
  FD_SPEC,
  FD_STEPS,
  FD_STOP,
  classifyPart,
  fillStep,
  inFdBand,
  requiredPart,
  sweepAdd,
  trayParts,
  visualFor,
} from './finaldrive-model.ts';

test('steps match the state config', () => {
  assert.deepEqual([...FD_STEPS], [...gameConfig.serviceSteps.final_drive]);
  assert.deepEqual(
    [...FD_STEPS],
    [...(gameConfig.stepGroups.final_drive[0] ?? [])],
  );
});

test('every step has gestures and the last one commits it', () => {
  for (const s of FD_STEPS) {
    const list = FD_GESTURES[s];
    assert.ok(list.length > 0);
    const done: string[] = FD_STEPS.slice(0, FD_STEPS.indexOf(s));
    for (let i = 0; i < list.length; i++) {
      const r = advance(FD_SPEC, done, i, list[i]!);
      if (i < list.length - 1)
        assert.deepEqual(r, { kind: 'next', substep: i + 1 });
      else assert.deepEqual(r, { kind: 'commit', step: s });
    }
  }
});

test('a finished gesture that is not due is stale', () => {
  assert.deepEqual(advance(FD_SPEC, [], 0, 'fill'), { kind: 'stale' });
  assert.deepEqual(advance(FD_SPEC, FD_STEPS, 0, 'sweep'), { kind: 'stale' });
  assert.equal(nextStep(FD_SPEC, FD_STEPS), null);
});

test('visual state follows the committed steps', () => {
  const none = visualFor([]);
  assert.equal(none.panelOpen, false);
  assert.equal(none.low, true);
  const seen = visualFor(['inspected']);
  assert.equal(seen.panelOpen, true);
  assert.equal(seen.level, FD_LOW);
  const filled = visualFor(['inspected', 'indicator_resolved']);
  assert.equal(filled.panelOpen, true);
  assert.equal(filled.low, false);
  assert.ok(inFdBand(filled.level));
  const closed = visualFor(FD_STEPS);
  assert.equal(closed.panelOpen, false);
  assert.ok(inFdBand(closed.level));
});

test('the low level is below the band and the stop is inside it', () => {
  assert.ok(FD_LOW < FD_BAND.lo);
  assert.ok(inFdBand(FD_STOP));
  assert.ok(!inFdBand(FD_LOW));
});

test('gear oil is right, engine oil is rejected, the lamp is not a container', () => {
  assert.equal(classifyPart('bottle_gear', 'place_bottle'), 'ok');
  assert.equal(
    classifyPart('bottle_engine', 'place_bottle'),
    'wrong_container',
  );
  assert.equal(classifyPart('lamp', 'place_bottle'), 'not_now');
  assert.equal(classifyPart('lamp', 'sweep'), 'ok');
  assert.equal(classifyPart('bottle_gear', 'sweep'), 'not_now');
  assert.equal(classifyPart('bottle_gear', 'fill'), 'not_now');
  assert.equal(classifyPart('bottle_gear', null), 'not_now');
});

test('tray parts and the glowing part', () => {
  assert.deepEqual(trayParts('sweep'), ['lamp']);
  assert.deepEqual(trayParts('place_bottle'), ['bottle_gear', 'bottle_engine']);
  assert.deepEqual(trayParts('fill'), []);
  assert.deepEqual(trayParts(null), []);
  assert.equal(requiredPart('place_bottle'), 'bottle_gear');
  assert.equal(requiredPart('read'), null);
});

test('sweep only counts inside the housing, both ways, and clamps', () => {
  assert.equal(sweepAdd(0, 100, false, 200), 0);
  const a = sweepAdd(0, 100, true, 200);
  assert.ok(a > 0 && a < 1);
  assert.equal(sweepAdd(0, -100, true, 200), a);
  assert.equal(sweepAdd(0.9, 5000, true, 200), 1);
  assert.equal(sweepAdd(0.5, Number.NaN, true, 200), 0.5);
  assert.equal(sweepAdd(0.5, 10, true, 0), 0.5);
  let p = 0;
  for (let i = 0; i < 20; i++) p = sweepAdd(p, 40, true, 200);
  assert.equal(p, 1);
});

test('fill rises, stops at the stop, never overfills', () => {
  let level = FD_LOW;
  let done = false;
  for (let i = 0; i < 400 && !done; i++)
    ({ level, done } = fillStep(level, 0.016, 0.3));
  assert.ok(done);
  assert.ok(Math.abs(level - FD_STOP) < 1e-9);
  assert.equal(fillStep(level, 5, 5).level, FD_STOP);
  assert.equal(fillStep(0.3, -1, 1).level, 0.3);
  assert.equal(fillStep(0.3, 1, 0).level, 0.3);
  assert.equal(fillStep(9, 1, 1).level, FD_STOP);
});
