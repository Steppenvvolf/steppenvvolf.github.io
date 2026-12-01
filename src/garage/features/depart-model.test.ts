import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  apply,
  cfg,
  entered,
  equipDone,
  packDone,
  preflightDone,
  serviceDone,
} from '../state/testkit.ts';
import {
  BEATS,
  FIRING,
  RIDE,
  afterControl,
  axleCrossing,
  canRide,
  controlFor,
  curtainPoint,
  cycleSeconds,
  doorClear,
  doorGap,
  leanFor,
  preflightReport,
  pulseRate,
  rideDistance,
  ridePose,
  rideSpeed,
  wedgeLength,
} from './depart-model.ts';
import type { CurtainShape } from './depart-model.ts';

test('report: a fresh run misses everything and is not ready', () => {
  const r = preflightReport(entered(), cfg);
  assert.equal(r.ready, false);
  assert.equal(r.signed, false);
  assert.ok(r.missing.length >= 10);
  assert.deepEqual(
    r.groups.map((g) => g.id),
    ['service', 'wash', 'dry', 'equip', 'pack', 'strap', 'helmet', 'gloves'],
  );
  for (const g of r.groups) assert.equal(g.ok, false);
});

test('report: service done ticks only the service line', () => {
  const r = preflightReport(serviceDone(), cfg);
  const by = Object.fromEntries(r.groups.map((g) => [g.id, g]));
  assert.equal(by.service?.ok, true);
  assert.equal(by.wash?.ok, false);
  assert.equal(r.ready, false);
});

test('report: gear fitted but nothing packed names every essential, the strap and the worn gear', () => {
  const r = preflightReport(equipDone(), cfg);
  const ids = r.missing.map((m) => m.id);
  assert.ok(ids.includes('helmet'));
  assert.ok(ids.includes('gloves'));
  assert.ok(ids.includes('rack_secured'));
  assert.ok(ids.includes('water'));
  assert.equal(r.ready, false);
  const pack = r.groups.find((g) => g.id === 'pack');
  assert.equal(pack?.station, 'packing');
  assert.equal(pack?.done, 0);
});

test('report: everything packed is ready, signing flips signed', () => {
  const ready = preflightReport(packDone(), cfg);
  assert.equal(ready.ready, true);
  assert.equal(ready.signed, false);
  assert.equal(ready.missing.length, 0);
  const signed = preflightReport(preflightDone(), cfg);
  assert.equal(signed.ready, true);
  assert.equal(signed.signed, true);
});

test('report: taking the helmet off again blocks on the helmet line, not on the gloves', () => {
  const s = apply(packDone(), { type: 'UNWEAR', item: 'helmet' });
  const r = preflightReport(s, cfg);
  assert.equal(r.ready, false);
  assert.ok(r.missing.some((m) => m.id === 'helmet'));
  assert.ok(!r.missing.some((m) => m.id === 'gloves'));
  assert.equal(r.groups.find((g) => g.id === 'helmet')?.ok, false);
  assert.equal(r.groups.find((g) => g.id === 'gloves')?.ok, true);
});

test('report: an unstrapped rack blocks on its own line', () => {
  const s = apply(equipDone(), { type: 'AUTO_PACK' });
  const r = preflightReport(s, cfg);
  assert.deepEqual(
    r.missing.map((m) => m.id),
    ['rack_secured'],
  );
  assert.equal(r.ready, false);
});

test('controls: no ignition is offered while anything is missing', () => {
  const missing = preflightReport(equipDone(), cfg);
  assert.equal(controlFor('walk', missing), null);
  const ready = preflightReport(packDone(), cfg);
  assert.equal(controlFor('walk', ready), 'sign');
  const signed = preflightReport(preflightDone(), cfg);
  assert.equal(controlFor('walk', signed), 'mount');
});

test('controls: key, run, start, door, go in that order, nothing while a clip plays', () => {
  const r = preflightReport(preflightDone(), cfg);
  assert.equal(controlFor('mount', r), null);
  assert.equal(controlFor('key', r), 'key');
  assert.equal(afterControl('key'), 'run');
  assert.equal(controlFor('run', r), 'run');
  assert.equal(afterControl('run'), 'start');
  assert.equal(controlFor('start', r), 'start');
  assert.equal(afterControl('start'), 'door');
  assert.equal(controlFor('door', r), 'door');
  assert.equal(afterControl('door'), 'opening');
  assert.equal(controlFor('opening', r), null);
  assert.equal(controlFor('ready', r), 'go');
  assert.equal(afterControl('go'), 'ride');
  assert.equal(controlFor('ride', r), null);
  assert.ok(BEATS.indexOf('opening') < BEATS.indexOf('ready'));
});

test('door: the bike may move only when fully open, latched, engine running, at the ready beat', () => {
  assert.equal(doorClear({ open: 1, latched: true }), true);
  assert.equal(doorClear({ open: 0.999, latched: true }), false);
  assert.equal(doorClear({ open: 1, latched: false }), false);
  assert.equal(canRide('ready', { open: 1, latched: true }, true), true);
  assert.equal(canRide('ready', { open: 1, latched: true }, false), false);
  assert.equal(canRide('opening', { open: 1, latched: true }, true), false);
  assert.equal(canRide('ready', { open: 0.5, latched: false }, true), false);
});

test('ride: distance grows monotonically from 0 to the path length', () => {
  assert.equal(rideDistance(0), 0);
  assert.ok(Math.abs(rideDistance(1) - RIDE.length) < 1e-9);
  let last = 0;
  for (let i = 1; i <= 100; i++) {
    const d = rideDistance(i / 100);
    assert.ok(d > last);
    last = d;
  }
  assert.equal(rideDistance(-1), 0);
  assert.equal(rideDistance(2), RIDE.length);
});

test('ride: speed is the derivative of distance and starts from rest', () => {
  assert.equal(rideSpeed(0), 0);
  for (const p of [0.1, 0.4, 0.7, 0.95]) {
    const h = 1e-4;
    const num =
      (rideDistance(p + h) - rideDistance(p - h)) / (2 * h) / RIDE.seconds;
    assert.ok(Math.abs(num - rideSpeed(p)) < 1e-3, `p=${p}`);
  }
  assert.ok(rideSpeed(1) > 5 && rideSpeed(1) < 9);
});

test('ride: the path leaves straight through the door and bends right without a kink', () => {
  const a = ridePose(2);
  assert.deepEqual([a.x, a.z, a.yaw], [0, -2, 0]);
  const before = ridePose(RIDE.straight - 1e-4);
  const after = ridePose(RIDE.straight + 1e-4);
  assert.ok(Math.abs(before.x - after.x) < 1e-6);
  assert.ok(Math.abs(before.z - after.z) < 1e-3);
  assert.ok(Math.abs(before.yaw - after.yaw) < 1e-4);
  const end = ridePose(RIDE.length);
  assert.ok(end.x > 0.2, 'bends to the right (+X)');
  assert.ok(end.yaw < 0);
  assert.ok(end.z < -RIDE.straight);
  // Arc length is preserved: equal steps of s are equal steps in space.
  let prev = ridePose(0);
  for (let s = 0.5; s <= RIDE.length; s += 0.5) {
    const p = ridePose(s);
    const d = Math.hypot(p.x - prev.x, p.z - prev.z);
    assert.ok(Math.abs(d - 0.5) < 2e-3, `s=${s} d=${d}`);
    prev = p;
  }
  // The whole bend happens outside: the door frame is passed dead straight.
  assert.ok(RIDE.straight > -RIDE.doorZ + 1);
});

test('ride: front axle crosses the door track before the rear one, both inside the path', () => {
  const f = axleCrossing(RIDE.frontAxle);
  const r = axleCrossing(RIDE.rearAxle);
  assert.ok(f < r);
  assert.ok(f > 0 && r < RIDE.length);
  assert.ok(Math.abs(r - f - (RIDE.frontAxle - RIDE.rearAxle)) < 1e-9);
});

test('lean: zero on the straight, into the bend, clamped', () => {
  assert.equal(leanFor(6, 0), 0);
  assert.ok(leanFor(6, 1 / 46) > 0);
  assert.ok(leanFor(6, 1 / 46) < leanFor(8, 1 / 46));
  assert.equal(leanFor(60, 1 / 10), 0.16);
  assert.equal(leanFor(60, -1 / 10), -0.16);
});

const SHAPE: CurtainShape = { top: 3, drum: 0.1, wrap: 0.034, side: 1 };

test('curtain: hangs straight below the drum and rises with the door', () => {
  assert.deepEqual(curtainPoint(1, 0, SHAPE), { y: 1, z: 0, wound: 0 });
  assert.deepEqual(curtainPoint(1, 1.5, SHAPE), { y: 2.5, z: 0, wound: 0 });
  assert.deepEqual(curtainPoint(1, -3, SHAPE), { y: 1, z: 0, wound: 0 });
});

test('curtain: winds onto the drum without a jump and never climbs past it', () => {
  const below = curtainPoint(1, 2 - 1e-6, SHAPE);
  const above = curtainPoint(1, 2 + 1e-6, SHAPE);
  assert.ok(Math.abs(below.y - above.y) < 1e-5);
  assert.ok(Math.abs(below.z - above.z) < 1e-5);
  let wound = 0;
  for (let raise = 2; raise <= 4.9; raise += 0.05) {
    const p = curtainPoint(1, raise, SHAPE);
    assert.ok(p.wound >= wound);
    wound = p.wound;
    // Always within one fat roll of the drum centre.
    const r = Math.hypot(p.y - SHAPE.top, p.z - SHAPE.side * SHAPE.drum);
    assert.ok(r < SHAPE.drum + SHAPE.wrap * 6, `r=${r}`);
    assert.ok(r >= SHAPE.drum - 1e-9);
  }
  assert.ok(wound > Math.PI * 2, 'a full open door wraps more than one turn');
});

test('curtain: neighbours keep their spacing on the roll (slats do not stretch)', () => {
  for (const raise of [2.2, 2.6, 2.9]) {
    const a = curtainPoint(0.5, raise, SHAPE);
    const b = curtainPoint(0.52, raise, SHAPE);
    const d = Math.hypot(a.y - b.y, a.z - b.z);
    assert.ok(Math.abs(d - 0.02) < 0.0015, `raise=${raise} d=${d}`);
  }
});

test('curtain: the mirrored side rolls the other way', () => {
  const a = curtainPoint(2.9, 1, SHAPE);
  const b = curtainPoint(2.9, 1, { ...SHAPE, side: -1 });
  assert.ok(Math.abs(a.z + b.z) < 1e-12);
  assert.equal(a.y, b.y);
});

test('door gap and floor wedge follow the opening', () => {
  assert.equal(doorGap(0, 2.9), 0);
  assert.equal(doorGap(0.5, 2.9), 1.45);
  assert.equal(doorGap(2, 2.9), 2.9);
  assert.equal(doorGap(-1, 2.9), 0);
  const el = (20 * Math.PI) / 180;
  assert.equal(wedgeLength(0, el), 0);
  assert.ok(wedgeLength(2.9, el) > 7 && wedgeLength(2.9, el) < 9);
  assert.ok(wedgeLength(1, el) < wedgeLength(2, el));
});

test('engine: two uneven pulses per cycle', () => {
  assert.equal(FIRING.length, 2);
  const gapA = (FIRING[1] as number) - (FIRING[0] as number);
  const gapB = 1 - gapA;
  assert.ok(gapA > 0.3 && gapA < 0.5);
  assert.ok(Math.abs(gapA - gapB) > 0.05, 'the beat is lumpy, not even');
  assert.equal(pulseRate(900), 15);
  assert.equal(pulseRate(0), 0);
  assert.ok(Math.abs(cycleSeconds(900) - 0.13333) < 1e-4);
  assert.ok(cycleSeconds(0) > 0);
});
