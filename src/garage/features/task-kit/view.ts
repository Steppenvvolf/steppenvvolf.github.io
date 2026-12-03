/*
 * View helpers of a focus session: projecting a world point to client pixels,
 * unprojecting a pointer onto a plane facing the camera, extra camera anchors
 * (a second angle inside the same session), and the view-offset zoom that
 * keeps the work clear of the panel. Layout reads are cached per frame, so a
 * frame reads every rectangle first and writes afterwards (no layout thrash).
 * The zoom and the shift are scaled by the focus blend, so they ease in with
 * the camera move on enter and ease out with it on exit (never a jump).
 */
import * as THREE from 'three';
import type { FeatureContext } from '../api.ts';
import { rayPlane } from '../oil-math.ts';

export interface ClientPoint {
  x: number;
  y: number;
  behind: boolean;
}

export interface TaskView {
  /** Canvas rectangle (cached inside a frame). */
  rect(): DOMRect;
  /** Any element's rectangle (cached inside a frame). */
  rectOf(el: Element): DOMRect;
  /** Call first in a frame callback, then endFrame last: reads come before writes. */
  beginFrame(extra?: readonly Element[]): void;
  endFrame(): void;
  inFrame(): boolean;
  /** Project into `out` (shared object when omitted: read it at once, do not keep it). */
  toClient(w: THREE.Vector3, out?: ClientPoint): ClientPoint;
  /**
   * World point under a client position on the plane facing the camera through `ref`. Written into
   * `out` when given (no allocation, for per frame use), otherwise a new vector.
   */
  pointerWorld(
    cx: number,
    cy: number,
    ref: THREE.Vector3,
    out?: THREE.Vector3,
  ): THREE.Vector3;
  /** Horizontal unit vector pointing to the screen right. */
  camRight(out?: THREE.Vector3): THREE.Vector3;
  /** An extra camera anchor placed `offset` from `at`, looking at `look`. */
  anchor(
    name: string,
    at: THREE.Vector3,
    offset: THREE.Vector3,
    look: THREE.Vector3,
  ): THREE.Object3D;
  /** Zoom and shift the camera so the subject clears the panel. Call every frame, it is cheap. */
  applyOffset(): void;
  /**
   * The session is over: stop owning the offset. It is removed at once when the view is
   * already out of focus, otherwise it eases away with the exit move (the view keeps
   * running that on its own frame callback).
   */
  clear(): void;
}

/**
 * One owner of the camera's view offset at a time. A view that engages takes it over from the
 * previous one (a task reopened during the exit ease, a pack view made on every open), and one
 * frame callback per camera eases the owner out after its session: views never register their own.
 */
interface OffsetOwner {
  engaged(): boolean;
  shown(): boolean;
  release(): void;
  ease(): void;
}
interface OffsetSlot {
  owner: OffsetOwner | null;
  /** Game clock in seconds (active time: it stops while the game is paused). */
  now: number;
}
const offsetSlots = new WeakMap<object, OffsetSlot>();

function slotFor(ctx: FeatureContext): OffsetSlot {
  let slot = offsetSlots.get(ctx.camera);
  if (!slot) {
    const made: OffsetSlot = { owner: null, now: 0 };
    slot = made;
    offsetSlots.set(ctx.camera, made);
    ctx.disposer.add(
      ctx.onFrame((_dt, time) => {
        made.now = time;
        const o = made.owner;
        if (!o) return;
        if (o.engaged()) return;
        if (o.shown()) o.ease();
        else made.owner = null;
      }),
    );
  }
  return slot;
}

export function createView(
  ctx: FeatureContext,
  canvas: HTMLCanvasElement,
  focusEl: HTMLElement,
  zoom: number,
): TaskView {
  const { camera } = ctx;
  const tmp = new THREE.Vector3();
  const shared: ClientPoint = { x: 0, y: 0, behind: false };
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const dir = new THREE.Vector3();
  const rightTmp = new THREE.Vector3();
  const cache = new Map<Element, DOMRect>();
  let framing = false;

  const rectOf = (el: Element): DOMRect => {
    if (!framing) return el.getBoundingClientRect();
    let r = cache.get(el);
    if (!r) {
      r = el.getBoundingClientRect();
      cache.set(el, r);
    }
    return r;
  };
  const rect = () => rectOf(canvas);

  const slot = slotFor(ctx);
  let offKey = '';
  // The offset the camera carries from this view, kept while it eases away after the session.
  let engaged = false;
  let shown = false;
  // The shift follows the panel's size with an ease, so a minimise or an expand never jumps the view.
  let sx = 0;
  let sy = 0;
  let sAt = 0;
  let sOn = false;
  const drop = () => {
    if (shown) camera.clearViewOffset();
    shown = false;
    offKey = '';
    sOn = false;
  };
  const place = (dx: number, dy: number) => {
    const r = rect();
    const k = ctx.focus.blend();
    if (k <= 0.0005) {
      drop();
      return;
    }
    const key = `${r.width}|${r.height}|${dx}|${dy}|${k.toFixed(4)}`;
    if (key === offKey) return;
    offKey = key;
    // A sub window of a larger virtual image: zooms in a little and keeps the work clear of the panel.
    const z = 1 + (zoom - 1) * k;
    const fw = r.width * z;
    const fh = r.height * z;
    camera.setViewOffset(
      fw,
      fh,
      (fw - r.width) / 2 + dx * k,
      (fh - r.height) / 2 + dy * k,
      r.width,
      r.height,
    );
    shown = true;
  };
  const me: OffsetOwner = {
    engaged: () => engaged,
    shown: () => shown,
    // Another view took the offset over: forget ours without touching the camera.
    release() {
      engaged = false;
      shown = false;
      offKey = '';
      sOn = false;
    },
    // After the session ends the exit move is still running: ease the offset out with it.
    ease: () => place(sx, sy),
  };
  const v: TaskView = {
    rect,
    rectOf,
    inFrame: () => framing,
    beginFrame(extra = []) {
      cache.clear();
      framing = true;
      rectOf(canvas);
      rectOf(focusEl);
      for (const e of extra) rectOf(e);
    },
    endFrame() {
      framing = false;
      cache.clear();
    },
    toClient(w, out = shared) {
      const r = rect();
      tmp.copy(w).project(camera);
      out.x = r.left + (tmp.x * 0.5 + 0.5) * r.width;
      out.y = r.top + (-tmp.y * 0.5 + 0.5) * r.height;
      out.behind = tmp.z > 1;
      return out;
    },
    pointerWorld(cx, cy, ref, out) {
      const r = rect();
      ndc.set(
        ((cx - r.left) / r.width) * 2 - 1,
        -(((cy - r.top) / r.height) * 2 - 1),
      );
      ray.setFromCamera(ndc, camera);
      camera.getWorldDirection(dir);
      const hit = rayPlane(
        [ray.ray.origin.x, ray.ray.origin.y, ray.ray.origin.z],
        [ray.ray.direction.x, ray.ray.direction.y, ray.ray.direction.z],
        [ref.x, ref.y, ref.z],
        [dir.x, dir.y, dir.z],
      );
      if (out) return hit ? out.set(hit[0], hit[1], hit[2]) : out.copy(ref);
      return hit ? new THREE.Vector3(hit[0], hit[1], hit[2]) : ref.clone();
    },
    camRight(out = rightTmp) {
      out.set(1, 0, 0).applyQuaternion(camera.quaternion);
      out.y = 0;
      return out.lengthSq() < 1e-6 ? out.set(1, 0, 0) : out.normalize();
    },
    anchor(name, at, offset, look) {
      const c = new THREE.PerspectiveCamera();
      c.position.copy(at).add(offset);
      c.lookAt(look);
      const o = new THREE.Object3D();
      o.name = name;
      o.position.copy(c.position);
      o.quaternion.copy(c.quaternion);
      o.updateMatrixWorld(true);
      return o;
    },
    applyOffset() {
      const r = rect();
      const p = rectOf(focusEl);
      let dx = 0;
      let dy = 0;
      if (p.width > 0 && !focusEl.hidden) {
        if (p.left > r.width * 0.4) dx = p.width * 0.5;
        else dy = p.height * 0.5;
      }
      if (slot.owner !== me) {
        slot.owner?.release();
        slot.owner = me;
      }
      engaged = true;
      // The game clock, not the wall clock: the ease stops while the game is paused.
      const nowS = slot.now;
      if (!sOn || ctx.reducedMotion()) {
        sx = dx;
        sy = dy;
        sOn = true;
      } else {
        const a = 1 - Math.exp(-Math.min(0.1, Math.max(0, nowS - sAt)) * 14);
        sx += (dx - sx) * a;
        sy += (dy - sy) * a;
        if (Math.abs(dx - sx) < 0.5) sx = dx;
        if (Math.abs(dy - sy) < 0.5) sy = dy;
      }
      sAt = nowS;
      place(sx, sy);
    },
    clear() {
      engaged = false;
      // Out of focus already (instant leave, new session): nothing to ease.
      if (ctx.focus.blend() <= 0.0005) drop();
    },
  };
  return v;
}
