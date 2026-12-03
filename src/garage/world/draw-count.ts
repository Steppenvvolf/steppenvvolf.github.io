/*
 * Test helper: count the draw calls and triangles three's WebGLRenderer would
 * report in `renderer.info.render` for one frame, without a GPU. It walks the
 * scene the way WebGLRenderer.projectObject does (visible flags stop a whole
 * subtree, frustum culling with the geometry's bounding sphere, one call per
 * visible material group, the draw range of each group) and, when asked,
 * adds the shadow pass of a spot light (casters culled by the light's shadow
 * camera), which the renderer counts in the same frame. Never imported by the
 * game.
 */
import * as THREE from 'three';

export interface DrawTally {
  calls: number;
  triangles: number;
  /** Calls and triangles per label (mesh name, or `hull:<parent>` for ink hulls). */
  items: Map<string, { calls: number; triangles: number }>;
}

export const emptyTally = (): DrawTally => ({
  calls: 0,
  triangles: 0,
  items: new Map(),
});

const frustum = new THREE.Frustum();
const projScreen = new THREE.Matrix4();

function labelOf(m: THREE.Mesh): string {
  if (m.userData.isOutline)
    return `hull:${m.parent?.name || m.parent?.parent?.name || 'anon'}`;
  return m.name || m.parent?.name || 'anon';
}

/** Index (or vertex) count three draws for one render item: draw range intersected with the group. */
function drawCount(
  geo: THREE.BufferGeometry,
  group: { start: number; count: number } | null,
): number {
  const index = geo.index;
  const pos = geo.getAttribute('position');
  const count = index ? index.count : pos ? pos.count : 0;
  const rangeStart = geo.drawRange.start;
  const rangeCount = geo.drawRange.count;
  const groupStart = group ? group.start : 0;
  const groupCount = group ? group.count : Infinity;
  const start = Math.max(rangeStart, groupStart);
  const end = Math.min(count, rangeStart + rangeCount, groupStart + groupCount);
  return Math.max(0, end - start);
}

function addItem(
  t: DrawTally,
  label: string,
  idxCount: number,
  instances: number,
): void {
  if (idxCount <= 0) return;
  const tris = Math.floor(idxCount / 3) * instances;
  t.calls++;
  t.triangles += tris;
  const e = t.items.get(label);
  if (e) {
    e.calls++;
    e.triangles += tris;
  } else t.items.set(label, { calls: 1, triangles: tris });
}

/** Count one mesh the way the renderer would, given that it passed the visibility and culling tests. */
function countMesh(m: THREE.Mesh, t: DrawTally): void {
  const geo = m.geometry;
  const inst = (m as THREE.InstancedMesh).isInstancedMesh
    ? (m as THREE.InstancedMesh).count
    : 1;
  const label = labelOf(m);
  const mat = m.material;
  if (Array.isArray(mat)) {
    for (const g of geo.groups) {
      const gm = mat[g.materialIndex ?? 0];
      if (!gm || !gm.visible) continue;
      addItem(t, label, drawCount(geo, g), inst);
    }
  } else if (mat.visible) addItem(t, label, drawCount(geo, null), inst);
}

/**
 * Main pass. `root` is walked from the top: an invisible ancestor hides its subtree,
 * exactly like the renderer. Lines and points are ignored (none of the counted scenes use them).
 */
export function countMainPass(
  root: THREE.Object3D,
  camera: THREE.Camera,
  out: DrawTally = emptyTally(),
): DrawTally {
  root.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  projScreen.multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  frustum.setFromProjectionMatrix(projScreen);
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return;
    if (o.layers.test(camera.layers)) {
      const m = o as THREE.Mesh;
      if (m.isMesh && (!m.frustumCulled || frustum.intersectsObject(m)))
        countMesh(m, out);
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
}

/** The shadow camera a spot light renders its map with (as SpotLightShadow.updateMatrices sets it up). */
export function spotShadowCamera(light: THREE.SpotLight): THREE.PerspectiveCamera {
  light.updateMatrixWorld(true);
  light.target.updateMatrixWorld(true);
  const cam = new THREE.PerspectiveCamera(
    THREE.MathUtils.RAD2DEG * 2 * light.angle * light.shadow.focus,
    light.shadow.mapSize.width / light.shadow.mapSize.height,
    light.shadow.camera.near,
    light.distance || light.shadow.camera.far,
  );
  cam.position.setFromMatrixPosition(light.matrixWorld);
  cam.lookAt(new THREE.Vector3().setFromMatrixPosition(light.target.matrixWorld));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

/** Shadow pass of one shadow map: visible casters inside the shadow camera's frustum (depth material, one call per visible group). */
export function countShadowPass(
  root: THREE.Object3D,
  shadowCam: THREE.Camera,
  out: DrawTally = emptyTally(),
): DrawTally {
  root.updateMatrixWorld(true);
  projScreen.multiplyMatrices(
    shadowCam.projectionMatrix,
    shadowCam.matrixWorldInverse,
  );
  frustum.setFromProjectionMatrix(projScreen);
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return;
    const m = o as THREE.Mesh;
    if (
      m.isMesh &&
      m.castShadow &&
      (!m.frustumCulled || frustum.intersectsObject(m))
    )
      countMesh(m, out);
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
}

/** The camera the player sees the garage with at a stand point (eye height, looking at `look`). */
export function standCamera(
  x: number,
  z: number,
  eye: number,
  look: readonly [number, number, number],
  vertFovDeg: number,
  aspect: number,
): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(vertFovDeg, aspect, 0.05, 40);
  cam.position.set(x, eye, z);
  cam.lookAt(look[0], look[1], look[2]);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}
