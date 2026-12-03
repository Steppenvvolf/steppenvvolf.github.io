import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyPreset,
  classifyMaterial,
  toneMappingFor,
} from './material-presets.ts';

test('classify by name and tags', () => {
  assert.equal(classifyMaterial('glass_windscreen'), 'glass');
  assert.equal(classifyMaterial('bike_paint'), 'paint');
  assert.equal(classifyMaterial('bike_atlas_wash'), 'atlas');
  assert.equal(classifyMaterial('whatever'), null);
  assert.equal(classifyMaterial('x', { mirrorGlass: true }), 'chrome');
  assert.equal(classifyMaterial('x', { leatherBlack: true }), 'leather');
});

test('chrome is clamped into range, class unchanged', () => {
  const m = new THREE.MeshStandardMaterial({ metalness: 0.2, roughness: 0.9 });
  applyPreset(m, 'chrome');
  assert.equal(m.metalness, 0.9);
  assert.equal(m.roughness, 0.22);
  assert.equal(m.envMapIntensity, 1.25);
  assert.equal((m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial, undefined);
});

test('glass never uses the transmission pass', () => {
  const m = new THREE.MeshPhysicalMaterial({ transmission: 1 });
  applyPreset(m, 'glass');
  assert.equal(m.transmission, 0);
  assert.equal(m.transparent, true);
  assert.equal(m.depthWrite, false);
});

test('sheen only on the high tier', () => {
  const hi = new THREE.MeshPhysicalMaterial();
  const lo = new THREE.MeshPhysicalMaterial();
  applyPreset(hi, 'leather', { tier: 'high' });
  applyPreset(lo, 'leather', { tier: 'low' });
  assert.equal(hi.sheen, 0.5);
  assert.equal(lo.sheen, 0);
});

test('tone mapping query', () => {
  assert.equal(toneMappingFor('agx'), THREE.AgXToneMapping);
  assert.equal(toneMappingFor('neutral'), THREE.NeutralToneMapping);
  assert.equal(toneMappingFor('nope'), THREE.ACESFilmicToneMapping);
  assert.equal(toneMappingFor(null), THREE.ACESFilmicToneMapping);
});
