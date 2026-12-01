/*
 * The tool tray: dragging a chip out of the tray, the move threshold that
 * tells a drag from a tap, Escape / Q cancelling the held part before the
 * view is left, the 180 ms give-back, and the shared flights (snap in with a
 * small overshoot, back to the tray). All listeners hang on one
 * AbortController that is aborted when the drag ends AND when the session
 * ends, so nothing can outlive the focus view.
 */
import * as THREE from 'three';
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

export function createTray<P extends string>(
  session: TaskSession,
  h: TrayHandlers<P>,
): Tray<P> {
  let drag: Drag<P> | null = null;
  let held: P | null = null;

  const end = () => {
    drag?.ac?.abort();
    drag = null;
    if (held) {
      held = null;
      if (session.alive()) h.changed();
    }
  };
  // The session ending aborts the listeners and forgets the drag without repainting a dead UI.
  session.onEnd(() => {
    drag?.ac?.abort();
    drag = null;
    held = null;
  });

  const cancel = () => {
    const d = drag;
    if (!d) return;
    if (d.kind === 'tray' && d.moved) h.giveBack(d);
    end();
  };

  const onMove = (e: PointerEvent) => {
    const d = drag;
    if (!d || d.kind !== 'tray' || e.pointerId !== d.pointer) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 8) return;
      d.moved = true;
      if (!h.begin(d)) return;
    }
    h.move(d, e.clientX, e.clientY);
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
    h.drop(d, x, y);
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
      if (!session.alive() || session.busy > 0 || drag) return;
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
  /** Fly a prop to `to` with a small overshoot. */
  snapIn(
    obj: THREE.Object3D,
    to: THREE.Vector3,
    done: () => void,
    dur?: number,
  ): ReturnType<TaskSession['tl']>;
  /** Fly a prop back into its chip in 180 ms, then hide it. */
  backToTray(obj: THREE.Object3D, part: string, done?: () => void): void;
  /** World point at a chip (or at the tray) at the depth of `ref`. */
  trayPoint(ref: THREE.Vector3, part?: string): THREE.Vector3;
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
  const trayPoint = (ref: THREE.Vector3, part?: string) => {
    const ui = src();
    const rc = part ? ui?.chipRect(part) : null;
    const tr = ui?.trayRect();
    const r = rc && rc.width > 0 ? rc : tr;
    const vr = view.rect();
    const cx = r ? r.left + r.width / 2 : vr.left + vr.width * 0.5;
    const cy = r ? r.top + r.height / 2 : vr.bottom - 30;
    return view.pointerWorld(cx, cy, ref);
  };
  return {
    trayPoint,
    snapIn(obj, to, done, dur = 0.15) {
      const line = session.tl();
      line.to(obj.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: dur,
        ease: 'back.out(2.6)',
      });
      line.eventCallback('onComplete', done);
      return session.run(line);
    },
    backToTray(obj, part, done) {
      const to = trayPoint(obj.position, part);
      const line = session.tl();
      line.to(obj.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: 0.18,
        ease: 'power2.out',
      });
      line.to(obj.scale, { x: 0.3, y: 0.3, z: 0.3, duration: 0.06 }, '>-0.02');
      line.eventCallback('onComplete', () => {
        obj.visible = false;
        obj.scale.setScalar(1);
        done?.();
      });
      session.run(line);
    },
  };
}
