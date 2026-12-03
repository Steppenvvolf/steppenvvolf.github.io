/*
 * Motion feel shared by every task (owner, 2026-12-03: rotations and part motions must feel smooth
 * and physical, never too fast). Pure numbers and functions, no DOM and no three.js, so node:test
 * runs them directly (motion.test.ts).
 *
 * Every follow is dt based. A long frame (tab switch, hitch) is clamped first, then the rest is
 * walked in fixed sub steps, so the feel is the same at 30, 60 and 144 fps. No follow anywhere
 * may use a per frame `lerp(a, b, constant)`: that runs twice as fast at 120 fps as at 60.
 */

/** Feel of a turned part (fastener, cap, canister, plug) under the hand. */
export interface TurnFeel {
  /** Fastest the part turns under the hand, degrees per second. */
  maxDegPerS: number;
  /** Slowest it creeps toward the hand, so the last degrees never hang on an exponential tail. */
  minDegPerS: number;
  /** Rate of the exponential approach toward the hand, per second. */
  followPerS: number;
  /** The hand may run at most this far ahead of (or behind) the part: a fast flick banks no more. */
  leadDeg: number;
  /** The last degrees of a turn ease out, as a thread lets go or a part seats. */
  releaseDeg: number;
  /** Speed at the very end of that ease, as a fraction of maxDegPerS. */
  releaseFloor: number;
  /** Pointer degrees to part degrees. 1: the part follows the hand round its circle. */
  gain: number;
  /** Played turns (button, R key, assisted tap): average speed in degrees per second. */
  autoDegPerS: number;
  /** Shortest played turn for a whole turn, seconds (scaled down for a turn already partly done). */
  autoMinS: number;
  /** Absolute floor of a played turn, seconds. */
  autoFloorS: number;
}

export const TURN_FEEL: Readonly<TurnFeel> = Object.freeze({
  maxDegPerS: 300,
  minDegPerS: 30,
  followPerS: 14,
  leadDeg: 45,
  releaseDeg: 40,
  releaseFloor: 0.35,
  gain: 1,
  // A sine in-out ease peaks at PI / 2 times its average: 200 average is a 314 deg/s peak, the cap.
  autoDegPerS: 200,
  autoMinS: 0.55,
  autoFloorS: 0.18,
});

/** Frame step limits: frames longer than `max` are clamped, the rest is walked in steps of `sub`. */
export const MOTION_DT = Object.freeze({ max: 0.05, sub: 1 / 240 });

/** Durations and eases of the shared part motions (tray flights, lift, follow). Seconds. */
export const MOTION = Object.freeze({
  /** Snap into a slot: an eased travel with a mild overshoot (about 2 percent), then the contact. */
  snapS: 0.42,
  snapEase: 'back.out(1.0)',
  /** Back to the tray after a drop that did not fit: a gentle glide, never a jump. */
  homeS: 0.4,
  homeEase: 'power2.inOut',
  /** The part shrinks into its chip over the end of the glide. */
  homeShrinkS: 0.12,
  /** Lift on pick up (shadow and scale). */
  liftS: 0.12,
  /** A held part follows the pointer at this rate per second (exponential, dt based). */
  followPerS: 24,
  /** A played turn eases in and out. */
  turnEase: 'sine.inOut',
});

const RAD2DEG = 180 / Math.PI;

/** Exponential approach of `current` toward `target`. Exact for any frame rate when the target holds still. */
export function damp(
  current: number,
  target: number,
  ratePerS: number,
  dt: number,
): number {
  if (!(dt > 0) || !(ratePerS > 0)) return current;
  return target + (current - target) * Math.exp(-ratePerS * dt);
}

/** Anything with x, y, z: a THREE.Vector3, an object position. */
export interface Xyz {
  x: number;
  y: number;
  z: number;
}

/**
 * Move `obj` toward `target` by a frame (or a pointer event) of `dt` seconds at `k` per second:
 * the dt based replacement for `obj.lerp(target, 0.65)`. Long gaps are clamped to MOTION_DT.max,
 * so a hitch never teleports the part. Returns `obj`.
 */
export function follow<T extends Xyz>(obj: T, target: Xyz, k: number, dt: number): T {
  const a = dampFactor(k, dt);
  obj.x += (target.x - obj.x) * a;
  obj.y += (target.y - obj.y) * a;
  obj.z += (target.z - obj.z) * a;
  return obj;
}

/** The factor to lerp by for a frame of `dt` seconds at `ratePerS` (use instead of a constant lerp factor). */
export function dampFactor(ratePerS: number, dt: number): number {
  if (!(dt > 0) || !(ratePerS > 0)) return 0;
  return 1 - Math.exp(-ratePerS * Math.min(dt, MOTION_DT.max));
}

const smoothstep = (x: number): number =>
  x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

/** Speed limit in degrees per second at progress `p` of a turn of `totalDeg`: the cap, eased down at the end. */
export function turnSpeedCap(
  p: number,
  totalDeg: number,
  feel: Readonly<TurnFeel> = TURN_FEEL,
): number {
  const left = Math.max(0, 1 - p) * totalDeg;
  const k = feel.releaseDeg > 0 ? smoothstep(left / feel.releaseDeg) : 1;
  return feel.maxDegPerS * (feel.releaseFloor + (1 - feel.releaseFloor) * k);
}

/**
 * One frame of the part following the hand. `shown` and `target` are progress 0..1 of a turn of
 * `totalRad` radians; the result is the new shown progress. The approach is exponential with a
 * small minimum speed, capped by turnSpeedCap (which eases out near the end), and sub stepped so
 * the same input gives the same motion at any frame rate.
 */
export function followTurn(
  shown: number,
  target: number,
  dt: number,
  totalRad: number,
  feel: Readonly<TurnFeel> = TURN_FEEL,
): number {
  const totalDeg = totalRad * RAD2DEG;
  if (!(totalDeg > 0)) return target;
  const span = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), MOTION_DT.max);
  if (span <= 0) return shown;
  const n = Math.max(1, Math.ceil(span / MOTION_DT.sub - 1e-9));
  const h = span / n;
  const follow = 1 - Math.exp(-feel.followPerS * h);
  const floor = (feel.minDegPerS * h) / totalDeg;
  let v = shown;
  for (let i = 0; i < n; i++) {
    const gap = target - v;
    const dist = Math.abs(gap);
    if (dist < 1e-6) return target;
    const cap = (turnSpeedCap(v, totalDeg, feel) * h) / totalDeg;
    const step = Math.min(dist, cap, Math.max(dist * follow, floor));
    v += gap > 0 ? step : -step;
  }
  return v;
}

/** The hand's progress, kept within leadDeg of the part, so a flick never banks a whole turn. */
export function leadClamp(
  hand: number,
  shown: number,
  totalRad: number,
  feel: Readonly<TurnFeel> = TURN_FEEL,
): number {
  const totalDeg = totalRad * RAD2DEG;
  if (!(totalDeg > 0)) return hand;
  const lead = feel.leadDeg / totalDeg;
  return Math.min(Math.max(hand, shown - lead), shown + lead, 1);
}

/** Seconds a played turn takes from progress `p0` to the end of a turn of `totalRad`. */
export function autoTurnSeconds(
  p0: number,
  totalRad: number,
  feel: Readonly<TurnFeel> = TURN_FEEL,
): number {
  const left = Math.min(1, Math.max(0, 1 - p0));
  const byRate = (left * totalRad * RAD2DEG) / feel.autoDegPerS;
  return Math.max(feel.autoFloorS, byRate, feel.autoMinS * left);
}

/**
 * The angle a part visibly turns over a whole gesture. A task maps progress p to p * this angle;
 * when a TurnDef does not say, it is the pointer angle of the gesture (cfg.total): 1 to 1.
 */
export function turnVisualRad(cfgTotal: number, visualRad?: number): number {
  return visualRad !== undefined && visualRad > 0 ? visualRad : cfgTotal;
}

/** Revolutions of a turn of `rad` radians. */
export const revolutions = (rad: number): number => rad / (2 * Math.PI);

/** Shared flights travel at most this fast, metres per second (a part is carried, not thrown). */
export const FLIGHT_MAX_MPS = 0.5;

/** Seconds of a flight over `distM` metres: never under `minS`, never faster than FLIGHT_MAX_MPS, capped at `maxS`. */
export function flightSeconds(distM: number, minS: number, maxS = 1.2): number {
  const d = Number.isFinite(distM) ? Math.max(0, distM) : 0;
  return Math.min(Math.max(minS, d / FLIGHT_MAX_MPS), Math.max(minS, maxS));
}

/** Pointer radians that complete a turn of `totalRad` at a given gain (part radians per pointer radian). */
export function pointerTotal(
  totalRad: number,
  feel: Readonly<TurnFeel> = TURN_FEEL,
): number {
  return feel.gain > 0 ? totalRad / feel.gain : totalRad;
}
