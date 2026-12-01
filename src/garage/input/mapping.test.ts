import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONTROLS,
  PITCH_LIMIT,
  actionFor,
  applyLook,
  LOCK_RETRY_MS,
  isEditableTarget,
  isMetaKeyCode,
  joystickVector,
  keyInScope,
  lockRetryAt,
  moveKeyFor,
  moveVector,
  shouldHandleGameKey,
  worldMove,
} from './mapping.ts';
import type { MoveKey } from './mapping.ts';

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;
const held = (...k: MoveKey[]) => new Set<MoveKey>(k);

test('WASD and arrows map to the same move keys', () => {
  assert.equal(moveKeyFor('KeyW'), 'forward');
  assert.equal(moveKeyFor('ArrowUp'), 'forward');
  assert.equal(moveKeyFor('KeyA'), 'left');
  assert.equal(moveKeyFor('ArrowRight'), 'right');
  assert.equal(moveKeyFor('KeyE'), null);
});

test('a control map without a key ignores it', () => {
  const map = { ...DEFAULT_CONTROLS, move: ['KeyW'] };
  assert.equal(moveKeyFor('KeyW', map), 'forward');
  assert.equal(moveKeyFor('ArrowUp', map), null);
});

test('actions: E, Q, Escape, N, P, R and nothing for Tab', () => {
  assert.equal(actionFor('KeyE'), 'interact');
  assert.equal(actionFor('KeyQ'), 'back');
  assert.equal(actionFor('Escape'), 'escape');
  assert.equal(actionFor('KeyN'), 'notebook');
  assert.equal(actionFor('KeyP'), 'pause');
  assert.equal(actionFor('KeyR'), 'rotate');
  assert.equal(actionFor('Tab'), null, 'Tab stays native focus');
});

test('diagonal movement is normalized', () => {
  const v = moveVector(held('forward', 'right'));
  assert.ok(near(Math.hypot(v.x, v.z), 1));
  assert.ok(near(v.x, Math.SQRT1_2));
  assert.deepEqual(moveVector(held('forward')), { x: 0, z: 1 });
});

test('opposite keys cancel and nothing held is zero', () => {
  assert.deepEqual(moveVector(held('left', 'right')), { x: 0, z: 0 });
  assert.deepEqual(moveVector(held('forward', 'back', 'left')), {
    x: -1,
    z: 0,
  });
  assert.deepEqual(moveVector(held()), { x: 0, z: 0 });
});

test('joystick: dead zone, direction and clamp', () => {
  assert.deepEqual(joystickVector(2, 2, 50), { x: 0, z: 0 });
  const up = joystickVector(0, -50, 50);
  assert.ok(near(up.x, 0) && near(up.z, 1), 'screen up is forward');
  const far = joystickVector(200, 0, 50);
  assert.ok(near(far.x, 1) && near(far.z, 0), 'length clamps to 1');
  const half = joystickVector(25, 0, 50);
  assert.ok(
    half.x > 0 && half.x < 0.5,
    'response is rescaled past the dead zone',
  );
  assert.deepEqual(joystickVector(10, 10, 0), { x: 0, z: 0 });
});

test('world move: yaw 0 walks north, quarter turns rotate it', () => {
  const n = worldMove({ x: 0, z: 1 }, 0);
  assert.ok(near(n.x, 0) && near(n.z, -1));
  const e = worldMove({ x: 1, z: 0 }, 0);
  assert.ok(near(e.x, 1) && near(e.z, 0), 'strafe right at yaw 0 is east');
  const w = worldMove({ x: 0, z: 1 }, Math.PI / 2);
  assert.ok(
    near(w.x, -1, 1e-9) && near(w.z, 0, 1e-9),
    'yaw +90 deg faces west',
  );
});

test('editable targets keep their keys', () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableTarget({ tagName: 'select' }), true);
  assert.equal(isEditableTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(
    isEditableTarget({ tagName: 'DIV', isContentEditable: true }),
    true,
  );
  assert.equal(isEditableTarget({ tagName: 'BUTTON' }), false);
  assert.equal(isEditableTarget(null), false);
});

test('game keys are ignored in fields, in modals and with chords', () => {
  const base = { target: { tagName: 'CANVAS' }, modalOpen: false };
  assert.equal(shouldHandleGameKey(base), true);
  assert.equal(shouldHandleGameKey({ ...base, modalOpen: true }), false);
  assert.equal(
    shouldHandleGameKey({ ...base, target: { tagName: 'INPUT' } }),
    false,
  );
  assert.equal(shouldHandleGameKey({ ...base, ctrlKey: true }), false);
  assert.equal(shouldHandleGameKey({ ...base, metaKey: true }), false);
  assert.equal(shouldHandleGameKey({ target: null, modalOpen: false }), true);
});

test('look: direction, invert, pitch clamp and yaw wrap', () => {
  const r = applyLook(0, 0, 100, 0, 1, false);
  assert.ok(r.yaw < 0, 'mouse right turns right');
  const d = applyLook(0, 0, 0, 100, 1, false);
  assert.ok(d.pitch < 0, 'mouse down looks down');
  const inv = applyLook(0, 0, 0, 100, 1, true);
  assert.ok(inv.pitch > 0, 'inverted');
  assert.ok(near(applyLook(0, 0, 0, -1e6, 1, false).pitch, PITCH_LIMIT));
  assert.ok(near(applyLook(0, 0, 0, 1e6, 1, false).pitch, -PITCH_LIMIT));
  const wrapped = applyLook(Math.PI - 0.01, 0, -100, 0, 1, false).yaw;
  assert.ok(wrapped >= -Math.PI && wrapped <= Math.PI);
  const fast = applyLook(0, 0, 100, 0, 2, false);
  assert.ok(near(fast.yaw, r.yaw * 2), 'sensitivity scales linearly');
});

test('Meta keys are recognised so held keys can be dropped (macOS sends no keyup under Cmd)', () => {
  assert.equal(isMetaKeyCode('MetaLeft'), true);
  assert.equal(isMetaKeyCode('MetaRight'), true);
  assert.equal(isMetaKeyCode('KeyW'), false);
  assert.equal(isMetaKeyCode('ControlLeft'), false);
});

test('keys inside the game always count, page level keys only while the game owns the keyboard', () => {
  assert.equal(
    keyInScope({ insideRoot: true, isPageLevel: false, gameOwnsKeys: false }),
    true,
  );
  assert.equal(
    keyInScope({ insideRoot: false, isPageLevel: true, gameOwnsKeys: true }),
    true,
  );
  assert.equal(
    keyInScope({ insideRoot: false, isPageLevel: true, gameOwnsKeys: false }),
    false,
    'clicking page text in an embed hands arrows and scrolling back to the page',
  );
  assert.equal(
    keyInScope({ insideRoot: false, isPageLevel: false, gameOwnsKeys: true }),
    false,
  );
});

test('pointer lock retry: soon after a lock that worked, never for one that never did', () => {
  assert.equal(lockRetryAt(1000, true), 1000 + LOCK_RETRY_MS);
  assert.equal(lockRetryAt(1000, false), Number.POSITIVE_INFINITY);
  assert.ok(
    LOCK_RETRY_MS > 1000,
    'longer than the browser cooldown after Escape',
  );
});
