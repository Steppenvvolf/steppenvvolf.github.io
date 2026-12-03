/*
 * A part carried under the pointer: follows each pointer event by a dt based factor, so the feel is the
 * same with a 60 Hz and a 120 Hz pointer (the per event `lerp(w, 0.65)` it replaces ran twice as fast on
 * the faster screen). The rate matches the old 0.65 at 60 Hz, so the part still settles under the finger
 * when the pointer stops (no per frame catch up runs between events).
 */
import { follow, type Xyz } from './task-kit/motion.ts';

/** About 0.65 of the gap per 60 Hz event. */
export const HELD_FOLLOW_PER_S = 63;

export function createHeldFollow(ratePerS = HELD_FOLLOW_PER_S) {
  let last = -1;
  return (pos: Xyz, target: Xyz): void => {
    const now = performance.now();
    const dt = last < 0 ? 1 / 60 : (now - last) / 1000;
    last = now;
    follow(pos, target, ratePerS, dt);
  };
}
