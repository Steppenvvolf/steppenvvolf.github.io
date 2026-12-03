import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  circleHitsAabb,
  isSpotFree,
  moveAndSlide,
} from '../player/collision.ts';
import {
  BIKE_COLLIDER_MARGIN,
  COLLIDERS,
  PLAYER,
  POIS,
  ROOM,
  ROOM_BOUNDS,
  SPAWN,
  STATIONS,
  collidersForBike,
  pitchToward,
  yawToward,
} from './layout.ts';

test('room is 10 x 9 x 3.8 m and the spawn is the entry facing north', () => {
  assert.equal(ROOM.maxX - ROOM.minX, 10);
  assert.equal(ROOM.maxZ - ROOM.minZ, 9);
  assert.equal(ROOM.height, 3.8);
  assert.deepEqual([SPAWN.x, SPAWN.z, SPAWN.yaw], [0, 3.3, 0]);
  assert.equal(isSpotFree(SPAWN, PLAYER.radius, COLLIDERS, ROOM_BOUNDS), true);
});

test('nine stations, each with a free stand point', () => {
  assert.equal(STATIONS.length, 9);
  assert.equal(new Set(STATIONS.map((s) => s.id)).size, 9);
  for (const s of STATIONS) {
    assert.equal(
      isSpotFree(s, PLAYER.radius, COLLIDERS, ROOM_BOUNDS),
      true,
      `station ${s.id} stand point is blocked`,
    );
  }
});

test('every point of interest has a free stand point within reach', () => {
  for (const p of POIS) {
    assert.equal(
      isSpotFree(p.stand, PLAYER.radius, COLLIDERS, ROOM_BOUNDS),
      true,
      `${p.id} stand point is blocked`,
    );
    const d = Math.hypot(
      p.at[0] - p.stand.x,
      p.at[1] - PLAYER.eye,
      p.at[2] - p.stand.z,
    );
    assert.ok(
      d <= PLAYER.reach,
      `${p.id} is ${d.toFixed(2)} m from its stand point`,
    );
    assert.ok(
      STATIONS.some((s) => s.id === p.station),
      `${p.id} names a real station`,
    );
  }
});

test('focus cameras sit inside the room', () => {
  for (const p of POIS) {
    const [x, y, z] = p.cam;
    assert.ok(
      x > ROOM.minX && x < ROOM.maxX && z > ROOM.minZ && z < ROOM.maxZ,
      `${p.id} camera is outside`,
    );
    assert.ok(y > 0.2 && y < ROOM.height, `${p.id} camera height`);
  }
});

test('colliders stay inside the room and leave a 1.2 m path around the bike', () => {
  const bike = COLLIDERS.find((c) => c.id === 'col_bike');
  assert.ok(bike);
  for (const c of COLLIDERS) {
    assert.ok(
      c.minX >= ROOM.minX &&
        c.maxX <= ROOM.maxX &&
        c.minZ >= ROOM.minZ &&
        c.maxZ <= ROOM.maxZ,
      c.id,
    );
    if (c === bike) continue;
    const gapX = Math.max(c.minX - bike.maxX, bike.minX - c.maxX);
    const gapZ = Math.max(c.minZ - bike.maxZ, bike.minZ - c.maxZ);
    assert.ok(
      Math.max(gapX, gapZ) >= 1.2,
      `${c.id} is closer than 1.2 m to the bike`,
    );
  }
});

test('walking from the spawn reaches every station without leaving free space', () => {
  // Greedy walk with wall sliding, the same code the player uses. It only has
  // to end near the target and never end up inside a collider.
  for (const s of STATIONS) {
    let p: { x: number; z: number } = { x: SPAWN.x, z: SPAWN.z };
    // Waypoints: out to the loop around the bike, then to the station.
    const side = s.x < 0 ? -2.2 : 2.2;
    const via = [
      { x: side, z: SPAWN.z },
      { x: side, z: s.z },
      { x: s.x, z: s.z },
    ];
    for (const w of via) {
      for (let i = 0; i < 400; i++) {
        const dx = w.x - p.x;
        const dz = w.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.02) break;
        const step = Math.min(d, PLAYER.speed * (1 / 60));
        p = moveAndSlide(
          p,
          { x: (dx / d) * step, z: (dz / d) * step },
          PLAYER.radius,
          COLLIDERS,
          ROOM_BOUNDS,
        );
        assert.equal(
          COLLIDERS.some((c) => circleHitsAabb(p, PLAYER.radius - 1e-6, c)),
          false,
          `clipped on the way to ${s.id}`,
        );
      }
    }
    assert.ok(
      Math.hypot(p.x - s.x, p.z - s.z) < 0.1,
      `did not reach ${s.id}, ended at ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`,
    );
  }
});

test('yaw and pitch helpers face the target', () => {
  assert.ok(Math.abs(yawToward(0, 3, 0, 0)) < 1e-9, 'north is yaw 0');
  assert.ok(
    Math.abs(yawToward(0, 0, -1, 0) - Math.PI / 2) < 1e-9,
    'west is +90 deg',
  );
  assert.ok(
    Math.abs(yawToward(0, 0, 1, 0) + Math.PI / 2) < 1e-9,
    'east is -90 deg',
  );
  assert.ok(
    pitchToward(0, 1, 1.65, [0, 0.9, 0]) < 0,
    'a low target means looking down',
  );
});

test('the bike collider follows the measured bike, the other boxes stay', () => {
  const fitted = collidersForBike(-0.524, 0.534, -1.178, 1.347);
  const bike = fitted.find((c) => c.id === 'col_bike');
  assert.ok(bike);
  assert.ok(Math.abs(bike.minX - (-0.524 - BIKE_COLLIDER_MARGIN)) < 1e-9);
  assert.ok(Math.abs(bike.maxX - (0.534 + BIKE_COLLIDER_MARGIN)) < 1e-9);
  assert.ok(Math.abs(bike.minZ - (-1.178 - BIKE_COLLIDER_MARGIN)) < 1e-9);
  assert.ok(Math.abs(bike.maxZ - (1.347 + BIKE_COLLIDER_MARGIN)) < 1e-9);
  assert.equal(bike.height, COLLIDERS.find((c) => c.id === 'col_bike')?.height);
  assert.equal(fitted.length, COLLIDERS.length);
  for (const c of COLLIDERS)
    if (c.id !== 'col_bike') assert.ok(fitted.includes(c), c.id);
  // Every stand point is still free with the fitted box.
  assert.equal(isSpotFree(SPAWN, PLAYER.radius, fitted, ROOM_BOUNDS), true);
  for (const s of STATIONS)
    assert.equal(isSpotFree(s, PLAYER.radius, fitted, ROOM_BOUNDS), true, s.id);
  for (const p of POIS)
    assert.equal(
      isSpotFree(p.stand, PLAYER.radius, fitted, ROOM_BOUNDS),
      true,
      p.id,
    );
  // A broken measurement keeps the typed box.
  assert.deepEqual(collidersForBike(NaN, 1, 0, 1), [...COLLIDERS]);
});
