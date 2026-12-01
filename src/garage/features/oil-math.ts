/*
 * Pure gesture math for the oil and filter task. No DOM, no three.js, so the
 * unit tests can run it directly: signed drag angle around a pivot,
 * accumulated and clamped progress, ratchet tick counting, snap validation,
 * a ray against a plane, and the level of the oil in the bike.
 */

export const TAU = Math.PI * 2;

/** Fold any angle into (-PI, PI]. */
export function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r <= -Math.PI) r += TAU;
  return r;
}

/** Screen angle of a point around a pivot. Screen y grows downward, so a positive change is clockwise. */
export function angleAround(
  px: number,
  py: number,
  cx: number,
  cy: number,
): number {
  return Math.atan2(py - cy, px - cx);
}

export const clamp01 = (v: number): number =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

export const clamp = (v: number, lo: number, hi: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

/* ---------- rotate gesture ---------- */

export interface TurnConfig {
  /** +1 when clockwise on screen advances the task, -1 for counter clockwise. */
  dir: 1 | -1;
  /** Radians of turning that make progress 1. */
  total: number;
  /** Pointer closer than this to the pivot has no stable angle and is ignored (pixels). */
  deadZone: number;
  /** Largest believable change of angle between two events (radians). Bigger jumps are clipped. */
  maxStep: number;
}

export interface TurnState {
  /** Angle of the previous accepted pointer sample, or null before the first one. */
  last: number | null;
  /** Accumulated turning in the advancing direction, clamped to 0..total radians. */
  rad: number;
}

export function turnStart(): TurnState {
  return { last: null, rad: 0 };
}

export function turnProgress(s: TurnState, cfg: TurnConfig): number {
  return clamp01(s.rad / cfg.total);
}

/**
 * Feed one pointer sample. Returns the new state (the input is not changed).
 * Turning against the direction takes progress back, never below 0: there is
 * no penalty for reversing, and no progress is lost beyond what was turned.
 */
export function turnMove(
  s: TurnState,
  cfg: TurnConfig,
  px: number,
  py: number,
  cx: number,
  cy: number,
): TurnState {
  // Inside the dead zone the angle is meaningless. Forget the reference angle, so a swipe straight
  // through the pivot cannot count as a half turn when the pointer comes out on the other side.
  if (Math.hypot(px - cx, py - cy) < cfg.deadZone)
    return s.last === null ? s : { last: null, rad: s.rad };
  const a = angleAround(px, py, cx, cy);
  if (s.last === null) return { last: a, rad: s.rad };
  const raw = wrapAngle(a - s.last);
  const step = clamp(raw, -cfg.maxStep, cfg.maxStep);
  return { last: a, rad: clamp(s.rad + step * cfg.dir, 0, cfg.total) };
}

/** A new grab continues from the progress already made, with no reference angle. */
export function turnRegrab(s: TurnState): TurnState {
  return { last: null, rad: s.rad };
}

/* ---------- ratchet ticks ---------- */

/** Number of whole ticks reached at a progress (0..1) when the full turn has `ticks` ticks. */
export function tickIndex(progress: number, ticks: number): number {
  return Math.floor(clamp01(progress) * ticks + 1e-9);
}

/**
 * Ticks passed going forward between two progress values. Backward motion is
 * silent (a ratchet is free on the return stroke), so it counts as zero.
 */
export function ticksCrossed(from: number, to: number, ticks: number): number {
  const a = tickIndex(from, ticks);
  const b = tickIndex(to, ticks);
  return b > a ? b - a : 0;
}

/**
 * Swing of the hand sprite in degrees. The handle sweeps over `swing` degrees
 * and flicks back every `stroke` radians of progress, like real ratchet
 * strokes, instead of circling the fastener.
 */
export function strokeAngleDeg(
  rad: number,
  strokeRad: number,
  swingDeg: number,
): number {
  if (strokeRad <= 0) return 0;
  const f = (((rad % strokeRad) + strokeRad) % strokeRad) / strokeRad;
  return (f - 0.5) * swingDeg;
}

/* ---------- snapping ---------- */

export interface Pt {
  x: number;
  y: number;
}

/** Snap reach in pixels: generous on small screens, never absurd on big ones. */
export function snapRadiusPx(viewW: number, viewH: number): number {
  return clamp(0.11 * Math.min(viewW, viewH), 46, 96);
}

export interface SnapResult {
  ok: boolean;
  dist: number;
}

/** Whether a released pointer is close enough to a target in screen space. */
export function validateSnap(
  pointer: Pt,
  target: Pt,
  radius: number,
): SnapResult {
  const dist = Math.hypot(pointer.x - target.x, pointer.y - target.y);
  return { ok: Number.isFinite(dist) && dist <= radius, dist };
}

/** Index of the nearest target inside its radius, or -1. */
export function nearestSnap(
  pointer: Pt,
  targets: readonly { at: Pt; radius: number }[],
): number {
  let best = -1;
  let bestD = Infinity;
  targets.forEach((t, i) => {
    const r = validateSnap(pointer, t.at, t.radius);
    if (r.ok && r.dist < bestD) {
      bestD = r.dist;
      best = i;
    }
  });
  return best;
}

/** Whether a point lies in a rectangle grown by `pad` on every side. */
export function inRect(
  p: Pt,
  r: { left: number; top: number; right: number; bottom: number },
  pad = 0,
): boolean {
  return (
    p.x >= r.left - pad &&
    p.x <= r.right + pad &&
    p.y >= r.top - pad &&
    p.y <= r.bottom + pad
  );
}

/* ---------- ray against a plane ---------- */

export type V3 = readonly [number, number, number];

/** Point where a ray meets a plane, or null when parallel or behind the origin. */
export function rayPlane(
  origin: V3,
  dir: V3,
  planePoint: V3,
  planeNormal: V3,
): V3 | null {
  const denom =
    dir[0] * planeNormal[0] + dir[1] * planeNormal[1] + dir[2] * planeNormal[2];
  if (Math.abs(denom) < 1e-6) return null;
  const t =
    ((planePoint[0] - origin[0]) * planeNormal[0] +
      (planePoint[1] - origin[1]) * planeNormal[1] +
      (planePoint[2] - origin[2]) * planeNormal[2]) /
    denom;
  if (t < 0) return null;
  return [
    origin[0] + dir[0] * t,
    origin[1] + dir[1] * t,
    origin[2] + dir[2] * t,
  ];
}

/* ---------- oil level ---------- */

export interface Band {
  lo: number;
  hi: number;
}

/** The marked band on the gauge. The pour stops inside it. */
export const OIL_BAND: Band = { lo: 0.58, hi: 0.76 };

/** Where the pour stops by itself: the middle of the band. */
export const OIL_STOP = (OIL_BAND.lo + OIL_BAND.hi) / 2;

/**
 * One step of pouring. The level only rises, never passes the stop, and a
 * non positive dt or rate changes nothing: overfilling cannot happen.
 */
export function pourStep(
  level: number,
  dt: number,
  rate: number,
  stop: number = OIL_STOP,
): { level: number; done: boolean } {
  const cur = clamp(level, 0, stop);
  if (!(dt > 0) || !(rate > 0)) return { level: cur, done: cur >= stop };
  const next = Math.min(stop, cur + dt * rate);
  return { level: next, done: next >= stop - 1e-9 };
}

export const inBand = (level: number, band: Band = OIL_BAND): boolean =>
  level >= band.lo - 1e-9 && level <= band.hi + 1e-9;

/* ---------- smoothing ---------- */

/** Frame rate independent exponential approach of `cur` toward `target`. */
export function approach(
  cur: number,
  target: number,
  dt: number,
  rate: number,
): number {
  if (!(dt > 0)) return cur;
  return target + (cur - target) * Math.exp(-rate * dt);
}
