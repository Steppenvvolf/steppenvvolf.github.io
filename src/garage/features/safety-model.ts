/*
 * Pure model of the safety walk around: five checks in any order, the small
 * actions inside each check, and the maths of the micro interactions (the
 * gauge needle, the mirror alignment, the lever hold, the throttle twist).
 * No real pressures or measurements: the gauge has a green zone and nothing
 * else. Nothing here touches the DOM or three.js.
 */

export const SAFETY_TASK = 'safety';

export const CHECKS = [
  'tires',
  'brakes',
  'lights',
  'mirrors',
  'controls',
] as const;
export type Check = (typeof CHECKS)[number];

export type ActionId =
  | 'gauge'
  | 'lever'
  | 'pads'
  | 'key'
  | 'mirror_l'
  | 'mirror_r'
  | 'throttle'
  | 'clutch'
  | 'horn';

/** What the player does inside each check. Any order inside a check too. */
export const ACTIONS: Readonly<Record<Check, readonly ActionId[]>> = {
  tires: ['gauge'],
  brakes: ['lever', 'pads'],
  lights: ['key'],
  mirrors: ['mirror_l', 'mirror_r'],
  controls: ['throttle', 'clutch', 'horn'],
};

export const checkOf = (a: ActionId): Check =>
  CHECKS.find((c) => ACTIONS[c].includes(a)) as Check;

/** Which camera view a check works in. */
export type SafetyView = 'wheel' | 'side' | 'cockpit';
export const VIEW_OF: Readonly<Record<Check, SafetyView>> = {
  tires: 'wheel',
  brakes: 'side',
  lights: 'side',
  mirrors: 'cockpit',
  controls: 'cockpit',
};

export const doneChecks = (done: readonly string[]): Check[] =>
  CHECKS.filter((c) => done.includes(c));

export const remainingChecks = (done: readonly string[]): Check[] =>
  CHECKS.filter((c) => !done.includes(c));

/**
 * The check to work on: `want` when it is still open, else the first open one
 * after it (wrapping), else null when the walk around is finished.
 */
export function pickCheck(
  done: readonly string[],
  want: Check | null,
): Check | null {
  const left = remainingChecks(done);
  if (left.length === 0) return null;
  if (want && left.includes(want)) return want;
  const from = want ? CHECKS.indexOf(want) : -1;
  for (let i = 1; i <= CHECKS.length; i++) {
    const c = CHECKS[(from + i) % CHECKS.length] as Check;
    if (left.includes(c)) return c;
  }
  return left[0] ?? null;
}

export const actionsLeft = (
  check: Check,
  doneActions: ReadonlySet<ActionId>,
): ActionId[] => ACTIONS[check].filter((a) => !doneActions.has(a));

export const checkComplete = (
  check: Check,
  doneActions: ReadonlySet<ActionId>,
): boolean => actionsLeft(check, doneActions).length === 0;

/* ---------- tyre gauge ---------- */

/** The green zone of the gauge dial, as a share of the sweep. No pressure units anywhere. */
export const GAUGE_ZONE = { lo: 0.46, hi: 0.66 } as const;
/** Where the needle settles. */
export const GAUGE_TARGET = (GAUGE_ZONE.lo + GAUGE_ZONE.hi) / 2;
export const GAUGE_SWEEP_DEG = 240;

export const inGreen = (v: number): boolean =>
  v >= GAUGE_ZONE.lo - 1e-9 && v <= GAUGE_ZONE.hi + 1e-9;

/** Needle angle in degrees for a reading 0..1, from -120 (left) to +120. */
export const needleDeg = (v: number): number =>
  (Math.min(1, Math.max(0, v)) - 0.5) * GAUGE_SWEEP_DEG;

/**
 * The needle's swing after the gauge is pressed on the valve: a damped
 * spring toward the target that overshoots once or twice and rests inside
 * the green zone. `t` is seconds since the press.
 */
export function needleAt(t: number, target: number = GAUGE_TARGET): number {
  if (!(t > 0)) return 0;
  const k = 5.5;
  const w = 17;
  return Math.min(
    1,
    Math.max(0, target * (1 - Math.exp(-k * t) * Math.cos(w * t))),
  );
}

/* ---------- mirrors ---------- */

export interface Offset {
  x: number;
  y: number;
}

/** Start offsets of the reflection guide in pixels: each mirror begins a little off. */
export const MIRROR_START: Readonly<Record<'mirror_l' | 'mirror_r', Offset>> = {
  mirror_l: { x: 34, y: -24 },
  mirror_r: { x: -30, y: 26 },
};
/** Within this distance the guide lines count as lined up and snap. */
export const MIRROR_SNAP = 16;
export const MIRROR_LIMIT = 70;

export const mirrorAligned = (o: Offset, tol: number = MIRROR_SNAP): boolean =>
  Math.hypot(o.x, o.y) <= tol;

/** Move the reflection, limited to a disc so it cannot be lost. */
export function dragMirror(o: Offset, dx: number, dy: number): Offset {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return { ...o };
  let x = o.x + dx;
  let y = o.y + dy;
  const d = Math.hypot(x, y);
  if (d > MIRROR_LIMIT) {
    x = (x / d) * MIRROR_LIMIT;
    y = (y / d) * MIRROR_LIMIT;
  }
  return { x, y };
}

/* ---------- lever hold and throttle twist ---------- */

/** Squeeze progress while held, easing back when let go. 0..1. */
export function holdStep(
  p: number,
  dt: number,
  holding: boolean,
  rise = 2.4,
  fall = 5,
): number {
  const v = Math.min(1, Math.max(0, p));
  if (!(dt > 0)) return v;
  return holding ? Math.min(1, v + dt * rise) : Math.max(0, v - dt * fall);
}

/** Twist progress from a drag in pixels: `travel` pixels is a full twist. Never below 0. */
export function twistProgress(dragPx: number, travel: number): number {
  if (!(travel > 0) || !Number.isFinite(dragPx)) return 0;
  return Math.min(1, Math.max(0, dragPx / travel));
}

/** A twist counts when it was taken far enough before it springs back. */
export const TWIST_DONE = 0.85;
export const HOLD_DONE = 0.98;
