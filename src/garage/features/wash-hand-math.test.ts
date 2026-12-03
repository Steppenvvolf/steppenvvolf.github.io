import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECT,
  CUT,
  CUT_MARGIN,
  LANCE_BASE,
  ORIGIN,
  TIP,
  aimError,
  aimPose,
  cutHidden,
  handPoint,
} from './wash-hand-math.ts';
import type { AimTuning, Box } from './wash-hand-math.ts';
import { handWidthPx } from './task-kit/hand-math.ts';

const box = { left: 700, top: 400, width: 300, height: 267.3 };
const near = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);

test('identity pose leaves the tip at its layout position', () => {
  const p = handPoint(box, TIP, { x: 0, y: 0, rot: 0, scale: 1 });
  near(p.x, box.left + box.width * TIP.x);
  near(p.y, box.top + box.height * TIP.y);
});

test('the origin never moves under rotation or scale', () => {
  const p = handPoint(box, ORIGIN, { x: 0, y: 0, rot: 37, scale: 1.3 });
  near(p.x, box.left + box.width * ORIGIN.x);
  near(p.y, box.top + box.height * ORIGIN.y);
});

test('90 degrees clockwise swings the tip around the origin', () => {
  const o = {
    x: box.left + box.width * ORIGIN.x,
    y: box.top + box.height * ORIGIN.y,
  };
  const q = {
    x: box.left + box.width * TIP.x,
    y: box.top + box.height * TIP.y,
  };
  const p = handPoint(box, TIP, { x: 5, y: -7, rot: 90, scale: 1 });
  // (dx, dy) -> (-dy, dx) for +90deg in screen space
  near(p.x, o.x + 5 - (q.y - o.y));
  near(p.y, o.y - 7 + (q.x - o.x));
});

test('scale and translation compose around the origin', () => {
  const o = {
    x: box.left + box.width * ORIGIN.x,
    y: box.top + box.height * ORIGIN.y,
  };
  const q = {
    x: box.left + box.width * TIP.x,
    y: box.top + box.height * TIP.y,
  };
  const p = handPoint(box, TIP, { x: 10, y: 4, rot: 0, scale: 2 });
  near(p.x, o.x + 10 + (q.x - o.x) * 2);
  near(p.y, o.y + 4 + (q.y - o.y) * 2);
});

test('the new art lance angle is about 18 degrees above the horizontal (tip to lance base shares; the rod fit says 20)', () => {
  const dx = (TIP.x - LANCE_BASE.x) * 1000;
  const dy = (TIP.y - LANCE_BASE.y) * 1000 * ASPECT;
  const deg = (Math.atan2(-dy, -dx) * 180) / Math.PI;
  assert.ok(Math.abs(deg - 19) < 2, `${deg}`);
});

const tune: AimTuning = {
  minRot: -45,
  maxRot: 100,
  minReach: 0.25,
  maxReach: 1.2,
};

/** Layout box with the sleeve exit on the bottom-right corner of a view, as wash-ui lays it out. */
function layout(vw: number, vh: number, pr = 0, pb = 0) {
  const w = handWidthPx(vh, vw);
  const h = w * ASPECT;
  const b: Box = {
    left: vw - pr - ORIGIN.x * w,
    top: vh - pb - ORIGIN.y * h,
    width: w,
    height: h,
  };
  const view = { left: 8, top: 56, right: vw - pr - 8, bottom: vh - pb - 8 };
  return { b, view };
}

const SIZES: Array<[string, number, number, number, number]> = [
  ['1920x1080 bottom panel', 1920, 1080, 0, 310],
  ['2560x1080 bottom panel', 2560, 1080, 0, 310],
  ['844x390 side panel', 844, 390, 300, 0],
  ['390x844 portrait', 390, 844, 0, 330],
];

for (const [name, vw, vh, pr, pb] of SIZES) {
  test(`aimPose: lance within 5 degrees over the whole visible rect, cut hidden (${name})`, () => {
    const { b, view } = layout(vw, vh, pr, pb);
    let worst = 0;
    const n = 14;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++) {
        const ring = {
          x: view.left + ((view.right - view.left) * i) / n,
          y: view.top + ((view.bottom - view.top) * j) / n,
        };
        const pose = aimPose(b, view, ring, tune);
        const e = aimError(b, pose, ring);
        worst = Math.max(worst, e);
        assert.ok(e < 5, `${name} ring ${ring.x},${ring.y}: ${e} deg`);
        assert.ok(pose.rot >= tune.minRot && pose.rot <= tune.maxRot);
        assert.ok(
          cutHidden(b, pose, view, CUT_MARGIN - 1e-6),
          `${name} ring ${ring.x},${ring.y}: cut visible`,
        );
        // The jet leaves the tip toward the ring: the tip is never past the ring along the lance.
        const tip = handPoint(b, TIP, pose);
        const base = handPoint(b, LANCE_BASE, pose);
        const along =
          (ring.x - tip.x) * (tip.x - base.x) +
          (ring.y - tip.y) * (tip.y - base.y);
        assert.ok(
          along > 0,
          `${name} ring ${ring.x},${ring.y}: jet bends back`,
        );
      }
    assert.ok(worst < 5);
  });
}

test('rest cut check: the whole cut edge lies outside the view at the rest pose', () => {
  const { b, view } = layout(1920, 1080, 0, 310);
  assert.equal(CUT.length > 3, true);
  assert.ok(cutHidden(b, { x: 0, y: 0, rot: 0, scale: 1 }, view, 0));
});

test('aimError is zero when the lance points at the ring', () => {
  const pose = { x: 0, y: 0, rot: 0, scale: 1 };
  const tip = handPoint(box, TIP, pose);
  const base = handPoint(box, LANCE_BASE, pose);
  const ring = {
    x: tip.x + (tip.x - base.x) * 9,
    y: tip.y + (tip.y - base.y) * 9,
  };
  assert.ok(aimError(box, pose, ring) < 1e-6);
});
