import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bladeOf, LEVER_PULL, readGrips, turnBlade } from './grip-axis.ts';

/** Two 125 mm grips, inner ends 0.34 m out, swept `back` rad toward +Z and `down` rad, 0.2 m above the pivot. */
function gripsMesh(back: number, down: number) {
  const parts = ([-1, 1] as const).map((side) => {
    const axis = new THREE.Vector3(side * Math.cos(back) * Math.cos(down), -Math.sin(down), Math.sin(back)).normalize();
    const g = new THREE.CylinderGeometry(0.016, 0.016, 0.125, 16, 4);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
    const inner = new THREE.Vector3(side * 0.34, 0.2, 0);
    return g.translate(...inner.addScaledVector(axis, 0.0625).toArray());
  });
  return { mesh: new THREE.Mesh(mergeGeometries(parts)), back, down };
}

test('straight grips: X axis, hand 6 cm in from the end', () => {
  const steering = new THREE.Object3D();
  const { mesh } = gripsMesh(0, 0);
  steering.add(mesh);
  const r = readGrips(steering, mesh);
  assert.ok(r);
  assert.ok(r[1].axis.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-3);
  assert.ok(r[-1].axis.distanceTo(new THREE.Vector3(-1, 0, 0)) < 1e-3);
  assert.ok(Math.abs(r[1].x - (0.465 - 0.06)) < 0.002, String(r[1].x));
  assert.ok(Math.abs(r[1].y - 0.2) < 0.002);
});

test('swept grips: the axis follows the sweep, the spot stays on the grip', () => {
  const steering = new THREE.Object3D();
  steering.position.set(0, 0.8, -0.35);
  const { mesh, back, down } = gripsMesh((16 * Math.PI) / 180, (6 * Math.PI) / 180);
  steering.add(mesh);
  const r = readGrips(steering, mesh);
  assert.ok(r);
  for (const side of [-1, 1] as const) {
    const a = r[side].axis;
    assert.ok(a.x * side > 0, 'points outward');
    assert.ok(Math.abs(Math.atan2(a.z, Math.abs(a.x)) - back) < 0.02, `sweep ${a.toArray()}`);
    assert.ok(Math.abs(Math.asin(-a.y) - down) < 0.02, `droop ${a.toArray()}`);
    // 6 cm in from the outer end, on the axis line
    const end = new THREE.Vector3(side * 0.34, 0.2, 0).addScaledVector(a, 0.125);
    const spot = new THREE.Vector3(r[side].x, r[side].y, r[side].z);
    assert.ok(Math.abs(end.distanceTo(spot) - 0.06) < 0.004, String(end.distanceTo(spot)));
  }
});

test('steering on the stem axis (raked frame): same grips in the world', () => {
  const upright = new THREE.Object3D();
  upright.position.set(0, 0.8, -0.47);
  const a = gripsMesh((16 * Math.PI) / 180, (6 * Math.PI) / 180).mesh;
  upright.add(a);
  upright.updateMatrixWorld(true);
  const raked = new THREE.Object3D();
  raked.position.copy(upright.position);
  raked.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.56);
  const b = a.clone();
  // Same world placement: the mesh carries the inverse of the rake.
  b.quaternion.copy(raked.quaternion).invert();
  raked.add(b);
  raked.updateMatrixWorld(true);
  const r0 = readGrips(upright, a);
  const r1 = readGrips(raked, b);
  assert.ok(r0 && r1);
  for (const side of [-1, 1] as const) {
    const w0 = upright.localToWorld(new THREE.Vector3(r0[side].x, r0[side].y, r0[side].z));
    const w1 = raked.localToWorld(new THREE.Vector3(r1[side].x, r1[side].y, r1[side].z));
    assert.ok(w0.distanceTo(w1) < 1e-4, `${w0.toArray()} ${w1.toArray()}`);
    const d1 = r1[side].axis.clone().applyQuaternion(raked.quaternion);
    assert.ok(d1.distanceTo(r0[side].axis) < 1e-4);
  }
});

test('lever blade: turns about its own pivot (local +Y) toward the grip, back to rest at 0', () => {
  const node = new THREE.Object3D();
  node.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.3);
  node.userData.pull = -1;
  const b = bladeOf(node);
  assert.ok(b && b.pull === -1);
  turnBlade(b, 1);
  const turn = b.rest.clone().invert().multiply(node.quaternion);
  const want = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -LEVER_PULL);
  assert.ok(Math.abs(turn.dot(want)) > 1 - 1e-9);
  turnBlade(b, 0);
  assert.ok(node.quaternion.equals(b.rest));
  assert.equal(bladeOf(null), null);
});
