/*
 * Pure rules of the feedback layer (docs/garage/FEEDBACK-PLAN.md): the cursor state, the idle nudge
 * timer, the slot proximity rule, the wrong-action reason lookup, the haptic patterns and the
 * tooltip placement. No DOM, no three.js: node:test runs them (feedback-math.test.ts).
 */

/* ---------- cursor ---------- */

export type CursorState =
  | 'default'
  | 'pointer'
  | 'grab'
  | 'grabbing'
  | 'turn'
  | 'blocked';

/** What a task target asks of the player: turn it, drag something to it, or press it. */
export type TargetKind = 'turn' | 'drag' | 'tap';

export interface CursorInput {
  mode: 'menu' | 'explore' | 'focus';
  /** Touch controls are on: there is no cursor to draw. */
  touch: boolean;
  /** A pointer is down on the view (a look drag in the garage). */
  pressed: boolean;
  /** What the pointer rests on: nothing, a usable object (garage) or the task target of a kind. */
  over: 'none' | 'use' | TargetKind;
  /** Something is in hand: a part dragged from the tray, or a turn in progress. */
  holding: 'none' | 'part' | 'turn';
  /** The thing under the pointer refuses right now: a busy target, or a slot the held part does not fit. */
  refused: boolean;
}

/**
 * One cursor per situation, the same meaning everywhere:
 * pointer = press it, grab = you can take or drag here (the garage view drags to look),
 * grabbing = in hand or dragging, turn = circle to turn, blocked = not now, default = nothing to do.
 */
export function cursorFor(i: CursorInput): CursorState {
  if (i.touch || i.mode === 'menu') return 'default';
  if (i.holding === 'turn') return 'turn';
  if (i.holding === 'part') return i.refused ? 'blocked' : 'grabbing';
  if (i.refused && i.over !== 'none') return 'blocked';
  if (i.mode === 'explore') {
    if (i.over !== 'none') return 'pointer';
    return i.pressed ? 'grabbing' : 'grab';
  }
  if (i.over === 'turn') return 'turn';
  if (i.over === 'drag') return 'grab';
  if (i.over === 'tap' || i.over === 'use') return 'pointer';
  return 'default';
}

/* ---------- idle nudge ---------- */

/** Seconds without progress before the next target pulses once. Earlier than the first idle glow (12 s). */
export const IDLE_NUDGE_S = 8;

export interface IdleNudge {
  /** The player did something: restart the clock and arm the nudge again. */
  touch(): void;
  /** Advance the clock. Returns true once, on the frame the idle time first reaches the limit. */
  tick(dt: number, allowed: boolean): boolean;
  idle(): number;
}

/** Fires once per idle stretch. Time only counts while `allowed` (no animation playing, a target exists). */
export function createIdleNudge(after: number = IDLE_NUDGE_S): IdleNudge {
  let idle = 0;
  let fired = false;
  return {
    touch() {
      idle = 0;
      fired = false;
    },
    tick(dt, allowed) {
      if (!allowed || fired || !(dt > 0)) return false;
      idle += Math.min(dt, 0.25);
      if (idle >= after) {
        fired = true;
        return true;
      }
      return false;
    },
    idle: () => idle,
  };
}

/* ---------- slot proximity ---------- */

/** The slot glows once the held part is within this many snap radii. */
export const SLOT_NEAR_K = 2.2;

export type SlotState = 'far' | 'near' | 'over' | 'refused';

/**
 * Where a held part is relative to a slot. `fits` is true when the part goes there now, false
 * when it does not, null when the task cannot say (no promise is made: it stays 'far').
 */
export function slotState(
  dx: number,
  dy: number,
  radius: number,
  fits: boolean | null,
): SlotState {
  if (fits === null || !(radius > 0)) return 'far';
  const d = Math.hypot(dx, dy);
  if (!(d <= radius * SLOT_NEAR_K)) return 'far';
  if (!fits) return 'refused';
  return d <= radius ? 'over' : 'near';
}

/* ---------- wrong-action reason ---------- */

export interface WhyInput {
  event: { type: string; task?: unknown; step?: unknown };
  code: string;
  messageKey: string;
  /** What the state would have accepted instead (the next step id for an out of order step). */
  expected?: string;
}

export interface Why {
  /** Key of the line to show. */
  key: string;
  /** For `fb.why.first`: the key of the step label to put in it. */
  stepKey?: string;
  /** Key to show when the step label is missing. */
  fallback: string;
}

/**
 * Turn a rejection into one line that says why, not only "no". An out of order step names the
 * step that comes first ("Not yet. First: Open the air cleaner cover."); every other reason
 * keeps its own specific message.
 */
export function whyNot(i: WhyInput): Why {
  const fallback = i.messageKey;
  if (
    i.event.type === 'COMMIT_STEP' &&
    i.code === 'wrong_order' &&
    typeof i.event.task === 'string' &&
    typeof i.expected === 'string' &&
    i.expected !== ''
  )
    return {
      key: 'fb.why.first',
      stepKey: `steps.${i.event.task}.${i.expected}`,
      fallback,
    };
  return { key: fallback, fallback };
}

/* ---------- haptics ---------- */

export type HapticKind = 'press' | 'tick' | 'snap' | 'free' | 'wrong' | 'done' | 'task';

/** navigator.vibrate patterns in ms: short and light, a pattern only where the meaning is "no" or "finished". */
export const HAPTICS: Readonly<Record<HapticKind, number | readonly number[]>> =
  Object.freeze({
    press: 8,
    tick: 4,
    snap: 14,
    free: 18,
    wrong: [12, 60, 12],
    done: [10, 40, 16],
    task: [14, 50, 14, 50, 24],
  });

/** Ratchet ticks buzz at most this often (seconds), so a fast turn is a purr, not a rattle. */
export const TICK_HAPTIC_GAP_S = 0.07;

/* ---------- tooltip placement ---------- */

/**
 * Top left of a tooltip of size w x h next to the pointer at (x, y), inside a view of vw x vh.
 * It sits below right of the pointer and flips to the other side near an edge.
 */
export function tooltipAt(
  x: number,
  y: number,
  w: number,
  h: number,
  vw: number,
  vh: number,
  gap = 16,
): { x: number; y: number } {
  let left = x + gap;
  let top = y + gap + 4;
  if (left + w > vw - 8) left = x - gap - w;
  if (top + h > vh - 8) top = y - gap - h;
  return {
    x: Math.round(Math.min(Math.max(8, left), Math.max(8, vw - w - 8))),
    y: Math.round(Math.min(Math.max(8, top), Math.max(8, vh - h - 8))),
  };
}
