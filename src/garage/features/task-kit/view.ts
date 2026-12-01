/*
 * View helpers of a focus session: projecting a world point to client pixels,
 * unprojecting a pointer onto a plane facing the camera, extra camera anchors
 * (a second angle inside the same session), and the view-offset zoom that
 * keeps the work clear of the panel. Layout reads are cached per frame, so a
 * frame reads every rectangle first and writes afterwards (no layout thrash).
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
  /** World point under a client position on the plane facing the camera through `ref`. */
  pointerWorld(cx: number, cy: number, ref: THREE.Vector3): THREE.Vector3;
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
  /** Forget the cached offset (new session) and clear it from the camera. */
  clear(): void;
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

  let offKey = '';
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
    pointerWorld(cx, cy, ref) {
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
      const key = `${r.width}|${r.height}|${dx}|${dy}`;
      if (key === offKey) return;
      offKey = key;
      // A sub window of a larger virtual image: zooms in a little and keeps the work clear of the panel.
      const fw = r.width * zoom;
      const fh = r.height * zoom;
      camera.setViewOffset(
        fw,
        fh,
        (fw - r.width) / 2 + dx,
        (fh - r.height) / 2 + dy,
        r.width,
        r.height,
      );
    },
    clear() {
      camera.clearViewOffset();
      offKey = '';
    },
  };
  return v;
}
