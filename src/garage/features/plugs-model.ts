/*
 * Pure model of the spark plug task: two independent cylinders, three
 * committed steps each, the gestures inside a step, what a cylinder shows for
 * any list of committed steps, the tray parts and the verdict on a part. The
 * game state is the only truth, so a reload in the middle of the task is
 * correct. No gaps, no torque values: the plugs are symbolic.
 */
import { nextStep, stepRow as specRow } from './task-kit/steps.ts';
import type { TaskSpec } from './task-kit/steps.ts';

export const PLUG_TASK = 'spark_plugs';

export type Side = 'left' | 'right';
export const SIDES: readonly Side[] = ['left', 'right'];

export type PlugKind = 'removed' | 'replaced' | 'lead_connected';
export const PLUG_KINDS: readonly PlugKind[] = [
  'removed',
  'replaced',
  'lead_connected',
];

export type PlugGesture =
  'pull_lead' | 'equip' | 'unscrew' | 'place_new' | 'screw_in' | 'connect_lead';

export const PLUG_GESTURES: Readonly<Record<PlugKind, readonly PlugGesture[]>> =
  {
    removed: ['pull_lead', 'equip', 'unscrew'],
    replaced: ['place_new', 'screw_in'],
    lead_connected: ['connect_lead'],
  };

export const stepId = (side: Side, kind: PlugKind): string => `${side}_${kind}`;

export const sideSteps = (side: Side): string[] =>
  PLUG_KINDS.map((k) => stepId(side, k));

/** One spec per cylinder: the step machine of the task kit runs on each. */
export const plugSpec = (side: Side): TaskSpec<string, PlugGesture> => ({
  task: PLUG_TASK,
  steps: sideSteps(side),
  gestures: Object.fromEntries(
    PLUG_KINDS.map((k) => [stepId(side, k), PLUG_GESTURES[k]]),
  ),
});
export const SPECS: Readonly<Record<Side, TaskSpec<string, PlugGesture>>> = {
  left: plugSpec('left'),
  right: plugSpec('right'),
};

/** The kind of the next step of a cylinder, or null when it is finished. */
export function nextKind(
  side: Side,
  steps: readonly string[],
): PlugKind | null {
  const s = nextStep(SPECS[side], steps);
  return s ? (s.slice(side.length + 1) as PlugKind) : null;
}

export const sideDone = (side: Side, steps: readonly string[]): boolean =>
  nextKind(side, steps) === null;

export const sideStepRow = (side: Side, steps: readonly string[]) =>
  specRow(SPECS[side], steps);

export function gestureFor(
  side: Side,
  steps: readonly string[],
  substep: number,
): PlugGesture | null {
  const k = nextKind(side, steps);
  return k ? (PLUG_GESTURES[k][substep] ?? null) : null;
}

/** The cylinder to work on: the preferred one while it is open, else the other open one. */
export function pickActive(
  preferred: Side,
  steps: readonly string[],
): Side | null {
  if (!sideDone(preferred, steps)) return preferred;
  const other: Side = preferred === 'left' ? 'right' : 'left';
  return sideDone(other, steps) ? null : other;
}

export interface PlugVisual {
  /** The worn plug sits in the head. */
  oldIn: boolean;
  /** The new plug sits in the head. */
  newIn: boolean;
  /** The boot is on the plug. */
  bootOn: boolean;
}

export function plugVisual(side: Side, steps: readonly string[]): PlugVisual {
  const has = (k: PlugKind) => steps.includes(stepId(side, k));
  return {
    oldIn: !has('removed'),
    newIn: has('replaced'),
    bootOn: !has('removed') || has('lead_connected'),
  };
}

export type PlugPart =
  'socket_plug' | 'socket_wide' | 'plug_new' | 'plug_long' | 'plug_old';

/** Parts in the tray for a cylinder, in display order. */
export function plugTray(side: Side, steps: readonly string[]): PlugPart[] {
  const has = (k: PlugKind) => steps.includes(stepId(side, k));
  const out: PlugPart[] = [];
  if (!has('replaced')) out.push('socket_plug', 'socket_wide');
  if (has('removed')) out.push('plug_old');
  if (!has('replaced')) out.push('plug_new', 'plug_long');
  return out;
}

export type PlugVerdict =
  | { kind: 'ok' }
  /** A look alike at the right moment: right kind of part, wrong one. */
  | { kind: 'wrong_part' }
  /** The worn plug is never fitted back. */
  | { kind: 'worn' }
  /** A real part, not for this step. */
  | { kind: 'wrong_order' };

export function classifyPlugPart(
  part: PlugPart,
  side: Side,
  steps: readonly string[],
): PlugVerdict {
  const k = nextKind(side, steps);
  if (part === 'plug_old') return { kind: 'worn' };
  if (part === 'socket_plug')
    return k === 'removed' || k === 'replaced'
      ? { kind: 'ok' }
      : { kind: 'wrong_order' };
  if (part === 'socket_wide')
    return k === 'removed' || k === 'replaced'
      ? { kind: 'wrong_part' }
      : { kind: 'wrong_order' };
  if (part === 'plug_new')
    return k === 'replaced' ? { kind: 'ok' } : { kind: 'wrong_order' };
  return k === 'replaced' ? { kind: 'wrong_part' } : { kind: 'wrong_order' };
}

/** Counts for the badge on each cylinder button: committed steps out of three. */
export const sideCount = (side: Side, steps: readonly string[]): number =>
  sideSteps(side).filter((s) => steps.includes(s)).length;
