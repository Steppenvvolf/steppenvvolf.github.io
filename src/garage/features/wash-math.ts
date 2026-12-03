/*
 * Pure parts of the wash feature: UV to grid cell mapping, brush footprints,
 * coverage, the visual dirt mask, reachability, batching and throttling. No
 * DOM and no three.js, so node:test imports this file directly.
 */
import { bitCount, popcount } from '../state/bitset.ts';

export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];

const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/* ---------- UV to cell ---------- */

export interface Cell {
  x: number;
  y: number;
  /** Row major: y * res + x, the bit position in the saved bitset. */
  index: number;
}

/** Map a UV coordinate (0..1, clamped) to a logic grid cell. Row 0 is v = 0. */
export function uvToCell(res: number, u: number, v: number): Cell {
  const x = clamp(Math.floor(clamp(u, 0, 1) * res), 0, res - 1);
  const y = clamp(Math.floor(clamp(v, 0, 1) * res), 0, res - 1);
  return { x, y, index: y * res + x };
}

/**
 * Cells whose centre lies inside the ellipse (u, v) with radii (ru, rv) in UV
 * units. Never empty: the cell under the centre is always included.
 */
export function brushCells(
  res: number,
  u: number,
  v: number,
  ru: number,
  rv: number,
): number[] {
  const half = 0.5 / res;
  const rx = Math.max(ru, half);
  const ry = Math.max(rv, half);
  const x0 = clamp(Math.floor((u - rx) * res), 0, res - 1);
  const x1 = clamp(Math.floor((u + rx) * res), 0, res - 1);
  const y0 = clamp(Math.floor((v - ry) * res), 0, res - 1);
  const y1 = clamp(Math.floor((v + ry) * res), 0, res - 1);
  const out: number[] = [];
  for (let y = y0; y <= y1; y++) {
    const dv = ((y + 0.5) / res - v) / ry;
    for (let x = x0; x <= x1; x++) {
      const du = ((x + 0.5) / res - u) / rx;
      if (du * du + dv * dv <= 1) out.push(y * res + x);
    }
  }
  if (out.length === 0) out.push(uvToCell(res, u, v).index);
  return out;
}

/** Set the given cells in a bitset. Returns how many were new. */
export function setCells(bytes: Uint8Array, cells: readonly number[]): number {
  let added = 0;
  for (const c of cells) {
    const byte = c >> 3;
    const bit = 1 << (c & 7);
    if (byte >= bytes.length) continue;
    if (((bytes[byte] as number) & bit) === 0) {
      bytes[byte] = (bytes[byte] as number) | bit;
      added++;
    }
  }
  return added;
}

export function hasCell(bytes: Uint8Array, cell: number): boolean {
  return (((bytes[cell >> 3] as number) >> (cell & 7)) & 1) === 1;
}

/** Fraction of cells set, 0..1. */
export function coverage(bytes: Uint8Array, res: number): number {
  return popcount(bytes) / bitCount(res);
}

/* ---------- world size of a UV step ---------- */

/** Length of dP/du and dP/dv for one triangle, or null for a degenerate one. */
export function worldPerUv(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  t0: Vec2,
  t1: Vec2,
  t2: Vec2,
): { du: number; dv: number } | null {
  const du1 = t1[0] - t0[0];
  const dv1 = t1[1] - t0[1];
  const du2 = t2[0] - t0[0];
  const dv2 = t2[1] - t0[1];
  const det = du1 * dv2 - du2 * dv1;
  if (Math.abs(det) < 1e-12) return null;
  const e1: Vec3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const e2: Vec3 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const len = (a: number, b: number, c: number) => Math.hypot(a, b, c);
  const du = len(
    (e1[0] * dv2 - e2[0] * dv1) / det,
    (e1[1] * dv2 - e2[1] * dv1) / det,
    (e1[2] * dv2 - e2[2] * dv1) / det,
  );
  const dv = len(
    (e2[0] * du1 - e1[0] * du2) / det,
    (e2[1] * du1 - e1[1] * du2) / det,
    (e2[2] * du1 - e1[2] * du2) / det,
  );
  return { du, dv };
}

/**
 * Brush radii in UV units for a round brush of `worldRadius` metres, given how
 * many metres one UV unit spans on the hit surface. Clamped so a stretched
 * triangle cannot wipe a whole zone with one touch.
 */
export function brushRadiusUv(
  worldRadius: number,
  scale: { du: number; dv: number } | null,
  res: number,
): { ru: number; rv: number } {
  const lo = 1.2 / res;
  const hi = 0.3;
  if (!scale) return { ru: 2.5 / res, rv: 2.5 / res };
  const ru = clamp(worldRadius / Math.max(scale.du, 1e-6), lo, hi);
  const rv = clamp(worldRadius / Math.max(scale.dv, 1e-6), lo, hi);
  return { ru, rv };
}

/* ---------- surface classification ---------- */

export interface SurfaceTags {
  washZone?: string;
  protected?: string;
}

export type Surface =
  | { kind: 'zone'; zone: string }
  | { kind: 'protected'; tag: string }
  | { kind: 'none' };

/**
 * Decide what a ray hit means. `chain` is the userData of the hit object and
 * then each parent, nearest first. The nearest tag wins, so a protected part
 * sitting on a zone never cleans it.
 */
export function classifySurface(
  chain: readonly SurfaceTags[],
  zones: readonly string[],
): Surface {
  for (const t of chain) {
    if (typeof t.protected === 'string')
      return { kind: 'protected', tag: t.protected };
    if (typeof t.washZone === 'string' && zones.includes(t.washZone))
      return { kind: 'zone', zone: t.washZone };
  }
  return { kind: 'none' };
}

/* ---------- reachability and auto normalizing ---------- */

export interface CellRaster {
  res: number;
  /** World space point per cell (3 floats), valid where covered is 1. */
  point: Float32Array;
  normal: Float32Array;
  covered: Uint8Array;
}

/** Does the triangle (a, b, c in UV) overlap the axis aligned square? Separating axis test. */
export function triOverlapsSquare(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  if (Math.max(ax, bx, cx) < x0 || Math.min(ax, bx, cx) > x1) return false;
  if (Math.max(ay, by, cy) < y0 || Math.min(ay, by, cy) > y1) return false;
  const tri = [ax, ay, bx, by, cx, cy];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const nx = -(tri[j * 2 + 1]! - tri[i * 2 + 1]!);
    const ny = tri[j * 2]! - tri[i * 2]!;
    let tmin = Infinity;
    let tmax = -Infinity;
    for (let k = 0; k < 3; k++) {
      const d = tri[k * 2]! * nx + tri[k * 2 + 1]! * ny;
      tmin = Math.min(tmin, d);
      tmax = Math.max(tmax, d);
    }
    let smin = Infinity;
    let smax = -Infinity;
    for (const [px, py] of [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ] as const) {
      const d = px * nx + py * ny;
      smin = Math.min(smin, d);
      smax = Math.max(smax, d);
    }
    if (tmax < smin || smax < tmin) return false;
  }
  return true;
}

/**
 * Rasterize a UV mapped triangle list into the logic grid: for each cell
 * centre, the surface point and face normal behind it (first triangle wins).
 */
export function rasterizeCells(
  res: number,
  uv: ArrayLike<number>,
  pos: ArrayLike<number>,
  index: ArrayLike<number> | null,
): CellRaster {
  const total = bitCount(res);
  const point = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const covered = new Uint8Array(total);
  const touched = new Uint8Array(total);
  const triCount = index
    ? Math.floor(index.length / 3)
    : Math.floor(uv.length / 6);
  const vi = (t: number, k: number) =>
    index ? (index[t * 3 + k] as number) : t * 3 + k;
  for (let t = 0; t < triCount; t++) {
    const a = vi(t, 0);
    const b = vi(t, 1);
    const c = vi(t, 2);
    const ua = uv[a * 2] as number;
    const va = uv[a * 2 + 1] as number;
    const ub = uv[b * 2] as number;
    const vb = uv[b * 2 + 1] as number;
    const uc = uv[c * 2] as number;
    const vc = uv[c * 2 + 1] as number;
    const det = (vb - vc) * (ua - uc) + (uc - ub) * (va - vc);
    if (Math.abs(det) < 1e-12) continue;
    const e1x = (pos[b * 3] as number) - (pos[a * 3] as number);
    const e1y = (pos[b * 3 + 1] as number) - (pos[a * 3 + 1] as number);
    const e1z = (pos[b * 3 + 2] as number) - (pos[a * 3 + 2] as number);
    const e2x = (pos[c * 3] as number) - (pos[a * 3] as number);
    const e2y = (pos[c * 3 + 1] as number) - (pos[a * 3 + 1] as number);
    const e2z = (pos[c * 3 + 2] as number) - (pos[a * 3 + 2] as number);
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-12) continue;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const minX = clamp(Math.floor(Math.min(ua, ub, uc) * res), 0, res - 1);
    const maxX = clamp(Math.ceil(Math.max(ua, ub, uc) * res), 0, res - 1);
    const minY = clamp(Math.floor(Math.min(va, vb, vc) * res), 0, res - 1);
    const maxY = clamp(Math.ceil(Math.max(va, vb, vc) * res), 0, res - 1);
    for (let y = minY; y <= maxY; y++) {
      const py = (y + 0.5) / res;
      for (let x = minX; x <= maxX; x++) {
        const cell = y * res + x;
        if (covered[cell]) continue;
        const px = (x + 0.5) / res;
        const l0 = ((vb - vc) * (px - uc) + (uc - ub) * (py - vc)) / det;
        const l1 = ((vc - va) * (px - uc) + (ua - uc) * (py - vc)) / det;
        const l2 = 1 - l0 - l1;
        const eps = -1e-4;
        if (l0 < eps || l1 < eps || l2 < eps) {
          // Centre outside, but a sliver of the triangle may still touch the cell.
          if (
            !touched[cell] &&
            triOverlapsSquare(
              ua,
              va,
              ub,
              vb,
              uc,
              vc,
              x / res,
              y / res,
              (x + 1) / res,
              (y + 1) / res,
            )
          ) {
            touched[cell] = 1;
            for (let k = 0; k < 3; k++) {
              point[cell * 3 + k] =
                ((pos[a * 3 + k] as number) +
                  (pos[b * 3 + k] as number) +
                  (pos[c * 3 + k] as number)) /
                3;
            }
            normal[cell * 3] = nx;
            normal[cell * 3 + 1] = ny;
            normal[cell * 3 + 2] = nz;
          }
          continue;
        }
        covered[cell] = 1;
        for (let k = 0; k < 3; k++) {
          point[cell * 3 + k] =
            l0 * (pos[a * 3 + k] as number) +
            l1 * (pos[b * 3 + k] as number) +
            l2 * (pos[c * 3 + k] as number);
        }
        normal[cell * 3] = nx;
        normal[cell * 3 + 1] = ny;
        normal[cell * 3 + 2] = nz;
      }
    }
  }
  // Conservative coverage: a cell counts when any triangle overlaps it at all.
  for (let c = 0; c < total; c++) if (touched[c]) covered[c] = 1;
  return { res, point, normal, covered };
}

/** Cells no triangle overlaps: nothing can ever be sprayed there, so they start out clean (1 = uncovered). */
export function uncoveredCells(raster: CellRaster): Uint8Array {
  const out = new Uint8Array(bitCount(raster.res));
  for (let c = 0; c < out.length; c++) out[c] = raster.covered[c] ? 0 : 1;
  return out;
}

/** OR a 0/1 cell mask into a bitset. */
export function orMask(bytes: Uint8Array, mask: Uint8Array): Uint8Array {
  const out = bytes.slice();
  for (let c = 0; c < mask.length; c++)
    if (mask[c]) out[c >> 3] = (out[c >> 3] as number) | (1 << (c & 7));
  return out;
}

/**
 * Cells a player can plausibly reach: covered by the surface and facing at
 * least one of the viewing positions. 1 = reachable.
 */
export function reachableCells(
  raster: CellRaster,
  eyes: readonly Vec3[],
  minDot = 0.05,
): Uint8Array {
  const total = bitCount(raster.res);
  const out = new Uint8Array(total);
  for (let c = 0; c < total; c++) {
    if (!raster.covered[c]) continue;
    const px = raster.point[c * 3] as number;
    const py = raster.point[c * 3 + 1] as number;
    const pz = raster.point[c * 3 + 2] as number;
    const nx = raster.normal[c * 3] as number;
    const ny = raster.normal[c * 3 + 1] as number;
    const nz = raster.normal[c * 3 + 2] as number;
    for (const e of eyes) {
      const dx = e[0] - px;
      const dy = e[1] - py;
      const dz = e[2] - pz;
      const l = Math.hypot(dx, dy, dz) || 1;
      // Face normals can point either way on thin shells: accept both faces.
      if (Math.abs((nx * dx + ny * dy + nz * dz) / l) > minDot) {
        out[c] = 1;
        break;
      }
    }
  }
  return out;
}

/**
 * Once most of what can be reached is clean, the rest (tucked away, hidden
 * from every side) counts as clean too, so a zone never stalls below the
 * state threshold. Returns the same array when nothing changes.
 */
export function foldUnreachable(
  local: Uint8Array,
  reach: Uint8Array,
  res: number,
  fraction = 0.7,
): Uint8Array {
  const total = bitCount(res);
  let reachCount = 0;
  let reachClean = 0;
  for (let c = 0; c < total; c++) {
    if (!reach[c]) continue;
    reachCount++;
    if (hasCell(local, c)) reachClean++;
  }
  if (reachCount === 0 || reachClean / reachCount < fraction) return local;
  const out = local.slice();
  let changed = false;
  for (let c = 0; c < total; c++) {
    if (reach[c] || hasCell(out, c)) continue;
    out[c >> 3] = (out[c >> 3] as number) | (1 << (c & 7));
    changed = true;
  }
  return changed ? out : local;
}

/* ---------- how much the player must spray (D: W05) ---------- */

/** Brush radius in metres (W02 had 8.5 cm; W05 raised it so thin and foreshortened parts are not a hunt). */
export const WASH_BRUSH_M = 0.11;
/**
 * Share of the state threshold the player has to spray by hand. When it is reached the whole zone is
 * finished for them (the same CLEAN_ZONE wipe the tap path uses), so a zone completes at
 * threshold * ease of the grid (0.85 * 0.8 = 68 percent) instead of 85.
 */
export const WASH_EASE = 0.8;

/**
 * Share of the cells a camera can reach that must be clean for a zone to count as sprayed. Free cells
 * (no triangle) and hidden ones (covered, no camera sees them) count as clean already.
 */
export function washNeed(
  total: number,
  base: number,
  covered: number,
  reach: number,
  threshold: number,
  ease = 1,
): number {
  const hidden = Math.max(0, covered - reach);
  const cells = Math.ceil(threshold * ease * total - 1e-9) - base - hidden;
  return Math.min(1, Math.max(0.05, cells / Math.max(1, reach)));
}

/** Reachable, non free cells in `reach`, and how many of them are clean in `grid`. */
export function reachProgress(
  grid: Uint8Array,
  reach: Uint8Array,
  base: Uint8Array,
  total: number,
): { clean: number; reachable: number } {
  let clean = 0;
  let reachable = 0;
  for (let c = 0; c < total; c++) {
    if (base[c] || !reach[c]) continue;
    reachable++;
    if (((grid[c >> 3] as number) >> (c & 7)) & 1) clean++;
  }
  return { clean, reachable };
}

/* ---------- real occlusion: a small CPU depth buffer ---------- */

export interface DepthMap {
  w: number;
  h: number;
  /** View depth (w of clip space, metres along the view axis) of the nearest surface per pixel. */
  depth: Float32Array;
}

export function createDepthMap(w: number, h: number): DepthMap {
  return { w, h, depth: new Float32Array(w * h).fill(Infinity) };
}

/**
 * Draw triangles into the depth map. `vp` is a column major 4x4 view projection
 * (three's Matrix4.elements), `pos` world space xyz. Triangles touching the near
 * plane are skipped, double sided, no culling (thin shells count as occluders).
 */
export function rasterDepth(
  map: DepthMap,
  vp: ArrayLike<number>,
  pos: ArrayLike<number>,
  index: ArrayLike<number> | null,
): void {
  const { w, h, depth } = map;
  const n = Math.floor(pos.length / 3);
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const iw = new Float32Array(n);
  const m = vp;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3] as number;
    const y = pos[i * 3 + 1] as number;
    const z = pos[i * 3 + 2] as number;
    const cw =
      (m[3] as number) * x +
      (m[7] as number) * y +
      (m[11] as number) * z +
      (m[15] as number);
    if (cw <= 0.05) {
      iw[i] = 0;
      continue;
    }
    const cx =
      (m[0] as number) * x +
      (m[4] as number) * y +
      (m[8] as number) * z +
      (m[12] as number);
    const cy =
      (m[1] as number) * x +
      (m[5] as number) * y +
      (m[9] as number) * z +
      (m[13] as number);
    sx[i] = ((cx / cw) * 0.5 + 0.5) * w;
    sy[i] = (1 - ((cy / cw) * 0.5 + 0.5)) * h;
    iw[i] = 1 / cw;
  }
  const tris = index ? Math.floor(index.length / 3) : Math.floor(n / 3);
  for (let t = 0; t < tris; t++) {
    const a = index ? (index[t * 3] as number) : t * 3;
    const b = index ? (index[t * 3 + 1] as number) : t * 3 + 1;
    const c = index ? (index[t * 3 + 2] as number) : t * 3 + 2;
    const wa = iw[a] as number;
    const wb = iw[b] as number;
    const wc = iw[c] as number;
    if (wa === 0 || wb === 0 || wc === 0) continue;
    const ax = sx[a] as number;
    const ay = sy[a] as number;
    const bx = sx[b] as number;
    const by = sy[b] as number;
    const cx = sx[c] as number;
    const cy = sy[c] as number;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    if (x0 > x1 || y0 > y1) continue;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const inv = 1 / det;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const l0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) * inv;
        const l1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) * inv;
        const l2 = 1 - l0 - l1;
        if (l0 < 0 || l1 < 0 || l2 < 0) continue;
        const d = 1 / (l0 * wa + l1 * wb + l2 * wc);
        const o = y * w + x;
        if (d < (depth[o] as number)) depth[o] = d;
      }
    }
  }
}

export const VIS_OUT = 0;
export const VIS_HIDDEN = 1;
export const VIS_VISIBLE = 2;

/** Is this world point on screen and the nearest thing along its ray (within a small tolerance)? */
export function pointVisibility(
  map: DepthMap,
  vp: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  ndcRect: readonly [number, number, number, number] = [-1, 1, -1, 1],
): number {
  const m = vp;
  const cw =
    (m[3] as number) * x +
    (m[7] as number) * y +
    (m[11] as number) * z +
    (m[15] as number);
  if (cw <= 0.05) return VIS_OUT;
  const nx =
    ((m[0] as number) * x +
      (m[4] as number) * y +
      (m[8] as number) * z +
      (m[12] as number)) /
    cw;
  const ny =
    ((m[1] as number) * x +
      (m[5] as number) * y +
      (m[9] as number) * z +
      (m[13] as number)) /
    cw;
  if (nx < ndcRect[0] || nx > ndcRect[1] || ny < ndcRect[2] || ny > ndcRect[3])
    return VIS_OUT;
  const px = Math.min(
    map.w - 1,
    Math.max(0, Math.floor((nx * 0.5 + 0.5) * map.w)),
  );
  const py = Math.min(
    map.h - 1,
    Math.max(0, Math.floor((1 - (ny * 0.5 + 0.5)) * map.h)),
  );
  const eps = 0.025 + 0.02 * cw;
  const at = (xx: number, yy: number) =>
    xx >= 0 && yy >= 0 && xx < map.w && yy < map.h
      ? (map.depth[yy * map.w + xx] as number)
      : Infinity;
  // The pixel itself or a neighbour: a silhouette edge must not hide a visible point.
  if (
    cw <= at(px, py) + eps ||
    cw <= at(px - 1, py) + eps ||
    cw <= at(px + 1, py) + eps ||
    cw <= at(px, py - 1) + eps ||
    cw <= at(px, py + 1) + eps
  )
    return VIS_VISIBLE;
  return VIS_HIDDEN;
}

export interface EyeView {
  vp: ArrayLike<number>;
  map: DepthMap;
  eye: Vec3;
}

/**
 * Cells a player can really spray: some wash camera sees the surface point
 * (nothing nearer in the way, inside the aimable screen area) and faces it.
 * `bySide[i]` counts the cells eye i alone can reach.
 */
export function reachWithOcclusion(
  raster: CellRaster,
  views: readonly EyeView[],
  ndcRect: readonly [number, number, number, number] = [-1, 1, -1, 1],
  minDot = 0.05,
): { reach: Uint8Array; bySide: number[] } {
  const total = bitCount(raster.res);
  const reach = new Uint8Array(total);
  const bySide = views.map(() => 0);
  for (let c = 0; c < total; c++) {
    if (!raster.covered[c]) continue;
    const px = raster.point[c * 3] as number;
    const py = raster.point[c * 3 + 1] as number;
    const pz = raster.point[c * 3 + 2] as number;
    const nx = raster.normal[c * 3] as number;
    const ny = raster.normal[c * 3 + 1] as number;
    const nz = raster.normal[c * 3 + 2] as number;
    for (let i = 0; i < views.length; i++) {
      const v = views[i] as EyeView;
      const dx = v.eye[0] - px;
      const dy = v.eye[1] - py;
      const dz = v.eye[2] - pz;
      const l = Math.hypot(dx, dy, dz) || 1;
      if (Math.abs((nx * dx + ny * dy + nz * dz) / l) <= minDot) continue;
      if (pointVisibility(v.map, v.vp, px, py, pz, ndcRect) !== VIS_VISIBLE)
        continue;
      reach[c] = 1;
      bySide[i] = (bySide[i] as number) + 1;
    }
  }
  return { reach, bySide };
}

/* ---------- visual dirt mask (RGBA, 8 bit) ---------- */
/*
 * R = dirt coverage left, G = wet sheen, B = dark splatter left, A = kind of
 * dirt (0 dust film, 255 wet mud). The logic grid is separate: this is looks.
 */

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h =
    (x * 374761393 + y * 668265263 + z * 1013904223 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, seed: number): number {
  return (
    valueNoise(x, y, seed) * 0.55 +
    valueNoise(x * 2.1, y * 2.1, seed + 7) * 0.3 +
    valueNoise(x * 4.3, y * 4.3, seed + 13) * 0.15
  );
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const h = (i: number, j: number, k: number) =>
    hash3(xi + i, yi + j, zi + k, seed);
  return l(
    l(l(h(0, 0, 0), h(1, 0, 0), sx), l(h(0, 1, 0), h(1, 1, 0), sx), sy),
    l(l(h(0, 0, 1), h(1, 0, 1), sx), l(h(0, 1, 1), h(1, 1, 1), sx), sy),
    sz,
  );
}

function fbm3(x: number, y: number, z: number, seed: number): number {
  return (
    noise3(x, y, z, seed) * 0.55 +
    noise3(x * 2.1, y * 2.1, z * 2.1, seed + 7) * 0.3 +
    noise3(x * 4.3, y * 4.3, z * 4.3, seed + 13) * 0.15
  );
}

/** Where the wheels sit (y, z of the axle and the radius), for mud thrown up from the tyres. */
const WHEELS = [
  { y: 0.33, z: -0.85, r: 0.34 },
  { y: 0.33, z: 0.85, r: 0.34 },
] as const;

export interface DirtLook {
  /** 0..1 how heavy the whole zone is (chrome trim stays lighter so the metal shows). */
  weight: number;
  /** Surface point per mask pixel (3 floats) and whether a triangle covers it. */
  raster: CellRaster | null;
}

/**
 * The untouched dirt of a zone. With a world space raster of the zone (one
 * point per mask pixel) it is a believable dirty bike: mud splashes on the
 * lower parts and thrown up by the tyres, dark splatter spots, streaks that
 * run down with gravity, and a light dust film on top surfaces, with large
 * clean gloss in between. Without one it falls back to plain UV noise.
 * Deterministic per seed.
 */
export function makeDirtTemplate(
  size: number,
  seed: number,
  look?: DirtLook,
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const ras =
    look && look.raster && look.raster.res === size ? look.raster : null;
  const weight = look ? look.weight : 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const o = (y * size + x) * 4;
      const cell = y * size + x;
      if (!ras) {
        const n = fbm(u * 6, v * 6, seed);
        const dirt = clamp(0.62 + (n - 0.5) * 1.5, 0.28, 1);
        const spl = smoothstep(0.66, 0.76, fbm(u * 15, v * 15, seed + 31));
        out[o] = Math.round(dirt * 255);
        out[o + 1] = 0;
        out[o + 2] = Math.round(spl * 255);
        out[o + 3] = 255;
        continue;
      }
      if (!ras.covered[cell]) {
        out[o + 3] = 0;
        continue;
      }
      const px = ras.point[cell * 3] as number;
      const py = ras.point[cell * 3 + 1] as number;
      const pz = ras.point[cell * 3 + 2] as number;
      // Face normals may point either way on a shell, so only how upward they are matters.
      const nyUp = Math.abs(ras.normal[cell * 3 + 1] as number);
      const low = 1 - smoothstep(0.2, 0.95, py);
      let wheelProx = 0;
      for (const w of WHEELS) {
        const d = Math.hypot(py - w.y, pz - w.z);
        wheelProx = Math.max(
          wheelProx,
          1 - smoothstep(w.r * 0.9, w.r * 2.4, d),
        );
      }
      // Mud: big irregular patches, heavy low and around the wheels, almost none up high.
      const patch = smoothstep(
        0.44,
        0.64,
        fbm3(px * 5.5, py * 5.5, pz * 5.5, seed),
      );
      const smear = smoothstep(
        0.5,
        0.7,
        fbm3(px * 14, py * 22, pz * 14, seed + 3),
      );
      const mudBias = clamp(low * 0.8 + wheelProx * 0.9, 0, 1);
      const mud = clamp(
        (patch * (0.2 + 0.8 * mudBias) + smear * mudBias * 0.6) * 1.3,
        0,
        1,
      );
      // Splatter: sharp small dots, denser near the ground and the tyres.
      const sc = 34;
      const gx = px * sc;
      const gy = py * sc;
      const gz = pz * sc;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      const cz = Math.floor(gz);
      const roll = hash3(cx, cy, cz, seed + 5);
      const dotCentre = [
        cx + 0.25 + 0.5 * hash3(cx, cy, cz, seed + 6),
        cy + 0.25 + 0.5 * hash3(cx, cy, cz, seed + 7),
        cz + 0.25 + 0.5 * hash3(cx, cy, cz, seed + 8),
      ];
      const dd = Math.hypot(
        gx - dotCentre[0]!,
        gy - dotCentre[1]!,
        gz - dotCentre[2]!,
      );
      const dotR = 0.12 + 0.3 * hash3(cx, cy, cz, seed + 9);
      const density = 0.08 + 0.55 * mudBias + 0.12 * low;
      const dot = roll < density ? 1 - smoothstep(dotR * 0.55, dotR, dd) : 0;
      // Road grime: thin streaks that run down (long in y), more toward the bottom.
      const sx = px * 38 + pz * 38;
      const streakN =
        noise3(sx, py * 2.4, pz * 3, seed + 21) * 0.65 +
        noise3(sx * 2.3, py * 4.1, pz * 5, seed + 22) * 0.35;
      const streak =
        smoothstep(0.52, 0.74, streakN) *
        (0.3 + 0.7 * low) *
        smoothstep(0.1, 0.9, 1.1 - py);
      // Dust film: light and fine on top surfaces, thinner on vertical faces.
      const upness = smoothstep(0.15, 0.85, nyUp);
      const dust = clamp(
        (0.3 + 0.4 * upness) *
          (0.55 + 0.9 * fbm3(px * 9, py * 9, pz * 9, seed + 41)),
        0,
        0.85,
      );
      const mudA = clamp(mud + dot * 0.9, 0, 1);
      const grimeA = streak * 0.75;
      const dustA = dust;
      const cover = 1 - (1 - mudA) * (1 - grimeA) * (1 - dustA);
      const wsum = mudA + grimeA + dustA + 1e-4;
      const kind = (mudA * 1 + grimeA * 0.55) / wsum;
      out[o] = Math.round(clamp(cover * weight, 0, 1) * 255);
      out[o + 1] = 0;
      out[o + 2] = Math.round(clamp(dot * weight, 0, 1) * 255);
      out[o + 3] = Math.round(kind * 255);
    }
  }
  return out;
}

/** Box blur on R, G and B so cell edges and brush edges read soft. Alpha (the dirt kind) is left alone. */
export function blurMask(mask: Uint8Array, size: number, passes = 2): void {
  const tmp = new Uint8Array(mask.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = (y * size + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          let sum = 0;
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= size) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= size) continue;
              sum += mask[(yy * size + xx) * 4 + ch] as number;
              n++;
            }
          }
          tmp[o + ch] = Math.round(sum / n);
        }
        tmp[o + 3] = mask[o + 3] as number;
      }
    }
    mask.set(tmp);
  }
}

/**
 * Rebuild the whole visual mask from a saved bitset. Clean cells lose their
 * dirt and get a wet sheen. The clean area is softened on its own, so the fine
 * detail of the dirt template survives where nothing was washed.
 */
export function rebuildMask(
  mask: Uint8Array,
  size: number,
  bytes: Uint8Array,
  res: number,
  template: Uint8Array,
  wet: number,
): void {
  let clean = new Float32Array(size * size);
  let any = false;
  for (let y = 0; y < size; y++) {
    const cy = Math.min(res - 1, Math.floor((y / size) * res));
    for (let x = 0; x < size; x++) {
      const cx = Math.min(res - 1, Math.floor((x / size) * res));
      if (hasCell(bytes, cy * res + cx)) {
        clean[y * size + x] = 1;
        any = true;
      }
    }
  }
  if (any) {
    let tmp = new Float32Array(clean.length);
    for (let p = 0; p < 2; p++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          let sum = 0;
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= size) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= size) continue;
              sum += clean[yy * size + xx] as number;
              n++;
            }
          }
          tmp[y * size + x] = sum / n;
        }
      }
      const t = clean;
      clean = tmp;
      tmp = t;
    }
  }
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    const c = clean[i] as number;
    mask[o] = Math.round((template[o] as number) * (1 - c));
    mask[o + 1] = Math.round(255 * wet * c);
    mask[o + 2] = Math.round((template[o + 2] as number) * (1 - c));
    mask[o + 3] = template[o + 3] as number;
  }
}

/**
 * Wipe a soft elliptical footprint (UV radii) out of the mask and leave a wet
 * sheen behind. Returns true when any pixel changed.
 */
export function paintClean(
  mask: Uint8Array,
  size: number,
  u: number,
  v: number,
  ru: number,
  rv: number,
  wet = 1,
): boolean {
  const rx = Math.max(ru, 1.5 / size);
  const ry = Math.max(rv, 1.5 / size);
  const x0 = clamp(Math.floor((u - rx) * size), 0, size - 1);
  const x1 = clamp(Math.ceil((u + rx) * size), 0, size - 1);
  const y0 = clamp(Math.floor((v - ry) * size), 0, size - 1);
  const y1 = clamp(Math.ceil((v + ry) * size), 0, size - 1);
  let changed = false;
  for (let y = y0; y <= y1; y++) {
    const dv = ((y + 0.5) / size - v) / ry;
    for (let x = x0; x <= x1; x++) {
      const du = ((x + 0.5) / size - u) / rx;
      const d = Math.sqrt(du * du + dv * dv);
      if (d >= 1) continue;
      const w = 1 - smoothstep(0.5, 1, d);
      const o = (y * size + x) * 4;
      const r = mask[o] as number;
      const b = mask[o + 2] as number;
      const g = mask[o + 1] as number;
      const nr = Math.round(r * (1 - w));
      const nb = Math.round(b * (1 - w));
      const ng = Math.max(g, Math.round(255 * wet * w));
      if (nr !== r || nb !== b || ng !== g) {
        mask[o] = nr;
        mask[o + 2] = nb;
        mask[o + 1] = ng;
        changed = true;
      }
    }
  }
  return changed;
}

/** Share of the dirt channel left, 0..1 (for tests and sanity checks). */
export function dirtLeft(mask: Uint8Array, template: Uint8Array): number {
  let a = 0;
  let b = 0;
  for (let i = 0; i < mask.length; i += 4) {
    a += mask[i] as number;
    b += template[i] as number;
  }
  return b === 0 ? 0 : a / b;
}

/* ---------- batching and throttling ---------- */

export interface Batcher {
  mark(zone: string): void;
  /** Advance by dt seconds of spraying. Returns the zones to send when an interval has passed. */
  tick(dt: number): string[];
  /** Everything pending, now (release, leave, pause). */
  flush(): string[];
  pending(): number;
  reset(): void;
}

export function createBatcher(intervalSec: number): Batcher {
  const dirty = new Set<string>();
  let acc = 0;
  return {
    mark(zone) {
      dirty.add(zone);
    },
    tick(dt) {
      if (dirty.size === 0) {
        acc = 0;
        return [];
      }
      acc += dt;
      if (acc < intervalSec) return [];
      acc = 0;
      const out = [...dirty];
      dirty.clear();
      return out;
    },
    flush() {
      acc = 0;
      const out = [...dirty];
      dirty.clear();
      return out;
    },
    pending: () => dirty.size,
    reset() {
      acc = 0;
      dirty.clear();
    },
  };
}

export interface Throttle {
  /** True when at least `gap` has passed since the last accepted call. */
  ready(now: number): boolean;
  reset(): void;
}

export function createThrottle(gap: number): Throttle {
  let last = -Infinity;
  return {
    ready(now) {
      if (now - last < gap) return false;
      last = now;
      return true;
    },
    reset() {
      last = -Infinity;
    },
  };
}

/** Fixed rate gate: how many samples are due after `dt` seconds. At most one per call. */
export function createSampler(hz: number): { step(dt: number): boolean } {
  const period = 1 / Math.max(1, hz);
  let acc = 0;
  return {
    step(dt) {
      acc += dt;
      if (acc < period) return false;
      // Never bank more than one period, so a long frame cannot burst.
      acc = Math.min(acc - period, period);
      return true;
    },
  };
}
