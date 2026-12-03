import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameConfig } from '../content/garage.ts';
import { OIL_STOP } from './oil-math.ts';
import {
  GESTURES,
  OIL_STEPS,
  PAN_FULL,
  START_LEVEL,
  cameraFor,
  classifyChip,
  doneSet,
  impliedStep,
  nextOilStep,
  requiredPart,
  stepRow,
  trayParts,
  visualFor,
} from './oil-model.ts';

const upTo = (n: number) => OIL_STEPS.slice(0, n);

test('step order matches the state config exactly', () => {
  assert.deepEqual([...OIL_STEPS], [...gameConfig.serviceSteps.oil_filter]);
  assert.deepEqual(
    [...OIL_STEPS],
    [...(gameConfig.stepGroups.oil_filter[0] ?? [])],
  );
});

test('every step has gestures and the last one commits it', () => {
  for (const s of OIL_STEPS) assert.ok(GESTURES[s].length >= 1, s);
  assert.deepEqual(
    [...GESTURES.old_filter_removed],
    ['unscrew_old', 'lift_old'],
  );
  assert.deepEqual([...GESTURES.new_filter_seated], ['place_new', 'turn_new']);
  assert.deepEqual(
    [...GESTURES.refilled],
    ['open_cap', 'place_bottle', 'pour'],
  );
});

test('nextOilStep walks the order and ends with null', () => {
  assert.equal(nextOilStep([]), 'pan_placed');
  assert.equal(nextOilStep(upTo(3)), 'new_filter_seated');
  assert.equal(nextOilStep(upTo(8)), null);
  // Unknown ids are ignored, never trusted.
  assert.equal(nextOilStep(['nope', 'pan_placed']), 'drained');
  assert.equal(doneSet(['x']).size, 0);
});

test('visual state at the start', () => {
  const v = visualFor([]);
  assert.deepEqual(v, {
    panPlaced: false,
    panFill: 0,
    drainOpen: false,
    oldFilterOn: true,
    newFilterOn: false,
    capOpen: false,
    level: START_LEVEL,
  });
});

test('visual state after 3 steps (reload mid task): pan placed and full, old filter gone', () => {
  const v = visualFor(upTo(3));
  assert.equal(v.panPlaced, true);
  assert.equal(v.panFill, PAN_FULL);
  assert.equal(v.drainOpen, true);
  assert.equal(v.oldFilterOn, false);
  assert.equal(v.newFilterOn, false);
  assert.equal(v.level, 0);
  assert.equal(v.capOpen, false);
});

test('visual state through the second half', () => {
  const a = visualFor(upTo(4));
  assert.equal(a.newFilterOn, true);
  assert.equal(a.drainOpen, true);
  const b = visualFor(upTo(5));
  assert.equal(b.drainOpen, false);
  assert.equal(b.level, 0);
  const c = visualFor(upTo(6));
  assert.equal(c.capOpen, true);
  assert.equal(c.level, OIL_STOP);
  const d = visualFor(upTo(7));
  assert.equal(d.capOpen, false);
  assert.equal(d.panPlaced, true);
  const e = visualFor(upTo(8));
  assert.equal(e.panPlaced, false);
  assert.equal(e.panFill, PAN_FULL);
  assert.equal(e.newFilterOn, true);
  assert.equal(e.oldFilterOn, false);
});

test('tray: the pan is a choice until placed, the new filter until seated', () => {
  assert.ok(trayParts([]).includes('pan'));
  assert.ok(!trayParts(upTo(1)).includes('pan'));
  assert.ok(trayParts(upTo(8)).includes('pan'));
  assert.ok(trayParts(upTo(3)).includes('filter_old'));
  assert.ok(!trayParts(upTo(2)).includes('filter_old'));
  assert.ok(trayParts(upTo(3)).includes('filter_new'));
  assert.ok(!trayParts(upTo(4)).includes('filter_new'));
  const first = trayParts([]);
  // The correct filter is not first, so the wrong ones are real choices.
  assert.notEqual(
    first.find((p) => p.startsWith('filter')),
    'filter_new',
  );
  assert.ok(first.includes('bottle_gear') && first.includes('bottle_oil'));
});

test('required part per step', () => {
  assert.equal(requiredPart('pan_placed'), 'pan');
  assert.equal(requiredPart('drained'), 'ratchet');
  assert.equal(requiredPart('old_filter_removed'), 'ratchet');
  assert.equal(requiredPart('new_filter_seated'), 'filter_new');
  assert.equal(requiredPart('fastener_closed'), 'ratchet');
  assert.equal(requiredPart('refilled'), 'bottle_oil');
  assert.equal(requiredPart('cap_closed'), null);
  assert.equal(requiredPart('pan_returned'), 'pan');
});

test('impliedStep follows what is done', () => {
  assert.equal(impliedStep('pan', []), 'pan_placed');
  assert.equal(impliedStep('pan', upTo(1)), 'pan_returned');
  assert.equal(impliedStep('ratchet', []), 'drained');
  assert.equal(impliedStep('ratchet', upTo(2)), 'old_filter_removed');
  assert.equal(impliedStep('ratchet', upTo(4)), 'fastener_closed');
  assert.equal(impliedStep('ratchet', upTo(5)), null);
  assert.equal(impliedStep('filter_box', []), null);
});

test('classifyChip: right part, look alike, and wrong order', () => {
  assert.deepEqual(classifyChip('pan', []), { kind: 'ok' });
  assert.deepEqual(classifyChip('ratchet', []), {
    kind: 'wrong_order',
    implied: 'drained',
  });
  assert.deepEqual(classifyChip('bottle_oil', []), {
    kind: 'wrong_order',
    implied: 'refilled',
  });
  assert.deepEqual(classifyChip('filter_box', upTo(3)), { kind: 'wrong_part' });
  assert.deepEqual(classifyChip('filter_slim', upTo(3)), {
    kind: 'wrong_part',
  });
  assert.deepEqual(classifyChip('filter_new', upTo(3)), { kind: 'ok' });
  assert.deepEqual(classifyChip('bottle_gear', upTo(5)), {
    kind: 'wrong_part',
  });
  assert.deepEqual(classifyChip('bottle_oil', upTo(5)), { kind: 'ok' });
  assert.equal(classifyChip('bottle_gear', []).kind, 'wrong_order');
  assert.equal(classifyChip('filter_old', upTo(3)).kind, 'wrong_order');
  assert.equal(classifyChip('pan', upTo(8)).kind, 'wrong_order');
});

test('camera moves to the filler cap for the refill and the cap', () => {
  assert.equal(cameraFor('pan_placed'), 'side');
  assert.equal(cameraFor('drained'), 'drain');
  assert.equal(cameraFor('fastener_closed'), 'drain');
  assert.equal(cameraFor('refilled'), 'cap');
  assert.equal(cameraFor('cap_closed'), 'cap');
  assert.equal(cameraFor('pan_returned'), 'side');
  assert.equal(cameraFor(null), 'side');
});

test('stepRow marks done, current and todo', () => {
  const row = stepRow(upTo(2));
  assert.deepEqual(
    row.map((r) => r.state),
    ['done', 'done', 'current', 'todo', 'todo', 'todo', 'todo', 'todo'],
  );
  assert.ok(stepRow(upTo(8)).every((r) => r.state === 'done'));
});
