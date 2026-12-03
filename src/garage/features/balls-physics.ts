/*
 * Pure sphere physics for the garage balls (no three.js, no DOM, no allocation in the step). Two balls, a
 * handful of static shapes: room planes, furniture boxes, the bike box, the backboard box, the rim torus
 * (analytic) and the player capsule. Fixed substeps of 1/120 s, gravity, restitution and friction per ball,
 * a sliding ball turns into a rolling one (contact friction on a solid sphere), sleep when slow.
 * Metres, Y up, north = -Z, east = +X (same frame as world/layout.ts).
 */

export type ContactKind = 'floor' | 'ceiling' | 'wall' | 'box' | 'board' | 'rim' | 'player' | 'ball';

export interface BallParams {
  radius: number;
  mass: number;
  /** Bounce on the floor and on boxes (0..1). */
  restFloor: number;
  /** Bounce on walls, the board and the player. */
  restWall: number;
  /** Coulomb friction coefficient at contacts. */
  mu: number;
  /** Rolling resistance on the floor, m/s2 (smaller = rolls longer). */
  roll: number;
}

export const BASKETBALL: BallParams = { radius: 0.12, mass: 0.6, restFloor: 0.78, restWall: 0.62, mu: 0.55, roll: 0.3 };
export const SOCCER: BallParams = { radius: 0.11, mass: 0.43, restFloor: 0.62, restWall: 0.5, mu: 0.45, roll: 0.1 };

export interface Ball {
  x: number;
  y: number;
  z: number;
  /** Position at the start of the last substep (crossing tests). */
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  p: BallParams;
  asleep: boolean;
  /** Seconds spent slow while touching something. */
  restT: number;
  /** True when anything touched the ball in the last substep. */
  touching: boolean;
  /** Seconds the centre has been inside a solid shape the solver could not resolve. */
  stuckT: number;
}

export function createBall(p: BallParams): Ball {
  return {
    x: 0, y: p.radius, z: 0, px: 0, py: p.radius, pz: 0,
    vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    qx: 0, qy: 0, qz: 0, qw: 1,
    p, asleep: true, restT: 0, touching: false, stuckT: 0,
  };
}

export interface Box3d {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  /** 'box' for furniture and the bike, 'board' for the backboard. */
  kind: 'box' | 'board';
}

export interface Rim {
  cx: number;
  cy: number;
  cz: number;
  /** Ring radius (centre line of the tube). */
  R: number;
  tube: number;
}

/** A vertical capsule: the player. Moves, so contact is solved in its frame. */
export interface Capsule {
  x: number;
  z: number;
  /** Lowest and highest point of the segment (the cap spheres add `r`). */
  y0: number;
  y1: number;
  r: number;
  vx: number;
  vz: number;
  active: boolean;
}

export interface Room {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  ceilY: number;
}

export interface ContactEvent {
  kind: ContactKind;
  ball: number;
  /** Normal speed just before the hit, m/s (positive). */
  impact: number;
  nx: number;
  ny: number;
  nz: number;
  /** Contact point. */
  cx: number;
  cy: number;
  cz: number;
}

export const GRAVITY = 9.81;
export const SUBSTEP = 1 / 120;
export const MAX_SUBSTEPS = 12;
const AIR_DRAG = 0.04;
const REST_SPEED = 0.05;
const REST_SPIN = 0.08;
const SLEEP_AFTER = 0.4;
/** Below this approach speed a bounce is killed (no endless micro hops). */
const BOUNCE_MIN = 0.8;
const MAX_EVENTS = 24;
const RIM_REST = 0.55;
const RIM_MU = 0.3;
const PLAYER_REST = 0.25;
const BALL_REST = 0.7;

export interface World {
  room: Room;
  boxes: Box3d[];
  rim: Rim | null;
  player: Capsule;
  balls: Ball[];
  events: ContactEvent[];
  eventCount: number;
  acc: number;
  /** Called after every substep (scoring tests need the exact crossing, not the frame end). */
  onSubstep: ((w: World) => void) | null;
}

export function createWorld(room: Room, boxes: Box3d[], rim: Rim | null, balls: Ball[]): World {
  const events: ContactEvent[] = [];
  for (let i = 0; i < MAX_EVENTS; i++)
    events.push({ kind: 'floor', ball: 0, impact: 0, nx: 0, ny: 0, nz: 0, cx: 0, cy: 0, cz: 0 });
  return {
    room, boxes, rim, balls, events, eventCount: 0, acc: 0, onSubstep: null,
    player: { x: 0, z: 0, y0: 0.3, y1: 1.45, r: 0.3, vx: 0, vz: 0, active: false },
  };
}

function emit(w: World, kind: ContactKind, ballIndex: number, impact: number, nx: number, ny: number, nz: number, b: Ball): void {
  if (w.eventCount >= MAX_EVENTS) return;
  const e = w.events[w.eventCount++] as ContactEvent;
  e.kind = kind;
  e.ball = ballIndex;
  e.impact = impact;
  e.nx = nx;
  e.ny = ny;
  e.nz = nz;
  e.cx = b.x - nx * b.p.radius;
  e.cy = b.y - ny * b.p.radius;
  e.cz = b.z - nz * b.p.radius;
}

/**
 * Resolve one contact of ball `b` with a surface of normal n (unit, pointing from the surface to the ball)
 * that penetrates by `depth` and moves at (svx, 0, svz). Normal bounce plus Coulomb friction on a solid sphere.
 * Returns the approach speed (0 when the ball was already leaving).
 */
function contact(
  w: World, bi: number, b: Ball, kind: ContactKind,
  nx: number, ny: number, nz: number, depth: number,
  svx: number, svz: number, rest: number, mu: number,
): number {
  b.x += nx * depth;
  b.y += ny * depth;
  b.z += nz * depth;
  b.touching = true;
  const rvx = b.vx - svx;
  const rvy = b.vy;
  const rvz = b.vz - svz;
  const vn = rvx * nx + rvy * ny + rvz * nz;
  if (vn >= 0) return 0;
  const approach = -vn;
  const e = approach < BOUNCE_MIN ? 0 : rest;
  const jn = (1 + e) * approach; // normal impulse per unit mass
  b.vx += nx * jn;
  b.vy += ny * jn;
  b.vz += nz * jn;
  // contact point velocity u = v - r (w x n); the slip is the tangential part
  const r = b.p.radius;
  const wxn_x = b.wy * nz - b.wz * ny;
  const wxn_y = b.wz * nx - b.wx * nz;
  const wxn_z = b.wx * ny - b.wy * nx;
  let ux = b.vx - svx - r * wxn_x;
  let uy = b.vy - r * wxn_y;
  let uz = b.vz - svz - r * wxn_z;
  const un = ux * nx + uy * ny + uz * nz;
  ux -= un * nx;
  uy -= un * ny;
  uz -= un * nz;
  const slip = Math.hypot(ux, uy, uz);
  if (slip > 1e-6) {
    // Solid sphere: full stick removes slip/3.5 of velocity change per unit mass; Coulomb limits it to mu * jn.
    const j = Math.min(slip / 3.5, mu * jn);
    const tx = -ux / slip;
    const ty = -uy / slip;
    const tz = -uz / slip;
    b.vx += tx * j;
    b.vy += ty * j;
    b.vz += tz * j;
    // dw = (r_vec x J) / I with r_vec = -r n, I = 0.4 m r2 (unit mass)
    const k = -1 / (0.4 * r);
    const jx = tx * j;
    const jy = ty * j;
    const jz = tz * j;
    b.wx += k * (ny * jz - nz * jy);
    b.wy += k * (nz * jx - nx * jz);
    b.wz += k * (nx * jy - ny * jx);
  }
  if (approach > 0.5) emit(w, kind, bi, approach, nx, ny, nz, b);
  return approach;
}

function collidePlanes(w: World, bi: number, b: Ball): void {
  const R = w.room;
  const r = b.p.radius;
  if (b.y - r < R.floorY) {
    const hit = contact(w, bi, b, 'floor', 0, 1, 0, R.floorY - (b.y - r), 0, 0, b.p.restFloor, b.p.mu);
    void hit;
    // Rolling resistance: slow the horizontal motion and the matching spin together so friction does not undo it.
    const sp = Math.hypot(b.vx, b.vz);
    if (sp > 1e-6) {
      const f = Math.max(0, 1 - (b.p.roll * SUBSTEP) / sp);
      b.vx *= f;
      b.vz *= f;
      b.wx *= f;
      b.wz *= f;
    } else {
      b.wx *= 0.98;
      b.wz *= 0.98;
    }
    b.wy *= 1 - 2 * SUBSTEP;
  }
  if (b.y + r > R.ceilY) contact(w, bi, b, 'ceiling', 0, -1, 0, b.y + r - R.ceilY, 0, 0, b.p.restWall, b.p.mu);
  if (b.x - r < R.minX) contact(w, bi, b, 'wall', 1, 0, 0, R.minX - (b.x - r), 0, 0, b.p.restWall, b.p.mu);
  if (b.x + r > R.maxX) contact(w, bi, b, 'wall', -1, 0, 0, b.x + r - R.maxX, 0, 0, b.p.restWall, b.p.mu);
  if (b.z - r < R.minZ) contact(w, bi, b, 'wall', 0, 0, 1, R.minZ - (b.z - r), 0, 0, b.p.restWall, b.p.mu);
  if (b.z + r > R.maxZ) contact(w, bi, b, 'wall', 0, 0, -1, b.z + r - R.maxZ, 0, 0, b.p.restWall, b.p.mu);
}

/** Penetration of a sphere into a box: writes the normal into `out` and returns the depth (0 when apart). */
export const sphereBox = {
  nx: 0, ny: 0, nz: 0, inside: false,
  test(cx: number, cy: number, cz: number, r: number, b: Box3d): number {
    const qx = cx < b.minX ? b.minX : cx > b.maxX ? b.maxX : cx;
    const qy = cy < b.minY ? b.minY : cy > b.maxY ? b.maxY : cy;
    const qz = cz < b.minZ ? b.minZ : cz > b.maxZ ? b.maxZ : cz;
    const dx = cx - qx;
    const dy = cy - qy;
    const dz = cz - qz;
    const d2 = dx * dx + dy * dy + dz * dz;
    this.inside = false;
    if (d2 > r * r) return 0;
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2);
      this.nx = dx / d;
      this.ny = dy / d;
      this.nz = dz / d;
      return r - d;
    }
    // centre inside the box: leave through the nearest face
    this.inside = true;
    const toMinX = cx - b.minX;
    const toMaxX = b.maxX - cx;
    const toMinY = cy - b.minY;
    const toMaxY = b.maxY - cy;
    const toMinZ = cz - b.minZ;
    const toMaxZ = b.maxZ - cz;
    let m = toMinX;
    this.nx = -1; this.ny = 0; this.nz = 0;
    if (toMaxX < m) { m = toMaxX; this.nx = 1; this.ny = 0; this.nz = 0; }
    if (toMinY < m) { m = toMinY; this.nx = 0; this.ny = -1; this.nz = 0; }
    if (toMaxY < m) { m = toMaxY; this.nx = 0; this.ny = 1; this.nz = 0; }
    if (toMinZ < m) { m = toMinZ; this.nx = 0; this.ny = 0; this.nz = -1; }
    if (toMaxZ < m) { m = toMaxZ; this.nx = 0; this.ny = 0; this.nz = 1; }
    return r + m;
  },
};

/** Penetration of a sphere into a torus (ring in a horizontal plane, centre line radius R, tube radius t). */
export const sphereRim = {
  nx: 0, ny: 0, nz: 0,
  test(cx: number, cy: number, cz: number, r: number, rim: Rim): number {
    const dx = cx - rim.cx;
    const dz = cz - rim.cz;
    const rho = Math.hypot(dx, dz);
    if (rho < 1e-6) return 0;
    const rx = rim.cx + (dx / rho) * rim.R;
    const rz = rim.cz + (dz / rho) * rim.R;
    const ex = cx - rx;
    const ey = cy - rim.cy;
    const ez = cz - rz;
    const d = Math.hypot(ex, ey, ez);
    const reach = r + rim.tube;
    if (d >= reach || d < 1e-9) return 0;
    this.nx = ex / d;
    this.ny = ey / d;
    this.nz = ez / d;
    return reach - d;
  },
};

/** Penetration of a sphere into a vertical capsule (segment x,z fixed, y from y0 to y1, radius cr). */
export const sphereCapsule = {
  nx: 0, ny: 0, nz: 0,
  test(cx: number, cy: number, cz: number, r: number, c: Capsule): number {
    const qy = cy < c.y0 ? c.y0 : cy > c.y1 ? c.y1 : cy;
    const dx = cx - c.x;
    const dy = cy - qy;
    const dz = cz - c.z;
    const d = Math.hypot(dx, dy, dz);
    const reach = r + c.r;
    if (d >= reach) return 0;
    if (d < 1e-9) {
      this.nx = 1; this.ny = 0; this.nz = 0;
      return reach;
    }
    this.nx = dx / d;
    this.ny = dy / d;
    this.nz = dz / d;
    return reach - d;
  },
};

function collideStatics(w: World, bi: number, b: Ball): void {
  const r = b.p.radius;
  for (let pass = 0; pass < 2; pass++) {
    collidePlanes(w, bi, b);
    const boxes = w.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const bx = boxes[i] as Box3d;
      const depth = sphereBox.test(b.x, b.y, b.z, r, bx);
      if (depth <= 0) continue;
      if (sphereBox.inside) b.stuckT += SUBSTEP;
      const rest = bx.kind === 'board' ? b.p.restWall : b.p.restFloor * 0.9;
      contact(w, bi, b, bx.kind, sphereBox.nx, sphereBox.ny, sphereBox.nz, depth, 0, 0, rest, b.p.mu);
      if (bx.kind === 'box' && sphereBox.ny > 0.7) {
        const sp = Math.hypot(b.vx, b.vz);
        if (sp > 1e-6) {
          const f = Math.max(0, 1 - (b.p.roll * SUBSTEP) / sp);
          b.vx *= f;
          b.vz *= f;
          b.wx *= f;
          b.wz *= f;
        }
      }
    }
    if (w.rim) {
      const depth = sphereRim.test(b.x, b.y, b.z, r, w.rim);
      if (depth > 0) contact(w, bi, b, 'rim', sphereRim.nx, sphereRim.ny, sphereRim.nz, depth, 0, 0, RIM_REST, RIM_MU);
    }
    if (w.player.active) {
      const depth = sphereCapsule.test(b.x, b.y, b.z, r, w.player);
      if (depth > 0) {
        // The player kick: relative velocity is reflected, so a ball at rest leaves at about (1 + e) x walking speed.
        const pl = w.player;
        const was = b.asleep;
        b.asleep = false;
        const nxx = sphereCapsule.nx;
        const nyy = sphereCapsule.ny;
        const nzz = sphereCapsule.nz;
        // A sleeping ball only reacts when the player presses into it (moves toward it).
        const pressing = pl.vx * nxx + pl.vz * nzz > 0.05;
        if (was && !pressing) {
          b.asleep = true;
          // On the floor it slides clear of the legs. Up on a holder it stays put: pushed out sideways
          // while asleep (no gravity) it hung in the air beside the rack.
          if (b.y - r <= w.room.floorY + 0.01) {
            b.x += nxx * depth;
            b.z += nzz * depth;
          }
        } else {
          contact(w, bi, b, 'player', nxx, nyy, nzz, depth, pl.vx, pl.vz, PLAYER_REST, b.p.mu);
          b.restT = 0;
        }
      }
    }
  }
}

function collideBalls(w: World, ai: number, a: Ball, bi: number, b: Ball): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const reach = a.p.radius + b.p.radius;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= reach * reach) return;
  const d = Math.sqrt(d2);
  let nx = 0;
  let ny = 1;
  let nz = 0;
  if (d > 1e-9) {
    nx = dx / d;
    ny = dy / d;
    nz = dz / d;
  }
  const depth = reach - d;
  const ima = 1 / a.p.mass;
  const imb = 1 / b.p.mass;
  const sum = ima + imb;
  if (!a.asleep || !b.asleep) {
    // Sleeping balls are heavy for this purpose: the awake one bounces off.
  }
  const wa = a.asleep ? 0 : ima / sum;
  const wb = b.asleep ? 0 : imb / sum;
  const norm = wa + wb || 1;
  a.x -= nx * depth * (wa / norm);
  a.y -= ny * depth * (wa / norm);
  a.z -= nz * depth * (wa / norm);
  b.x += nx * depth * (wb / norm);
  b.y += ny * depth * (wb / norm);
  b.z += nz * depth * (wb / norm);
  const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + (b.vz - a.vz) * nz;
  if (vn < 0) {
    const e = -vn < BOUNCE_MIN ? 0 : BALL_REST;
    const j = (-(1 + e) * vn) / sum;
    a.vx -= j * ima * nx;
    a.vy -= j * ima * ny;
    a.vz -= j * ima * nz;
    b.vx += j * imb * nx;
    b.vy += j * imb * ny;
    b.vz += j * imb * nz;
    a.asleep = false;
    b.asleep = false;
    a.restT = 0;
    b.restT = 0;
    if (-vn > 0.5) {
      emit(w, 'ball', ai, -vn, nx, ny, nz, a);
      void bi;
    }
  }
  a.touching = true;
  b.touching = true;
}

function integrate(b: Ball, dt: number): void {
  b.px = b.x;
  b.py = b.y;
  b.pz = b.z;
  b.vy -= GRAVITY * dt;
  const drag = 1 - AIR_DRAG * dt;
  b.vx *= drag;
  b.vy *= drag;
  b.vz *= drag;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
  // orientation: q += 0.5 * (w, 0) * q * dt, then normalise
  const hx = 0.5 * b.wx * dt;
  const hy = 0.5 * b.wy * dt;
  const hz = 0.5 * b.wz * dt;
  const qx = b.qx;
  const qy = b.qy;
  const qz = b.qz;
  const qw = b.qw;
  let nqx = qx + (hx * qw + hy * qz - hz * qy);
  let nqy = qy + (hy * qw + hz * qx - hx * qz);
  let nqz = qz + (hz * qw + hx * qy - hy * qx);
  let nqw = qw + (-hx * qx - hy * qy - hz * qz);
  const l = Math.hypot(nqx, nqy, nqz, nqw) || 1;
  nqx /= l; nqy /= l; nqz /= l; nqw /= l;
  b.qx = nqx; b.qy = nqy; b.qz = nqz; b.qw = nqw;
}

function substep(w: World, dt: number): void {
  const balls = w.balls;
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i] as Ball;
    b.touching = false;
    if (b.asleep) {
      // A sleeping ball still has to yield to the player (a kick wakes it).
      if (w.player.active) collideStatics(w, i, b);
      continue;
    }
    integrate(b, dt);
    collideStatics(w, i, b);
  }
  for (let i = 0; i < balls.length; i++)
    for (let j = i + 1; j < balls.length; j++) collideBalls(w, i, balls[i] as Ball, j, balls[j] as Ball);
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i] as Ball;
    if (b.asleep) continue;
    const speed = Math.hypot(b.vx, b.vy, b.vz);
    const spin = Math.hypot(b.wx, b.wy, b.wz) * b.p.radius;
    if (b.touching && speed < REST_SPEED && spin < REST_SPIN) {
      b.restT += dt;
      if (b.restT >= SLEEP_AFTER) {
        b.asleep = true;
        b.vx = b.vy = b.vz = 0;
        b.wx = b.wy = b.wz = 0;
      }
    } else b.restT = 0;
  }
}

/** Advance by a frame time: fixed substeps, at most MAX_SUBSTEPS (a long hitch drops time, never explodes). */
export function advance(w: World, frameDt: number): void {
  w.acc = Math.min(w.acc + Math.max(0, frameDt), SUBSTEP * MAX_SUBSTEPS);
  while (w.acc >= SUBSTEP) {
    substep(w, SUBSTEP);
    w.onSubstep?.(w);
    w.acc -= SUBSTEP;
  }
}

/** Forget this frame's contact events (call after reading them). */
export function clearEvents(w: World): void {
  w.eventCount = 0;
}

export function wake(b: Ball): void {
  b.asleep = false;
  b.restT = 0;
}

/** Put a ball at rest at a point (holder, feet, view-model hand over). */
export function place(b: Ball, x: number, y: number, z: number, asleep = true): void {
  b.x = b.px = x;
  b.y = b.py = y;
  b.z = b.pz = z;
  b.vx = b.vy = b.vz = 0;
  b.wx = b.wy = b.wz = 0;
  b.asleep = asleep;
  b.restT = 0;
  b.stuckT = 0;
  b.touching = false;
}

export function launch(b: Ball, vx: number, vy: number, vz: number, wx = 0, wy = 0, wz = 0): void {
  b.vx = vx;
  b.vy = vy;
  b.vz = vz;
  b.wx = wx;
  b.wy = wy;
  b.wz = wz;
  wake(b);
}

/** True when the ball broke the safety rules: left the room box, non finite numbers, or stuck inside a solid. */
export function isLost(b: Ball, room: Room): boolean {
  const ok = Number.isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz);
  if (!ok) return true;
  const m = 0.05;
  if (b.x < room.minX - m || b.x > room.maxX + m || b.z < room.minZ - m || b.z > room.maxZ + m) return true;
  if (b.y < room.floorY - m || b.y > room.ceilY + m) return true;
  return b.stuckT > 0.4;
}

/** Reset the per-ball stuck timer when it left the solid (call each frame for awake balls). */
export function decayStuck(b: Ball, dt: number): void {
  if (b.stuckT > 0) b.stuckT = Math.max(0, b.stuckT - dt * 0.5);
}
