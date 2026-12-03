import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RATCHET_BAND,
  RATCHET_CUT,
  RATCHET_MAX_TWIST,
  RATCHET_SOCKET,
  RATCHET_SOLVE,
  cutHidden,
  featherMask,
  handWidthPx,
  ratchetLength,
  ratchetPoint,
  solveRatchet,
  tileLayout,
} from './hand-math.ts';

test('one hand size: clamped, follows the smaller of height and 0.75 width', () => {
  assert.equal(handWidthPx(100), 180);
  assert.equal(handWidthPx(5000), 560);
  assert.ok(handWidthPx(1080) > handWidthPx(720));
  assert.ok(Math.abs(handWidthPx(1000) - 420) < 1e-9);
  // Portrait phone: 390 wide, 844 tall: a hand that fits the screen, not 354 px.
  assert.ok(handWidthPx(844, 390) <= 180 + 1e-9);
  assert.ok(handWidthPx(844, 390) < 0.5 * 390);
});

test('tile layout: no extra length is the plain sprite', () => {
  const w = 453;
  const t = tileLayout(w, 0);
  assert.ok(Math.abs(t.strip - t.band) < 1e-9);
  assert.ok(Math.abs(t.resume - t.band) < 1e-9);
  assert.ok(
    t.band > 0.05 * ratchetLength(w) &&
      Math.abs(
        t.band - (RATCHET_BAND.to - RATCHET_BAND.from) * ratchetLength(w),
      ) < 1e-9,
  );
});

test('tile layout: extra = strip - resume, continuous, never scaled (seam continuity)', () => {
  const w = 453;
  let prev = tileLayout(w, 0);
  for (let e = 0.25; e <= 6 * w; e += 0.25) {
    const t = tileLayout(w, e);
    // The sleeve end is moved by exactly the extra length: the pixel row where the strip stops is
    // the pixel row where the sleeve end resumes (a mirrored join).
    assert.ok(Math.abs(t.strip - t.resume - e) < 1e-6, `extra ${e}`);
    // No visible step: strip and resume move smoothly, except where an even copy is handed from the
    // strip to the sleeve end (both change by exactly one slice length, the picture is the same).
    const ds = t.strip - prev.strip;
    const dr = t.resume - prev.resume;
    const smooth = Math.abs(ds) <= 0.25 + 1e-6 && Math.abs(dr) <= 0.25 + 1e-6;
    const handoff = Math.abs(ds - t.band) < 0.3 && Math.abs(dr - t.band) < 0.3;
    assert.ok(smooth || handoff, `strip/resume jump at ${e}: ${ds}, ${dr}`);
    // The resume point stays inside the slice.
    assert.ok(t.resume >= -1e-9 && t.resume <= t.band + 1e-9);
    prev = t;
  }
});

// [name, visible right, visible bottom, full width, full height, allowed share feathered]
const VIEWS: Array<[string, number, number, number, number, number]> = [
  ['1920x1080 bottom panel', 1920, 878, 1920, 1080, 0.1],
  ['1366x768 bottom panel', 1366, 540, 1366, 768, 0.1],
  ['844x390 side panel', 520, 390, 844, 390, 0.1],
  ['390x844 portrait', 390, 520, 390, 844, 0.3],
];

for (const [name, right, bottom, fullW, fullH, allowed] of VIEWS) {
  test(`ratchet pose: socket on target, hand never scaled, extra capped, cut hidden or feathered (${name})`, () => {
    const view = { left: 0, top: 48, right, bottom };
    const width = handWidthPx(fullH, fullW);
    let feathered = 0;
    for (let i = 0; i <= 12; i++)
      for (let j = 0; j <= 12; j++) {
        const target = {
          x: view.left + 10 + ((view.right - 20) * i) / 12,
          y: view.top + 10 + ((view.bottom - view.top - 20) * j) / 12,
        };
        const pose = solveRatchet(target, view, width);
        const s = ratchetPoint(width, pose, RATCHET_SOCKET);
        assert.ok(Math.abs(s.x - target.x) < 1e-6);
        assert.ok(Math.abs(s.y - target.y) < 1e-6);
        assert.equal(pose.scale, 1);
        assert.ok((pose.extra ?? 0) >= 0);
        assert.ok(
          (pose.extra ?? 0) <= RATCHET_SOLVE.maxExtra * width + 1e-6,
          `extra ${pose.extra}`,
        );
        if (pose.feather) {
          feathered++;
          continue;
        }
        for (const tw of [-RATCHET_MAX_TWIST, 0, RATCHET_MAX_TWIST])
          assert.ok(
            cutHidden(width, { ...pose, rot: pose.rot + tw }, view),
            `${name} target ${target.x},${target.y} twist ${tw}: cut visible and not feathered`,
          );
      }
    // Feathering is only for the extreme top band of a small view, not a regular look.
    assert.ok(
      feathered <= 169 * allowed,
      `${name}: ${feathered} of 169 targets feathered (limit ${Math.floor(169 * allowed)})`,
    );
  });

  test(`ratchet pose: no pops, the arm turns and lengthens smoothly along the view (${name})`, () => {
    const view = { left: 0, top: 48, right, bottom };
    const width = handWidthPx(fullH, fullW);
    let worst = 0;
    let worstExtra = 0;
    for (let y = view.top + 10; y < view.bottom; y += 20) {
      let prev = solveRatchet({ x: 10, y }, view, width);
      for (let x = 11; x < view.right - 5; x++) {
        const p = solveRatchet({ x, y }, view, width);
        worst = Math.max(worst, Math.abs(p.rot - prev.rot));
        worstExtra = Math.max(
          worstExtra,
          Math.abs((p.extra ?? 0) - (prev.extra ?? 0)),
        );
        prev = p;
      }
    }
    assert.ok(worst < 1, `worst arm turn per pixel ${worst} deg`);
    assert.ok(
      worstExtra < 2,
      `worst extra length step per pixel ${worstExtra}`,
    );
  });
}

test('the cut edge lies on the sprite bottom and right edges, past the slice', () => {
  for (const p of RATCHET_CUT) assert.ok(p.x === 1 || p.y === 1);
  const w = 1000;
  const moved = ratchetPoint(
    w,
    { x: 0, y: 0, rot: 0, scale: 1, extra: 100 },
    RATCHET_CUT[0]!,
  );
  const still = ratchetPoint(
    w,
    { x: 0, y: 0, rot: 0, scale: 1, extra: 0 },
    RATCHET_CUT[0]!,
  );
  assert.ok(Math.hypot(moved.x - still.x, moved.y - still.y) > 99);
});

test('feather mask is a gradient along the arm axis and is a no-op at k = 0', () => {
  assert.match(
    featherMask(400),
    /^linear-gradient\(-?[\d.]+deg, #000 -?[\d.]+%, transparent -?[\d.]+%\)$/,
  );
  const m = featherMask(400, 0);
  const [, a, b] = /#000 (-?[\d.]+)%, transparent (-?[\d.]+)%/.exec(m)!;
  assert.equal(a, b);
});
