/*
 * Shared first person hand geometry (pure, no DOM): the one hand size both
 * hand sprites use, the ratchet hand art anchors, and the pose solver that
 * puts the ratchet socket on a point while the sleeve keeps leaving the
 * bottom-right of the view. The pose is continuous in the target, so the arm never pops:
 * the arm turns toward an exit just below the view and the forearm gets longer by repeating a
 * plain slice of the sleeve (mirrored, so the repeats join without a seam). The hand, cuff and
 * detailed sleeve are never scaled or stretched.
 * Anchors: _assets-src/garage/2d-anchors-2026-12-02.json (hand-ratchet.webp 1000 x 972).
 */

export interface P2 {
  x: number;
  y: number;
}

/** Visible part of the view in client pixels (the focus panel is already cut off). */
export interface ViewRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Rendered width of a hand sprite: one value for both hands. It follows the height of the view,
 * but never more than 0.75 of its width, so a portrait phone gets a hand that fits the screen.
 */
export function handWidthPx(viewHeight: number, viewWidth = Infinity): number {
  const base = Math.min(viewHeight, 0.75 * viewWidth);
  return Math.min(560, Math.max(180, 0.42 * base));
}

export const RATCHET_ASPECT = 972 / 1000;
/** Drive axis of the ratchet head, as a share of the image. */
export const RATCHET_SOCKET: P2 = { x: 0.118, y: 0.1492 };
/** Middle of the sleeve chord where the sleeve crosses the image bottom and right edges. */
export const RATCHET_ORIGIN: P2 = { x: 0.7845, y: 0.8935 };
/**
 * The cut edge of the sleeve (image bottom edge x 0.57..1 and right edge y 0.788..1) as
 * image shares: every one of these points must stay outside the visible view.
 */
export const RATCHET_CUT: readonly P2[] = [
  { x: 0.57, y: 1 },
  { x: 0.7, y: 1 },
  { x: 0.85, y: 1 },
  { x: 1, y: 1 },
  { x: 1, y: 0.9 },
  { x: 1, y: 0.7881 },
];

/**
 * The repeated slice of sleeve: from 0.855 to 0.925 of the way from the socket to the sleeve exit,
 * below the rivet and the zipper pull and above the cut edge (zipper teeth and folds only).
 * Everything before it (hand, cuff, rivet, pull) is drawn as is; everything after it (the
 * end of the sleeve with the cut edge) is moved along the arm axis by the extra length.
 */
export const RATCHET_BAND = { from: 0.855, to: 0.925 } as const;

/** Unit vector of the arm axis (socket to sleeve exit) in sprite pixels. */
export function ratchetAxis(width: number): P2 {
  const dx = (RATCHET_ORIGIN.x - RATCHET_SOCKET.x) * width;
  const dy = (RATCHET_ORIGIN.y - RATCHET_SOCKET.y) * width * RATCHET_ASPECT;
  const len = Math.hypot(dx, dy);
  return { x: dx / len, y: dy / len };
}

/** Length of the arm axis (socket to sleeve exit) in sprite pixels. */
export function ratchetLength(width: number): number {
  return Math.hypot(
    (RATCHET_ORIGIN.x - RATCHET_SOCKET.x) * width,
    (RATCHET_ORIGIN.y - RATCHET_SOCKET.y) * width * RATCHET_ASPECT,
  );
}

export interface TileLayout {
  /** Length of one slice in sprite px. */
  band: number;
  /** Length of the repeated strip that replaces the slice, from the slice start. */
  strip: number;
  /** Distance along the arm, from the slice start, of the sprite point where the sleeve end resumes. */
  resume: number;
}

/**
 * Mirrored repeats of the slice: copy 0 plain, copy 1 mirrored, and so on, cut off after `strip`.
 * The strip ends at some phase of the slice; the sleeve end resumes from exactly that phase, so
 * every join (hand to strip, between copies, strip to sleeve end) is the same pixel row on both
 * sides. Extra length = strip - resume, with no scaling at all and no steps (continuous in `extra`):
 * odd copies lengthen the arm by two pixels per pixel of strip, even copies by none.
 */
export function tileLayout(width: number, extra: number): TileLayout {
  const len = ratchetLength(width);
  const band = (RATCHET_BAND.to - RATCHET_BAND.from) * len;
  const e = Math.max(0, extra);
  // Odd copy j covers extra in [(j-1) band, (j+1) band]; extra grows by 2 per px of its strip.
  const j = Math.floor(e / (2 * band)) * 2 + 1;
  const r = Math.min(band, Math.max(0, (e - (j - 1) * band) / 2));
  return { band, strip: j * band + r, resume: band - r };
}

export interface RatchetPose {
  /** Client position of the socket (the target). */
  x: number;
  y: number;
  /** Degrees clockwise, includes the wrist twist. */
  rot: number;
  /** Uniform sprite scale: always 1, the hand is the size of the spray hand. */
  scale: number;
  /** Extra forearm length in px along the arm axis (repeated slices, see tileLayout). */
  extra?: number;
  /** The cut could not be hidden inside the extra-length cap: fade the sleeve end out (featherMask). */
  feather?: boolean;
}

/** Client position of an image share point under a ratchet pose (socket-anchored transform). */
export function ratchetPoint(
  width: number,
  pose: RatchetPose,
  p: P2,
  out: P2 = { x: 0, y: 0 },
): P2 {
  const h = width * RATCHET_ASPECT;
  let dx = (p.x - RATCHET_SOCKET.x) * width;
  let dy = (p.y - RATCHET_SOCKET.y) * h;
  const extra = pose.extra ?? 0;
  if (extra > 0) {
    // Points at or past the end of the slice move along the axis by the extra length.
    const u = ratchetAxis(width);
    const len = ratchetLength(width);
    const d = dx * u.x + dy * u.y;
    if (d >= RATCHET_BAND.to * len) {
      dx += extra * u.x;
      dy += extra * u.y;
    }
  }
  const a = (pose.rot * Math.PI) / 180;
  const c = Math.cos(a) * pose.scale;
  const s = Math.sin(a) * pose.scale;
  out.x = pose.x + dx * c - dy * s;
  out.y = pose.y + dx * s + dy * c;
  return out;
}

/** True when the whole cut sleeve edge lies outside the view (right of it or below it). */
export function cutHidden(
  width: number,
  pose: RatchetPose,
  view: ViewRect,
  margin = 2,
): boolean {
  const q: P2 = { x: 0, y: 0 };
  for (const p of RATCHET_CUT) {
    ratchetPoint(width, pose, p, q);
    if (q.x < view.right + margin && q.y < view.bottom + margin) return false;
  }
  return true;
}

export interface RatchetSolveOptions {
  /** Arm turn range, degrees (clockwise positive), before the wrist twist. */
  minRot: number;
  maxRot: number;
  /** Longest extra forearm, in hand widths. */
  maxExtra: number;
  /** How far below the view the sleeve exit is aimed, in hand widths. */
  below: number;
  /** Extra clearance of the cut edge outside the view, px (the pose is damped, so it lags a little). */
  margin: number;
}

export const RATCHET_SOLVE: RatchetSolveOptions = {
  minRot: -50,
  maxRot: 90,
  maxExtra: 2.8,
  below: 0.4,
  margin: 8,
};

/** Largest wrist twist a stroke adds on top of the arm turn, degrees (the solver always allows for it). */
export const RATCHET_MAX_TWIST = 17;

const DEG = Math.PI / 180;

/**
 * Pose with the socket exactly on `target`, at the size of the spray hand. Closed form, so the pose is
 * continuous in the target (no search, no pops): the sleeve exit is aimed at a point just below the
 * visible view (`below` hand widths under its bottom edge, a little to the right of the target), the
 * arm turns toward it and the forearm gets the extra length it needs. If the cut sleeve edge still
 * shows (the view is too small for the longest forearm), the pose asks for a feathered sleeve end.
 * Always checked with the largest wrist twist.
 */
export function solveRatchet(
  target: P2,
  view: ViewRect,
  width: number,
  twist = RATCHET_MAX_TWIST,
  opt: RatchetSolveOptions = RATCHET_SOLVE,
): RatchetPose {
  const h = width * RATCHET_ASPECT;
  const vx = (RATCHET_ORIGIN.x - RATCHET_SOCKET.x) * width;
  const vy = (RATCHET_ORIGIN.y - RATCHET_SOCKET.y) * h;
  const len0 = Math.hypot(vx, vy);
  const ang0 = Math.atan2(vy, vx) / DEG;
  // Where the sleeve exit should end up: below the view, leaning to the right like the art.
  const lean = Math.min(Math.max(0, view.right - target.x), 0.45 * width) * 0.8;
  const exit: P2 = {
    x: target.x + lean,
    y: Math.max(view.bottom + opt.below * width, target.y + 0.2 * width),
  };
  const dist = Math.hypot(exit.x - target.x, exit.y - target.y);
  const ang = Math.atan2(exit.y - target.y, exit.x - target.x) / DEG;
  const rot = Math.min(opt.maxRot, Math.max(opt.minRot, ang - ang0));
  const extra = Math.min(opt.maxExtra * width, Math.max(0, dist - len0));
  const pose: RatchetPose = { x: target.x, y: target.y, rot, scale: 1, extra };
  let hidden = true;
  for (const tw of twist > 0 ? [-twist, 0, twist] : [0]) {
    const t: RatchetPose = { ...pose, rot: rot + tw };
    if (!cutHidden(width, t, view, opt.margin)) hidden = false;
  }
  pose.feather = !hidden;
  return pose;
}

/**
 * CSS mask for a pose that asked for a feathered sleeve end: a gradient along the arm axis (socket
 * toward the sleeve exit) in the sprite's own box, fading out before the cut edge. `k` (0..1) is the
 * fade length: at 0 the mask changes nothing, so it can be eased in and out.
 */
export function featherMask(width: number, k = 1): string {
  const h = width * RATCHET_ASPECT;
  const ux = (RATCHET_ORIGIN.x - RATCHET_SOCKET.x) * width;
  const uy = (RATCHET_ORIGIN.y - RATCHET_SOCKET.y) * h;
  const len = Math.hypot(ux, uy);
  const dx = ux / len;
  const dy = uy / len;
  // CSS angle: 0 deg points up, clockwise.
  const css = Math.atan2(dx, -dy) / DEG;
  const grad =
    Math.abs(width * Math.sin(css * DEG)) + Math.abs(h * Math.cos(css * DEG));
  const proj = (p: P2) =>
    ((p.x * width - width / 2) * dx + (p.y * h - h / 2) * dy) / grad + 0.5;
  const end = Math.min(...RATCHET_CUT.map(proj));
  const start = end - (0.2 * width * Math.max(0, Math.min(1, k))) / grad;
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  return `linear-gradient(${css.toFixed(2)}deg, #000 ${pct(start)}, transparent ${pct(end)})`;
}
