/*
 * One focus session of a service task: an AbortController for listeners, a
 * busy counter, and every timeline the task starts. Timelines are tagged when
 * they are made: 'kill' ones are thrown away when the player leaves (the scene
 * is rebuilt from the committed state anyway), 'finish' ones are run to their
 * end so a half played reveal can never leave a part in a wrong look.
 * Cleanups registered with onEnd (tray listeners, held parts) run at the end.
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
  hold(): void;
  release(): void;
  /** A new timeline owned by the session. */
  tl(kind?: TlKind): Timeline;
  /** Reduced motion: jump straight to the end of the timeline. */
  run(line: Timeline): Timeline;
  /** Drop finished timelines from the registry (cheap, safe to call every frame). */
  prune(): void;
  /** Cleanup that runs once when the session ends. */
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
  const anims = new Set<Tracked>();
  const s: TaskSession = {
    busy: 0,
    alive: () => ac !== null,
    signal: () => ac?.signal,
    hold() {
      s.busy++;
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
      if (reduced()) line.progress(1);
      return line;
    },
    prune() {
      for (const a of anims) if (a.line.totalProgress() >= 1) anims.delete(a);
    },
    onEnd(fn) {
      cleanups.push(fn);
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
      for (const fn of list) {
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
