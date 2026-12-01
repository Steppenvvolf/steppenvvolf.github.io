import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  advance,
  currentGesture,
  gestureCount,
  mainButtonPlan,
  nextStep,
  stepIndex,
  stepRow,
} from './steps.ts';
import type { TaskSpec } from './steps.ts';

type S = 'a' | 'b' | 'c';
type G = 'a1' | 'b1' | 'b2' | 'c1';
const spec: TaskSpec<S, G> = {
  task: 'demo',
  steps: ['a', 'b', 'c'],
  gestures: { a: ['a1'], b: ['b1', 'b2'], c: ['c1'] },
};

test('next step skips committed steps and ignores unknown ids', () => {
  assert.equal(nextStep(spec, []), 'a');
  assert.equal(nextStep(spec, ['a', 'zzz']), 'b');
  assert.equal(nextStep(spec, ['a', 'b', 'c']), null);
  // Order is fixed by the spec, not by the order of the saved list.
  assert.equal(nextStep(spec, ['b']), 'a');
});

test('step index and row', () => {
  assert.equal(stepIndex(spec, 'c'), 2);
  assert.deepEqual(
    stepRow(spec, ['a']).map((r) => r.state),
    ['done', 'current', 'todo'],
  );
  assert.deepEqual(
    stepRow(spec, ['a', 'b', 'c']).map((r) => r.state),
    ['done', 'done', 'done'],
  );
});

test('current gesture follows the substep, null past the end', () => {
  assert.equal(currentGesture(spec, ['a'], 0), 'b1');
  assert.equal(currentGesture(spec, ['a'], 1), 'b2');
  assert.equal(currentGesture(spec, ['a'], 2), null);
  assert.equal(currentGesture(spec, ['a', 'b', 'c'], 0), null);
});

test('advance: next substep, commit on the last gesture, stale otherwise', () => {
  assert.deepEqual(advance(spec, [], 0, 'a1'), { kind: 'commit', step: 'a' });
  assert.deepEqual(advance(spec, ['a'], 0, 'b1'), { kind: 'next', substep: 1 });
  assert.deepEqual(advance(spec, ['a'], 1, 'b2'), {
    kind: 'commit',
    step: 'b',
  });
  // A gesture that is not the due one changes nothing.
  assert.deepEqual(advance(spec, ['a'], 0, 'b2'), { kind: 'stale' });
  assert.deepEqual(advance(spec, ['a', 'b', 'c'], 0, 'c1'), { kind: 'stale' });
});

test('main button: one gesture when assisted, the whole step otherwise', () => {
  const p = mainButtonPlan(spec, ['a'], 1, true);
  assert.equal(p.perGesture, true);
  assert.equal(p.gesture, 'b2');
  assert.equal(mainButtonPlan(spec, ['a'], 1, false).perGesture, false);
  assert.equal(mainButtonPlan(spec, ['a', 'b', 'c'], 0, true).none, true);
});

test('gesture count', () => {
  assert.equal(gestureCount(spec), 4);
});
