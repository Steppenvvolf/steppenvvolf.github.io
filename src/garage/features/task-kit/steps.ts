/*
 * Pure step machine of a service task. A TaskSpec names the steps in their
 * fixed order and the gestures inside each step; the committed steps of the
 * game state are the only truth. Nothing here touches the DOM or three.js, so
 * node:test runs it directly (steps.test.ts).
 */

export interface TaskSpec<
  S extends string = string,
  G extends string = string,
> {
  /** Objective id in the game state, for example 'oil_filter'. */
  task: string;
  steps: readonly S[];
  /** The gestures of each step, in order. A step commits when its last gesture ends. */
  gestures: Readonly<Record<S, readonly G[]>>;
}

export const doneSet = <S extends string>(
  spec: TaskSpec<S, string>,
  done: readonly string[],
): Set<S> => {
  const known = spec.steps as readonly string[];
  return new Set(done.filter((s) => known.includes(s)) as S[]);
};

/** First step not committed yet, or null when the task is finished. */
export function nextStep<S extends string>(
  spec: TaskSpec<S, string>,
  done: readonly string[],
): S | null {
  const d = doneSet(spec, done);
  for (const s of spec.steps) if (!d.has(s)) return s;
  return null;
}

export const stepIndex = <S extends string>(
  spec: TaskSpec<S, string>,
  s: S,
): number => spec.steps.indexOf(s);

/** Tiles of the "where am I" row: done, current, or still to come. */
export function stepRow<S extends string>(
  spec: TaskSpec<S, string>,
  done: readonly string[],
): { id: S; state: 'done' | 'current' | 'todo' }[] {
  const d = doneSet(spec, done);
  const next = nextStep(spec, done);
  return spec.steps.map((id) => ({
    id,
    state: d.has(id) ? 'done' : id === next ? 'current' : 'todo',
  }));
}

/** The gesture that is due now: `substep` inside the next step. */
export function currentGesture<S extends string, G extends string>(
  spec: TaskSpec<S, G>,
  done: readonly string[],
  substep: number,
): G | null {
  const s = nextStep(spec, done);
  return s ? (spec.gestures[s][substep] ?? null) : null;
}

export type Advance<S extends string> =
  /** The finished gesture is not the one that was due: ignore it. */
  | { kind: 'stale' }
  /** More gestures remain in the step. */
  | { kind: 'next'; substep: number }
  /** That was the last gesture: commit the step. */
  | { kind: 'commit'; step: S };

/** What a finished gesture means for the step machine. */
export function advance<S extends string, G extends string>(
  spec: TaskSpec<S, G>,
  done: readonly string[],
  substep: number,
  finished: G,
): Advance<S> {
  const step = nextStep(spec, done);
  if (!step) return { kind: 'stale' };
  const list = spec.gestures[step];
  if (list[substep] !== finished) return { kind: 'stale' };
  if (substep < list.length - 1) return { kind: 'next', substep: substep + 1 };
  return { kind: 'commit', step };
}

export interface MainButtonPlan<S extends string, G extends string> {
  /** Nothing left to do. */
  none: boolean;
  /** Assisted: the button plays one gesture. Otherwise it plays the whole step. */
  perGesture: boolean;
  step: S | null;
  gesture: G | null;
}

/** What the main button of the panel does right now. */
export function mainButtonPlan<S extends string, G extends string>(
  spec: TaskSpec<S, G>,
  done: readonly string[],
  substep: number,
  assisted: boolean,
): MainButtonPlan<S, G> {
  const step = nextStep(spec, done);
  const gesture = currentGesture(spec, done, substep);
  return {
    none: step === null,
    perGesture: assisted && gesture !== null,
    step,
    gesture,
  };
}

/** Number of gestures in the whole task. */
export const gestureCount = (spec: TaskSpec): number =>
  spec.steps.reduce((n, s) => n + spec.gestures[s].length, 0);
