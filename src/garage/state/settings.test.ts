import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultSettings,
  loadSettings,
  saveSettings,
  validateSettings,
} from './settings.ts';
import { settingsKey } from './save.ts';
import { MemStorage } from './testkit.ts';

test('defaults match the contract', () => {
  assert.deepEqual(
    { ...defaultSettings },
    {
      muted: false,
      masterVolume: 0.8,
      musicVolume: 0.6,
      sfxVolume: 0.8,
      lookSensitivity: 1,
      touchLookSensitivity: 1,
      invertY: false,
      pointerLock: false,
      textScale: 1,
      reducedMotion: 'system',
      fov: 90,
      cameraShake: true,
      quality: 'auto',
      hints: true,
      assisted: false,
      haptics: true,
    },
  );
});

test('load with nothing stored, no storage, or throwing storage gives defaults', () => {
  assert.deepEqual(loadSettings(new MemStorage(), 'b'), defaultSettings);
  assert.deepEqual(loadSettings(null, 'b'), defaultSettings);
  const st = new MemStorage();
  st.failGet = new Error('denied');
  assert.deepEqual(loadSettings(st, 'b'), defaultSettings);
  st.failGet = null;
  st.map.set(settingsKey('b'), '{oops');
  assert.deepEqual(loadSettings(st, 'b'), defaultSettings);
});

test('round trip', () => {
  const st = new MemStorage();
  const s = {
    ...defaultSettings,
    muted: true,
    masterVolume: 0.3,
    textScale: 1.3 as const,
    reducedMotion: 'on' as const,
    quality: 'low' as const,
    assisted: true,
    invertY: true,
  };
  assert.equal(saveSettings(st, 'b', s), true);
  assert.ok(st.map.has('cth:b:v1:settings'));
  assert.deepEqual(loadSettings(st, 'b'), s);
});

test('save returns false when storage refuses', () => {
  const st = new MemStorage();
  st.failSet = new Error('quota');
  assert.equal(saveSettings(st, 'b', { ...defaultSettings }), false);
  assert.equal(saveSettings(null, 'b', { ...defaultSettings }), false);
});

test('validation: field by field fallback, clamping, enums, text scale', () => {
  const v = validateSettings({
    muted: 'yes',
    masterVolume: 5,
    musicVolume: -2,
    sfxVolume: 'loud',
    lookSensitivity: 99,
    invertY: true,
    pointerLock: 1,
    textScale: 1.2,
    reducedMotion: 'maybe',
    quality: 'ultra',
    hints: false,
    assisted: null,
    haptics: 'off',
    extra: 1,
  });
  assert.equal(v.muted, false);
  assert.equal(v.masterVolume, 1);
  assert.equal(v.musicVolume, 0);
  assert.equal(v.sfxVolume, 0.8);
  assert.equal(v.lookSensitivity, 3);
  assert.equal(v.invertY, true);
  assert.equal(v.pointerLock, false);
  assert.equal(v.textScale, 1);
  assert.equal(v.reducedMotion, 'system');
  assert.equal(v.quality, 'auto');
  assert.equal(v.hints, false);
  assert.equal(v.assisted, false);
  assert.equal(v.haptics, true);
  assert.equal(validateSettings({ haptics: false }).haptics, false);
  assert.equal('extra' in v, false);
  for (const t of [1, 1.15, 1.3])
    assert.equal(validateSettings({ textScale: t }).textScale, t);
  assert.equal(
    validateSettings({ masterVolume: Number.NaN }).masterVolume,
    0.8,
  );
  assert.deepEqual(validateSettings(null), defaultSettings);
  assert.deepEqual(validateSettings([1, 2]), defaultSettings);
  assert.equal(validateSettings({ lookSensitivity: 0 }).lookSensitivity, 0.25);
});

test('camera settings: fov 60..110, touch sensitivity, shake toggle, persisted', () => {
  assert.equal(validateSettings({ fov: 20 }).fov, 60);
  assert.equal(validateSettings({ fov: 500 }).fov, 110);
  assert.equal(validateSettings({ fov: 'wide' }).fov, 90);
  assert.equal(validateSettings({ fov: 75 }).fov, 75);
  assert.equal(
    validateSettings({ touchLookSensitivity: 99 }).touchLookSensitivity,
    3,
  );
  assert.equal(
    validateSettings({ touchLookSensitivity: 'x' }).touchLookSensitivity,
    1,
  );
  assert.equal(validateSettings({ cameraShake: 0 }).cameraShake, true);
  assert.equal(validateSettings({ cameraShake: false }).cameraShake, false);
  const st = new MemStorage();
  const s = {
    ...defaultSettings,
    fov: 100,
    touchLookSensitivity: 1.75,
    cameraShake: false,
  };
  assert.equal(saveSettings(st, 'b', s), true);
  assert.deepEqual(loadSettings(st, 'b'), s);
});
