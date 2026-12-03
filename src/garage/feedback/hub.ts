/*
 * The feedback hub: one feedback layer per mounted game, reachable from shared code that has no
 * FeatureContext (the task kit's turner, tray and hints, the marker UIs). `feedback()` returns a
 * silent no-op until game.ts mounts the real layer, and again after dispose, so calling it from a
 * unit test, during set up or after exit is always safe. See docs/garage/FEEDBACK-PLAN.md.
 */
import type { TargetKind } from './feedback-math.ts';

/** A world point: anything with x, y, z (a THREE.Vector3). */
export interface WorldPoint {
  x: number;
  y: number;
  z: number;
}

export interface Feedback {
  /* ---------- runtime (game.ts) ---------- */
  /** Start of a game frame, before anything writes to the DOM: reads, timers, cursor. */
  frame(dt: number): void;
  /** Accepted state change: step chime, task chime and the next cue. */
  onState(completed: number, eventType: string | null): void;

  /* ---------- presses and refusals ---------- */
  /** A press landed at client (x, y): a small ring there, a click and a light buzz. */
  press(x: number, y: number, opts?: { sound?: boolean; el?: Element | null }): void;
  /** A refused action: a dull sound, a buzz and a head shake (a fade under reduced motion) of what was pressed. */
  wrong(opts?: { el?: Element | null }): void;

  /* ---------- the task target (marker UIs) ---------- */
  /** The marker of the move that is due (null: none). Feeds hover, cursor, slot glow and cues. */
  target(el: HTMLElement | null, kind?: TargetKind): void;
  /** A marker went away: it stops being the target only if it still is (other markers stay). */
  untarget(el: HTMLElement): void;
  /** Verb of the current move for the hover label. Null: the label of the panel's main action. */
  label(text: string | null): void;
  /** A press away from the target: show where it is. */
  miss(): void;
  /** Pulse the current target once ('idle' respects the Show hints setting, 'next' always shows). */
  cue(kind: 'idle' | 'next'): void;

  /* ---------- turning (task-kit turner) ---------- */
  turnGrab(): void;
  /** The ring at the pointer: progress p (0..1) while a pointer turns. */
  turnRing(x: number, y: number, p: number): void;
  turnTick(): void;
  turnEnd(): void;
  /** The turn reached its end: -1 the thread let go (a pop), 1 the part seated (a snug click). */
  turnFree(dir: 1 | -1): void;

  /* ---------- dragging (task-kit tray) ---------- */
  lift(x: number, y: number): void;
  /** The held part moved. `fits`: it goes on the current target now (null: the task cannot say). */
  carry(x: number, y: number, fits: boolean | null): void;
  /** Released after a drag: placed (snap) or not (it glides home). */
  drop(placed: boolean): void;
  /** A part landed back in its tray chip. */
  home(): void;

  /* ---------- world micro feedback (features, high tier only) ---------- */
  dust(at: WorldPoint): void;
  drip(at: WorldPoint): void;
  glint(at: WorldPoint): void;
}

const noop = () => {};

const NOOP: Feedback = {
  frame: noop,
  onState: noop,
  press: noop,
  wrong: noop,
  target: noop,
  untarget: noop,
  label: noop,
  miss: noop,
  cue: noop,
  turnGrab: noop,
  turnRing: noop,
  turnTick: noop,
  turnEnd: noop,
  turnFree: noop,
  lift: noop,
  carry: noop,
  drop: noop,
  home: noop,
  dust: noop,
  drip: noop,
  glint: noop,
};

let current: Feedback | null = null;

/** The mounted feedback layer, or a silent stand-in. */
export function feedback(): Feedback {
  return current ?? NOOP;
}

/** Mount a layer; the returned function unmounts it (only if it is still the mounted one). */
export function mountFeedback(f: Feedback): () => void {
  current = f;
  return () => {
    if (current === f) current = null;
  };
}
