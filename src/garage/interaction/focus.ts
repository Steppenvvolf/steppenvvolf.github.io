/*
 * Focus camera: moves the view to a cam_* anchor and back to the pose the
 * player had before. The tween takes 250 ms up to 900 ms, the longer of a
 * distance term and a turn term (so a half turn never whips round). The
 * in-between pose is yaw, pitch and roll interpolated separately, so the
 * roll stays what the two ends have (0) instead of drifting through a
 * quaternion slerp. The move cuts instantly under reduced motion, when the
 * straight path is blocked, or when it would turn the player round by more
 * than the cut angle (the UI covers a cut with a short fade).
 */
import * as THREE from 'three';
import {
  FOCUS_CUT_DEG,
  angleDelta,
  focusDuration,
  focusEase,
} from '../core/camera-math.ts';

export interface FocusOptions {
  camera: THREE.PerspectiveCamera;
  reducedMotion(): boolean;
  isPathClear(from: THREE.Vector3, to: THREE.Vector3): boolean;
  /** Called when a cut happens (a blocked path, or a swing of more than the cut angle), so the UI can cover it with a short fade. */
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
  /**
   * 0..1 of how far the view is into focus, on the same clock and easing as the move:
   * 0 outside, rising during the enter tween, 1 while in focus, falling during the exit tween.
   * Things that go with the move (the task zoom) follow this instead of their own timer.
   */
  blend(): number;
  /** Drop everything instantly (dispose, context loss). */
  reset(): void;
}

export function createFocusCamera(o: FocusOptions): FocusCamera {
  const { camera } = o;
  const homePos = new THREE.Vector3();
  const homeQuat = new THREE.Quaternion();
  const fromPos = new THREE.Vector3();
  const fromQuat = new THREE.Quaternion();
  const toPos = new THREE.Vector3();
  const toQuat = new THREE.Quaternion();
  const eFrom = new THREE.Euler(0, 0, 0, 'YXZ');
  const eTo = new THREE.Euler(0, 0, 0, 'YXZ');
  const eNow = new THREE.Euler(0, 0, 0, 'YXZ');
  let dPitch = 0;
  let dYaw = 0;
  let dRoll = 0;
  let blendA = 0;
  let blendB = 0;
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
    blendA = current();
    blendB = leaving ? 0 : 1;
    fromPos.copy(camera.position);
    fromQuat.copy(camera.quaternion);
    toPos.copy(pos);
    toQuat.copy(quat);
    done = cb;
    const dist = fromPos.distanceTo(toPos);
    eFrom.setFromQuaternion(fromQuat, 'YXZ');
    eTo.setFromQuaternion(toQuat, 'YXZ');
    dPitch = eTo.x - eFrom.x;
    dYaw = angleDelta(eFrom.y, eTo.y);
    dRoll = angleDelta(eFrom.z, eTo.z);
    const turnDeg = THREE.MathUtils.radToDeg(
      Math.hypot(dYaw, dPitch, dRoll),
    );
    duration = focusDuration(dist, turnDeg);
    const blocked = !o.isPathClear(fromPos, toPos);
    const swing = turnDeg > FOCUS_CUT_DEG;
    if (o.reducedMotion() || blocked || swing) {
      if ((blocked || swing) && !o.reducedMotion()) o.onCut?.();
      t = 1;
      finish();
    } else {
      t = 0;
    }
  };

  const current = () =>
    t >= 1 ? blendB : blendA + (blendB - blendA) * focusEase(t);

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
      if (t >= 1) {
        finish();
        return;
      }
      const k = focusEase(t);
      camera.position.lerpVectors(fromPos, toPos, k);
      eNow.set(eFrom.x + dPitch * k, eFrom.y + dYaw * k, eFrom.z + dRoll * k, 'YXZ');
      camera.quaternion.setFromEuler(eNow);
    },
    active: () => inFocus,
    moving: () => t < 1,
    blend: current,
    reset() {
      t = 1;
      blendA = blendB = 0;
      inFocus = false;
      leaving = false;
      done = undefined;
    },
  };
}
