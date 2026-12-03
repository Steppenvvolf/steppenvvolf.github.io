/*
 * Turning gestures (ratchet, cap, canister): a pointer circling a pivot, the
 * keyboard / button path that plays the same turn by itself, ratchet ticks,
 * and the swing of the gloved hand sprite. The task supplies `apply` (what a
 * progress 0..1 looks like on the bike) and `complete` (what happens when
 * the turn reaches 1); everything else is shared by all service tasks.
 *
 * Feel (owner, 2026-12-03: nothing may spin too fast; numbers in motion.ts and FEEDBACK-PLAN.md):
 * the pointer moves a target, and the part follows it on the game clock with an exponential
 * approach, a speed cap of 300 degrees per second and an ease out over the last 40 degrees.
 * The hand may run at most 45 degrees ahead, so a flick never finishes a turn. Ratchet ticks
 * follow the angle the part really shows. A played turn (button, R, assisted tap) lasts in
 * proportion to its revolutions with a sine ease whose peak stays under the same cap.
 */
import {
  clamp,
  strokeAngleDeg,
  ticksCrossed,
  turnMove,
  turnProgress,
  turnRegrab,
} from '../oil-math.ts';
import type { TurnConfig, TurnState } from '../oil-math.ts';
import { feedback } from '../../feedback/hub.ts';
import {
  MOTION,
  autoTurnSeconds,
  followTurn,
  leadClamp,
  pointerTotal,
  turnVisualRad,
} from './motion.ts';
import type { TaskSession, Timeline } from './session.ts';

export interface TurnDef {
  cfg: TurnConfig;
  /** Ratchet ticks in a whole turn. */
  ticks: number;
  /** Show the gloved hand while this turn runs. */
  hand: boolean;
  /**
   * Radians the part visibly turns over the whole gesture, when the task's `apply` maps progress to
   * a different angle than `cfg.total` (speed caps and played turns are measured on this angle).
   * Default: cfg.total, the 1 to 1 mapping.
   */
  visualRad?: number;
}

export const turnCfg = (dir: 1 | -1, total: number): TurnConfig => ({
  dir,
  total,
  deadZone: 14,
  maxStep: 1.6,
});

export interface TurnerOptions<G extends string> {
  defs: Partial<Record<G, TurnDef>>;
  session: TaskSession;
  /** The gesture that is due now. */
  current(): G | null;
  /** Show the part at progress p (0..1). */
  apply(g: G, p: number): void;
  /** Progress reached 1 and the gesture was the due one. */
  complete(g: G): void;
  tick(): void;
  progressUi(p: number): void;
  showHand(on: boolean): void;
  /** True while a held ratchet keeps the hand on screen. */
  equipped(): boolean;
  /** Duration of an automatic turn from progress p0 (a floor: the shared feel may make it longer). */
  autoSeconds?(p0: number): number;
}

export interface Turner<G extends string> {
  /** Progress per gesture, as the part shows it. Cleared when the scene is rebuilt. */
  prog: Partial<Record<G, number>>;
  /** A pointer is circling right now. */
  active(): boolean;
  pointerOf(): number | null;
  gestureOf(): G | null;
  /** Start circling `g` (pointer went down on the target). */
  grab(
    g: G,
    pointer: number,
    x: number,
    y: number,
    px: number,
    py: number,
  ): void;
  /** Feed a pointer move; `px`, `py` is the live pivot in client pixels. */
  move(pointer: number, x: number, y: number, px: number, py: number): void;
  release(pointer?: number): void;
  /** Set progress by hand (also completes at 1). */
  set(g: G, p: number): void;
  /** Play the whole turn by itself (button, R key, assisted tap). */
  auto(g: G): void;
  /** Swing of the hand sprite in degrees for the gesture at progress p. */
  strokeDeg(g: G, p: number): number;
  reset(): void;
}

export function createTurner<G extends string>(o: TurnerOptions<G>): Turner<G> {
  const { defs, session } = o;
  const prog: Partial<Record<G, number>> = {};
  /** The pointer turn: its accumulated state in pointer radians, and the last pointer position. */
  let rt: { g: G; st: TurnState; pointer: number; x: number; y: number } | null = null;
  /** Where the part is heading (hand progress, lead clamped). Kept after release until it arrives. */
  let aim: { g: G; target: number } | null = null;
  const pcfgs = new Map<G, TurnConfig>();
  const pcfg = (g: G, def: TurnDef): TurnConfig => {
    let c = pcfgs.get(g);
    if (!c) {
      c = { ...def.cfg, total: pointerTotal(def.cfg.total) };
      pcfgs.set(g, c);
    }
    return c;
  };
  const visual = (def: TurnDef) => turnVisualRad(def.cfg.total, def.visualRad);

  const setCore = (g: G, p: number, quiet: boolean) => {
    const def = defs[g];
    if (!def) return;
    const prev = prog[g] ?? 0;
    const v = quiet ? Math.min(0.9999, clamp(p, 0, 1)) : clamp(p, 0, 1);
    prog[g] = v;
    o.apply(g, v);
    const n = Math.min(quiet ? 2 : 3, ticksCrossed(prev, v, def.ticks));
    for (let i = 0; i < n; i++) o.tick();
    if (n > 0) feedback().turnTick();
    o.progressUi(v);
    if (!quiet && v >= 1 && o.current() === g) {
      rt = null;
      aim = null;
      park();
      feedback().turnEnd();
      feedback().turnFree(def.cfg.dir);
      o.complete(g);
    }
  };

  /* ---------- the follow, on the game clock ---------- */
  // One driver timeline per session (GSAP runs on the game clock: it freezes while paused). It is
  // paused while nothing follows, so a session never collects more than one.
  const clock = { v: 0 };
  let driver: Timeline | null = null;
  let lastT = 0;
  const step = (dt: number) => {
    const a = aim;
    if (!a) {
      if (!rt) park();
      return;
    }
    const def = defs[a.g];
    if (!def) {
      aim = null;
      return;
    }
    const shown = prog[a.g] ?? 0;
    const next = followTurn(shown, a.target, dt, visual(def));
    if (next !== shown) setCore(a.g, next, false);
    // setCore may have completed the turn, or the task may have reset the turner.
    const live = aim as { g: G; target: number } | null;
    if (!live) return;
    if (rt) feedback().turnRing(rt.x, rt.y, prog[live.g] ?? 0);
    else if ((prog[live.g] ?? 0) === live.target) {
      aim = null;
      if (!o.equipped()) o.showHand(false);
      park();
    }
  };
  const wake = () => {
    if (!session.alive()) return;
    if (!driver || driver.progress() >= 1) {
      const line = session.tl('kill');
      lastT = 0;
      line.to(clock, {
        v: 1,
        duration: 1e5,
        ease: 'none',
        onUpdate: () => {
          const now = line.time();
          const dt = now - lastT;
          lastT = now;
          if (dt > 0) step(dt);
        },
      });
      driver = line;
      return;
    }
    if (driver.paused()) {
      lastT = driver.time();
      driver.paused(false);
    }
  };
  function park() {
    if (driver && !driver.paused()) driver.paused(true);
  }
  // Registered at set up: runs at the end of every session (the driver dies with the session).
  session.onEnd(() => {
    driver = null;
    rt = null;
    aim = null;
    feedback().turnEnd();
  });

  const t: Turner<G> = {
    prog,
    active: () => rt !== null,
    pointerOf: () => rt?.pointer ?? null,
    gestureOf: () => rt?.g ?? null,
    grab(g, pointer, x, y, px, py) {
      const def = defs[g];
      if (!def) return;
      const pc = pcfg(g, def);
      // Pick up from where the part is heading, so a quick re-grab loses nothing.
      const from = aim && aim.g === g ? aim.target : (prog[g] ?? 0);
      const st = turnMove(
        turnRegrab({ last: null, rad: from * pc.total }),
        pc,
        x,
        y,
        px,
        py,
      );
      rt = { g, st, pointer, x, y };
      aim = { g, target: from };
      o.showHand(def.hand);
      feedback().turnGrab();
      feedback().turnRing(x, y, prog[g] ?? 0);
      wake();
    },
    move(pointer, x, y, px, py) {
      if (!rt || rt.pointer !== pointer) return;
      const def = defs[rt.g];
      if (!def) return;
      const pc = pcfg(rt.g, def);
      rt.x = x;
      rt.y = y;
      rt.st = turnMove(rt.st, pc, x, y, px, py);
      const hand = turnProgress(rt.st, pc);
      const shown = prog[rt.g] ?? 0;
      const target = leadClamp(hand, shown, visual(def));
      // A flick banks no more than the lead: the rest of the circle has to be turned for real.
      if (target !== hand) rt.st = { last: rt.st.last, rad: target * pc.total };
      aim = { g: rt.g, target };
      feedback().turnRing(x, y, shown);
      wake();
    },
    release(pointer) {
      if (!rt || (pointer !== undefined && rt.pointer !== pointer)) return;
      const g = rt.g;
      rt = null;
      feedback().turnEnd();
      // The part settles on where the hand let go; the hand sprite leaves when it arrives.
      if (aim && aim.g === g && (prog[g] ?? 0) !== aim.target) return;
      aim = null;
      if (!o.equipped()) o.showHand(false);
    },
    set: (g, p) => {
      if (aim?.g === g) aim = null;
      setCore(g, p, false);
    },
    auto(g) {
      const def = defs[g];
      if (!def || session.busy) return;
      rt = null;
      aim = null;
      session.hold();
      o.showHand(def.hand);
      const p0 = prog[g] ?? 0;
      const k = { p: p0 };
      const line = session.tl();
      line.to(k, {
        p: 1,
        duration: Math.max(
          o.autoSeconds ? o.autoSeconds(p0) : 0,
          autoTurnSeconds(p0, visual(def)),
        ),
        ease: MOTION.turnEase,
        onUpdate: () => setCore(g, k.p, true),
      });
      line.eventCallback('onComplete', () => {
        session.release();
        if (!o.equipped()) o.showHand(false);
        setCore(g, 1, false);
      });
      session.run(line);
    },
    strokeDeg(g, p) {
      const def = defs[g];
      if (!def) return 0;
      return def.cfg.dir * strokeAngleDeg(p * def.cfg.total, Math.PI / 3, 46);
    },
    reset() {
      if (rt || aim) feedback().turnEnd();
      rt = null;
      aim = null;
      park();
      for (const k of Object.keys(prog) as G[]) delete prog[k];
    },
  };
  return t;
}
