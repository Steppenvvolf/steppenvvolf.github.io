/*
 * Pure model of the air cleaner task: the four committed steps, the gestures
 * inside each step, what the bike shows for any list of committed steps, which
 * parts sit in the tray, and the verdict on a part or an orientation. The game
 * state is the only truth, so a reload in the middle of the task is correct.
 */
import { nextStep, stepRow as specRow } from './task-kit/steps.ts';
import type { TaskSpec } from './task-kit/steps.ts';

export const AIR_TASK = 'air_cleaner';

export const AIR_STEPS = [
  'cover_open',
  'old_removed',
  'new_seated',
  'cover_closed',
] as const;
export type AirStep = (typeof AIR_STEPS)[number];

/** `latch` appears twice in a step: one tap per latch. */
export type AirGesture =
  'latch' | 'pull_cover' | 'lift_old' | 'place_new' | 'place_cover';

export const AIR_GESTURES: Readonly<Record<AirStep, readonly AirGesture[]>> = {
  cover_open: ['latch', 'latch', 'pull_cover'],
  old_removed: ['lift_old'],
  new_seated: ['place_new'],
  cover_closed: ['place_cover', 'latch', 'latch'],
};

export const AIR_SPEC: TaskSpec<AirStep, AirGesture> = {
  task: AIR_TASK,
  steps: AIR_STEPS,
  gestures: AIR_GESTURES,
};

export type AirPart = 'cover' | 'filter_old' | 'filter_new';

export const nextAirStep = (steps: readonly string[]): AirStep | null =>
  nextStep(AIR_SPEC, steps);

export const airStepRow = (steps: readonly string[]) =>
  specRow(AIR_SPEC, steps);

export interface AirVisual {
  /** The cover is on the housing (latches closed). */
  coverOn: boolean;
  oldElementOn: boolean;
  newElementOn: boolean;
}

export function airVisual(steps: readonly string[]): AirVisual {
  const has = (s: AirStep) => steps.includes(s);
  return {
    coverOn: !has('cover_open') || has('cover_closed'),
    oldElementOn: !has('old_removed'),
    newElementOn: has('new_seated'),
  };
}

/** Parts that lie in the tray, in display order. */
export function airTray(steps: readonly string[]): AirPart[] {
  const has = (s: AirStep) => steps.includes(s);
  const out: AirPart[] = [];
  if (has('cover_open') && !has('cover_closed')) out.push('cover');
  if (has('old_removed')) out.push('filter_old');
  if (!has('new_seated')) out.push('filter_new');
  return out;
}

export type AirVerdict =
  | { kind: 'ok' }
  /** The worn element is never the one to fit. */
  | { kind: 'worn' }
  /** A real part, not for this step. */
  | { kind: 'wrong_order' };

export function classifyAirPart(
  part: AirPart,
  steps: readonly string[],
): AirVerdict {
  const next = nextAirStep(steps);
  if (part === 'filter_old') return { kind: 'worn' };
  if (part === 'filter_new')
    return next === 'new_seated' ? { kind: 'ok' } : { kind: 'wrong_order' };
  return next === 'cover_closed' ? { kind: 'ok' } : { kind: 'wrong_order' };
}

/* ---------- orientation of the new element ---------- */

/** 0 is the right way round (gasket toward the engine), 1 is turned over. */
export type Flip = 0 | 1;

/** The new element starts turned over: the player has to look at it. */
export const START_FLIP: Flip = 1;

export const toggleFlip = (f: Flip): Flip => (f === 0 ? 1 : 0);

export type SeatVerdict =
  /** Right way round: it goes in. */
  | { kind: 'seat' }
  /** Wrong way round: show the ghost, send it back, say so neutrally. */
  | { kind: 'ghost' };

/** What dropping the new element on the housing does. `assist` aligns it first. */
export function seatVerdict(flip: Flip, assist: boolean): SeatVerdict {
  return flip === 0 || assist ? { kind: 'seat' } : { kind: 'ghost' };
}

/** Which gesture is due, given the committed steps and the substep. */
export function airGestureAt(
  steps: readonly string[],
  substep: number,
): AirGesture | null {
  const s = nextAirStep(steps);
  return s ? (AIR_GESTURES[s][substep] ?? null) : null;
}

/** Number of latch taps already done inside the current step (for the visuals mid step). */
export function latchesDone(substep: number, step: AirStep | null): number {
  if (step === 'cover_open') return Math.min(2, substep);
  if (step === 'cover_closed') return Math.min(2, Math.max(0, substep - 1));
  return 0;
}
