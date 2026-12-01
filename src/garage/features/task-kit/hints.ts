/*
 * Idle hints of a task: a glow after the first threshold, the words after the
 * second, the assisted-mode offer after the third (config.hintSeconds, 12 /
 * 25 / 45 s by default), plus a timed "pulse" that makes the next target glow
 * for a few seconds. Pure bookkeeping: the feature draws the hints.
 */
export interface HintCallbacks {
  glow(): void;
  words(): void;
  offer(): void;
  /** The pulse timer ran out. */
  expire(): void;
}

export interface TaskHints {
  /** The player did something: restart the idle clock. */
  touch(): void;
  /** Hold the idle clock (an animation is playing) without resetting it. */
  tick(dt: number, idleAllowed: boolean): void;
  /** Make the target glow for `sec` seconds. */
  pulse(sec: number): void;
  /** True while the pulse is on. */
  active(): boolean;
  reset(): void;
}

export function createHints(
  seconds: readonly number[],
  cb: HintCallbacks,
): TaskHints {
  let idle = 0;
  let level = 0;
  let left = 0;
  return {
    touch() {
      idle = 0;
      level = 0;
    },
    reset() {
      idle = 0;
      level = 0;
      left = 0;
    },
    pulse(sec) {
      left = Math.max(left, sec);
    },
    active: () => left > 0,
    tick(dt, idleAllowed) {
      if (idleAllowed) {
        idle += dt;
        const [a = 12, b = 25, c = 45] = seconds;
        if (level < 1 && idle >= a) {
          level = 1;
          cb.glow();
        } else if (level < 2 && idle >= b) {
          level = 2;
          cb.words();
        } else if (level < 3 && idle >= c) {
          level = 3;
          cb.offer();
        }
      }
      if (left > 0) {
        left -= dt;
        if (left <= 0) {
          left = 0;
          cb.expire();
        }
      }
    },
  };
}
