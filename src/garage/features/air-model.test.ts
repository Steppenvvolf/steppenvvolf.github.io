import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameConfig } from '../content/garage.ts';
import {
  AIR_GESTURES,
  AIR_SPEC,
  AIR_STEPS,
  START_FLIP,
  airGestureAt,
  airStepRow,
  airTray,
  airVisual,
  classifyAirPart,
  latchesDone,
  nextAirStep,
  seatVerdict,
  toggleFlip,
} from './air-model.ts';
import { advance } from './task-kit/steps.ts';

const upTo = (n: number) => AIR_STEPS.slice(0, n);

test('steps match the state config', () => {
  assert.deepEqual([...AIR_STEPS], [...gameConfig.serviceSteps.air_cleaner]);
  assert.deepEqual(
    [...AIR_STEPS],
    [...(gameConfig.stepGroups.air_cleaner[0] ?? [])],
  );
  assert.equal(gameConfig.stepGroups.air_cleaner.length, 1);
});

test('two latch taps open the cover, two close it', () => {
  assert.deepEqual(
    [...AIR_GESTURES.cover_open],
    ['latch', 'latch', 'pull_cover'],
  );
  assert.deepEqual(
    [...AIR_GESTURES.cover_closed],
    ['place_cover', 'latch', 'latch'],
  );
});

test('next step and the due gesture', () => {
  assert.equal(nextAirStep([]), 'cover_open');
  assert.equal(nextAirStep(upTo(4)), null);
  assert.equal(airGestureAt([], 0), 'latch');
  assert.equal(airGestureAt([], 2), 'pull_cover');
  assert.equal(airGestureAt(upTo(3), 0), 'place_cover');
  assert.equal(airGestureAt(upTo(4), 0), null);
});

test('the step machine commits only after the last gesture', () => {
  const g = (sub: number, done: string[], fin: Parameters<typeof advance>[3]) =>
    advance(AIR_SPEC, done, sub, fin);
  assert.deepEqual(g(0, [], 'latch'), { kind: 'next', substep: 1 });
  assert.deepEqual(g(1, [], 'latch'), { kind: 'next', substep: 2 });
  assert.deepEqual(g(2, [], 'pull_cover'), {
    kind: 'commit',
    step: 'cover_open',
  });
  assert.deepEqual(g(0, [], 'pull_cover'), { kind: 'stale' });
});

test('visual state per step', () => {
  assert.deepEqual(airVisual([]), {
    coverOn: true,
    oldElementOn: true,
    newElementOn: false,
  });
  assert.deepEqual(airVisual(upTo(1)), {
    coverOn: false,
    oldElementOn: true,
    newElementOn: false,
  });
  assert.deepEqual(airVisual(upTo(2)), {
    coverOn: false,
    oldElementOn: false,
    newElementOn: false,
  });
  assert.deepEqual(airVisual(upTo(3)), {
    coverOn: false,
    oldElementOn: false,
    newElementOn: true,
  });
  assert.deepEqual(airVisual(upTo(4)), {
    coverOn: true,
    oldElementOn: false,
    newElementOn: true,
  });
});

test('tray holds the cover only while it is off, the old element after removal', () => {
  assert.deepEqual(airTray([]), ['filter_new']);
  assert.deepEqual(airTray(upTo(1)), ['cover', 'filter_new']);
  assert.deepEqual(airTray(upTo(2)), ['cover', 'filter_old', 'filter_new']);
  assert.deepEqual(airTray(upTo(3)), ['cover', 'filter_old']);
  assert.deepEqual(airTray(upTo(4)), ['filter_old']);
});

test('part verdicts', () => {
  assert.equal(classifyAirPart('filter_new', upTo(2)).kind, 'ok');
  assert.equal(classifyAirPart('filter_new', upTo(1)).kind, 'wrong_order');
  assert.equal(classifyAirPart('filter_old', upTo(2)).kind, 'worn');
  assert.equal(classifyAirPart('cover', upTo(3)).kind, 'ok');
  assert.equal(classifyAirPart('cover', upTo(1)).kind, 'wrong_order');
});

test('orientation: starts turned over, flips, assist aligns', () => {
  assert.equal(START_FLIP, 1);
  assert.equal(toggleFlip(1), 0);
  assert.equal(toggleFlip(0), 1);
  assert.equal(seatVerdict(0, false).kind, 'seat');
  assert.equal(seatVerdict(1, false).kind, 'ghost');
  assert.equal(seatVerdict(1, true).kind, 'seat');
});

test('latch progress inside the two latch steps', () => {
  assert.equal(latchesDone(0, 'cover_open'), 0);
  assert.equal(latchesDone(1, 'cover_open'), 1);
  assert.equal(latchesDone(2, 'cover_open'), 2);
  assert.equal(latchesDone(1, 'cover_closed'), 0);
  assert.equal(latchesDone(2, 'cover_closed'), 1);
  assert.equal(latchesDone(0, 'new_seated'), 0);
});

test('row shows done, current and todo', () => {
  assert.deepEqual(
    airStepRow(upTo(1)).map((r) => r.state),
    ['done', 'current', 'todo', 'todo'],
  );
});
