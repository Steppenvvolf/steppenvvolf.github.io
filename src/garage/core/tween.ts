/*
 * GSAP driven by the game's active clock instead of its own ticker, so every
 * tween freezes while the game is paused, hidden or has lost its context.
 * GSAP is a page singleton: the root time it is fed keeps rising across
 * mounts (never jumps backwards), and dispose kills every garage tween.
 */
import { gsap } from 'gsap';

let fed = 0;

export interface TweenClock {
  gsap: typeof gsap;
  /** Call once per game frame with the runtime's active time in seconds. */
  tick(activeTime: number): void;
  dispose(): void;
}

export function createTweenClock(): TweenClock {
  gsap.ticker.remove(gsap.updateRoot);
  gsap.ticker.sleep();
  const base = fed;
  let disposed = false;
  return {
    gsap,
    tick(activeTime) {
      if (disposed) return;
      fed = Math.max(fed, base + activeTime);
      gsap.updateRoot(fed);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      gsap.globalTimeline.clear();
      gsap.ticker.sleep();
    },
  };
}
