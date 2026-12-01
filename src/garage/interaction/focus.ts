/*
 * Focus camera: moves the view to a cam_* anchor and back to the pose the
 * player had before. The tween runs 250 to 450 ms depending on distance, or
 * cuts instantly under reduced motion or when the straight path is blocked.
 */
import * as THREE from 'three';

export interface FocusOptions {
  camera: THREE.PerspectiveCamera;
  reducedMotion(): boolean;
  isPathClear(from: THREE.Vector3, to: THREE.Vector3): boolean;
  /** Called when a blocked path forces a cut, so the UI can cover it with a short fade. */
  onCut?(): void;
}

export interface FocusCamera {
  /** Move to an anchor whose -Z axis looks at the subject. */
  enter(anchor: THREE.Object3D, onArrive?: () => void): void;
  /** Return to the pose captured at enter(). */
  exit(onDone?: () => void): void;
  /** Switch anchors while staying in focus. */
  moveTo(anchor: THREE.Object3D, onArrive?: () => void): void;
  update(dt: number): void;
  /** True from enter() until the return tween has finished. */
  active(): boolean;
  /** True while the camera is travelling. */
  moving(): boolean;
  /** Drop everything instantly (dispose, context loss). */
  reset(): void;
}

const ease = (t: number) =>
  t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

export function createFocusCamera(o: FocusOptions): FocusCamera {
  const { camera } = o;
  const homePos = new THREE.Vector3();
  const homeQuat = new THREE.Quaternion();
  const fromPos = new THREE.Vector3();
  const fromQuat = new THREE.Quaternion();
  const toPos = new THREE.Vector3();
  const toQuat = new THREE.Quaternion();
  let inFocus = false;
  let t = 1;
  let duration = 0.35;
  let done: (() => void) | undefined;
  let leaving = false;

  const begin = (
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    cb?: () => void,
  ) => {
    fromPos.copy(camera.position);
    fromQuat.copy(camera.quaternion);
    toPos.copy(pos);
    toQuat.copy(quat);
    done = cb;
    const dist = fromPos.distanceTo(toPos);
    duration = Math.min(0.45, Math.max(0.25, 0.2 + dist * 0.09));
    const blocked = !o.isPathClear(fromPos, toPos);
    if (o.reducedMotion() || blocked) {
      if (blocked && !o.reducedMotion()) o.onCut?.();
      t = 1;
      finish();
    } else {
      t = 0;
    }
  };

  const finish = () => {
    camera.position.copy(toPos);
    camera.quaternion.copy(toQuat);
    if (leaving) {
      leaving = false;
      inFocus = false;
    }
    const cb = done;
    done = undefined;
    cb?.();
  };

  const anchorPose = (anchor: THREE.Object3D) => {
    anchor.updateWorldMatrix(true, false);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    anchor.matrixWorld.decompose(p, q, new THREE.Vector3());
    return { p, q };
  };

  return {
    enter(anchor, onArrive) {
      if (!inFocus) {
        homePos.copy(camera.position);
        homeQuat.copy(camera.quaternion);
      }
      inFocus = true;
      leaving = false;
      const { p, q } = anchorPose(anchor);
      begin(p, q, onArrive);
    },
    moveTo(anchor, onArrive) {
      if (!inFocus) return;
      const { p, q } = anchorPose(anchor);
      begin(p, q, onArrive);
    },
    exit(onDone) {
      if (!inFocus) {
        onDone?.();
        return;
      }
      leaving = true;
      begin(homePos, homeQuat, onDone);
    },
    update(dt) {
      if (t >= 1) return;
      t = Math.min(1, t + dt / duration);
      const k = ease(t);
      camera.position.lerpVectors(fromPos, toPos, k);
      camera.quaternion.slerpQuaternions(fromQuat, toQuat, k);
      if (t >= 1) finish();
    },
    active: () => inFocus,
    moving: () => t < 1,
    reset() {
      t = 1;
      inFocus = false;
      leaving = false;
      done = undefined;
    },
  };
}
