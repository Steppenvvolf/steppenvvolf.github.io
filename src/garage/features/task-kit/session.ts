/*
 * One focus session of a service task: an AbortController for listeners, a
 * busy counter, and every timeline the task starts. Timelines are tagged when
 * they are made: 'kill' ones are thrown away when the player leaves (the scene
 * is rebuilt from the committed state anyway), 'finish' ones are run to their
 * end so a half played reveal can never leave a part in a wrong look.
 * Cleanups registered with onEnd (tray listeners, held parts) run at the end.
 * A cleanup registered while no session is running (at feature set up) runs at the end of EVERY
 * session; one registered during a session runs once, at the end of that session.
 */
import type { FeatureContext } from '../api.ts';

export type Gsap = FeatureContext['gsap'];
export type Timeline = ReturnType<Gsap['timeline']>;
export type TlKind = 'finish' | 'kill';

interface Tracked {
  line: Timeline;
  kind: TlKind;
}

export interface TaskSession {
  /** True between start() and end(). */
  alive(): boolean;
  /** Aborted when the session ends. Pass it to addEventListener. */
  signal(): AbortSignal | undefined;
  /** Number of things that are playing and must not be interrupted by a repaint. */
  busy: number;
  /**
   * Hold busy. Without a timeline, pair it with release() in the clip's onComplete; note that a
   * 'kill' clip that is killed never completes, so killAll() and end() reset busy to 0. With a
   * timeline the hold is bound to it and let go by itself when the clip completes (checked in
   * prune) or is killed (onInterrupt); do not also call release() for a bound hold.
   */
  hold(line?: Timeline): void;
  release(): void;
  /** A new timeline owned by the session. */
  tl(kind?: TlKind): Timeline;
  /**
   * Reduced motion: jump straight to the end of the timeline. A clip that finishes inside another
   * clip's jump (an onComplete that starts the next gesture) is queued and finished right after it,
   * never recursively.
   */
  run(line: Timeline): Timeline;
  /** Drop finished timelines from the registry (cheap, safe to call every frame). */
  prune(): void;
  /** Cleanup at the end: of every session when registered at set up, of this session when registered during one. */
  onEnd(fn: () => void): void;
  start(): void;
  /** Finish the 'finish' timelines, kill the rest, abort listeners, run cleanups. */
  end(): void;
  /** Same as end() without the abort: used when the state is reset under a live session. */
  killAll(): void;
  size(): number;
}

export function createSession(gsap: Gsap, reduced: () => boolean): TaskSession {
  let ac: AbortController | null = null;
  let cleanups: (() => void)[] = [];
  // Registered before any session ran (feature set up): they belong to every session.
  const always: (() => void)[] = [];
  const anims = new Set<Tracked>();
  // Holds bound to a timeline (hold(line)): let go when the line completes or is killed.
  const bound = new Set<Timeline>();
  const letGo = (line: Timeline) => {
    if (!bound.delete(line)) return;
    s.busy = Math.max(0, s.busy - 1);
  };
  // Reduced motion jumps: a clip finished inside another clip's jump waits in this queue.
  const jumps: Timeline[] = [];
  let jumping = false;
  const s: TaskSession = {
    busy: 0,
    alive: () => ac !== null,
    signal: () => ac?.signal,
    hold(line) {
      s.busy++;
      if (!line) return;
      bound.add(line);
      line.eventCallback('onInterrupt', () => letGo(line));
    },
    release() {
      s.busy = Math.max(0, s.busy - 1);
    },
    tl(kind = 'kill') {
      const line = gsap.timeline();
      anims.add({ line, kind });
      return line;
    },
    run(line) {
      if (!reduced()) return line;
      jumps.push(line);
      if (jumping) return line;
      jumping = true;
      try {
        // A bounded loop: a chain of clips that keeps starting new ones cannot spin forever.
        for (let i = 0; i < 64 && jumps.length > 0; i++) jumps.shift()?.progress(1);
        jumps.length = 0;
      } finally {
        jumping = false;
      }
      return line;
    },
    prune() {
      for (const a of anims) if (a.line.totalProgress() >= 1) anims.delete(a);
      for (const line of bound) if (line.totalProgress() >= 1) letGo(line);
    },
    onEnd(fn) {
      if (ac) cleanups.push(fn);
      else always.push(fn);
    },
    start() {
      ac = new AbortController();
      cleanups = [];
      s.busy = 0;
    },
    killAll() {
      for (const a of [...anims]) if (a.kind === 'finish') a.line.progress(1);
      for (const a of anims) a.line.kill();
      anims.clear();
      bound.clear();
      s.busy = 0;
    },
    end() {
      if (!ac) return;
      const a = ac;
      ac = null;
      const list = cleanups;
      cleanups = [];
      a.abort();
      s.killAll();
      for (const fn of [...list, ...always]) {
        try {
          fn();
        } catch {
          /* one failing cleanup must not block the rest */
        }
      }
    },
    size: () => anims.size,
  };
  return s;
}
