/*
 * Static draw budget of the bike (audit 2026-12-03). Counts what three's renderer would report for
 * the bike alone at the start view (entry stand, 1366x768, the 90 degree default field of view), the
 * way game.ts builds it per tier: bike.glb on high (with the key light's shadow pass), bike-lod1.glb
 * on low (low detail, reduced ink), near detail from the start eye.
 *
 * The rest of the frame (room, props, balls, hulls of props) was 49 calls / 83.5k triangles on high
 * and 41 calls / 79.3k on low (browser measurement 2026-12-02 minus the static count of that day's
 * bike). The bike gets what the E2E budgets (tests/garage/art.spec.ts: 108 / 195k high, 90 / 113k
 * low) leave after that.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseGlbHeadless } from './glb-headless.ts';
import { buildBikeFromGltf, setLowDetail, setNearDetail } from './bike-glb.ts';
import { createMaterialKit } from './materials.ts';
import { Disposer } from '../core/disposal.ts';
import { cameraFov } from '../core/camera-math.ts';
import { countMainPass, countShadowPass, emptyTally, spotShadowCamera, standCamera } from './draw-count.ts';

const MODELS = new URL('../../../public/garage/models/', import.meta.url);
const REST = { high: { calls: 49, tris: 83_500 }, low: { calls: 41, tris: 79_300 } };
const E2E = { high: { calls: 108, tris: 195_000 }, low: { calls: 90, tris: 113_000 } };

async function countBike(tier: 'high' | 'low', eye?: THREE.Vector3, look?: [number, number, number]) {
  const file = tier === 'high' ? 'bike.glb' : 'bike-lod1.glb';
  const gltf = await parseGlbHeadless(readFileSync(new URL(file, MODELS)));
  const d = new Disposer();
  const kit = createMaterialKit(d);
  const bike = buildBikeFromGltf(gltf, kit, d).handle;
  const scene = new THREE.Scene();
  scene.add(bike.root);
  setLowDetail(bike.root, tier === 'low');
  kit.setInkReduced(tier === 'low');
  const aspect = 1366 / 768;
  let cam: THREE.PerspectiveCamera;
  if (eye && look) {
    cam = new THREE.PerspectiveCamera(68, aspect, 0.02, 50);
    cam.position.copy(eye);
    cam.lookAt(...look);
    cam.updateMatrixWorld(true);
  } else cam = standCamera(0, 3.3, 1.65, [0, 1.0, 0], cameraFov(90, aspect), aspect);
  setNearDetail(bike.root, cam.position);
  const main = countMainPass(scene, cam);
  let shadow = emptyTally();
  if (tier === 'high') {
    // room-glb.ts key light: the only shadow caster pass, high tier only.
    const key = new THREE.SpotLight(0xffc68e, 70, 0, 0.72, 0.95, 2);
    key.position.set(0, 2.73, 0);
    key.target.position.set(0, 0.4, 0);
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 6;
    scene.add(key, key.target);
    shadow = countShadowPass(bike.root, spotShadowCamera(key));
  }
  d.disposeAll();
  return { calls: main.calls + shadow.calls, tris: main.triangles + shadow.triangles, items: main.items };
}

for (const tier of ['high', 'low'] as const) {
  test(`budget: the ${tier} tier bike fits what the frame budget leaves (start view)`, async () => {
    const got = await countBike(tier);
    const left = { calls: E2E[tier].calls - REST[tier].calls, tris: E2E[tier].tris - REST[tier].tris };
    console.log(
      `${tier}: bike ${got.calls} calls / ${got.tris} tris; bike share ${left.calls} / ${left.tris}; ` +
        `projected frame ${got.calls + REST[tier].calls} / ${got.tris + REST[tier].tris} of ${E2E[tier].calls} / ${E2E[tier].tris}`,
    );
    assert.ok(got.calls <= left.calls, `${got.calls} calls > ${left.calls}`);
    assert.ok(got.tris <= left.tris, `${got.tris} tris > ${left.tris}`);
  });
}

test('budget: near-only fasteners draw from a task view and not from the start view', async () => {
  const far = await countBike('high');
  assert.equal(far.items.has('plug_cover_l_bolt_0'), false);
  // The left plug camera (plugs.ts): about 0.27 m from the seat.
  const near = await countBike('high', new THREE.Vector3(-0.39, 0.72, -0.39), [-0.09, 0.63, -0.27]);
  assert.equal(near.items.has('plug_cover_l_bolt_0'), true);
});
