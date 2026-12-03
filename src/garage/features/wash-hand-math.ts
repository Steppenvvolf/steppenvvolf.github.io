/*
 * Pure geometry of the wash view model hand (no DOM): where the lance tip lands
 * after translate + rotate + scale around the transform origin, and the pose
 * that makes the lance point at the aim ring. Docs: docs/garage/ASSETS-2D.md (UI-HAND-SPRAY).
 * Anchors measured on hand-spray.webp (1000 x 873, right hand), _assets-src/garage/2d-anchors-2026-12-02.json.
 */

export interface Pt {
  x: number;
  y: number;
}

/** Untransformed layout box of the hand image, in client pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface HandPose {
  x: number;
  y: number;
  /** Degrees, clockwise (CSS). */
  rot: number;
  scale: number;
}

/** Sleeve exit (transform-origin): middle of the sleeve chord across the bottom and right image edges. */
export const ORIGIN: Pt = { x: 0.823, y: 0.8895 };
/** Nozzle tip of the lance, as a share of the image. */
export const TIP: Pt = { x: 0.0042, y: 0.0252 };
/** A second point on the lance axis (left end of the gun collar); LANCE_BASE to TIP is the lance direction. */
export const LANCE_BASE: Pt = { x: 0.272, y: 0.1271 };
/** Centre of the closed fist on the gun grip (read off the art): kept inside the view. */
const GRIP: Pt = { x: 0.55, y: 0.45 };
/** Image aspect (height over width). */
export const ASPECT = 873 / 1000;
/** The cut edge of the sleeve: bottom edge x 0.647..1 and right edge y 0.7801..1. All of it must stay out of view. */
export const CUT: readonly Pt[] = [
  { x: 0.647, y: 1 },
  { x: 0.75, y: 1 },
  { x: 0.85, y: 1 },
  { x: 1, y: 1 },
  { x: 1, y: 0.9 },
  { x: 1, y: 0.7801 },
];

const at = (b: Box, p: Pt): Pt => ({
  x: b.left + b.width * p.x,
  y: b.top + b.height * p.y,
});

/** Client position of an image point after the CSS `translate rotate scale` around ORIGIN. */
export function handPoint(box: Box, p: Pt, pose: HandPose): Pt {
  const o = at(box, ORIGIN);
  const q = at(box, p);
  const a = (pose.rot * Math.PI) / 180;
  const c = Math.cos(a) * pose.scale;
  const s = Math.sin(a) * pose.scale;
  const dx = q.x - o.x;
  const dy = q.y - o.y;
  return {
    x: o.x + pose.x + dx * c - dy * s,
    y: o.y + pose.y + dx * s + dy * c,
  };
}

export interface View {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** True when the whole cut sleeve edge is outside the visible view (right of it or below it). */
export function cutHidden(
  box: Box,
  pose: HandPose,
  view: View,
  margin = 2,
): boolean {
  for (const p of CUT) {
    const q = handPoint(box, p, pose);
    if (q.x < view.right + margin && q.y < view.bottom + margin) return false;
  }
  return true;
}

export interface AimTuning {
  /** Rotation limits, degrees (clockwise positive). */
  minRot: number;
  maxRot: number;
  /** Nearest the tip may be to the ring along the lance, as a share of the image width. */
  minReach: number;
  /** Farthest, as a share of the view diagonal (the jet length). */
  maxReach: number;
}

/** Angle between the lance axis and the line from the tip to the ring, degrees (0 = dead on). */
export function aimError(box: Box, pose: HandPose, ring: Pt): number {
  const base = handPoint(box, LANCE_BASE, pose);
  const tip = handPoint(box, TIP, pose);
  const lance = Math.atan2(tip.y - base.y, tip.x - base.x);
  const want = Math.atan2(ring.y - tip.y, ring.x - tip.x);
  return Math.abs(wrap180(((lance - want) * 180) / Math.PI));
}

/** Extra clearance so sway (3 px), recoil and the 1.2 percent press scale never show the cut. */
export const CUT_MARGIN = 12;

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

export function aimPose(
  box: Box,
  view: View,
  ring: Pt,
  t: AimTuning,
): HandPose {
  const w = box.width;
  const base0 = at(box, LANCE_BASE);
  const tip0 = at(box, TIP);
  const lance0 = Math.atan2(tip0.y - base0.y, tip0.x - base0.x);
  const o = at(box, ORIGIN);
  const diag = Math.hypot(view.right - view.left, view.bottom - view.top);
  const tMin = t.minReach * w;
  const tMax = Math.max(tMin + 1, t.maxReach * diag);
  const probe: HandPose = { x: 0, y: 0, rot: 0, scale: 1 };
  const win = { cost: Infinity, x: 0, y: 0, rot: 0, d: 0, found: false };
  const rdx = tip0.x - o.x;
  const rdy = tip0.y - o.y;
  // d = distance from the tip to the ring along the lance axis, at rotation rot (degrees).
  const tryAt = (rot: number, d: number) => {
    const a = lance0 + (rot * Math.PI) / 180;
    const c = Math.cos((rot * Math.PI) / 180);
    const s = Math.sin((rot * Math.PI) / 180);
    const tx = ring.x - d * Math.cos(a) - (o.x + rdx * c - rdy * s);
    const ty = ring.y - d * Math.sin(a) - (o.y + rdx * s + rdy * c);
    probe.x = tx;
    probe.y = ty;
    probe.rot = rot;
    // Keep the hand itself in view: the grip may not drift off the right edge.
    const grip = handPoint(box, GRIP, probe);
    const off = Math.max(0, grip.x - (view.right - 0.1 * w));
    const cost =
      (tx / (2 * w)) ** 2 +
      (ty / (0.35 * w)) ** 2 +
      (rot / 30) ** 2 +
      (off / (0.15 * w)) ** 2;
    if (cost >= win.cost) return;
    if (!cutHidden(box, probe, view, CUT_MARGIN)) return;
    win.cost = cost;
    win.x = tx;
    win.y = ty;
    win.rot = rot;
    win.d = d;
    win.found = true;
  };
  const steps = 36;
  const ratio = Math.pow(tMax / tMin, 1 / steps);
  for (let rot = t.minRot; rot <= t.maxRot + 1e-9; rot += 2) {
    let d = tMin;
    for (let i = 0; i <= steps; i++, d *= ratio) tryAt(rot, d);
  }
  if (win.found) {
    // Refine the slide along the line (finer than the geometric steps).
    const rot = win.rot;
    let step = win.d * (ratio - 1);
    for (let k = 0; k < 8; k++, step /= 2) {
      const d = win.d;
      tryAt(rot, d - step);
      tryAt(rot, d + step);
    }
    return { x: win.x, y: win.y, rot: win.rot, scale: 1 };
  }
  // Nothing hides the cut (a tiny view): rest pose turned toward the ring.
  const want = Math.atan2(ring.y - tip0.y, ring.x - tip0.x);
  const rot = Math.min(
    t.maxRot,
    Math.max(t.minRot, wrap180(((want - lance0) * 180) / Math.PI)),
  );
  return { x: 0, y: 0, rot, scale: 1 };
}
