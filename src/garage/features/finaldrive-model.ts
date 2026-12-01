/*
 * Pure model of the final drive check: the fixed step order, the gestures
 * inside each step, which tray part is on offer, which container is right,
 * and what the housing shows for any list of committed steps. The game state
 * is the only truth, so a reload in the middle of the task looks right.
 * Nothing here has a real amount in it: the level window is a picture.
 */
import { doneSet, nextStep, stepRow } from './task-kit/steps.ts';
import type { TaskSpec } from './task-kit/steps.ts';

export const FD_TASK = 'final_drive';

export const FD_STEPS = ['inspected', 'indicator_resolved', 'closed'] as const;
export type FdStep = (typeof FD_STEPS)[number];

export type FdGesture =
  'sweep' | 'open_panel' | 'read' | 'place_bottle' | 'fill' | 'close_panel';

export const FD_GESTURES: Readonly<Record<FdStep, readonly FdGesture[]>> = {
  inspected: ['sweep', 'open_panel'],
  indicator_resolved: ['read', 'place_bottle', 'fill'],
  closed: ['close_panel'],
};

export const FD_SPEC: TaskSpec<FdStep, FdGesture> = {
  task: FD_TASK,
  steps: FD_STEPS,
  gestures: FD_GESTURES,
};

export type FdPart = 'lamp' | 'bottle_gear' | 'bottle_engine';

/** The marked band of the level window, as a share of the window height. */
export const FD_BAND = { lo: 0.56, hi: 0.8 } as const;
/** What the window shows while the check says LOW. */
export const FD_LOW = 0.16;
/** The top up stops by itself here, inside the band. */
export const FD_STOP = (FD_BAND.lo + FD_BAND.hi) / 2;

export const nextFdStep = (done: readonly string[]): FdStep | null =>
  nextStep(FD_SPEC, done);

export const fdStepRow = (done: readonly string[]) => stepRow(FD_SPEC, done);

export interface FdVisual {
  /** The inspection panel stands open. */
  panelOpen: boolean;
  /** Level in the window, 0..1. */
  level: number;
  /** The window reads LOW (below the band). */
  low: boolean;
}

/** What the housing shows for the committed steps. */
export function visualFor(done: readonly string[]): FdVisual {
  const d = doneSet(FD_SPEC, done);
  const filled = d.has('indicator_resolved');
  const closed = d.has('closed');
  const open = d.has('inspected') && !closed;
  return {
    panelOpen: open,
    level: filled ? FD_STOP : FD_LOW,
    low: !filled,
  };
}

/** The tray parts on offer while a gesture is due. */
export function trayParts(g: FdGesture | null): readonly FdPart[] {
  if (g === 'sweep') return ['lamp'];
  if (g === 'place_bottle') return ['bottle_gear', 'bottle_engine'];
  return [];
}

export type ChipVerdict = 'ok' | 'wrong_container' | 'not_now';

/** What a tray part means for the gesture that is due. */
export function classifyPart(part: FdPart, g: FdGesture | null): ChipVerdict {
  if (g === 'sweep') return part === 'lamp' ? 'ok' : 'not_now';
  if (g === 'place_bottle') {
    if (part === 'bottle_gear') return 'ok';
    if (part === 'bottle_engine') return 'wrong_container';
    return 'not_now';
  }
  return 'not_now';
}

/** The part a gesture needs, for the glowing chip. */
export function requiredPart(g: FdGesture | null): FdPart | null {
  if (g === 'sweep') return 'lamp';
  if (g === 'place_bottle') return 'bottle_gear';
  return null;
}

/**
 * Sweeping the lamp across the housing. Only moves inside the housing count,
 * in either direction, so back and forth works. `width` is the housing width
 * in pixels; about one and a half passes finish it.
 */
export function sweepAdd(
  progress: number,
  dx: number,
  inside: boolean,
  width: number,
): number {
  const p = Math.min(1, Math.max(0, progress));
  if (!inside || !(width > 0) || !Number.isFinite(dx)) return p;
  return Math.min(1, p + Math.abs(dx) / (width * 1.6));
}

/**
 * Hold to fill. The level only rises and stops at FD_STOP, so it can never
 * overfill and a negative step changes nothing.
 */
export function fillStep(
  level: number,
  dt: number,
  rate: number,
  stop: number = FD_STOP,
): { level: number; done: boolean } {
  const cur = Math.min(stop, Math.max(0, level));
  if (!(dt > 0) || !(rate > 0)) return { level: cur, done: cur >= stop };
  const next = Math.min(stop, cur + dt * rate);
  return { level: next, done: next >= stop - 1e-9 };
}

export const inFdBand = (level: number): boolean =>
  level >= FD_BAND.lo - 1e-9 && level <= FD_BAND.hi + 1e-9;
