import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blurMask,
  brushCells,
  brushRadiusUv,
  classifySurface,
  coverage,
  createBatcher,
  createDepthMap,
  createSampler,
  createThrottle,
  dirtLeft,
  foldUnreachable,
  hasCell,
  makeDirtTemplate,
  paintClean,
  pointVisibility,
  rasterDepth,
  reachWithOcclusion,
  VIS_HIDDEN,
  VIS_OUT,
  VIS_VISIBLE,
  rasterizeCells,
  reachableCells,
  reachProgress,
  washNeed,
  WASH_BRUSH_M,
  WASH_EASE,
  rebuildMask,
  setCells,
  uncoveredCells,
  orMask,
  uvToCell,
  worldPerUv,
} from './wash-math.ts';
import { decodeBits, emptyBytes, popcount } from '../state/bitset.ts';
import { apply, cfg, serviceDone } from '../state/testkit.ts';
import { encodeBase64 } from '../state/bitset.ts';
import { washCoverage, zoneClean } from '../state/selectors.ts';

const RES = 32;

test('uvToCell maps corners, centre and clamps out of range', () => {
  assert.deepEqual(uvToCell(RES, 0, 0), { x: 0, y: 0, index: 0 });
  assert.deepEqual(uvToCell(RES, 1, 1), { x: 31, y: 31, index: 1023 });
  assert.equal(uvToCell(RES, 0.5, 0.5).index, 16 * 32 + 16);
  assert.equal(uvToCell(RES, -3, 9).index, 31 * 32);
  assert.equal(uvToCell(RES, 0.999, 0).x, 31);
});

test('brushCells is never empty and stays inside the grid', () => {
  assert.equal(brushCells(RES, 0.5, 0.5, 0, 0).length >= 1, true);
  const edge = brushCells(RES, 0, 0, 0.2, 0.2);
  for (const c of edge) assert.ok(c >= 0 && c < 1024);
  const far = brushCells(RES, 1, 1, 0.2, 0.2);
  for (const c of far) assert.ok(c >= 0 && c < 1024);
});

test('brushCells grows with the radius and is elliptical', () => {
  const small = brushCells(RES, 0.5, 0.5, 0.05, 0.05).length;
  const big = brushCells(RES, 0.5, 0.5, 0.2, 0.2).length;
  assert.ok(big > small * 4);
  const wide = brushCells(RES, 0.5, 0.5, 0.2, 0.05);
  const xs = new Set(wide.map((c) => c % 32));
  const ys = new Set(wide.map((c) => Math.floor(c / 32)));
  assert.ok(xs.size > ys.size * 2);
});

test('setCells counts each cell once and coverage follows', () => {
  const bytes = emptyBytes(RES);
  const cells = brushCells(RES, 0.5, 0.5, 0.1, 0.1);
  const first = setCells(bytes, cells);
  assert.equal(first, cells.length);
  assert.equal(setCells(bytes, cells), 0);
  assert.equal(popcount(bytes), cells.length);
  assert.ok(Math.abs(coverage(bytes, RES) - cells.length / 1024) < 1e-9);
  assert.ok(hasCell(bytes, cells[0] as number));
});

test('worldPerUv recovers the metric of a stretched triangle', () => {
  // 2 m by 0.5 m quad mapped to the unit square.
  const s = worldPerUv(
    [0, 0, 0],
    [2, 0, 0],
    [0, 0.5, 0],
    [0, 0],
    [1, 0],
    [0, 1],
  );
  assert.ok(s);
  assert.ok(Math.abs(s.du - 2) < 1e-9);
  assert.ok(Math.abs(s.dv - 0.5) < 1e-9);
  assert.equal(
    worldPerUv([0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 0], [1, 0], [2, 0]),
    null,
  );
});

test('brushRadiusUv keeps a round world footprint and clamps', () => {
  const { ru, rv } = brushRadiusUv(0.1, { du: 2, dv: 0.5 }, RES);
  assert.ok(Math.abs(ru - 0.05) < 1e-9);
  assert.ok(Math.abs(rv - 0.2) < 1e-9);
  const huge = brushRadiusUv(5, { du: 0.01, dv: 0.01 }, RES);
  assert.equal(huge.ru, 0.3);
  const tiny = brushRadiusUv(0.0001, { du: 10, dv: 10 }, RES);
  assert.ok(tiny.ru >= 1.2 / RES - 1e-9);
  assert.ok(brushRadiusUv(0.1, null, RES).ru > 0);
});

test('classifySurface: nearest tag wins, protected blocks cleaning', () => {
  const zones = cfg.wash.zones;
  assert.deepEqual(classifySurface([{ washZone: 'tank' }, {}], zones), {
    kind: 'zone',
    zone: 'tank',
  });
  assert.deepEqual(classifySurface([{}, { protected: 'brakes' }], zones), {
    kind: 'protected',
    tag: 'brakes',
  });
  assert.deepEqual(
    classifySurface([{ protected: 'electrical' }, { washZone: 'tank' }], zones),
    { kind: 'protected', tag: 'electrical' },
  );
  assert.deepEqual(classifySurface([{}, {}], zones), { kind: 'none' });
  assert.deepEqual(classifySurface([{ washZone: 'engine_bay' }], zones), {
    kind: 'none',
  });
});

test('rasterizeCells covers a full quad and reports the surface point', () => {
  // Quad in the XZ plane, 1 m square, normal +Y.
  const pos = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1];
  const uv = [0, 0, 1, 0, 1, 1, 0, 1];
  const index = [0, 2, 1, 0, 3, 2];
  const r = rasterizeCells(RES, uv, pos, index);
  let n = 0;
  for (const c of r.covered) n += c;
  assert.ok(n >= 1020);
  const c = 16 * 32 + 8;
  assert.ok(Math.abs((r.point[c * 3] as number) - 8.5 / 32) < 1e-3);
  assert.ok(Math.abs((r.point[c * 3 + 2] as number) - 16.5 / 32) < 1e-3);
  assert.ok(Math.abs(Math.abs(r.normal[c * 3 + 1] as number) - 1) < 1e-6);
});

test('reachableCells needs a view that faces the surface', () => {
  const pos = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1];
  const uv = [0, 0, 1, 0, 1, 1, 0, 1];
  const r = rasterizeCells(RES, uv, pos, [0, 2, 1, 0, 3, 2]);
  const above = reachableCells(r, [[0.5, 2, 0.5]]);
  let n = 0;
  for (const c of above) n += c;
  assert.ok(n >= 1020);
  // Looking exactly along the plane sees nothing.
  const grazing = reachableCells(r, [[5, 0, 0.5]]);
  let g = 0;
  for (const c of grazing) g += c;
  assert.equal(g, 0);
});

test('foldUnreachable waits for 90 percent of what can be reached', () => {
  const reach = new Uint8Array(1024);
  for (let i = 0; i < 600; i++) reach[i] = 1;
  const local = emptyBytes(RES);
  setCells(
    local,
    Array.from({ length: 500 }, (_, i) => i),
  );
  // 500 of 600 = 83 percent: not yet.
  assert.equal(foldUnreachable(local, reach, RES, 0.9), local);
  setCells(
    local,
    Array.from({ length: 50 }, (_, i) => 500 + i),
  );
  const folded = foldUnreachable(local, reach, RES, 0.9);
  assert.notEqual(folded, local);
  // 550 reachable plus 424 hidden is more than the 85 percent threshold.
  assert.ok(coverage(folded, RES) >= cfg.wash.threshold);
  // Input untouched.
  assert.equal(popcount(local), 550);
});

test('visual mask: template, rebuild from bits, paint, blur', () => {
  const size = 64;
  const tpl = makeDirtTemplate(size, 3);
  assert.deepEqual(makeDirtTemplate(size, 3), tpl);
  assert.notDeepEqual(makeDirtTemplate(size, 4), tpl);
  const mask = new Uint8Array(tpl.length);
  rebuildMask(mask, size, emptyBytes(RES), RES, tpl, 1);
  assert.ok(dirtLeft(mask, tpl) > 0.9);
  const bytes = emptyBytes(RES);
  setCells(bytes, brushCells(RES, 0.5, 0.5, 0.5, 0.5));
  rebuildMask(mask, size, bytes, RES, tpl, 1);
  assert.ok(dirtLeft(mask, tpl) < 0.6);
  // Wet sheen sits where the dirt was.
  const mid = (32 * size + 32) * 4;
  assert.equal(mask[mid], 0);
  assert.ok((mask[mid + 1] as number) > 200);

  rebuildMask(mask, size, emptyBytes(RES), RES, tpl, 1);
  const before = dirtLeft(mask, tpl);
  assert.equal(paintClean(mask, size, 0.5, 0.5, 0.2, 0.2), true);
  assert.ok(dirtLeft(mask, tpl) < before - 0.02);
  assert.equal(mask[mid], 0);
  // Painting again only ever removes more dirt and never brings any back.
  const after = dirtLeft(mask, tpl);
  paintClean(mask, size, 0.5, 0.5, 0.2, 0.2);
  assert.ok(dirtLeft(mask, tpl) <= after);
  assert.equal(mask[mid], 0);
  const b = mask.slice();
  blurMask(mask, size, 1);
  assert.equal(mask.length, b.length);
});

test('batcher sends on an interval and on flush, never empty', () => {
  const b = createBatcher(0.25);
  assert.deepEqual(b.tick(1), []);
  b.mark('tank');
  b.mark('tank');
  b.mark('left_body');
  assert.equal(b.pending(), 2);
  assert.deepEqual(b.tick(0.1), []);
  assert.deepEqual(b.tick(0.1), []);
  assert.deepEqual(b.tick(0.1).sort(), ['left_body', 'tank']);
  assert.equal(b.pending(), 0);
  assert.deepEqual(b.tick(1), []);
  b.mark('tank');
  assert.deepEqual(b.flush(), ['tank']);
  assert.deepEqual(b.flush(), []);
  b.mark('tank');
  b.reset();
  assert.deepEqual(b.flush(), []);
});

test('throttle and sampler', () => {
  const t = createThrottle(2);
  assert.equal(t.ready(0), true);
  assert.equal(t.ready(1.9), false);
  assert.equal(t.ready(2), true);
  t.reset();
  assert.equal(t.ready(2.1), true);

  const s = createSampler(24);
  let n = 0;
  for (let i = 0; i < 120; i++) if (s.step(1 / 120)) n++;
  assert.ok(n >= 23 && n <= 25, `24 Hz over one second, got ${n}`);
  // A long frame yields one sample, not a burst.
  const s2 = createSampler(24);
  assert.equal(s2.step(1), true);
  assert.equal(s2.step(0.001), true);
  assert.equal(s2.step(0.001), false);
});

test('state integration: batches count cells once, normalize at the threshold, hold after clean', () => {
  let s = serviceDone();
  const zone = 'tank';
  const bytes = emptyBytes(RES);
  setCells(bytes, brushCells(RES, 0.5, 0.5, 0.3, 0.3));
  const send = () => encodeBase64(bytes);
  s = apply(s, { type: 'WASH_SAMPLE', zone, bits: send() });
  const once = washCoverage(s, cfg, zone);
  assert.ok(once > 0 && once < 1);
  // Same patch again: nothing new, same state.
  s = apply(s, { type: 'WASH_SAMPLE', zone, bits: send() });
  assert.equal(washCoverage(s, cfg, zone), once);
  // Grow past 85 percent: the zone becomes exactly clean.
  setCells(bytes, brushCells(RES, 0.5, 0.5, 0.75, 0.75));
  s = apply(s, { type: 'WASH_SAMPLE', zone, bits: send() });
  assert.equal(zoneClean(s, cfg, zone), true);
  assert.equal(
    popcount(decodeBits(s.wash[zone] as string, RES) as Uint8Array),
    1024,
  );
  // Spraying a clean zone again is harmless.
  s = apply(s, { type: 'WASH_SAMPLE', zone, bits: send() });
  assert.equal(zoneClean(s, cfg, zone), true);
});

test('sparse UV islands: uncovered cells start clean, the zone is still finishable', () => {
  // Two small islands in a 32 grid: left-bottom and right-top quarter squares.
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const quad = (u0: number, v0: number, u1: number, v1: number) => {
    const o = pos.length / 3;
    pos.push(u0, 0, v0, u1, 0, v0, u1, 0, v1, u0, 0, v1);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
  };
  quad(0.02, 0.02, 0.3, 0.3);
  quad(0.7, 0.7, 0.98, 0.98);
  const r = rasterizeCells(RES, uv, pos, idx);
  const un = uncoveredCells(r);
  const unCount = un.reduce((a, b) => a + b, 0);
  const coveredCount = 1024 - unCount;
  assert.ok(
    coveredCount > 100 && coveredCount < 250,
    `covered ${coveredCount}`,
  );
  // Without help the islands alone cannot reach the state threshold.
  const grid = emptyBytes(RES);
  for (let c = 0; c < 1024; c++) if (!un[c]) setCells(grid, [c]);
  assert.ok(coverage(grid, RES) < cfg.wash.threshold);
  // Sent together with the uncovered cells, the first batch normalizes the zone.
  const sent = orMask(grid, un);
  assert.equal(popcount(sent), 1024);
  let s = serviceDone();
  s = apply(s, { type: 'WASH_SAMPLE', zone: 'tank', bits: encodeBase64(sent) });
  assert.equal(zoneClean(s, cfg, 'tank'), true);
  // Half of one island is not enough to hide behind the free cells.
  const partial = emptyBytes(RES);
  setCells(
    partial,
    Array.from({ length: 30 }, (_, i) => i),
  );
  const mixed = orMask(partial, un);
  assert.ok(coverage(mixed, RES) < 1);
});

test('conservative coverage counts a cell any triangle overlaps', () => {
  // Thin sliver through cell row 5, centres miss it.
  const y = 5.5 / RES;
  const pos = [0, 0, 0, 1, 0, 0, 1, 0, 0.001];
  const uv = [0.1, y - 0.0005, 0.9, y - 0.0005, 0.9, y + 0.0005];
  const r = rasterizeCells(RES, uv, pos, [0, 1, 2]);
  const n = r.covered.reduce((a, b) => a + b, 0);
  assert.ok(n > 10, `sliver touched ${n} cells`);
});

/* A camera at (0, 0, d) looking down -z with a 90 degree view: vp maps x/z, y/z. */
const lookDownZ = (d: number): number[] => {
  // column major: clip.x = x, clip.y = y, clip.w = d - z (distance in front of the camera)
  const m = new Array(16).fill(0);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[11] = -1; // w = -z + d
  m[15] = d;
  return m;
};

test('depth map: a wall hides what is behind it, what is beside it stays visible', () => {
  const vp = lookDownZ(5);
  const map = createDepthMap(64, 64);
  // A wall at z = 1 spanning x, y in [-1, 1].
  const wall = [-1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1];
  rasterDepth(map, vp, wall, [0, 1, 2, 0, 2, 3]);
  assert.equal(
    pointVisibility(map, vp, 0, 0, 1),
    VIS_VISIBLE,
    'the wall itself',
  );
  assert.equal(
    pointVisibility(map, vp, 0, 0, -1),
    VIS_HIDDEN,
    'behind the wall',
  );
  assert.equal(
    pointVisibility(map, vp, 3, 0, -1),
    VIS_VISIBLE,
    'beside the wall, nothing in front',
  );
  assert.equal(pointVisibility(map, vp, 0, 0, 9), VIS_OUT, 'behind the camera');
  assert.equal(
    pointVisibility(map, vp, 0, 0, 1, [-1, 1, -1, -0.5]),
    VIS_OUT,
    'outside the aimable area',
  );
});

test('reachWithOcclusion: a hidden half is not reachable, the visible half is', () => {
  // Floor quad at z = -1 (x, y in 0..1), facing the camera, UV = xy.
  const pos = [0, 0, -1, 1, 0, -1, 1, 1, -1, 0, 1, -1];
  const uv = [0, 0, 1, 0, 1, 1, 0, 1];
  const idx = [0, 1, 2, 0, 2, 3];
  const r = rasterizeCells(RES, uv, pos, idx);
  const vp = lookDownZ(5);
  const map = createDepthMap(96, 96);
  // A blocker in front of the lower half (y from -0.1 to 0.5) at z = 0.
  rasterDepth(
    map,
    vp,
    [-0.2, -0.1, 0, 1.2, -0.1, 0, 1.2, 0.5, 0, -0.2, 0.5, 0],
    idx,
  );
  const { reach, bySide } = reachWithOcclusion(r, [
    { vp, map, eye: [0.5, 0.5, 5] },
  ]);
  let n = 0;
  for (const c of reach) n += c;
  assert.ok(n > 380 && n < 560, `about half reachable, got ${n}`);
  assert.equal(bySide[0], n);
  // Row 2 (y about 0.08) is hidden, row 28 (y about 0.9) is visible.
  assert.equal(reach[2 * RES + 16], 0);
  assert.equal(reach[28 * RES + 16], 1);
});

test('dirt template with a world raster: patchy, mud low, dust on top, deterministic, clean gaps', () => {
  const size = 32;
  // A vertical panel in the XY plane, x 0..0.4 and y 0.05..1.0 (v up), plus a horizontal top (y = 1).
  const total = size * size;
  const point = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const covered = new Uint8Array(total).fill(1);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const c = y * size + x;
      point[c * 3] = (x / size) * 0.4;
      point[c * 3 + 1] = 0.05 + (y / size) * 0.95;
      point[c * 3 + 2] = 0;
      normal[c * 3 + 2] = 1;
    }
  covered[5] = 0;
  const look = { weight: 1, raster: { res: size, point, normal, covered } };
  const a = makeDirtTemplate(size, 9, look);
  assert.deepEqual(makeDirtTemplate(size, 9, look), a);
  assert.notDeepEqual(makeDirtTemplate(size, 10, look), a);
  assert.equal(a[5 * 4], 0, 'an uncovered pixel carries no dirt');
  let low = 0;
  let high = 0;
  let clearLow = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = a[(y * size + x) * 4] as number;
      if (y < 8) low += v;
      if (y >= 24) high += v;
      if (y < 16 && v < 120) clearLow++;
    }
  assert.ok(low > high * 1.15, `heavier low (${low}) than high (${high})`);
  assert.ok(
    clearLow > 40,
    'patchy: light film only, with the gloss showing, between the mud',
  );
  const light = makeDirtTemplate(size, 9, { weight: 0.5, raster: look.raster });
  let sum = 0;
  let sumLight = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += a[i] as number;
    sumLight += light[i] as number;
  }
  assert.ok(sumLight < sum * 0.7, 'a lighter zone weight shows more metal');
});

/* ---------- W05: spraying itself completes the wash ---------- */

test('washNeed: the measured front fender needs 81 percent without ease, about 59 with it', () => {
  // 1024 cells, 228 free, 796 covered, 792 reachable (measured on bike.glb, 4 wash cameras).
  assert.equal(Math.round(washNeed(1024, 228, 796, 792, 0.85) * 100), 81);
  assert.equal(Math.round(washNeed(1024, 228, 796, 792, 0.85, WASH_EASE) * 100), 59);
});

test('washNeed: hidden cells count clean, the share stays within 5 and 100 percent', () => {
  const a = washNeed(1024, 100, 900, 900, 0.85, WASH_EASE);
  const b = washNeed(1024, 100, 900, 600, 0.85, WASH_EASE); // 300 hidden
  assert.ok(b < a);
  assert.equal(washNeed(1024, 0, 1024, 1024, 5), 1);
  assert.equal(washNeed(1024, 900, 1024, 124, 0.5), 0.05);
  // Nothing reachable never divides by zero.
  assert.ok(Number.isFinite(washNeed(1024, 1024, 0, 0, 0.85, WASH_EASE)));
});

test('washNeed with ease: sprayed share plus free and hidden cells equals threshold * ease', () => {
  const total = 1024;
  for (const [base, covered, reach] of [[228, 796, 792], [78, 946, 932], [343, 681, 676]] as const) {
    const need = washNeed(total, base, covered, reach, 0.85, WASH_EASE);
    const cells = Math.ceil(need * reach - 1e-9) + base + (covered - reach);
    assert.ok(cells >= Math.ceil(0.85 * WASH_EASE * total - 1e-9) - 1);
    assert.ok(cells < 0.85 * total, 'finishing by spray is below the state threshold');
  }
});

test('reachProgress counts only reachable, non free cells', () => {
  const grid = emptyBytes(RES);
  const reach = new Uint8Array(1024);
  const base = new Uint8Array(1024);
  for (let c = 0; c < 100; c++) reach[c] = 1;
  for (let c = 0; c < 10; c++) base[c] = 1;
  setCells(grid, [0, 5, 20, 30, 500]);
  assert.deepEqual(reachProgress(grid, reach, base, 1024), { clean: 2, reachable: 90 });
});

test('the W05 brush is larger than W02 and covers clearly more cells', () => {
  assert.ok(WASH_BRUSH_M > 0.085 && WASH_BRUSH_M <= 0.13);
  const scale = { du: 0.8, dv: 0.8 }; // 0.8 m per UV unit
  const small = brushRadiusUv(0.085, scale, RES);
  const big = brushRadiusUv(WASH_BRUSH_M, scale, RES);
  const n0 = brushCells(RES, 0.5, 0.5, small.ru, small.rv).length;
  const n1 = brushCells(RES, 0.5, 0.5, big.ru, big.rv).length;
  assert.ok(n1 >= n0 * 1.4, `${n1} vs ${n0}`);
});
