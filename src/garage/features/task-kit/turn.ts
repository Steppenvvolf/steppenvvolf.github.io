/*
 * Turning gestures (ratchet, cap, canister): a pointer circling a pivot, the
 * keyboard / button path that plays the same turn by itself, ratchet ticks,
 * and the swing of the gloved hand sprite. The task supplies `apply` (what a
 * progress 0..1 looks like on the bike) and `complete` (what happens when
 * the turn reaches 1); everything else is shared by all service tasks.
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
import type { TaskSession } from './session.ts';

export interface TurnDef {
  cfg: TurnConfig;
  /** Ratchet ticks in a whole turn. */
  ticks: number;
  /** Show the gloved hand while this turn runs. */
  hand: boolean;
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
  /** Duration of an automatic turn from progress p0. */
  autoSeconds?(p0: number): number;
}

export interface Turner<G extends string> {
  /** Progress per gesture. Cleared when the scene is rebuilt. */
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
  let rt: { g: G; st: TurnState; pointer: number } | null = null;

  const setCore = (g: G, p: number, quiet: boolean) => {
    const def = defs[g];
    if (!def) return;
    const prev = prog[g] ?? 0;
    const v = quiet ? Math.min(0.9999, clamp(p, 0, 1)) : clamp(p, 0, 1);
    prog[g] = v;
    o.apply(g, v);
    const n = Math.min(quiet ? 2 : 3, ticksCrossed(prev, v, def.ticks));
    for (let i = 0; i < n; i++) o.tick();
    o.progressUi(v);
    if (!quiet && v >= 1 && o.current() === g) {
      rt = null;
      o.complete(g);
    }
  };

  const t: Turner<G> = {
    prog,
    active: () => rt !== null,
    pointerOf: () => rt?.pointer ?? null,
    gestureOf: () => rt?.g ?? null,
    grab(g, pointer, x, y, px, py) {
      const def = defs[g];
      if (!def) return;
      const st = turnMove(
        turnRegrab({ last: null, rad: (prog[g] ?? 0) * def.cfg.total }),
        def.cfg,
        x,
        y,
        px,
        py,
      );
      rt = { g, st, pointer };
      o.showHand(def.hand);
    },
    move(pointer, x, y, px, py) {
      if (!rt || rt.pointer !== pointer) return;
      const def = defs[rt.g];
      if (!def) return;
      rt.st = turnMove(rt.st, def.cfg, x, y, px, py);
      setCore(rt.g, turnProgress(rt.st, def.cfg), false);
    },
    release(pointer) {
      if (!rt || (pointer !== undefined && rt.pointer !== pointer)) return;
      rt = null;
      if (!o.equipped()) o.showHand(false);
    },
    set: (g, p) => setCore(g, p, false),
    auto(g) {
      const def = defs[g];
      if (!def || session.busy) return;
      session.hold();
      o.showHand(def.hand);
      const p0 = prog[g] ?? 0;
      const k = { p: p0 };
      const line = session.tl();
      line.to(k, {
        p: 1,
        duration: o.autoSeconds ? o.autoSeconds(p0) : 0.45 + 0.45 * (1 - p0),
        ease: 'power1.inOut',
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
      rt = null;
      for (const k of Object.keys(prog) as G[]) delete prog[k];
    },
  };
  return t;
}
