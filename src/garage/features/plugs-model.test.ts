import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameConfig } from '../content/garage.ts';
import {
  PLUG_GESTURES,
  SPECS,
  classifyPlugPart,
  gestureFor,
  nextKind,
  pickActive,
  plugTray,
  plugVisual,
  sideCount,
  sideDone,
  sideSteps,
  sideStepRow,
} from './plugs-model.ts';
import { advance } from './task-kit/steps.ts';

test('steps match the state config: two independent groups', () => {
  const g = gameConfig.stepGroups.spark_plugs;
  assert.equal(g.length, 2);
  assert.deepEqual(sideSteps('left'), [...(g[0] ?? [])]);
  assert.deepEqual(sideSteps('right'), [...(g[1] ?? [])]);
  assert.deepEqual(
    [...sideSteps('left'), ...sideSteps('right')],
    [...gameConfig.serviceSteps.spark_plugs],
  );
});

test('cylinders are independent', () => {
  const right = sideSteps('right');
  assert.equal(nextKind('left', right), 'removed');
  assert.equal(nextKind('right', right), null);
  assert.equal(sideDone('right', right), true);
  assert.equal(sideDone('left', right), false);
  // Another cylinder's steps never move this cylinder on.
  assert.equal(nextKind('left', ['right_removed']), 'removed');
});

test('gestures of each step', () => {
  assert.deepEqual(
    [...PLUG_GESTURES.removed],
    ['pull_lead', 'equip', 'unscrew'],
  );
  assert.equal(gestureFor('left', [], 0), 'pull_lead');
  assert.equal(gestureFor('left', ['left_removed'], 0), 'place_new');
  assert.equal(gestureFor('left', ['left_removed'], 1), 'screw_in');
  assert.equal(gestureFor('right', sideSteps('right'), 0), null);
  assert.deepEqual(advance(SPECS.left, [], 2, 'unscrew'), {
    kind: 'commit',
    step: 'left_removed',
  });
  assert.deepEqual(advance(SPECS.left, [], 0, 'pull_lead'), {
    kind: 'next',
    substep: 1,
  });
  assert.deepEqual(advance(SPECS.left, [], 0, 'unscrew'), { kind: 'stale' });
});

test('active cylinder: preferred while open, else the other, else none', () => {
  assert.equal(pickActive('left', []), 'left');
  assert.equal(pickActive('right', []), 'right');
  assert.equal(pickActive('left', sideSteps('left')), 'right');
  assert.equal(
    pickActive('left', [...sideSteps('left'), ...sideSteps('right')]),
    null,
  );
});

test('visual state of one cylinder', () => {
  assert.deepEqual(plugVisual('left', []), {
    oldIn: true,
    newIn: false,
    bootOn: true,
  });
  assert.deepEqual(plugVisual('left', ['left_removed']), {
    oldIn: false,
    newIn: false,
    bootOn: false,
  });
  assert.deepEqual(plugVisual('left', ['left_removed', 'left_replaced']), {
    oldIn: false,
    newIn: true,
    bootOn: false,
  });
  assert.deepEqual(plugVisual('left', sideSteps('left')), {
    oldIn: false,
    newIn: true,
    bootOn: true,
  });
  // The right side is untouched by left steps.
  assert.deepEqual(plugVisual('right', sideSteps('left')), {
    oldIn: true,
    newIn: false,
    bootOn: true,
  });
});

test('tray per step', () => {
  assert.deepEqual(plugTray('left', []), [
    'socket_plug',
    'socket_wide',
    'plug_new',
    'plug_long',
  ]);
  assert.deepEqual(plugTray('left', ['left_removed']), [
    'socket_plug',
    'socket_wide',
    'plug_old',
    'plug_new',
    'plug_long',
  ]);
  assert.deepEqual(plugTray('left', ['left_removed', 'left_replaced']), [
    'plug_old',
  ]);
});

test('part verdicts: look alikes are wrong parts, never silent', () => {
  assert.equal(classifyPlugPart('socket_plug', 'left', []).kind, 'ok');
  assert.equal(classifyPlugPart('socket_wide', 'left', []).kind, 'wrong_part');
  assert.equal(classifyPlugPart('plug_new', 'left', []).kind, 'wrong_order');
  assert.equal(
    classifyPlugPart('plug_new', 'left', ['left_removed']).kind,
    'ok',
  );
  assert.equal(
    classifyPlugPart('plug_long', 'left', ['left_removed']).kind,
    'wrong_part',
  );
  assert.equal(
    classifyPlugPart('plug_old', 'left', ['left_removed']).kind,
    'worn',
  );
  assert.equal(
    classifyPlugPart('socket_plug', 'left', sideSteps('left')).kind,
    'wrong_order',
  );
});

test('counts and row', () => {
  assert.equal(sideCount('left', ['left_removed', 'right_removed']), 1);
  assert.deepEqual(
    sideStepRow('left', ['left_removed']).map((r) => r.state),
    ['done', 'current', 'todo'],
  );
});
