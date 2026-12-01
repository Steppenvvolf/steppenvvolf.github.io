/*
 * Small construction kit for the procedural greybox. Static blocks are
 * collected per material and merged into one mesh each, so the room costs a
 * handful of draw calls. Hero and interactive pieces stay separate meshes.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../core/disposal.ts';
import type { MaterialKit } from './materials.ts';

export type V3 = readonly [number, number, number];

export class StaticBatch {
  private groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  /** Add a geometry, baked at a transform. The geometry is consumed. */
  add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: V3,
    rot: V3 = [0, 0, 0],
    scl: V3 = [1, 1, 1],
  ): void {
    this.e.set(rot[0], rot[1], rot[2]);
    this.q.setFromEuler(this.e);
    this.m.compose(
      new THREE.Vector3(...pos),
      this.q,
      new THREE.Vector3(...scl),
    );
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.applyMatrix4(this.m);
    const tile = mat.userData.tileM as number | undefined;
    if (tile) projectUvs(g, tile);
    let list = this.groups.get(mat);
    if (!list) this.groups.set(mat, (list = []));
    list.push(g);
  }

  box(mat: THREE.Material, size: V3, pos: V3, rot?: V3): void {
    this.add(new THREE.BoxGeometry(size[0], size[1], size[2]), mat, pos, rot);
  }

  cyl(
    mat: THREE.Material,
    rTop: number,
    rBottom: number,
    h: number,
    pos: V3,
    rot?: V3,
    seg = 14,
  ): void {
    this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat, pos, rot);
  }

  /** Merge everything and return one mesh per material. */
  build(
    parent: THREE.Object3D,
    disposer: Disposer,
    name: string,
  ): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    let i = 0;
    for (const [mat, list] of this.groups) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      disposer.track(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${name}_${i++}`;
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      out.push(mesh);
    }
    this.groups.clear();
    return out;
  }
}

export interface PartOptions {
  name?: string;
  pos?: V3;
  rot?: V3;
  scl?: V3;
  ink?: boolean;
  shadow?: boolean;
}

/** Factory for separate (non merged) meshes with tracked geometry. */
export function createPartFactory(kit: MaterialKit, disposer: Disposer) {
  const part = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    o: PartOptions = {},
  ): THREE.Mesh => {
    disposer.track(geo);
    const m = new THREE.Mesh(geo, mat);
    if (o.name) m.name = o.name;
    if (o.pos) m.position.set(o.pos[0], o.pos[1], o.pos[2]);
    if (o.rot) m.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
    if (o.scl) m.scale.set(o.scl[0], o.scl[1], o.scl[2]);
    m.castShadow = o.shadow ?? true;
    m.receiveShadow = true;
    parent.add(m);
    if (o.ink) kit.addInk(m);
    return m;
  };

  /** A cylinder between two points (frame tubes, pipes, forks). */
  const between = (
    parent: THREE.Object3D,
    a: V3,
    b: V3,
    r: number,
    mat: THREE.Material,
    o: { name?: string; ink?: boolean; r2?: number } = {},
  ): THREE.Mesh => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const len = va.distanceTo(vb);
    const m = part(
      parent,
      new THREE.CylinderGeometry(o.r2 ?? r, r, len, 12),
      mat,
      {
        name: o.name,
        ink: o.ink,
      },
    );
    m.position.copy(va).add(vb).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      vb.sub(va).normalize(),
    );
    return m;
  };

  /** A named empty. */
  const empty = (
    parent: THREE.Object3D,
    name: string,
    pos: V3,
  ): THREE.Object3D => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(pos[0], pos[1], pos[2]);
    parent.add(o);
    return o;
  };

  /**
   * A camera anchor: an empty whose -Z axis looks at the target, the same
   * convention a camera exported from a DCC tool carries.
   */
  const camAnchor = (
    parent: THREE.Object3D,
    name: string,
    pos: V3,
    target: V3,
  ): THREE.Object3D => {
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(pos[0], pos[1], pos[2]);
    cam.lookAt(target[0], target[1], target[2]);
    const o = empty(parent, name, pos);
    o.quaternion.copy(cam.quaternion);
    o.userData.target = [target[0], target[1], target[2]];
    return o;
  };

  return { part, between, empty, camAnchor };
}

export type PartFactory = ReturnType<typeof createPartFactory>;

/** Squeeze a geometry's UVs into one column of an atlas so merged parts never overlap. */
export function atlasColumn(
  geo: THREE.BufferGeometry,
  col: number,
  cols: number,
): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const pad = 0.02;
  const w = 1 / cols;
  for (let i = 0; i < uv.count; i++) {
    uv.setX(i, (col + pad + uv.getX(i) * (1 - 2 * pad)) * w);
  }
  uv.needsUpdate = true;
  return geo;
}

/** Box projection in world metres, so a texture keeps its real scale on every merged block. */
export function projectUvs(geo: THREE.BufferGeometry, tileM: number): void {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  if (!nor) return;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ax >= ay && ax >= az) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else if (ay >= az) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv[i * 2] = u / tileM;
    uv[i * 2 + 1] = v / tileM;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
