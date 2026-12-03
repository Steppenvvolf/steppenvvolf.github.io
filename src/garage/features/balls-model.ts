/*
 * Pure rules and numbers of the ball corner: where the hoop, goal and holders are (world metres, south wall),
 * the colliders derived from them, the scoring tests, the kick rule and the throw / kick velocities.
 * No three.js. See docs/garage/BALLS-PLAN.md.
 */
import type { Box3d, Rim } from './balls-physics.ts';

/** The south wall surface (the wall with the clock, the photo and the breach). Local +z of every GLB points into the room, away from it. */
export const SOUTH_Z = 4.5;

export type BallKind = 'basket' | 'soccer';

export const HOLDER = {
  /** Ring height (the GLB origin). */
  y: 1.43,
  /** Ring centre: distance off the wall. */
  ringZ: 0.175,
  /** Inner radius of the ring. */
  inner: 0.075,
  x: { basket: 2.3, soccer: 2.7 } as Record<BallKind, number>,
} as const;

/** Where a ball sits at rest in its holder (centre), world metres. */
export function seat(kind: BallKind, radius: number): { x: number; y: number; z: number } {
  const drop = Math.sqrt(Math.max(0, radius * radius - HOLDER.inner * HOLDER.inner));
  return { x: HOLDER.x[kind], y: HOLDER.y + drop, z: SOUTH_Z - HOLDER.ringZ };
}

export const HOOP = {
  x: 3.55,
  /** Backboard 0.90 x 0.60 x 0.03, back 0.08 m off the wall, centre height 2.75. */
  boardW: 0.9,
  boardH: 0.6,
  boardCy: 2.75,
  boardBack: 0.08,
  boardThick: 0.03,
  rimY: 2.6,
  rimR: 0.2286,
  rimTube: 0.009,
  /** Distance of the ring centre from the wall surface. */
  rimOut: 0.08 + 0.03 + 0.15 + 0.2286,
} as const;

export const HOOP_RIM: Rim = {
  cx: HOOP.x,
  cy: HOOP.rimY,
  cz: SOUTH_Z - HOOP.rimOut,
  R: HOOP.rimR,
  tube: HOOP.rimTube,
};

export const HOOP_BOARD: Box3d = {
  minX: HOOP.x - HOOP.boardW / 2,
  maxX: HOOP.x + HOOP.boardW / 2,
  minY: HOOP.boardCy - HOOP.boardH / 2,
  maxY: HOOP.boardCy + HOOP.boardH / 2,
  minZ: SOUTH_Z - HOOP.boardBack - HOOP.boardThick,
  maxZ: SOUTH_Z - HOOP.boardBack,
  kind: 'board',
};

export const GOAL = {
  x: 3.35,
  width: 1.3,
  height: 1.1,
  /** Decal stands this far off the brick (m). */
  offset: 0.004,
  /** Scoring mouth, inside the posts. */
  mouth: { minX: 2.78, maxX: 3.92, minY: 0.05, maxY: 1.02 },
} as const;

/** Minimum wall hit speed (m/s) that counts as a goal. */
export const GOAL_MIN_SPEED = 1.5;

/** Ball touches the south wall inside the painted mouth, fast enough, and it is the soccer ball. Returns true on a goal. */
export function goalScore(
  kind: BallKind,
  nz: number,
  impact: number,
  cx: number,
  cy: number,
  goal: typeof GOAL = GOAL,
): boolean {
  if (kind !== 'soccer') return false;
  if (nz > -0.9) return false; // only the south wall (normal points to -z)
  if (impact < GOAL_MIN_SPEED) return false;
  const m = goal.mouth;
  return cx >= m.minX && cx <= m.maxX && cy >= m.minY && cy <= m.maxY;
}

/**
 * The ball centre crossed the rim plane downward inside the ring during the last step (prev -> now).
 * Fraction 0.98 of the radius forgives a ball that grazes the rim and still drops through.
 */
export function rimScore(
  px: number, py: number, pz: number,
  x: number, y: number, z: number,
  rim: Rim,
): boolean {
  if (!(py > rim.cy && y <= rim.cy)) return false;
  const t = (py - rim.cy) / (py - y);
  const ix = px + (x - px) * t;
  const iz = pz + (z - pz) * t;
  return Math.hypot(ix - rim.cx, iz - rim.cz) <= rim.R * 0.98;
}

export interface KickInput {
  /** Player position and yaw (0 looks north = -z). */
  px: number;
  pz: number;
  yaw: number;
  /** Ball centre, radius, speed. */
  bx: number;
  by: number;
  bz: number;
  radius: number;
  speed: number;
  held: boolean;
  handsFull: boolean;
}

export const KICK = {
  /** Horizontal reach from the player's centre to the ball centre. */
  reach: 1.2,
  /** Half angle of the front cone (rad, horizontal view direction). */
  cone: (50 * Math.PI) / 180,
  /** Floor contact slack (ball centre above radius, m). */
  floorSlack: 0.03,
  /** A ball rolling faster than this is not kicked (it is already moving away). */
  maxSpeed: 2,
  /** The body radius: a ball closer than this is under the player, not in front. */
  minDist: 0.3,
} as const;

/** Distance to the ball when a click would kick it, else -1. Rules: hands empty, on the floor, within reach, in front. */
export function kickEligible(k: KickInput): number {
  if (k.handsFull || k.held) return -1;
  if (k.by - k.radius > KICK.floorSlack) return -1;
  if (k.speed > KICK.maxSpeed) return -1;
  const dx = k.bx - k.px;
  const dz = k.bz - k.pz;
  const d = Math.hypot(dx, dz);
  if (d > KICK.reach || d < KICK.minDist) return -1;
  // forward = (-sin yaw, -cos yaw); angle between forward and the direction to the ball
  const fx = -Math.sin(k.yaw);
  const fz = -Math.cos(k.yaw);
  const cos = (dx * fx + dz * fz) / d;
  if (cos < Math.cos(KICK.cone)) return -1;
  return d;
}

export interface Vel3 {
  x: number;
  y: number;
  z: number;
}

export const THROW = { speed: 8.5, lift: 0.14 } as const;
export const KICK_SPEED: Record<BallKind, number> = { soccer: 6.5, basket: 5.5 };
const PITCH_FULL = Math.PI / 3;

/** View direction (yaw, pitch) times speed, with `lift` radians added to the pitch (a slight arc). */
export function throwVelocity(out: Vel3, yaw: number, pitch: number, speed: number = THROW.speed, lift: number = THROW.lift): Vel3 {
  const p = pitch + lift;
  const cp = Math.cos(p);
  out.x = -Math.sin(yaw) * cp * speed;
  out.y = Math.sin(p) * speed;
  out.z = -Math.cos(yaw) * cp * speed;
  return out;
}

/** Kick: along the horizontal view direction, lift grows with how far the player looks up. */
export function kickVelocity(out: Vel3, kind: BallKind, yaw: number, pitch: number): Vel3 {
  const s = KICK_SPEED[kind];
  const up = Math.min(1, Math.max(0, pitch / PITCH_FULL));
  out.x = -Math.sin(yaw) * s;
  out.z = -Math.cos(yaw) * s;
  out.y = 1.2 + 4.0 * up;
  return out;
}
