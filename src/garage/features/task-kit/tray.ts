/*
 * The tool tray: dragging a chip out of the tray, the move threshold that
 * tells a drag from a tap, Escape / Q cancelling the held part before the
 * view is left, the give-back, and the shared flights (snap in with a mild
 * overshoot, glide back to the tray). All listeners hang on one
 * AbortController that is aborted when the drag ends AND when the session
 * ends, so nothing can outlive the focus view.
 *
 * Feedback (FEEDBACK-PLAN.md): a press on a chip clicks, a pick up lifts (shadow, sound, buzz),
 * the target glows while a part that fits is near it (blocked cursor for one that does not), a
 * drop that places snaps, a drop that does not glides home. Flight timings live in motion.ts:
 * never faster than 0.5 m/s, a 0.42 s snap and a 0.4 s glide at least.
 */
import * as THREE from 'three';
import { feedback } from '../../feedback/hub.ts';
import { MOTION, flightSeconds } from './motion.ts';
import type { TaskSession } from './session.ts';
import type { TaskView } from './view.ts';

export interface Drag<P extends string = string> {
  /** 'tray' for chips; a task may add its own kinds for in-scene drags. */
  kind: string;
  part: P;
  obj: THREE.Object3D | null;
  pointer: number;
  offset: THREE.Vector3;
  ref: THREE.Vector3;
  ac: AbortController | null;
  moved: boolean;
  x0: number;
  y0: number;
  origin: THREE.Vector3;
}

export interface TrayHandlers<P extends string> {
  /** A chip may start a drag now. */
  canStart(): boolean;
  /** The pointer moved far enough: pick the part up. Return false to refuse. */
  begin(d: Drag<P>): boolean;
  move(d: Drag<P>, x: number, y: number): void;
  /** Released over the view after a real drag. */
  drop(d: Drag<P>, x: number, y: number): void;
  /** A plain tap (no drag) on a chip. */
  tap(part: P): void;
  /** Return a held part to the tray. */
  giveBack(d: Drag<P>): void;
  /** The held part changed: repaint the tray. */
  changed(): void;
  /**
   * Optional: true when `part` goes on the target of the move that is due now. With it the target
   * glows as the part comes near (and refuses with a blocked cursor when it does not fit);
   * without it no promise is made.
   */
  fits?(part: P): boolean;
}

export interface Tray<P extends string> {
  drag(): Drag<P> | null;
  held(): P | null;
  setHeld(p: P | null): void;
  /** An in-scene drag owned by the task (return the pan, lift the filter). */
  adopt(d: Drag<P>): void;
  /** Forget the drag without any callback (scene drag finished or cancelled by the task). */
  release(): void;
  chipDown(part: P, e: PointerEvent): void;
  /** Cancel the held part (Escape, Q, blur, pointercancel). */
  cancel(): void;
  /** End the drag, drop the held mark and repaint. */
  end(): void;
}

/** Flights started back to the tray, ever: a drop that started one did not place its part. */
let homeFlights = 0;

export function createTray<P extends string>(
  session: TaskSession,
  h: TrayHandlers<P>,
): Tray<P> {
  let drag: Drag<P> | null = null;
  let held: P | null = null;
  let lifted = false;

  const unlift = (placed: boolean) => {
    if (!lifted) return;
    lifted = false;
    feedback().drop(placed);
  };

  const end = () => {
    drag?.ac?.abort();
    drag = null;
    unlift(false);
    if (held) {
      held = null;
      if (session.alive()) h.changed();
    }
  };
  // Registered at set up, so it runs at the end of every session: the listeners are aborted and
  // the drag is forgotten without repainting a dead UI.
  session.onEnd(() => {
    drag?.ac?.abort();
    drag = null;
    held = null;
    unlift(false);
  });

  const cancel = () => {
    const d = drag;
    if (!d) return;
    if (d.kind === 'tray' && d.moved) h.giveBack(d);
    end();
  };

  const fitsNow = (part: P): boolean | null => (h.fits ? h.fits(part) : null);

  const onMove = (e: PointerEvent) => {
    const d = drag;
    if (!d || d.kind !== 'tray' || e.pointerId !== d.pointer) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 8) return;
      d.moved = true;
      if (!h.begin(d)) return;
      lifted = true;
      feedback().lift(e.clientX, e.clientY);
    }
    h.move(d, e.clientX, e.clientY);
    if (lifted) feedback().carry(e.clientX, e.clientY, fitsNow(d.part));
  };

  const onUp = (e: PointerEvent) => {
    const d = drag;
    if (!d || d.kind !== 'tray' || e.pointerId !== d.pointer) return;
    const { moved, part } = d;
    const x = e.clientX;
    const y = e.clientY;
    d.ac?.abort();
    d.ac = null;
    if (!moved) {
      drag = null;
      h.tap(part);
      return;
    }
    const before = homeFlights;
    h.drop(d, x, y);
    unlift(homeFlights === before);
    drag = null;
    held = null;
    if (session.alive()) h.changed();
  };

  return {
    drag: () => drag,
    held: () => held,
    setHeld(p) {
      held = p;
    },
    adopt(d) {
      drag = d;
    },
    release() {
      drag = null;
    },
    chipDown(part, e) {
      const chip = e.currentTarget instanceof Element ? e.currentTarget : null;
      if (!session.alive() || drag) return;
      if (session.busy > 0) {
        // Something is still playing: a gentle "not now" on the chip, nothing is picked up.
        feedback().wrong({ el: chip });
        return;
      }
      const a = new AbortController();
      drag = {
        kind: 'tray',
        part,
        obj: null,
        pointer: e.pointerId,
        offset: new THREE.Vector3(),
        ref: new THREE.Vector3(),
        ac: a,
        moved: false,
        x0: e.clientX,
        y0: e.clientY,
        origin: new THREE.Vector3(),
      };
      if (!h.canStart()) {
        drag = null;
        return;
      }
      feedback().press(e.clientX, e.clientY, { sound: true, el: chip });
      const opts = { signal: a.signal };
      window.addEventListener('pointermove', onMove, opts);
      window.addEventListener('pointerup', onUp, opts);
      window.addEventListener('pointercancel', cancel, opts);
      window.addEventListener('blur', cancel, opts);
      // Escape or Q cancel the held part first; only the next press leaves the view.
      window.addEventListener(
        'keydown',
        (k) => {
          if (k.code !== 'Escape' && k.code !== 'KeyQ') return;
          k.stopImmediatePropagation();
          k.preventDefault();
          cancel();
        },
        { signal: a.signal, capture: true },
      );
    },
    cancel,
    end,
  };
}

/* ---------- shared flights ---------- */

export interface FlightKit {
  /** Fly a prop to `to` with a mild overshoot. `dur` is a floor: the shared carry speed may make it longer. */
  snapIn(
    obj: THREE.Object3D,
    to: THREE.Vector3,
    done: () => void,
    dur?: number,
  ): ReturnType<TaskSession['tl']>;
  /**
   * Glide a prop back into its chip, then hide it. The chip is tracked on every frame of the
   * glide (the camera may still be moving), and the prop's own scale is restored at the end.
   */
  backToTray(obj: THREE.Object3D, part: string, done?: () => void): void;
  /** World point at a chip (or at the tray) at the depth of `ref`. Written into `out` when given. */
  trayPoint(ref: THREE.Vector3, part?: string, out?: THREE.Vector3): THREE.Vector3;
}

export interface FlightSource {
  chipRect(part: string): DOMRect | null;
  trayRect(): DOMRect | null;
}

export function createFlights(
  session: TaskSession,
  view: TaskView,
  src: () => FlightSource | null,
): FlightKit {
  const trayPoint = (ref: THREE.Vector3, part?: string, out?: THREE.Vector3) => {
    const ui = src();
    const rc = part ? ui?.chipRect(part) : null;
    const tr = ui?.trayRect();
    const r = rc && rc.width > 0 ? rc : tr;
    const vr = view.rect();
    const cx = r ? r.left + r.width / 2 : vr.left + vr.width * 0.5;
    const cy = r ? r.top + r.height / 2 : vr.bottom - 30;
    return view.pointerWorld(cx, cy, ref, out);
  };
  return {
    trayPoint,
    snapIn(obj, to, done, dur = MOTION.snapS) {
      const line = session.tl();
      line.to(obj.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: flightSeconds(obj.position.distanceTo(to), Math.max(dur, MOTION.snapS), 0.9),
        ease: MOTION.snapEase,
      });
      line.eventCallback('onComplete', done);
      return session.run(line);
    },
    backToTray(obj, part, done) {
      homeFlights++;
      const from = obj.position.clone();
      const ref = obj.position.clone();
      const to = trayPoint(ref, part, new THREE.Vector3());
      const sx = obj.scale.x;
      const sy = obj.scale.y;
      const sz = obj.scale.z;
      const dur = flightSeconds(from.distanceTo(to), MOTION.homeS, 1);
      const shrinkFrom = Math.max(0, 1 - MOTION.homeShrinkS / dur);
      const k = { t: 0 };
      const line = session.tl();
      line.to(k, {
        t: 1,
        duration: dur,
        ease: MOTION.homeEase,
        onUpdate: () => {
          // The chip is found again on every frame: the view may be moving under the glide.
          trayPoint(ref, part, to);
          obj.position.lerpVectors(from, to, k.t);
          const u = line.time() / dur;
          const s = u <= shrinkFrom ? 1 : 1 - 0.7 * ((u - shrinkFrom) / (1 - shrinkFrom));
          obj.scale.set(sx * s, sy * s, sz * s);
        },
      });
      line.eventCallback('onComplete', () => {
        obj.visible = false;
        obj.scale.set(sx, sy, sz);
        feedback().home();
        done?.();
      });
      session.run(line);
    },
  };
}
