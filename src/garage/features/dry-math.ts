/*
 * Pure maths of the drying bay: how far the drying has come, how the lamp
 * looks for a given state, the small flicker, and the clock that turns frame
 * time into TICK_ACTIVE batches. Nothing here touches the DOM or three.js, so
 * node:test runs it directly (dry-math.test.ts).
 */

export interface DryState {
  activated: boolean;
  elapsed: number;
  complete: boolean;
}

/** Drying progress 0..1 (1 once complete, whatever the clock says). */
export function dryProgress(dry: DryState, seconds: number): number {
  if (dry.complete) return 1;
  if (!dry.activated) return 0;
  return Math.min(1, Math.max(0, dry.elapsed / Math.max(1e-6, seconds)));
}

/** Whole seconds left on the clock, rounded up, never negative. */
export function secondsLeft(dry: DryState, seconds: number): number {
  if (dry.complete) return 0;
  const left = seconds - (dry.activated ? dry.elapsed : 0);
  return Math.max(0, Math.ceil(left - 1e-9));
}

/** Wet sheen of the bike: 1 wet .. 0 dry. Mirrors what the wash feature draws. */
export function wetness(dry: DryState, seconds: number): number {
  return 1 - dryProgress(dry, seconds);
}

export type LampMode = 'off' | 'on' | 'standby';

/** Brightness the lamp is heading for. `switchedOff` is the player's own choice and is never saved. */
export function lampMode(dry: DryState, switchedOff: boolean): LampMode {
  if (!dry.activated) return 'off';
  if (dry.complete) return switchedOff ? 'off' : 'standby';
  return 'on';
}

export const LAMP_LEVEL: Readonly<Record<LampMode, number>> = {
  off: 0,
  on: 1,
  standby: 0.2,
};

/** Move `level` toward `target` at most `rate` per second (the glow ramps, it never jumps). */
export function rampLevel(
  level: number,
  target: number,
  dt: number,
  rate: number,
): number {
  const step = Math.max(0, rate) * Math.max(0, dt);
  if (level < target) return Math.min(target, level + step);
  return Math.max(target, level - step);
}

/**
 * Slight flicker of a hot element: two slow sines that never line up, around 0.93,
 * never below 0.86 or above 1. Deterministic in time.
 */
export function flicker(time: number): number {
  const a = Math.sin(time * 11.3) * 0.5 + Math.sin(time * 4.1 + 1.7) * 0.5;
  const b = Math.sin(time * 27.7 + 0.4);
  return 0.93 + 0.05 * a + 0.02 * b;
}

export const TICK_BATCH = 0.25;

export interface DryClock {
  /** Frame time while the loop runs. Bonus credit is paid out on top of it. */
  feed(dt: number): void;
  /** Credit extra seconds (the cloth). They are paid out at `bonusRate` x real time. */
  credit(seconds: number): void;
  /** The next chunk to dispatch as TICK_ACTIVE, or null when less than a batch is waiting. */
  take(): number | null;
  /** Everything still waiting, in chunks of at most `TICK_BATCH` (used when the clock is about to be dropped). */
  pending(): number;
  bonusLeft(): number;
  reset(): void;
}

export function createDryClock(
  batch = TICK_BATCH,
  bonusRate = 2,
): DryClock {
  let acc = 0;
  let bonus = 0;
  return {
    feed(dt) {
      if (!Number.isFinite(dt) || dt <= 0) return;
      acc += dt;
      const extra = Math.min(bonus, dt * bonusRate);
      bonus -= extra;
      acc += extra;
    },
    credit(seconds) {
      if (Number.isFinite(seconds) && seconds > 0) bonus += seconds;
    },
    take() {
      if (acc + 1e-9 < batch) return null;
      acc -= batch;
      return batch;
    },
    pending: () => acc,
    bonusLeft: () => bonus,
    reset() {
      acc = 0;
      bonus = 0;
    },
  };
}

/** Share of a delicate zone covered by a wipe: path length inside the pad over what a short stroke needs. */
export function wipeProgress(pathInside: number, padRadius: number): number {
  return Math.min(1, Math.max(0, pathInside / Math.max(1e-6, padRadius * 3)));
}
