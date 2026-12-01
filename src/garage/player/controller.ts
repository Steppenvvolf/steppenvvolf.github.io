/*
 * First person controller state: a position on the floor plus yaw and pitch.
 * No three.js here. The runtime copies the pose onto the camera.
 */
import { moveAndSlide } from './collision.ts';
import type { Aabb2 } from './collision.ts';
import { applyLook, worldMove } from '../input/mapping.ts';

export interface PlayerConfig {
  radius: number;
  eye: number;
  speed: number;
}

export interface CameraLike {
  position: { set(x: number, y: number, z: number): unknown };
  rotation: { set(x: number, y: number, z: number): unknown };
}

export class Player {
  x = 0;
  z = 0;
  yaw = 0;
  pitch = 0;
  /** Metres travelled since the last reset, for the first movement hint. */
  travelled = 0;
  private readonly cfg: PlayerConfig;
  private readonly boxes: readonly Aabb2[];
  private readonly bounds: Aabb2;

  constructor(cfg: PlayerConfig, boxes: readonly Aabb2[], bounds: Aabb2) {
    this.cfg = cfg;
    this.boxes = boxes;
    this.bounds = bounds;
  }

  setPose(x: number, z: number, yaw: number, pitch = 0): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.pitch = pitch;
  }

  look(dx: number, dy: number, sensitivity: number, invertY: boolean): void {
    const r = applyLook(this.yaw, this.pitch, dx, dy, sensitivity, invertY);
    this.yaw = r.yaw;
    this.pitch = r.pitch;
  }

  /** `local`: x = strafe right, z = forward, length 0..1. */
  move(local: { x: number; z: number }, dt: number): void {
    if ((local.x === 0 && local.z === 0) || dt <= 0) return;
    const dir = worldMove(local, this.yaw);
    const step = this.cfg.speed * dt;
    const next = moveAndSlide(
      { x: this.x, z: this.z },
      { x: dir.x * step, z: dir.z * step },
      this.cfg.radius,
      this.boxes,
      this.bounds,
    );
    this.travelled += Math.hypot(next.x - this.x, next.z - this.z);
    this.x = next.x;
    this.z = next.z;
  }

  applyTo(camera: CameraLike): void {
    camera.position.set(this.x, this.cfg.eye, this.z);
    camera.rotation.set(this.pitch, this.yaw, 0);
  }
}
