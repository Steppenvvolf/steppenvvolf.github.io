import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOTION,
  MOTION_DT,
  TURN_FEEL,
  autoTurnSeconds,
  damp,
  dampFactor,
  follow,
  followTurn,
  flightSeconds,
  leadClamp,
  pointerTotal,
  revolutions,
  turnSpeedCap,
  turnVisualRad,
} from './motion.ts';

const RATES = [30, 60, 144] as const;
const DRAIN = 1.5 * Math.PI; // 270 degrees, the oil drain fastener
const PLUG = 3 * Math.PI; // 540 degrees, a spark plug
const DEG = 180 / Math.PI;

/** Run the part toward a hand that tries to finish at once (the fastest possible input). */
function race(
  fps: number,
  totalRad: number,
  seconds: number,
): { t: number[]; v: number[]; done: number } {
  const dt = 1 / fps;
  let shown = 0;
  let done = -1;
  const t: number[] = [];
  const v: number[] = [];
  for (let i = 1; i * dt <= seconds + 1e-9; i++) {
    const hand = leadClamp(1, shown, totalRad);
    shown = followTurn(shown, hand, dt, totalRad);
    t.push(i * dt);
    v.push(shown);
    if (done < 0 && shown >= 1) done = i * dt;
  }
  return { t, v, done };
}

const at = (r: { t: number[]; v: number[] }, sec: number): number => {
  let best = 0;
  for (let i = 0; i < r.t.length; i++)
    if (Math.abs((r.t[i] as number) - sec) < Math.abs((r.t[best] as number) - sec)) best = i;
  return r.v[best] as number;
};

test('damp is the same after one second at 30, 60 and 144 fps', () => {
  const out = RATES.map((fps) => {
    let x = 0;
    for (let i = 0; i < fps; i++) x = damp(x, 1, 6, 1 / fps);
    return x;
  });
  for (const x of out) assert.ok(Math.abs(x - (out[0] as number)) < 1e-9);
  assert.ok(Math.abs((out[0] as number) - (1 - Math.exp(-6))) < 1e-9);
  assert.equal(damp(0.3, 1, 6, 0), 0.3);
  assert.equal(dampFactor(6, 0), 0);
  assert.ok(dampFactor(6, 10) <= 1 - Math.exp(-6 * MOTION_DT.max) + 1e-12);
});

test('a turn follows the hand the same way at 30, 60 and 144 fps', () => {
  for (const total of [DRAIN, PLUG, Math.PI]) {
    const runs = RATES.map((fps) => race(fps, total, 4));
    for (const sec of [0.2, 0.5, 0.9]) {
      const ref = at(runs[1] as { t: number[]; v: number[] }, sec);
      for (const r of runs)
        assert.ok(Math.abs(at(r, sec) - ref) < 0.02, `progress at ${sec}s differs`);
    }
    const dones = runs.map((r) => r.done);
    for (const d of dones) assert.ok(d > 0, 'the turn finishes');
    // Within a frame and a half of the 30 fps run.
    for (const d of dones) assert.ok(Math.abs(d - (dones[1] as number)) < 1.5 / 30);
  }
});

test('the part never turns faster than the cap, even on a long frame', () => {
  for (const fps of [...RATES, 4]) {
    const dt = 1 / fps;
    let shown = 0;
    for (let i = 0; i < 400 && shown < 1; i++) {
      const hand = leadClamp(1, shown, DRAIN);
      const next = followTurn(shown, hand, dt, DRAIN);
      const degPerS = ((next - shown) * DRAIN * DEG) / Math.min(dt, MOTION_DT.max);
      assert.ok(degPerS <= TURN_FEEL.maxDegPerS + 1e-6, `${degPerS} deg/s at ${fps} fps`);
      shown = next;
    }
  }
});

test('a whole unscrew takes at least the capped time, so a flick cannot finish it', () => {
  for (const total of [DRAIN, PLUG]) {
    const r = race(60, total, 6);
    assert.ok(r.done >= (total * DEG) / TURN_FEEL.maxDegPerS, `done at ${r.done}`);
  }
  // A flick that moves the hand a whole turn in one event banks at most the lead.
  const hand = leadClamp(1, 0, DRAIN);
  assert.ok(hand * DRAIN * DEG <= TURN_FEEL.leadDeg + 1e-9);
  let shown = 0;
  for (let i = 0; i < 120; i++) shown = followTurn(shown, hand, 1 / 60, DRAIN);
  assert.ok(shown < 0.2, 'one flick only moves the part by the lead');
});

test('the end of a turn eases out to the release floor', () => {
  const total = DRAIN * DEG;
  assert.equal(turnSpeedCap(0, total), TURN_FEEL.maxDegPerS);
  assert.ok(Math.abs(turnSpeedCap(1, total) - TURN_FEEL.maxDegPerS * TURN_FEEL.releaseFloor) < 1e-9);
  const mid = turnSpeedCap(1 - TURN_FEEL.releaseDeg / 2 / total, total);
  assert.ok(mid < TURN_FEEL.maxDegPerS && mid > TURN_FEEL.maxDegPerS * TURN_FEEL.releaseFloor);
});

test('the part follows the hand back, and stops where the hand stops', () => {
  let shown = 0.5;
  for (let i = 0; i < 120; i++) shown = followTurn(shown, 0.4, 1 / 60, DRAIN);
  assert.equal(shown, 0.4);
  assert.equal(followTurn(0.4, 0.4, 1 / 60, DRAIN), 0.4);
});

test('a played turn never peaks above the cap and scales with what is left', () => {
  for (const total of [Math.PI, DRAIN, PLUG]) {
    const s = autoTurnSeconds(0, total);
    const peak = ((total * DEG) / s) * (Math.PI / 2); // sine in-out peak
    assert.ok(peak <= TURN_FEEL.maxDegPerS * 1.05, `peak ${peak}`);
  }
  assert.ok(autoTurnSeconds(0.9, DRAIN) < autoTurnSeconds(0, DRAIN));
  assert.ok(autoTurnSeconds(1, DRAIN) >= TURN_FEEL.autoFloorS);
});

test('follow moves a point the same way at any frame rate and never jumps on a hitch', () => {
  const ends = [30, 60, 144].map((fps) => {
    const p = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < fps / 2; i++) follow(p, { x: 1, y: -2, z: 0.5 }, 10, 1 / fps);
    return p;
  });
  for (const p of ends) {
    assert.ok(Math.abs(p.x - (1 - Math.exp(-5))) < 1e-9);
    assert.ok(Math.abs(p.y + 2 * (1 - Math.exp(-5))) < 1e-9);
  }
  const q = { x: 0, y: 0, z: 0 };
  follow(q, { x: 1, y: 0, z: 0 }, 10, 3);
  assert.ok(q.x <= 1 - Math.exp(-10 * MOTION_DT.max) + 1e-12);
  assert.equal(follow(q, { x: 9, y: 9, z: 9 }, 10, 0).x, q.x);
});

test('shared flights are slow enough to read', () => {
  assert.ok(MOTION.snapS >= 0.4 && MOTION.snapS <= 0.5);
  assert.ok(MOTION.homeS >= 0.3);
  assert.ok(!MOTION.snapEase.includes('none') && !MOTION.homeEase.includes('none'));
});

test('a turned part maps 1 to 1 to the hand unless the task says otherwise', () => {
  assert.equal(turnVisualRad(DRAIN), DRAIN);
  assert.equal(turnVisualRad(DRAIN, 0), DRAIN);
  assert.equal(turnVisualRad(DRAIN, 4 * Math.PI), 4 * Math.PI);
  // Gain 1: the pointer circles exactly the angle the part turns.
  assert.equal(pointerTotal(DRAIN), DRAIN);
  assert.equal(revolutions(PLUG), 1.5);
  // A played turn scales with the revolutions.
  assert.ok(autoTurnSeconds(0, PLUG) > autoTurnSeconds(0, DRAIN));
  assert.ok(Math.abs(autoTurnSeconds(0, PLUG) / autoTurnSeconds(0, DRAIN) - 2) < 1e-9);
});

test('flights never travel faster than the carry speed', () => {
  assert.equal(flightSeconds(0, 0.4), 0.4);
  assert.equal(flightSeconds(0.1, 0.4), 0.4);
  assert.ok(Math.abs(flightSeconds(0.4, 0.3) - 0.8) < 1e-9);
  assert.equal(flightSeconds(5, 0.4), 1.2);
  assert.equal(flightSeconds(Number.NaN, 0.4), 0.4);
  for (const d of [0.05, 0.2, 0.5]) assert.ok(d / flightSeconds(d, 0.3) <= 0.5 + 1e-9);
});
