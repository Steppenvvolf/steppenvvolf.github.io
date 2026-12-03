/*
 * Pure model of the oil and filter task: the fixed step order, the gestures
 * inside each step, which tray part belongs to which step, and the visual
 * state derived from the committed steps. The game state is the only source
 * of truth, so a reload in the middle of the task looks right.
 */
import { OIL_STOP } from './oil-math.ts';
import {
  doneSet as specDoneSet,
  nextStep,
  stepIndex as specIndex,
  stepRow as specRow,
} from './task-kit/steps.ts';
import type { TaskSpec } from './task-kit/steps.ts';

export const OIL_TASK = 'oil_filter';

export const OIL_STEPS = [
  'pan_placed',
  'drained',
  'old_filter_removed',
  'new_filter_seated',
  'fastener_closed',
  'refilled',
  'cap_closed',
  'pan_returned',
] as const;
export type OilStep = (typeof OIL_STEPS)[number];

/** One gesture of a step. A step commits when its last gesture completes. */
export type GestureId =
  | 'place_pan'
  | 'turn_drain_open'
  | 'unscrew_old'
  | 'lift_old'
  | 'place_new'
  | 'turn_new'
  | 'turn_drain_close'
  | 'open_cap'
  | 'place_bottle'
  | 'pour'
  | 'turn_cap_close'
  | 'return_pan';

export const GESTURES: Readonly<Record<OilStep, readonly GestureId[]>> = {
  pan_placed: ['place_pan'],
  drained: ['turn_drain_open'],
  old_filter_removed: ['unscrew_old', 'lift_old'],
  new_filter_seated: ['place_new', 'turn_new'],
  fastener_closed: ['turn_drain_close'],
  refilled: ['open_cap', 'place_bottle', 'pour'],
  cap_closed: ['turn_cap_close'],
  pan_returned: ['return_pan'],
};

/** The oil task as a task-kit spec: the step machine in task-kit/steps.ts runs on this. */
export const OIL_SPEC: TaskSpec<OilStep, GestureId> = {
  task: OIL_TASK,
  steps: OIL_STEPS,
  gestures: GESTURES,
};

export type PartId =
  | 'pan'
  | 'ratchet'
  | 'filter_new'
  | 'filter_box'
  | 'filter_slim'
  | 'filter_old'
  | 'bottle_oil'
  | 'bottle_gear';

/** Part that does the work in a step, or null when the hand does it. */
export function requiredPart(step: OilStep): PartId | null {
  switch (step) {
    case 'pan_placed':
    case 'pan_returned':
      return 'pan';
    case 'drained':
    case 'old_filter_removed':
    case 'fastener_closed':
      return 'ratchet';
    case 'new_filter_seated':
      return 'filter_new';
    case 'refilled':
      return 'bottle_oil';
    case 'cap_closed':
      return null;
  }
}

export const isOilStep = (s: string): s is OilStep =>
  (OIL_STEPS as readonly string[]).includes(s);

export function doneSet(steps: readonly string[]): Set<OilStep> {
  return specDoneSet(OIL_SPEC, steps);
}

/** First step not committed yet, or null when the task is finished. */
export function nextOilStep(steps: readonly string[]): OilStep | null {
  return nextStep(OIL_SPEC, steps);
}

/** 0-based position of a step. */
export const stepIndex = (s: OilStep): number => specIndex(OIL_SPEC, s);

export interface OilVisual {
  /** The pan sits under the engine (false: it lies in the tray). */
  panPlaced: boolean;
  /** Oil in the pan, 0..1 of its depth. */
  panFill: number;
  /** The drain fastener has been opened and not yet closed. */
  drainOpen: boolean;
  /** The old canister is still on the engine. */
  oldFilterOn: boolean;
  /** The new canister is on the engine. */
  newFilterOn: boolean;
  /** The filler cap is off. */
  capOpen: boolean;
  /** Oil in the engine, 0..1 on the gauge. */
  level: number;
}

/** Starting level of the old oil on the gauge: inside the band, so it reads as "full". */
export const START_LEVEL = 0.66;
/** Fill of the pan after the drain: the old oil is all in there. */
export const PAN_FULL = 0.7;

export function visualFor(steps: readonly string[]): OilVisual {
  const d = doneSet(steps);
  return {
    panPlaced: d.has('pan_placed') && !d.has('pan_returned'),
    panFill: d.has('drained') ? PAN_FULL : 0,
    drainOpen: d.has('drained') && !d.has('fastener_closed'),
    oldFilterOn: !d.has('old_filter_removed'),
    newFilterOn: d.has('new_filter_seated'),
    capOpen: d.has('refilled') && !d.has('cap_closed'),
    level: d.has('refilled') ? OIL_STOP : d.has('drained') ? 0 : START_LEVEL,
  };
}

/** Which part sits in the tray as a choice, in display order. */
export function trayParts(steps: readonly string[]): PartId[] {
  const v = visualFor(steps);
  const d = doneSet(steps);
  const out: PartId[] = [];
  if (!v.panPlaced) out.push('pan');
  out.push('ratchet');
  if (d.has('old_filter_removed')) out.push('filter_old');
  out.push('filter_box');
  if (!v.newFilterOn) out.push('filter_new');
  out.push('filter_slim');
  out.push('bottle_gear');
  out.push('bottle_oil');
  return out;
}

/** The step a part belongs to given what is done, or null when it belongs to none right now. */
export function impliedStep(
  part: PartId,
  steps: readonly string[],
): OilStep | null {
  const d = doneSet(steps);
  switch (part) {
    case 'pan':
      return d.has('pan_placed') ? 'pan_returned' : 'pan_placed';
    case 'ratchet':
      if (!d.has('drained')) return 'drained';
      if (!d.has('old_filter_removed')) return 'old_filter_removed';
      if (!d.has('fastener_closed')) return 'fastener_closed';
      return null;
    case 'filter_new':
      return 'new_filter_seated';
    case 'bottle_oil':
      return 'refilled';
    default:
      return null;
  }
}

export type ChipVerdict =
  | { kind: 'ok' }
  /** A look alike: right moment, wrong part. */
  | { kind: 'wrong_part' }
  /** A real part, but not for this step. `implied` is the step it belongs to, when there is one. */
  | { kind: 'wrong_order'; implied: OilStep | null };

export function classifyChip(
  part: PartId,
  steps: readonly string[],
): ChipVerdict {
  const next = nextOilStep(steps);
  if (part === 'filter_box' || part === 'filter_slim') {
    return next === 'new_filter_seated'
      ? { kind: 'wrong_part' }
      : { kind: 'wrong_order', implied: 'new_filter_seated' };
  }
  if (part === 'bottle_gear')
    return next === 'refilled'
      ? { kind: 'wrong_part' }
      : { kind: 'wrong_order', implied: 'refilled' };
  if (part === 'filter_old') return { kind: 'wrong_order', implied: null };
  if (next === null) return { kind: 'wrong_order', implied: null };
  const implied = impliedStep(part, steps);
  if (implied === next) return { kind: 'ok' };
  return { kind: 'wrong_order', implied };
}

export type CameraView = 'side' | 'cap' | 'drain';

/** Which camera anchor serves a step. 'drain' falls back to 'side' on a bike without `cam_oil_drain`. */
export function cameraFor(step: OilStep | null): CameraView {
  if (step === 'refilled' || step === 'cap_closed') return 'cap';
  return step === 'drained' || step === 'fastener_closed' ? 'drain' : 'side';
}

/** Tiles of the "where am I" row: done, current, or still to come. */
export function stepRow(
  steps: readonly string[],
): { id: OilStep; state: 'done' | 'current' | 'todo' }[] {
  return specRow(OIL_SPEC, steps);
}
