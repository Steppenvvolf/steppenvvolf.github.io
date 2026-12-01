/*
 * Pure 2D collision helpers for the first person controller. The player is a
 * circle on the XZ plane, the world is a list of axis aligned boxes. No three.js
 * and no DOM here so node:test can import the file directly.
 */

export interface Aabb2 {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Vec2 {
  x: number;
  z: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function aabbFromCenter(
  cx: number,
  cz: number,
  sx: number,
  sz: number,
): Aabb2 {
  return {
    minX: cx - sx / 2,
    maxX: cx + sx / 2,
    minZ: cz - sz / 2,
    maxZ: cz + sz / 2,
  };
}

/** True when the circle overlaps the box (touching does not count). */
export function circleHitsAabb(p: Vec2, r: number, b: Aabb2): boolean {
  const nx = clamp(p.x, b.minX, b.maxX);
  const nz = clamp(p.z, b.minZ, b.maxZ);
  const dx = p.x - nx;
  const dz = p.z - nz;
  return dx * dx + dz * dz < r * r - 1e-9;
}

/**
 * Push a circle out of one box along the shortest way. Returns the corrected
 * position (a new object) or the same values when there is no overlap.
 */
export function pushOutOfAabb(p: Vec2, r: number, b: Aabb2): Vec2 {
  const nx = clamp(p.x, b.minX, b.maxX);
  const nz = clamp(p.z, b.minZ, b.maxZ);
  const dx = p.x - nx;
  const dz = p.z - nz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return { x: p.x, z: p.z };
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    const k = (r - d) / d;
    return { x: p.x + dx * k, z: p.z + dz * k };
  }
  // Centre is inside the box: leave through the nearest face.
  const left = p.x - b.minX;
  const right = b.maxX - p.x;
  const up = p.z - b.minZ;
  const down = b.maxZ - p.z;
  const m = Math.min(left, right, up, down);
  if (m === left) return { x: b.minX - r, z: p.z };
  if (m === right) return { x: b.maxX + r, z: p.z };
  if (m === up) return { x: p.x, z: b.minZ - r };
  return { x: p.x, z: b.maxZ + r };
}

/** Resolve a circle against every box. A few passes settle inside corners. */
export function resolveCircle(
  p: Vec2,
  r: number,
  boxes: readonly Aabb2[],
  passes = 4,
): Vec2 {
  let cur = { x: p.x, z: p.z };
  for (let i = 0; i < passes; i++) {
    let moved = false;
    for (const b of boxes) {
      const next = pushOutOfAabb(cur, r, b);
      if (next.x !== cur.x || next.z !== cur.z) {
        cur = next;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return cur;
}

/**
 * Move by a delta and slide along whatever is hit. Long moves are cut into
 * sub steps no longer than half the radius so a thin box cannot be tunnelled.
 * `bounds` is the walkable rectangle (room interior), applied last.
 */
export function moveAndSlide(
  from: Vec2,
  delta: Vec2,
  r: number,
  boxes: readonly Aabb2[],
  bounds?: Aabb2,
): Vec2 {
  const len = Math.hypot(delta.x, delta.z);
  const steps = Math.max(1, Math.ceil(len / (r * 0.5)));
  let cur = { x: from.x, z: from.z };
  for (let i = 0; i < steps; i++) {
    cur = resolveCircle(
      { x: cur.x + delta.x / steps, z: cur.z + delta.z / steps },
      r,
      boxes,
    );
    if (bounds) {
      cur.x = clamp(cur.x, bounds.minX + r, bounds.maxX - r);
      cur.z = clamp(cur.z, bounds.minZ + r, bounds.maxZ - r);
    }
  }
  return cur;
}

/** True when a standing spot is free: inside the bounds and clear of every box. */
export function isSpotFree(
  p: Vec2,
  r: number,
  boxes: readonly Aabb2[],
  bounds: Aabb2,
): boolean {
  if (p.x < bounds.minX + r || p.x > bounds.maxX - r) return false;
  if (p.z < bounds.minZ + r || p.z > bounds.maxZ - r) return false;
  return !boxes.some((b) => circleHitsAabb(p, r, b));
}
