import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameConfig } from '../content/garage.ts';
import {
  ACTIONS,
  CHECKS,
  GAUGE_TARGET,
  GAUGE_ZONE,
  MIRROR_LIMIT,
  MIRROR_START,
  actionsLeft,
  checkComplete,
  checkOf,
  dragMirror,
  holdStep,
  inGreen,
  mirrorAligned,
  needleAt,
  needleDeg,
  pickCheck,
  remainingChecks,
  twistProgress,
} from './safety-model.ts';
import type { ActionId } from './safety-model.ts';

test('checks match the state config', () => {
  assert.deepEqual([...CHECKS], [...gameConfig.serviceSteps.safety]);
});

test('every action belongs to exactly one check', () => {
  const all = CHECKS.flatMap((c) => [...ACTIONS[c]]);
  assert.equal(new Set(all).size, all.length);
  for (const c of CHECKS)
    for (const a of ACTIONS[c]) assert.equal(checkOf(a), c);
});

test('pickCheck keeps the wanted open check, else moves on and wraps', () => {
  assert.equal(pickCheck([], null), 'tires');
  assert.equal(pickCheck([], 'mirrors'), 'mirrors');
  assert.equal(pickCheck(['mirrors'], 'mirrors'), 'controls');
  assert.equal(pickCheck(['controls', 'tires'], 'controls'), 'brakes');
  assert.equal(pickCheck([...CHECKS], 'tires'), null);
  assert.deepEqual(remainingChecks(['lights', 'tires']), [
    'brakes',
    'mirrors',
    'controls',
  ]);
});

test('a check is complete when all its actions are done, in any order', () => {
  const s = new Set<ActionId>();
  assert.deepEqual(actionsLeft('controls', s), ['throttle', 'clutch', 'horn']);
  s.add('horn');
  s.add('throttle');
  assert.equal(checkComplete('controls', s), false);
  s.add('clutch');
  assert.equal(checkComplete('controls', s), true);
});

test('needle swings, overshoots, and settles inside the green zone', () => {
  assert.equal(needleAt(0), 0);
  assert.equal(needleAt(-1), 0);
  let max = 0;
  for (let t = 0; t < 1; t += 0.01) max = Math.max(max, needleAt(t));
  assert.ok(max > GAUGE_TARGET, 'overshoots once');
  assert.ok(Math.abs(needleAt(2) - GAUGE_TARGET) < 1e-3);
  assert.ok(inGreen(needleAt(2)));
  assert.ok(!inGreen(0));
  for (let t = 0; t < 2; t += 0.01) {
    const v = needleAt(t);
    assert.ok(v >= 0 && v <= 1);
  }
  assert.ok(needleDeg(0) < needleDeg(GAUGE_TARGET));
  assert.equal(needleDeg(0.5), 0);
  assert.ok(GAUGE_ZONE.lo < GAUGE_TARGET && GAUGE_TARGET < GAUGE_ZONE.hi);
});

test('mirrors start misaligned, drag clamps, alignment is generous', () => {
  for (const o of Object.values(MIRROR_START))
    assert.equal(mirrorAligned(o), false);
  assert.equal(mirrorAligned({ x: 0, y: 0 }), true);
  assert.equal(mirrorAligned({ x: 10, y: 10 }), true);
  const o = dragMirror({ x: 60, y: 0 }, 500, 500);
  assert.ok(Math.hypot(o.x, o.y) <= MIRROR_LIMIT + 1e-9);
  assert.deepEqual(dragMirror({ x: 5, y: 5 }, Number.NaN, 3), { x: 5, y: 5 });
  const m = dragMirror(MIRROR_START.mirror_l, -34, 24);
  assert.equal(mirrorAligned(m), true);
});

test('hold rises while held and eases back when let go', () => {
  let p = 0;
  for (let i = 0; i < 100; i++) p = holdStep(p, 0.016, true);
  assert.equal(p, 1);
  const q = holdStep(0.5, 0.1, false);
  assert.ok(q < 0.5 && q >= 0);
  assert.equal(holdStep(0.4, 0, true), 0.4);
  assert.equal(holdStep(0.4, -1, true), 0.4);
  assert.equal(holdStep(2, 0.1, false), holdStep(1, 0.1, false));
});

test('twist maps drag to progress and never leaves 0..1', () => {
  assert.equal(twistProgress(0, 100), 0);
  assert.equal(twistProgress(50, 100), 0.5);
  assert.equal(twistProgress(500, 100), 1);
  assert.equal(twistProgress(-40, 100), 0);
  assert.equal(twistProgress(10, 0), 0);
  assert.equal(twistProgress(Number.NaN, 100), 0);
});
