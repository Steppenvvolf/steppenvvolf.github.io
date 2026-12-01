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
    if (typeof t.protected === 'string') return { kind: 'protected', tag: t.protected };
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
  const triCount = index ? Math.floor(index.length / 3) : Math.floor(uv.length / 6);
  const vi = (t: number, k: number) => (index ? (index[t * 3 + k] as number) : t * 3 + k);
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
            triOverlapsSquare(ua, va, ub, vb, uc, vc, x / res, y / res, (x + 1) / res, (y + 1) / res)
          ) {
            touched[cell] = 1;
            for (let k = 0; k < 3; k++) {
              point[cell * 3 + k] =
                ((pos[a * 3 + k] as number) + (pos[b * 3 + k] as number) + (pos[c * 3 + k] as number)) / 3;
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

/* ---------- visual dirt mask (RGBA, 8 bit) ---------- */
/* R = dirt amount, G = wet sheen, B = dark splatter. Row 0 is v = 0. */

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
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

/** The untouched dirt of a zone: mud patches with darker splatter. Deterministic per seed. */
export function makeDirtTemplate(size: number, seed: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = fbm(u * 6, v * 6, seed);
      const dirt = clamp(0.62 + (n - 0.5) * 1.5, 0.28, 1);
      const spl = smoothstep(0.66, 0.76, fbm(u * 15, v * 15, seed + 31));
      const o = (y * size + x) * 4;
      out[o] = Math.round(dirt * 255);
      out[o + 1] = 0;
      out[o + 2] = Math.round(spl * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Box blur on R, G and B so cell edges and brush edges read soft. */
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
        tmp[o + 3] = 255;
      }
    }
    mask.set(tmp);
  }
}

/** Rebuild the whole visual mask from a saved bitset. Clean cells lose their dirt and get a wet sheen. */
export function rebuildMask(
  mask: Uint8Array,
  size: number,
  bytes: Uint8Array,
  res: number,
  template: Uint8Array,
  wet: number,
): void {
  for (let y = 0; y < size; y++) {
    const cy = Math.min(res - 1, Math.floor((y / size) * res));
    for (let x = 0; x < size; x++) {
      const cx = Math.min(res - 1, Math.floor((x / size) * res));
      const o = (y * size + x) * 4;
      if (hasCell(bytes, cy * res + cx)) {
        mask[o] = 0;
        mask[o + 1] = Math.round(255 * wet);
        mask[o + 2] = 0;
      } else {
        mask[o] = template[o] as number;
        mask[o + 1] = 0;
        mask[o + 2] = template[o + 2] as number;
      }
      mask[o + 3] = 255;
    }
  }
  blurMask(mask, size, 2);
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
