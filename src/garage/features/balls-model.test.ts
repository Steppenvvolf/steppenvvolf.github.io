import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GOAL, HOLDER, HOOP, HOOP_BOARD, HOOP_RIM, KICK, SOUTH_Z, goalScore, kickEligible, kickVelocity, seat, throwVelocity,
} from './balls-model.ts';
import type { KickInput } from './balls-model.ts';
import { COLLIDERS } from '../world/layout.ts';

const base: KickInput = { px: 0, pz: 0, yaw: 0, bx: 0, by: 0.11, bz: -0.8, radius: 0.11, speed: 0, held: false, handsFull: false };

test('kick rule: distance, angle, on the floor, hands empty', () => {
  assert.ok(kickEligible(base) > 0);
  // distance
  assert.equal(kickEligible({ ...base, bz: -1.19 }) > 0, true);
  assert.equal(kickEligible({ ...base, bz: -1.25 }), -1);
  assert.equal(kickEligible({ ...base, bz: -0.2 }), -1); // under the player
  // angle: behind, beside, 45 degrees off the view direction
  assert.equal(kickEligible({ ...base, bz: 0.8 }), -1);
  assert.equal(kickEligible({ ...base, bx: 0.8, bz: 0 }), -1);
  assert.equal(kickEligible({ ...base, bx: 0.57, bz: -0.57 }) > 0, true);
  // the view direction matters: yaw pi/2 looks west (-x)
  assert.equal(kickEligible({ ...base, yaw: Math.PI / 2, bx: -0.8, bz: 0 }) > 0, true);
  assert.equal(kickEligible({ ...base, yaw: Math.PI / 2, bx: 0, bz: -0.8 }), -1);
  // on the floor: a ball in a holder or in the air is not eligible
  assert.equal(kickEligible({ ...base, by: 1.5 }), -1);
  assert.equal(kickEligible({ ...base, by: 0.11 + KICK.floorSlack - 0.001 }) > 0, true);
  // moving fast or held
  assert.equal(kickEligible({ ...base, speed: 3 }), -1);
  assert.equal(kickEligible({ ...base, held: true }), -1);
  // hands full: a click throws, never kicks
  assert.equal(kickEligible({ ...base, handsFull: true }), -1);
});

test('kick is stronger than the walk-into nudge and the lift grows with the upward pitch', () => {
  const v = { x: 0, y: 0, z: 0 };
  kickVelocity(v, 'soccer', 0, 0);
  assert.ok(Math.hypot(v.x, v.z) > 2.5 * 2);
  assert.ok(v.z < 0 && Math.abs(v.x) < 1e-9);
  assert.ok(Math.abs(v.y - 1.2) < 1e-9);
  const lvl = v.y;
  kickVelocity(v, 'soccer', 0, 0.5);
  assert.ok(v.y > lvl);
  kickVelocity(v, 'soccer', 0, -0.5); // looking down: no negative lift
  assert.ok(Math.abs(v.y - 1.2) < 1e-9);
  kickVelocity(v, 'basket', 0, 0);
  assert.ok(Math.hypot(v.x, v.z) < 6.5 && Math.hypot(v.x, v.z) > 2.5);
  // horizontal direction follows yaw (east is -yaw... yaw pi/2 faces west)
  kickVelocity(v, 'soccer', Math.PI / 2, 0);
  assert.ok(v.x < -6 && Math.abs(v.z) < 1e-9);
});

test('throw: along the view with a slight upward arc', () => {
  const v = { x: 0, y: 0, z: 0 };
  throwVelocity(v, 0, 0);
  assert.ok(v.z < 0 && v.y > 0);
  assert.ok(Math.abs(Math.hypot(v.x, v.y, v.z) - 8.5) < 1e-9);
  throwVelocity(v, Math.PI, 0.3, 10, 0);
  assert.ok(v.z > 0 && Math.abs(v.x) < 1e-9);
  assert.ok(Math.abs(v.y - Math.sin(0.3) * 10) < 1e-9);
});

test('goal score: soccer ball, south wall, fast enough, inside the painted mouth', () => {
  const m = GOAL.mouth;
  const cx = (m.minX + m.maxX) / 2;
  assert.equal(goalScore('soccer', -1, 3, cx, 0.5), true);
  assert.equal(goalScore('basket', -1, 3, cx, 0.5), false);
  assert.equal(goalScore('soccer', -1, 1.0, cx, 0.5), false); // a roll against the wall
  assert.equal(goalScore('soccer', 1, 3, cx, 0.5), false); // another wall
  assert.equal(goalScore('soccer', -1, 3, m.minX - 0.1, 0.5), false); // beside the post
  assert.equal(goalScore('soccer', -1, 3, cx, m.maxY + 0.1), false); // over the bar
  assert.equal(goalScore('soccer', -1, 3, cx, m.minY - 0.04), false);
});

test('corner layout: holders at reach height, apart from the photo, plant, clock and goal; hoop above the photo', () => {
  for (const [kind, r] of [['basket', 0.12], ['soccer', 0.11]] as const) {
    const s = seat(kind, r);
    assert.ok(s.y >= 1.2 && s.y <= 1.6, `${kind} y ${s.y}`);
    assert.ok(Math.abs(s.z - (SOUTH_Z - HOLDER.ringZ)) < 1e-9);
    // photo frame 2.915 .. 3.685 x, 1.385 .. 1.815 y: holder (ring radius .1) stays clear
    assert.ok(s.x + 0.15 < 2.915);
    // clock (x 1.62..2.02, y 2.3..2.7) and goal top (1.10): ball top below the clock, ball bottom above the goal top
    assert.ok(s.y + r < 2.3);
    assert.ok(s.y - r > GOAL.height);
    // plant column x 1.9..2.3 reaches 1.1 m
    assert.ok(s.y - r > 1.1);
  }
  assert.ok(HOLDER.x.soccer - HOLDER.x.basket >= 0.35);
  // hoop: left of the clock (world +x), above the photo and the goal, board clear of the shelf (x >= 4.3), rim near clock height
  assert.ok(HOOP.x > 1.82 + 0.4);
  assert.ok(HOOP_BOARD.minY > 1.815);
  assert.ok(HOOP_BOARD.maxX < 4.3);
  assert.ok(Math.abs(HOOP_RIM.cy - 2.5) < 0.2);
  // the rim ring sits fully inside the room and clear of the shelf box and the plant
  assert.ok(HOOP_RIM.cz + HOOP_RIM.R < SOUTH_Z && HOOP_RIM.cz - HOOP_RIM.R > 3.0);
  for (const c of COLLIDERS) {
    const hitsRimLevel = c.height > HOOP_RIM.cy - 0.4;
    const overlapX = HOOP_RIM.cx + HOOP_RIM.R > c.minX && HOOP_RIM.cx - HOOP_RIM.R < c.maxX;
    const overlapZ = HOOP_RIM.cz + HOOP_RIM.R > c.minZ && HOOP_RIM.cz - HOOP_RIM.R < c.maxZ;
    assert.equal(hitsRimLevel && overlapX && overlapZ, false, `rim inside ${c.id}`);
  }
  // goal: between the shelf (x 4.3) and the plant (x 2.3), top under the photo frame
  assert.ok(GOAL.x - GOAL.width / 2 > 2.3 && GOAL.x + GOAL.width / 2 < 4.3);
  assert.ok(GOAL.height < 1.385);
  assert.ok(GOAL.mouth.minX > GOAL.x - GOAL.width / 2 && GOAL.mouth.maxX < GOAL.x + GOAL.width / 2);
});
