import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FaultGuard,
  FrameMonitor,
  MAX_DT,
  TIERS,
  clampDt,
  SOFTWARE_SCALE,
  effectiveDpr,
  isSoftwareRendererName,
  initialTier,
} from './quality.ts';

test('dt is clamped to 50 ms and never negative', () => {
  assert.equal(MAX_DT, 0.05);
  assert.equal(clampDt(0.016), 0.016);
  assert.equal(clampDt(3), 0.05);
  assert.equal(clampDt(-1), 0);
  assert.equal(clampDt(Number.NaN), 0);
});

test('pixel ratio caps per tier', () => {
  assert.equal(effectiveDpr(3, 'high'), TIERS.high.maxDpr);
  assert.equal(TIERS.high.maxDpr, 1.75);
  assert.equal(effectiveDpr(3, 'low'), 1);
  assert.equal(effectiveDpr(1, 'high'), 1);
  assert.equal(effectiveDpr(0, 'high'), 1);
});

test('explicit setting wins, auto reads capability hints', () => {
  assert.equal(initialTier('low', { coarsePointer: false, cores: 16 }), 'low');
  assert.equal(initialTier('high', { coarsePointer: true, cores: 2 }), 'high');
  assert.equal(initialTier('auto', { coarsePointer: false, cores: 8 }), 'high');
  assert.equal(initialTier('auto', { coarsePointer: false, cores: 2 }), 'low');
  assert.equal(initialTier('auto', { coarsePointer: true, cores: 4 }), 'low');
  assert.equal(initialTier('auto', { coarsePointer: true, cores: 8 }), 'high');
  assert.equal(
    initialTier('auto', { coarsePointer: false, memoryGb: 2 }),
    'low',
  );
  assert.equal(
    initialTier('auto', { coarsePointer: false, maxTextureSize: 2048 }),
    'low',
  );
});

test('frame monitor asks to lower only after a full slow window', () => {
  const m = new FrameMonitor(10, 26);
  for (let i = 0; i < 9; i++) assert.equal(m.push(40), 'ok');
  assert.equal(m.push(40), 'lower');
  // It resets after asking, so the next window starts clean.
  assert.equal(m.push(40), 'ok');
});

test('frame monitor stays quiet at a healthy rate and ignores stalls', () => {
  const m = new FrameMonitor(10, 26);
  for (let i = 0; i < 50; i++) assert.equal(m.push(16.7), 'ok');
  assert.equal(m.push(5000), 'ok', 'a tab switch is not a slow GPU');
  assert.ok(m.average() < 20);
});

test('fault guard skips one bad frame but stops a repeating exception', () => {
  const g = new FaultGuard(3);
  assert.equal(g.fail(), false);
  assert.equal(g.fail(), false);
  g.ok(); // a clean frame resets the streak
  assert.equal(g.fail(), false);
  assert.equal(g.fail(), false);
  assert.equal(g.fail(), true, 'third in a row: stop, do not spin');
  g.reset();
  assert.equal(g.fail(), false);
});

test('a software rasteriser starts on low and renders at a reduced scale', () => {
  assert.equal(initialTier('auto', { coarsePointer: false, software: true }), 'low');
  assert.equal(initialTier('high', { coarsePointer: false, software: true }), 'high');
  assert.equal(effectiveDpr(2, 'low', true), SOFTWARE_SCALE);
  assert.equal(effectiveDpr(2, 'low', false), 1);
  assert.ok(isSoftwareRendererName('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))'));
  assert.ok(isSoftwareRendererName('llvmpipe (LLVM 15)'));
  assert.ok(!isSoftwareRendererName('ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 Direct3D11)'));
});
