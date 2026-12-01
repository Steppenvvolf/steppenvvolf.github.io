import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aabbFromCenter,
  circleHitsAabb,
  isSpotFree,
  moveAndSlide,
  pushOutOfAabb,
  resolveCircle,
} from './collision.ts';
import type { Aabb2 } from './collision.ts';

const box: Aabb2 = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
const room: Aabb2 = { minX: -5, maxX: 5, minZ: -4.5, maxZ: 4.5 };
const R = 0.3;
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

test('aabbFromCenter builds the expected box', () => {
  assert.deepEqual(aabbFromCenter(1, 2, 2, 4), {
    minX: 0,
    maxX: 2,
    minZ: 0,
    maxZ: 4,
  });
});

test('circle overlap: inside, touching, apart, corner', () => {
  assert.equal(circleHitsAabb({ x: 0, z: 0 }, R, box), true);
  assert.equal(
    circleHitsAabb({ x: 1.3, z: 0 }, R, box),
    false,
    'touching is not a hit',
  );
  assert.equal(circleHitsAabb({ x: 1.29, z: 0 }, R, box), true);
  assert.equal(circleHitsAabb({ x: 2, z: 0 }, R, box), false);
  // Diagonal distance to the corner is about 0.283, inside the radius.
  assert.equal(circleHitsAabb({ x: 1.2, z: 1.2 }, R, box), true);
  assert.equal(circleHitsAabb({ x: 1.25, z: 1.25 }, R, box), false);
});

test('push out along a face keeps the other axis', () => {
  const p = pushOutOfAabb({ x: 1.1, z: 0.4 }, R, box);
  assert.ok(near(p.x, 1.3));
  assert.ok(near(p.z, 0.4));
});

test('push out from a corner moves along the diagonal', () => {
  const p = pushOutOfAabb({ x: 1.1, z: 1.1 }, R, box);
  assert.ok(near(Math.hypot(p.x - 1, p.z - 1), R));
  assert.ok(near(p.x, p.z));
});

test('a centre inside the box leaves through the nearest face', () => {
  const p = pushOutOfAabb({ x: 0.9, z: 0 }, R, box);
  assert.ok(near(p.x, 1.3));
  assert.equal(p.z, 0);
  const q = pushOutOfAabb({ x: 0, z: -0.95 }, R, box);
  assert.ok(near(q.z, -1.3));
});

test('no overlap returns the same position', () => {
  assert.deepEqual(pushOutOfAabb({ x: 3, z: 3 }, R, box), { x: 3, z: 3 });
});

test('moving straight into a wall stops at the wall', () => {
  const p = moveAndSlide({ x: 2, z: 0 }, { x: -2, z: 0 }, R, [box], room);
  assert.ok(near(p.x, 1.3, 1e-6));
  assert.ok(near(p.z, 0));
});

test('moving diagonally into a wall slides along it', () => {
  const p = moveAndSlide({ x: 1.3, z: 0 }, { x: -0.5, z: 0.5 }, R, [box], room);
  assert.ok(near(p.x, 1.3, 1e-6), 'blocked axis holds');
  assert.ok(near(p.z, 0.5, 1e-6), 'free axis keeps its full travel');
});

test('a long step cannot tunnel through a thin box', () => {
  const thin: Aabb2 = { minX: -0.05, maxX: 0.05, minZ: -3, maxZ: 3 };
  const p = moveAndSlide({ x: 1, z: 0 }, { x: -4, z: 0 }, R, [thin], room);
  assert.ok(p.x >= 0.05 + R - 1e-6, `stayed on the starting side, got ${p.x}`);
});

test('room bounds clamp the circle inside the walls', () => {
  const p = moveAndSlide({ x: 4.5, z: 4 }, { x: 3, z: 3 }, R, [], room);
  assert.ok(near(p.x, 5 - R));
  assert.ok(near(p.z, 4.5 - R));
});

test('an inside corner between two boxes settles without overlap', () => {
  const a: Aabb2 = { minX: -2, maxX: 0, minZ: -2, maxZ: 0 };
  const b: Aabb2 = { minX: 0, maxX: 2, minZ: -2, maxZ: -1 };
  const p = resolveCircle({ x: 0.1, z: -0.9 }, R, [a, b]);
  assert.equal(circleHitsAabb(p, R, a), false);
  assert.equal(circleHitsAabb(p, R, b), false);
});

test('zero movement is stable', () => {
  assert.deepEqual(
    moveAndSlide({ x: 3, z: 3 }, { x: 0, z: 0 }, R, [box], room),
    { x: 3, z: 3 },
  );
});

test('isSpotFree respects bounds and boxes', () => {
  assert.equal(isSpotFree({ x: 3, z: 3 }, R, [box], room), true);
  assert.equal(isSpotFree({ x: 0, z: 0 }, R, [box], room), false);
  assert.equal(isSpotFree({ x: 4.9, z: 0 }, R, [box], room), false);
});
