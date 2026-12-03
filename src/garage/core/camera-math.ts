/*
 * Pure camera math: field of view from a horizontal target, and the timing of
 * a focus move (duration from distance and turn angle, easing). No three.js,
 * so node:test can import it directly.
 */

const RAD = Math.PI / 180;

/** Widest the horizontal view grows on an ultra-wide screen (unless the player asks for more). */
export const FOV_ULTRAWIDE_HOR = 105;
/** Tallest vertical view on a portrait screen. */
export const FOV_PORTRAIT_MAX_VERT = 90;
/** Aspect the horizontal setting is defined at. */
export const FOV_REF_ASPECT = 16 / 9;
export const FOV_MIN = 60;
export const FOV_MAX = 110;
export const FOV_DEFAULT = 90;

export function vertFromHor(horDeg: number, aspect: number): number {
  return (2 * Math.atan(Math.tan(horDeg * 0.5 * RAD) / aspect)) / RAD;
}

export function horFromVert(vertDeg: number, aspect: number): number {
  return (2 * Math.atan(Math.tan(vertDeg * 0.5 * RAD) * aspect)) / RAD;
}

/**
 * Vertical FOV for the camera. `horSetting` is the horizontal FOV the player
 * picked, measured at 16:9. Narrower than 16:9 keeps the horizontal FOV (so the
 * view grows taller) up to a vertical limit that scales with the setting (a
 * wider setting allows a taller portrait view); wider than 16:9 keeps the 16:9
 * vertical FOV (the view grows wider) up to the ultra-wide cap. One continuous
 * function of the aspect: no step anywhere.
 */
export function cameraFov(horSetting: number, aspect: number): number {
  const hor = Math.min(FOV_MAX, Math.max(FOV_MIN, horSetting));
  const a = Math.max(0.2, aspect);
  if (a > FOV_REF_ASPECT) {
    const ref = vertFromHor(hor, FOV_REF_ASPECT);
    const cap = Math.max(hor, FOV_ULTRAWIDE_HOR);
    return vertFromHor(Math.min(cap, horFromVert(ref, a)), a);
  }
  return Math.min(portraitMaxVert(hor), vertFromHor(hor, a));
}

/** Tallest vertical FOV on a portrait screen for a horizontal setting: 90 at the default, 60 at 60, 110 at 110. */
export function portraitMaxVert(horSetting: number): number {
  return (FOV_PORTRAIT_MAX_VERT * horSetting) / FOV_DEFAULT;
}

/** Vertical FOV the task framings (cam_* anchors, the task zoom, the cockpit) were authored at. */
export const FRAMING_VERT = 68;

/**
 * The FOV task views use, independent of the player setting: 68 vertical up to
 * 16:9 (as authored), Hor+ beyond it up to the ultra-wide cap.
 */
export function framingFov(aspect: number): number {
  const a = Math.max(0.2, aspect);
  if (a <= FOV_REF_ASPECT) return FRAMING_VERT;
  return vertFromHor(
    Math.min(FOV_ULTRAWIDE_HOR, horFromVert(FRAMING_VERT, a)),
    a,
  );
}

/** Blend two FOVs with the focus blend (0 = player FOV, 1 = framing FOV). */
export function blendFov(player: number, framing: number, k: number): number {
  const c = Math.min(1, Math.max(0, k));
  return player + (framing - player) * c;
}

/** The easing every focus move uses (camera, and the zoom that goes with it). Sine in-out. */
export function focusEase(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * c);
}

/** Average turn speed a focus move aims for, degrees per second. The sine ease peaks at about 1.57 times this. */
export const TURN_DEG_PER_S = 125;
export const FOCUS_MAX_S = 0.9;
/** Above this angle the view cuts under the short fade instead of swinging round. */
export const FOCUS_CUT_DEG = 110;

/** Seconds for a focus move: the longer of the distance term and the turn term, capped. */
export function focusDuration(distM: number, turnDeg: number): number {
  const dist = Math.min(0.45, Math.max(0.25, 0.2 + distM * 0.09));
  const turn = Math.abs(turnDeg) / TURN_DEG_PER_S;
  return Math.min(FOCUS_MAX_S, Math.max(dist, turn));
}

/** Shortest signed difference b - a between two angles in radians, in (-PI, PI]. */
export function angleDelta(a: number, b: number): number {
  const d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) return d - 2 * Math.PI;
  if (d <= -Math.PI) return d + 2 * Math.PI;
  return d;
}

/** Move `cur` toward `target` by at most `rate * dt` (vector, straight line). Returns a new vector. */
export function rampVec(
  cur: { x: number; z: number },
  target: { x: number; z: number },
  dt: number,
  rampS: number,
): { x: number; z: number } {
  if (rampS <= 0) return { x: target.x, z: target.z };
  const dx = target.x - cur.x;
  const dz = target.z - cur.z;
  const dist = Math.hypot(dx, dz);
  const step = dt / rampS;
  if (dist <= step) return { x: target.x, z: target.z };
  return { x: cur.x + (dx / dist) * step, z: cur.z + (dz / dist) * step };
}
