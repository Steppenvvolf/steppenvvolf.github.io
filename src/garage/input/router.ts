/*
 * Input router: keyboard, mouse (drag to look, optional pointer lock) and
 * touch (joystick, look drag, tap). It owns no game rules. It reports move
 * intent, look deltas, taps and actions, and it can always be cleared so no
 * key or finger stays "held" after a pause, a blur or a cancelled pointer.
 */
import {
  DRAG_SLOP,
  actionFor,
  isTapGesture,
  joystickVector,
  isMetaKeyCode,
  keyInScope,
  lockRejectionPlan,
  lockRetryAt,
  moveKeyFor,
  moveVector,
  shouldHandleGameKey,
  turnKeyFor,
  turnVector,
} from './mapping.ts';
import type { ControlMap, GameAction, MoveKey, TurnKey } from './mapping.ts';

export type InputDevice = 'keyboard' | 'mouse' | 'touch';

/** Focus tasks receive canvas pointer gestures through this sink instead of look. */
export interface GestureSink {
  down(x: number, y: number, pointerId: number): void;
  move(x: number, y: number, dx: number, dy: number, pointerId: number): void;
  up(x: number, y: number, pointerId: number): void;
  cancel(): void;
}

export interface InputOptions {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  joystick: HTMLElement;
  joystickKnob: HTMLElement;
  signal: AbortSignal;
  controls: ControlMap;
  /** Walking and looking are allowed (explore mode, no modal). */
  canMove(): boolean;
  isModalOpen(): boolean;
  wantsPointerLock(): boolean;
  onAction(action: GameAction): void;
  /** Look delta in pixels. `touch` is true for a finger drag. */
  onLook(dx: number, dy: number, touch: boolean): void;
  /** A click or tap on the canvas that was not a drag. Coordinates are client pixels. */
  onTap(clientX: number, clientY: number, device: InputDevice): void;
  onDevice(device: InputDevice): void;
  onLockChange(locked: boolean, denied: boolean): void;
  /** The window lost focus. Held input is cleared first; the game decides about pausing. */
  onWindowBlur?(): void;
}

export interface InputRouter {
  /** Local move intent: x = strafe right, z = forward, length 0..1. */
  move(): { x: number; z: number };
  /** Keyboard turn intent: 1 turns left, -1 turns right, 0 none. */
  turn(): number;
  /** Last pointer position over the canvas in client pixels, or null (touch, keyboard, locked). */
  hover(): { x: number; y: number } | null;
  isLocked(): boolean;
  exitLock(): void;
  /** Release every held key, finger and drag. */
  clear(): void;
  /** Allow pointer lock requests again (the player toggled the setting). */
  resetLockDenied(): void;
  setGestureSink(sink: GestureSink | null): void;
  gestureActive(): boolean;
  cancelGesture(): void;
  device(): InputDevice;
}

export function createInput(o: InputOptions): InputRouter {
  const { root, canvas, joystick, joystickKnob, signal } = o;
  const held = new Set<MoveKey>();
  const heldTurn = new Set<TurnKey>();
  let stick = { x: 0, z: 0 };
  let stickId: number | null = null;
  let stickOrigin = { x: 0, y: 0 };
  let device: InputDevice = 'keyboard';
  let hover: { x: number; y: number } | null = null;
  let locked = false;
  // Pointer lock may be requested again once this time (performance.now) has passed.
  let lockRetryAfter = 0;
  let lockWorked = false;
  // True while the player is working with the game, not with the page around it.
  let gameOwnsKeys = true;
  let sink: GestureSink | null = null;
  let sinkPointer: number | null = null;

  // One canvas pointer at a time drives look or a gesture. Others are ignored.
  let drag: {
    id: number;
    type: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    t: number;
  } | null = null;

  const setDevice = (d: InputDevice) => {
    if (d === device) return;
    device = d;
    o.onDevice(d);
  };

  const resetStick = () => {
    stickId = null;
    stick = { x: 0, z: 0 };
    joystickKnob.style.transform = '';
    joystick.classList.remove('is-held');
  };

  const cancelGesture = () => {
    if (sinkPointer !== null) {
      sinkPointer = null;
      sink?.cancel();
    }
  };

  const clear = () => {
    held.clear();
    heldTurn.clear();
    resetStick();
    if (drag) {
      try {
        canvas.releasePointerCapture(drag.id);
      } catch {
        /* capture may already be gone */
      }
      drag = null;
      canvas.classList.remove('is-dragging');
    }
    cancelGesture();
  };

  /* ---------- keyboard ---------- */
  const isPageLevel = (target: EventTarget | null) =>
    target === document.body ||
    target === document.documentElement ||
    target === window ||
    target === document;
  const inScope = (target: EventTarget | null) =>
    keyInScope({
      insideRoot: target instanceof Node && root.contains(target),
      isPageLevel: isPageLevel(target),
      gameOwnsKeys,
    });
  // Pointer or focus inside the game gives it the keyboard; anywhere else gives it back to the page.
  const claim = (e: Event) => {
    gameOwnsKeys = e.target instanceof Node && root.contains(e.target);
  };
  document.addEventListener('pointerdown', claim, { signal, capture: true });
  document.addEventListener('focusin', claim, { signal, capture: true });

  window.addEventListener(
    'keydown',
    (e) => {
      // macOS sends no keyup for keys released while Cmd is held: drop everything.
      if (isMetaKeyCode(e.code)) {
        held.clear();
        heldTurn.clear();
      }
      if (!inScope(e.target)) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      const ok = shouldHandleGameKey({
        target: t
          ? { tagName: t.tagName, isContentEditable: t.isContentEditable }
          : null,
        modalOpen: o.isModalOpen(),
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
      });
      if (!ok) return;
      const mk = moveKeyFor(e.code, o.controls);
      if (mk) {
        // Arrow keys must not scroll anything while the game has the keys.
        e.preventDefault();
        setDevice('keyboard');
        if (o.canMove()) held.add(mk);
        return;
      }
      const tk = turnKeyFor(e.code, o.controls);
      if (tk) {
        e.preventDefault();
        setDevice('keyboard');
        if (o.canMove()) heldTurn.add(tk);
        return;
      }
      const action = actionFor(e.code, o.controls);
      if (action) {
        if (e.repeat) return;
        e.preventDefault();
        setDevice('keyboard');
        o.onAction(action);
      }
    },
    { signal },
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (isMetaKeyCode(e.code)) {
        held.clear();
        heldTurn.clear();
      }
      const mk = moveKeyFor(e.code, o.controls);
      if (mk) held.delete(mk);
      const tk = turnKeyFor(e.code, o.controls);
      if (tk) heldTurn.delete(tk);
    },
    { signal },
  );

  /* ---------- canvas pointer: look, tap, gestures ---------- */
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      setDevice(e.pointerType === 'touch' ? 'touch' : 'mouse');
      if (locked) return;
      if (drag) return;
      canvas.focus({ preventScroll: true });
      if (sink) {
        sinkPointer = e.pointerId;
        sink.down(e.clientX, e.clientY, e.pointerId);
      }
      drag = {
        id: e.pointerId,
        type: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
        t: e.timeStamp,
      };
      canvas.classList.add('is-dragging');
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointers cannot always be captured */
      }
      if (e.pointerType === 'touch') e.preventDefault();
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (locked) {
        if (o.canMove()) o.onLook(e.movementX, e.movementY, false);
        return;
      }
      if (e.pointerType === 'mouse') hover = { x: e.clientX, y: e.clientY };
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      if (
        !drag.moved &&
        Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_SLOP
      ) {
        drag.moved = true;
      }
      if (sinkPointer === e.pointerId && sink) {
        sink.move(e.clientX, e.clientY, dx, dy, e.pointerId);
      } else if (drag.moved && o.canMove()) {
        o.onLook(dx, dy, drag.type === 'touch');
      }
    },
    { signal },
  );
  const endDrag = (e: PointerEvent, cancelled: boolean) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    canvas.classList.remove('is-dragging');
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (sinkPointer === e.pointerId) {
      sinkPointer = null;
      if (cancelled) sink?.cancel();
      else sink?.up(e.clientX, e.clientY, e.pointerId);
      return;
    }
    if (cancelled || !isTapGesture(Math.hypot(e.clientX - d.startX, e.clientY - d.startY), e.timeStamp - d.t, d.moved)) return;
    // A deliberate click is the only thing that may engage pointer lock.
    if (
      d.type === 'mouse' &&
      o.wantsPointerLock() &&
      performance.now() >= lockRetryAfter &&
      o.canMove()
    ) {
      requestLock();
      return;
    }
    o.onTap(e.clientX, e.clientY, d.type === 'touch' ? 'touch' : 'mouse');
  };
  canvas.addEventListener('pointerup', (e) => endDrag(e, false), { signal });
  canvas.addEventListener('pointercancel', (e) => endDrag(e, true), { signal });
  canvas.addEventListener('pointerleave', () => (hover = null), { signal });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
  // While locked, a click interacts along the centre ray.
  canvas.addEventListener(
    'click',
    (e) => {
      if (locked) o.onTap(e.clientX, e.clientY, 'mouse');
    },
    { signal },
  );

  /* ---------- pointer lock (opt in) ---------- */
  // Raw (unadjusted) mouse input is tried first; once a browser refuses it, later clicks go straight to the plain lock.
  let unadjustedOk = true;
  // Browsers that return a promise report failures through it: their pointerlockerror event is then ignored.
  let lockPromises = false;
  function requestLock() {
    const unadjusted = unadjustedOk;
    try {
      const p = (
        unadjusted
          ? canvas.requestPointerLock({ unadjustedMovement: true })
          : canvas.requestPointerLock()
      ) as unknown;
      if (p && typeof (p as Promise<void>).catch === 'function') {
        lockPromises = true;
        (p as Promise<void>).catch((err: unknown) => {
          const name = (err as { name?: string } | null)?.name;
          if (lockRejectionPlan(unadjusted, name) === 'plain') {
            unadjustedOk = false;
            requestLock();
          } else denyLock();
        });
      }
    } catch {
      if (unadjusted) {
        unadjustedOk = false;
        requestLock();
      } else denyLock();
    }
  }
  function denyLock() {
    const now = performance.now();
    // Both the rejected promise and the error event arrive for one request.
    if (now < lockRetryAfter) return;
    lockRetryAfter = lockRetryAt(now, lockWorked);
    locked = false;
    o.onLockChange(false, true);
  }
  document.addEventListener(
    'pointerlockchange',
    () => {
      const now = document.pointerLockElement === canvas;
      if (now === locked) return;
      locked = now;
      if (locked) lockWorked = true;
      hover = null;
      if (!locked) {
        held.clear();
        heldTurn.clear();
        // The browser refuses a re-lock right after an unlock: do not invite it.
        lockRetryAfter = Math.max(
          lockRetryAfter,
          lockRetryAt(performance.now(), true),
        );
      }
      o.onLockChange(locked, false);
    },
    { signal },
  );
  document.addEventListener(
    'pointerlockerror',
    () => {
      if (!lockPromises) denyLock();
    },
    { signal },
  );
  const exitLock = () => {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  };

  /* ---------- touch joystick ---------- */
  const stickRadius = () => Math.max(24, joystick.clientWidth / 2 - 8);
  joystick.addEventListener(
    'pointerdown',
    (e) => {
      if (stickId !== null) return;
      setDevice(e.pointerType === 'touch' ? 'touch' : 'mouse');
      stickId = e.pointerId;
      const r = joystick.getBoundingClientRect();
      stickOrigin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      joystick.classList.add('is-held');
      try {
        joystick.setPointerCapture(e.pointerId);
      } catch {
        /* see above */
      }
      e.preventDefault();
      moveStick(e);
    },
    { signal },
  );
  const moveStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    const radius = stickRadius();
    let dx = e.clientX - stickOrigin.x;
    let dy = e.clientY - stickOrigin.y;
    const len = Math.hypot(dx, dy);
    if (len > radius) {
      dx = (dx / len) * radius;
      dy = (dy / len) * radius;
    }
    joystickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    stick = o.canMove() ? joystickVector(dx, dy, radius) : { x: 0, z: 0 };
  };
  joystick.addEventListener('pointermove', moveStick, { signal });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    try {
      joystick.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    resetStick();
  };
  joystick.addEventListener('pointerup', endStick, { signal });
  joystick.addEventListener('pointercancel', endStick, { signal });
  joystick.addEventListener('lostpointercapture', endStick, { signal });

  /* ---------- anything that can strand held input ---------- */
  window.addEventListener(
    'blur',
    () => {
      clear();
      o.onWindowBlur?.();
    },
    { signal },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'hidden') clear();
    },
    { signal },
  );
  window.addEventListener('pagehide', clear, { signal });
  signal.addEventListener(
    'abort',
    () => {
      clear();
      exitLock();
    },
    { once: true },
  );

  return {
    turn() {
      return o.canMove() ? turnVector(heldTurn) : 0;
    },
    move() {
      if (!o.canMove()) return { x: 0, z: 0 };
      const k = moveVector(held);
      if (k.x !== 0 || k.z !== 0) return k;
      return stick;
    },
    hover: () => (locked ? null : hover),
    isLocked: () => locked,
    exitLock,
    clear,
    resetLockDenied() {
      lockRetryAfter = 0;
    },
    setGestureSink(next) {
      if (next === sink) return;
      cancelGesture();
      sink = next;
      // A press that is still down when the view arrives starts its gesture now (it was ignored while the camera moved).
      if (next && drag && sinkPointer === null) {
        sinkPointer = drag.id;
        next.down(drag.lastX, drag.lastY, drag.id);
      }
    },
    gestureActive: () => sinkPointer !== null,
    cancelGesture,
    device: () => device,
  };
}
