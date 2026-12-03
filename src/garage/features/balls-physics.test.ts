import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASKETBALL, SOCCER, SUBSTEP, advance, clearEvents, createBall, createWorld, isLost, launch, place,
  sphereBox, sphereCapsule, sphereRim,
} from './balls-physics.ts';
import type { Box3d, Rim, World } from './balls-physics.ts';
import { HOOP_BOARD, HOOP_RIM, rimScore } from './balls-model.ts';

const ROOM = { minX: -5, maxX: 5, minZ: -4.5, maxZ: 4.5, floorY: 0, ceilY: 3.8 };
const box = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, kind: 'box' | 'board' = 'box'): Box3d =>
  ({ minX, maxX, minY, maxY, minZ, maxZ, kind });

function worldWith(boxes: Box3d[] = [], rim: Rim | null = null, params = [BASKETBALL]): World {
  return createWorld(ROOM, boxes, rim, params.map((p) => createBall(p)));
}
function run(w: World, seconds: number, each?: () => void): void {
  const n = Math.round(seconds / SUBSTEP);
  for (let i = 0; i < n; i++) {
    advance(w, SUBSTEP);
    each?.();
  }
}

test('sphere vs plane: a dropped basketball bounces to about e^2 of the drop and then sleeps', () => {
  const w = worldWith();
  const b = w.balls[0]!;
  place(b, 0, 1.0, 0, false);
  let peak = 0;
  let bounced = false;
  run(w, 1.2, () => {
    if (b.vy > 0) bounced = true;
    if (bounced && b.vy < 0 && peak === 0) peak = b.py; // first apex
  });
  const apexH = peak - b.p.radius;
  const expected = (0.78 ** 2) * (1.0 - 0.12); // dropped from centre 1.0 => fall height 0.88
  assert.ok(Math.abs(apexH - expected) < 0.09, `apex ${apexH} vs ${expected}`);
  run(w, 12);
  assert.equal(b.asleep, true);
  assert.ok(Math.abs(b.y - b.p.radius) < 0.005);
});

test('the basketball bounces higher than the soccer ball', () => {
  const w = worldWith([], null, [BASKETBALL, SOCCER]);
  const [a, c] = w.balls as [ReturnType<typeof createBall>, ReturnType<typeof createBall>];
  place(a, -3, 1.5, 0, false);
  place(c, 3, 1.5, 0, false);
  let ha = 0;
  let hc = 0;
  let sa = false;
  let sc = false;
  run(w, 1.3, () => {
    if (a.vy > 0) sa = true;
    if (c.vy > 0) sc = true;
    if (sa && a.vy < 0 && ha === 0) ha = a.py - a.p.radius;
    if (sc && c.vy < 0 && hc === 0) hc = c.py - c.p.radius;
  });
  assert.ok(ha > hc + 0.05, `${ha} ${hc}`);
});

test('sphere vs box: lands on the top face, bounces off a side face, centre inside leaves by the nearest face', () => {
  const b1 = box(-1, 1, 0, 0.9, -1, 1);
  assert.ok(sphereBox.test(0, 0.9 + 0.1, 0, 0.12, b1) > 0);
  assert.equal(sphereBox.ny, 1);
  assert.equal(sphereBox.test(0, 0.9 + 0.2, 0, 0.12, b1), 0);
  const d = sphereBox.test(1.1, 0.5, 0, 0.12, b1);
  assert.ok(Math.abs(d - 0.02) < 1e-9);
  assert.equal(sphereBox.nx, 1);
  // inside: nearest face is +x (0.1 away)
  const dIn = sphereBox.test(0.9, 0.45, 0, 0.12, b1);
  assert.ok(sphereBox.inside && dIn > 0.12);
  assert.equal(sphereBox.nx, 1);
  // simulation: rests on the top, never sinks in
  const w = worldWith([b1]);
  const b = w.balls[0]!;
  place(b, 0, 2, 0, false);
  run(w, 8);
  assert.ok(Math.abs(b.y - (0.9 + 0.12)) < 0.01, `${b.y}`);
  assert.equal(b.asleep, true);
  // side hit bounces back
  place(b, -3, 0.5, 0, false);
  launch(b, 6, 0, 0);
  run(w, 0.8);
  assert.ok(b.vx < 0 || b.x < -1.1, `vx ${b.vx} x ${b.x}`);
  assert.ok(b.x <= -1.11);
});

test('rim torus: analytic distance, a centred drop passes clean, an off centre drop is deflected', () => {
  const rim: Rim = { cx: 0, cy: 2.6, cz: 0, R: 0.2286, tube: 0.009 };
  // ball touching the ring from outside: centre 0.12 + 0.009 beyond the ring circle, same height
  assert.ok(Math.abs(sphereRim.test(0.2286 + 0.12 + 0.004, 2.6, 0, 0.12, rim) - 0.005) < 1e-9);
  assert.equal(sphereRim.nx, 1);
  // ball centred in the ring: distance to the ring is R, clear of 0.12 + 0.009
  assert.equal(sphereRim.test(0, 2.6, 0, 0.12, rim), 0);
  assert.equal(sphereRim.test(0.2286 + 0.2, 2.6, 0, 0.12, rim), 0);
  // sim: dead centre falls through without a contact event of kind rim
  const w = worldWith([], rim);
  const b = w.balls[0]!;
  place(b, 0, 3.4, 0, false);
  let rimHits = 0;
  let scored = false;
  run(w, 0.7, () => {
    for (let i = 0; i < w.eventCount; i++) if (w.events[i]!.kind === 'rim') rimHits++;
    clearEvents(w);
    if (rimScore(b.px, b.py, b.pz, b.x, b.y, b.z, rim)) scored = true;
  });
  assert.equal(rimHits, 0);
  assert.equal(scored, true);
  // sim: a drop on the ring itself bounces away and does not score
  place(b, 0.2286, 3.4, 0, false);
  scored = false;
  rimHits = 0;
  run(w, 0.7, () => {
    for (let i = 0; i < w.eventCount; i++) if (w.events[i]!.kind === 'rim') rimHits++;
    clearEvents(w);
  });
  assert.ok(rimHits > 0);
});

test('rimScore: needs a downward crossing of the rim plane inside the ring', () => {
  const rim: Rim = { cx: 1, cy: 2, cz: 1, R: 0.2286, tube: 0.009 };
  assert.equal(rimScore(1, 2.05, 1, 1, 1.97, 1, rim), true);
  assert.equal(rimScore(1, 1.97, 1, 1, 2.05, 1, rim), false); // upward
  assert.equal(rimScore(1.4, 2.05, 1, 1.4, 1.97, 1, rim), false); // outside the ring
  assert.equal(rimScore(1, 2.2, 1, 1, 2.1, 1, rim), false); // never reached the plane
  assert.equal(rimScore(1.2, 2.04, 1, 1.2, 1.99, 1, rim), true); // 0.2 from centre, inside R
});

test('rolling: a sliding ball turns into a rolling ball and the spin follows the velocity; the soccer ball rolls farther', () => {
  const w = worldWith([], null, [BASKETBALL, SOCCER]);
  const [a, s] = w.balls as [ReturnType<typeof createBall>, ReturnType<typeof createBall>];
  place(a, -4, a.p.radius, -2, false);
  place(s, -4, s.p.radius, 2, false);
  launch(a, 3, 0, 0);
  launch(s, 3, 0, 0);
  run(w, 0.5);
  // rolling constraint: v = r * |w| on a floor, spin axis horizontal and perpendicular to the motion (rolling +x spins about -z)
  assert.ok(Math.abs(s.vx - s.p.radius * -s.wz) < 0.15, `v ${s.vx} rw ${s.p.radius * -s.wz}`);
  assert.ok(Math.abs(s.wx) < 0.5);
  run(w, 8);
  assert.ok(s.x > a.x + 0.3, `soccer ${s.x} basket ${a.x}`);
});

test('sleep: a slow ball that touches the floor goes to sleep and stays put', () => {
  const w = worldWith();
  const b = w.balls[0]!;
  place(b, 0, 0.12, 0, false);
  launch(b, 0.2, 0, 0);
  run(w, 6);
  assert.equal(b.asleep, true);
  const x = b.x;
  run(w, 1);
  assert.equal(b.x, x);
});

test('ball vs ball: momentum is conserved and the struck ball wakes', () => {
  const w = worldWith([], null, [BASKETBALL, SOCCER]);
  const [a, s] = w.balls as [ReturnType<typeof createBall>, ReturnType<typeof createBall>];
  // in the air, so the floor takes no momentum: only the collision acts on the x axis
  place(a, -1, 2.5, 0, false);
  place(s, 0, 2.5, 0, false);
  launch(a, 4, 0, 0);
  const p0 = a.p.mass * 4;
  run(w, 0.3);
  const p1 = a.p.mass * a.vx + s.p.mass * s.vx;
  assert.ok(Math.abs(p1 - p0) < 0.25, `${p1} vs ${p0}`);
  assert.ok(s.vx > 0);
  assert.equal(s.asleep, false);
});

test('player capsule: walking into a ball at rest gives it a small kick (about 2.5 m/s at walking speed 2)', () => {
  const w = worldWith([], null, [SOCCER]);
  const b = w.balls[0]!;
  place(b, 0, 0.11, -1, true);
  const pl = w.player;
  pl.active = true;
  pl.x = 0;
  pl.z = 0;
  pl.vz = -2;
  let maxV = 0;
  run(w, 1.2, () => {
    pl.z += pl.vz * SUBSTEP;
    maxV = Math.max(maxV, Math.hypot(b.vx, b.vz));
  });
  assert.ok(maxV > 2.0 && maxV < 3.4, `kick ${maxV}`);
  assert.equal(sphereCapsule.test(0.5, 1, 0, 0.12, pl) === 0, true);
});

test('a sleeping ball does not budge when the player stands next to it', () => {
  const w = worldWith([], null, [SOCCER]);
  const b = w.balls[0]!;
  place(b, 0, 0.11, -0.4, true);
  w.player.active = true;
  w.player.x = 0;
  w.player.z = 0;
  run(w, 0.5);
  assert.equal(b.vx, 0);
  assert.equal(b.asleep, true);
});

test('backboard box and walls stop a fast throw (no tunnelling at 11 m/s)', () => {
  const board = box(3.1, 4.0, 2.45, 3.05, 4.39, 4.42, 'board');
  const w = worldWith([board]);
  const b = w.balls[0]!;
  place(b, 3.55, 2.75, 2.5, false);
  launch(b, 0, 0, 11);
  run(w, 0.5);
  assert.ok(b.z < 4.39 - 0.1, `z ${b.z}`);
  assert.ok(b.vz < 0);
  assert.equal(isLost(b, ROOM), false);
});

test('isLost: outside the room, NaN, or stuck inside a solid is lost', () => {
  const w = worldWith();
  const b = w.balls[0]!;
  place(b, 0, 1, 0);
  assert.equal(isLost(b, ROOM), false);
  b.x = 5.3;
  assert.equal(isLost(b, ROOM), true);
  b.x = Number.NaN;
  assert.equal(isLost(b, ROOM), true);
  b.x = 0;
  b.stuckT = 0.5;
  assert.equal(isLost(b, ROOM), true);
});

test('the hoop can be scored from the entry area with a plain throw (reachability of the real rim and board)', () => {
  const w = createWorld(ROOM, [HOOP_BOARD], HOOP_RIM, [createBall(BASKETBALL)]);
  const b = w.balls[0]!;
  let found = 0;
  // stand 3 m from the south wall, eye height 1.65, straight at the rim; scan the pitch (hand held lift 0.14 added like the game)
  for (let pitchDeg = 5; pitchDeg <= 60; pitchDeg += 0.5) {
    const pitch = (pitchDeg * Math.PI) / 180;
    place(b, 3.55, 1.65, 1.4, false);
    const p = pitch + 0.14;
    launch(b, 0, Math.sin(p) * 8.5, Math.cos(p) * 8.5);
    let scored = false;
    run(w, 3, () => {
      clearEvents(w);
      if (rimScore(b.px, b.py, b.pz, b.x, b.y, b.z, HOOP_RIM)) scored = true;
    });
    if (scored) found++;
  }
  assert.ok(found >= 1, 'no pitch scores from 3 m');
});

test('a sleeping ball up on a holder is not pushed into the air by the player', () => {
  const w = worldWith([], null, [SOCCER]);
  const b = w.balls[0]!;
  place(b, 0.3, 1.0, 0, true);
  w.player.active = true;
  w.player.x = 0.2;
  w.player.z = 0;
  run(w, 0.2);
  assert.equal(b.asleep, true);
  assert.equal(b.x, 0.3);
  assert.equal(b.y, 1.0);
});
