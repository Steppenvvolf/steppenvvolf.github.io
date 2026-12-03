/*
 * Pure input mapping: key codes to actions, held keys to a normalized move
 * vector, joystick offsets to a move vector, and the rule that decides when
 * game keys must be ignored. No DOM types beyond plain strings so node:test
 * can import the file directly.
 */

export type GameAction =
  | 'interact'
  | 'back'
  | 'escape'
  | 'notebook'
  | 'pause'
  | 'rotate'
  | 'stations'
  | 'throw';

/** Movement beyond this many pixels is a look drag, never a click or a throw. */
export const DRAG_SLOP = 5;
/** A press held longer than this (ms) is not a click either. */
export const TAP_MS = 450;

/** Click versus drag: a press is a click when it moved no more than DRAG_SLOP px and was released within TAP_MS. */
export function isTapGesture(movedPx: number, heldMs: number, moved = false): boolean {
  return !moved && movedPx <= DRAG_SLOP && heldMs <= TAP_MS;
}

export type MoveKey = 'forward' | 'back' | 'left' | 'right';

export interface ControlMap {
  move: readonly string[];
  interact: string;
  back: string;
  rotate: string;
  /** Throws the ball in hand (the keyboard twin of a click). */
  throw: string;
  notebook: string;
  pause: string;
  escape: string;
}

export const DEFAULT_CONTROLS: ControlMap = {
  move: [
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ],
  interact: 'KeyE',
  back: 'KeyQ',
  rotate: 'KeyR',
  throw: 'KeyF',
  notebook: 'KeyN',
  pause: 'KeyP',
  escape: 'Escape',
};

const MOVE_BY_CODE: Record<string, MoveKey> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  KeyD: 'right',
};

/** Left and right arrows turn the view (A and D strafe). */
const TURN_BY_CODE: Record<string, TurnKey> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export type TurnKey = 'left' | 'right';

/** Keyboard turn speed in degrees per second. */
export const KEY_TURN_DEG_PER_S = 120;

export function moveKeyFor(
  code: string,
  map: ControlMap = DEFAULT_CONTROLS,
): MoveKey | null {
  if (!map.move.includes(code)) return null;
  return MOVE_BY_CODE[code] ?? null;
}

export function turnKeyFor(
  code: string,
  map: ControlMap = DEFAULT_CONTROLS,
): TurnKey | null {
  if (!map.move.includes(code)) return null;
  return TURN_BY_CODE[code] ?? null;
}

/** Turn intent from held turn keys: +1 turns left (yaw up), -1 turns right, 0 when none or both. */
export function turnVector(held: ReadonlySet<TurnKey>): number {
  return (held.has('left') ? 1 : 0) - (held.has('right') ? 1 : 0);
}

export function actionFor(
  code: string,
  map: ControlMap = DEFAULT_CONTROLS,
): GameAction | null {
  if (code === map.interact) return 'interact';
  if (code === map.back) return 'back';
  if (code === map.escape) return 'escape';
  if (code === map.notebook) return 'notebook';
  if (code === map.pause) return 'pause';
  if (code === map.rotate) return 'rotate';
  if (code === map.throw) return 'throw';
  return null;
}

/**
 * Local move intent from held keys: x = strafe right, z = forward. Length is
 * 0 or 1, so a diagonal is never faster than a straight line. Opposite keys
 * cancel.
 */
export function moveVector(held: ReadonlySet<MoveKey>): {
  x: number;
  z: number;
} {
  const x = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  const z = (held.has('forward') ? 1 : 0) - (held.has('back') ? 1 : 0);
  const len = Math.hypot(x, z);
  return len > 0 ? { x: x / len, z: z / len } : { x: 0, z: 0 };
}

/**
 * Joystick offset in pixels to a move vector. Screen up is forward. A dead
 * zone removes thumb jitter, the rest is rescaled so the response starts at 0,
 * and the length is clamped to 1.
 */
export function joystickVector(
  dx: number,
  dy: number,
  radius: number,
  deadZone = 0.12,
): { x: number; z: number } {
  if (radius <= 0) return { x: 0, z: 0 };
  const len = Math.hypot(dx, dy) / radius;
  if (len <= deadZone) return { x: 0, z: 0 };
  const scaled = Math.min(1, (len - deadZone) / (1 - deadZone));
  const k = scaled / (len * radius);
  return { x: dx * k, z: -dy * k };
}

/** Turn a local move intent into a world XZ direction for a given yaw. */
export function worldMove(
  local: { x: number; z: number },
  yaw: number,
): { x: number; z: number } {
  // yaw 0 looks down -Z (north). Forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw).
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return { x: local.x * c - local.z * s, z: -local.x * s - local.z * c };
}

export interface KeyTargetInfo {
  tagName?: string;
  isContentEditable?: boolean;
  type?: string;
}

/** Text entry and value widgets keep their keys: the game must not react. */
export function isEditableTarget(t: KeyTargetInfo | null | undefined): boolean {
  if (!t) return false;
  if (t.isContentEditable) return true;
  const tag = (t.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export interface KeyContext {
  target: KeyTargetInfo | null;
  modalOpen: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/** Game keys are live only outside text fields, outside modals, without chords. */
export function shouldHandleGameKey(ctx: KeyContext): boolean {
  if (ctx.ctrlKey || ctx.metaKey || ctx.altKey) return false;
  if (ctx.modalOpen) return false;
  return !isEditableTarget(ctx.target);
}

/** The Meta (Command, Windows) key itself. macOS never delivers keyup for keys released while it is held. */
export function isMetaKeyCode(code: string): boolean {
  return (
    code === 'MetaLeft' ||
    code === 'MetaRight' ||
    code === 'OSLeft' ||
    code === 'OSRight'
  );
}

export interface KeyScopeInfo {
  /** The event target is inside the game root. */
  insideRoot: boolean;
  /** The target is body, the document or the window (nothing specific has focus). */
  isPageLevel: boolean;
  /** The player last pressed or focused something inside the game, not the page around it. */
  gameOwnsKeys: boolean;
}

/**
 * Keys inside the game root always count. Page level keys (nothing focused)
 * only count while the game owns the keyboard, so a non overlay embed does
 * not steal arrows and scrolling from the page around it.
 */
export function keyInScope(i: KeyScopeInfo): boolean {
  if (i.insideRoot) return true;
  return i.isPageLevel && i.gameOwnsKeys;
}

/** Chrome refuses a new pointer lock request for about a second after an unlock. */
export const LOCK_RETRY_MS = 1500;

/**
 * When may pointer lock be requested again after a denial? A lock that has
 * worked before was only refused by the browser's cooldown, so retry soon.
 * A lock that never worked (blocked by policy) stays off until the setting
 * is toggled.
 */
export function lockRetryAt(now: number, lockEverWorked: boolean): number {
  return lockEverWorked ? now + LOCK_RETRY_MS : Number.POSITIVE_INFINITY;
}

/**
 * A pointer lock request with `unadjustedMovement` was rejected. A browser that does not
 * support raw input rejects with NotSupportedError: ask again plainly (and remember it).
 * Anything else (cooldown, policy) is a real denial.
 */
export function lockRejectionPlan(
  wasUnadjusted: boolean,
  errorName: string | undefined,
): 'plain' | 'deny' {
  return wasUnadjusted && errorName === 'NotSupportedError' ? 'plain' : 'deny';
}

/** Pitch clamp shared by mouse, touch and keyboard look. */
export const PITCH_LIMIT = (80 * Math.PI) / 180;

export function applyLook(
  yaw: number,
  pitch: number,
  dx: number,
  dy: number,
  sensitivity: number,
  invertY: boolean,
): { yaw: number; pitch: number } {
  const k = 0.0025 * sensitivity;
  const ny = yaw - dx * k;
  const np = pitch + (invertY ? dy : -dy) * k;
  return {
    yaw: Math.atan2(Math.sin(ny), Math.cos(ny)),
    pitch: Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, np)),
  };
}
