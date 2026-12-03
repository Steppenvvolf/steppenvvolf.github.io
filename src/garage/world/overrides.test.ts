import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { parseManifest, swapVisuals, applyOverrides, EMPTY_OVERRIDES } from './overrides.ts';

const mat = (c: number) => new THREE.MeshStandardMaterial({ color: c });
const mesh = (name: string, c = 0xff0000) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(c));
  m.name = name;
  return m;
};

function codeRoot() {
  const root = new THREE.Group();
  root.name = 'oil_pan';
  root.position.set(1, 2, 3);
  root.rotation.y = 0.5;
  root.add(mesh('pan_body'));
  const cap = new THREE.Group();
  cap.name = 'cap';
  cap.add(mesh('cap_disc'));
  cap.position.set(0, 0.1, 0);
  root.add(cap);
  const pick = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ visible: false }));
  pick.name = 'oil_pick';
  root.add(pick);
  const ghost = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false }),
  );
  ghost.name = 'g';
  root.add(ghost);
  return { root, cap, pick, ghost };
}

test('parseManifest accepts strings and objects, drops junk', () => {
  const m = parseManifest({ overrides: { a: 'a.glb', b: { file: 'b.glb', keep: ['x', 3] }, c: 5, d: {} } });
  assert.deepEqual([...m.keys()], ['a', 'b']);
  assert.deepEqual(m.get('b')?.keep, ['x']);
  assert.equal(parseManifest(null).size, 0);
  assert.equal(parseManifest({}).size, 0);
});

test('swap keeps root name and transform, replaces visuals, keeps helpers', () => {
  const { root, pick, ghost } = codeRoot();
  const glb = new THREE.Group();
  glb.add(mesh('new_a', 0x00ff00), mesh('new_b', 0x0000ff));
  const before = root.matrix.clone();
  swapVisuals(root, glb, []);
  assert.equal(root.name, 'oil_pan');
  assert.deepEqual(root.position.toArray(), [1, 2, 3]);
  assert.ok(root.matrix.equals(before));
  const names = root.children.map((c) => c.name).sort();
  assert.deepEqual(names, ['g', 'new_a', 'new_b', 'oil_pick']);
  assert.ok(root.children.includes(pick) && root.children.includes(ghost));
  assert.equal(root.userData.overridden, true);
});

test('kept child stays the same object and takes the GLB look', () => {
  const { root, cap } = codeRoot();
  cap.rotation.z = 1.2; // the task code animates this
  const glb = new THREE.Group();
  const capNew = new THREE.Group();
  capNew.name = 'cap';
  const disc = mesh('cap_disc_new', 0x123456);
  capNew.add(disc);
  glb.add(mesh('new_body'), capNew);
  const res = swapVisuals(root, glb, ['cap']);
  assert.deepEqual(res.kept, ['cap']);
  assert.ok(root.children.includes(cap), 'same object');
  assert.equal(cap.rotation.z, 1.2);
  assert.deepEqual(cap.position.toArray(), [0, 0.1, 0]);
  assert.deepEqual(cap.children.map((c) => c.name), ['cap_disc_new']);
  assert.ok(!root.getObjectByName('pan_body'), 'old body gone');
  assert.ok(root.getObjectByName('new_body'));
});

test('kept mesh swaps geometry and material in place; unmatched kept name is left alone', () => {
  const root = new THREE.Group();
  root.name = 'r';
  const lever = mesh('lever', 0xff0000);
  const other = mesh('spinner', 0xff0000);
  root.add(lever, other, mesh('junk'));
  const glb = new THREE.Group();
  const l2 = mesh('lever', 0x00ff00);
  glb.add(l2);
  swapVisuals(root, glb, ['lever', 'spinner']);
  assert.ok(root.children.includes(lever) && root.children.includes(other));
  assert.equal(lever.geometry, l2.geometry);
  assert.equal(lever.material, l2.material);
  assert.ok(!root.getObjectByName('junk'));
});

test('applyOverrides: empty pack is a no-op, missing node is skipped', () => {
  const scene = new THREE.Scene();
  const { root } = codeRoot();
  scene.add(root);
  assert.deepEqual(applyOverrides(scene, EMPTY_OVERRIDES()), []);
  assert.equal(root.children.length, 4);
  const pack = EMPTY_OVERRIDES();
  const glb = new THREE.Group();
  glb.add(mesh('z'));
  pack.entries.set('oil_pan', { entry: { file: 'x.glb', keep: [] }, scene: glb });
  pack.entries.set('nope', { entry: { file: 'y.glb', keep: [] }, scene: new THREE.Group() });
  assert.deepEqual(applyOverrides(scene, pack), ['oil_pan']);
  assert.ok(root.getObjectByName('z'));
});

test('unwrapRoot drops a wrapper node named like the target', async () => {
  const { unwrapRoot } = await import('./overrides.ts');
  const scene = new THREE.Group();
  const wrap = new THREE.Group();
  wrap.name = 'oil_pan';
  wrap.position.set(0, 1, 0);
  const a = mesh('a');
  a.position.set(1, 0, 0);
  wrap.add(a);
  scene.add(wrap);
  const out = unwrapRoot(scene, 'oil_pan');
  assert.deepEqual(out.children.map((c) => c.name), ['a']);
  assert.deepEqual(out.children[0].position.toArray(), [1, 1, 0]);
  assert.equal(unwrapRoot(scene, 'other'), scene);
});
