/*
 * First person controller state: a position on the floor plus yaw and pitch.
 * No three.js here. The runtime copies the pose onto the camera.
 */
import { moveAndSlide } from './collision.ts';
import type { Aabb2 } from './collision.ts';
import { KEY_TURN_DEG_PER_S, applyLook, worldMove } from '../input/mapping.ts';
import { rampVec } from '../core/camera-math.ts';

/** Seconds to reach full walking speed (and to stop again). */
export const MOVE_RAMP_S = 0.08;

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
  /** Smoothed move intent (local space, length 0..1): eases toward the input. */
  private vel = { x: 0, z: 0 };
  /** Smoothed keyboard turn intent, -1..1. */
  private turnVel = 0;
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

  /** Forget the smoothed intent (focus, pause, travel): the next walk starts from rest. */
  halt(): void {
    this.vel = { x: 0, z: 0 };
    this.turnVel = 0;
  }

  /** Current walking speed in metres per second (after the ramp, before collision). */
  speed(): number {
    return Math.hypot(this.vel.x, this.vel.z) * this.cfg.speed;
  }

  /** Keyboard turn: -1 right .. 1 left, eased like walking. */
  turn(intent: number, dt: number): void {
    if (dt <= 0) return;
    const t = rampVec({ x: this.turnVel, z: 0 }, { x: intent, z: 0 }, dt, MOVE_RAMP_S);
    this.turnVel = t.x;
    if (this.turnVel === 0) return;
    const ny = this.yaw + this.turnVel * ((KEY_TURN_DEG_PER_S * Math.PI) / 180) * dt;
    this.yaw = Math.atan2(Math.sin(ny), Math.cos(ny));
  }

  /** `local`: x = strafe right, z = forward, length 0..1. The speed ramps over about 80 ms. */
  move(local: { x: number; z: number }, dt: number): void {
    if (dt <= 0) return;
    this.vel = rampVec(this.vel, local, dt, MOVE_RAMP_S);
    if (this.vel.x === 0 && this.vel.z === 0) return;
    const dir = worldMove(this.vel, this.yaw);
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
