import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Player, MOVE_RAMP_S } from './controller.ts';

const bounds = { minX: -50, maxX: 50, minZ: -50, maxZ: 50 };
const make = () =>
  new Player({ radius: 0.3, eye: 1.65, speed: 2 }, [], bounds);

test('walking speed ramps up over about 80 ms and back to zero', () => {
  const p = make();
  const dt = 1 / 60;
  const up: number[] = [];
  for (let i = 0; i < 10; i++) {
    p.move({ x: 0, z: 1 }, dt);
    up.push(p.speed());
  }
  assert.ok(up[0] > 0 && up[0] < 0.6, `first frame ${up[0]}`);
  for (let i = 1; i < 4; i++) assert.ok(up[i] > up[i - 1]);
  assert.ok(Math.abs(up[9] - 2) < 1e-9);
  // full speed after MOVE_RAMP_S
  assert.ok(up[Math.ceil(MOVE_RAMP_S / dt)] >= 2 - 1e-9);
  const down: number[] = [];
  for (let i = 0; i < 10; i++) {
    p.move({ x: 0, z: 0 }, dt);
    down.push(p.speed());
  }
  for (let i = 1; i < 4; i++) assert.ok(down[i] < down[i - 1]);
  assert.equal(down[9], 0);
});

test('it keeps gliding to a stop after the key is released, and halt() stops at once', () => {
  const p = make();
  for (let i = 0; i < 10; i++) p.move({ x: 0, z: 1 }, 1 / 60);
  const z = p.z;
  p.move({ x: 0, z: 0 }, 1 / 60);
  assert.ok(p.z < z, 'moved on the frame after release (forward is -Z)');
  p.halt();
  assert.equal(p.speed(), 0);
  const z2 = p.z;
  p.move({ x: 0, z: 0 }, 1 / 60);
  assert.equal(p.z, z2);
});

test('keyboard turn runs at 120 degrees per second after the ramp, left is positive yaw', () => {
  const p = make();
  const dt = 1 / 60;
  for (let i = 0; i < 60; i++) p.turn(1, dt);
  const deg = (p.yaw * 180) / Math.PI;
  // one second of turning, minus the small ramp loss (about 40 ms at half rate)
  assert.ok(deg > 114 && deg <= 120, `turned ${deg}`);
  const q = make();
  for (let i = 0; i < 30; i++) q.turn(-1, dt);
  assert.ok(q.yaw < 0);
  const r = make();
  r.turn(0, dt);
  assert.equal(r.yaw, 0);
});
