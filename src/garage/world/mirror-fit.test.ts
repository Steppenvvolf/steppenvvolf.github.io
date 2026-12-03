import test from 'node:test';
import assert from 'node:assert/strict';
import { fitMirrorDiscs } from './mirror-fit.ts';

/** A fan disc of `n` segments around (cx, cy, cz), facing +Z, vertex ids from `base`. */
function disc(cx: number, cy: number, cz: number, r: number, base: number, n = 16) {
  const pos: number[] = [cx, cy, cz];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pos.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz);
  }
  for (let i = 0; i < n; i++)
    idx.push(base, base + 1 + i, base + 1 + ((i + 1) % n));
  return { pos, idx };
}

test('two separate patches become two discs with centre, normal and radius', () => {
  const l = disc(-0.4, 1.2, 0.3, 0.04, 0);
  const r = disc(0.4, 1.25, 0.3, 0.05, l.pos.length / 3);
  const pos = [...l.pos, ...r.pos];
  const idx = [...l.idx, ...r.idx];
  const found = fitMirrorDiscs(pos, idx);
  assert.equal(found.length, 2);
  const [big, small] = found; // biggest first
  assert.ok(Math.abs(big.radius - 0.05) < 1e-9);
  assert.ok(Math.abs(small.radius - 0.04) < 1e-9);
  assert.ok(Math.abs(big.centre[0] - 0.4) < 1e-9);
  assert.ok(Math.abs(small.centre[1] - 1.2) < 1e-9);
  assert.ok(Math.abs(big.normal[2] - 1) < 1e-9);
});

test('only the given index range is used and an empty range gives nothing', () => {
  const d = disc(0, 0, 0, 0.1, 0);
  const rest = [0, 1, 2]; // a stray triangle before the glass range
  const idx = [...rest, ...d.idx];
  assert.equal(fitMirrorDiscs(d.pos, idx, 3, d.idx.length).length, 1);
  assert.equal(fitMirrorDiscs(d.pos, idx, 0, 0).length, 0);
});

test('tilted glass: normal follows the plane and radius is measured in it', () => {
  const s = Math.SQRT1_2;
  // A square in the plane facing (0, s, s), side 2 * 0.05.
  const u = [1, 0, 0];
  const v = [0, s, -s];
  const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [
    0.05 * (a * u[0] + b * v[0]),
    0.05 * (a * u[1] + b * v[1]),
    0.05 * (a * u[2] + b * v[2]),
  ]);
  const pos = pts.flat();
  const found = fitMirrorDiscs(pos, [0, 1, 2, 0, 2, 3]);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].radius - 0.05 * Math.SQRT2) < 1e-9);
  assert.ok(Math.abs(Math.abs(found[0].normal[1]) - s) < 1e-9);
});
