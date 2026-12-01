/*
 * Shared helpers of the air cleaner and spark plug props: a tracked prop root,
 * mesh and material helpers on the shared kit, the gold ghost and ring
 * materials, shader warm-up, a hinge pose for a bike node, and a live tube for
 * the plug leads. Everything goes through the feature disposer.
 */
import * as THREE from 'three';
import type { FeatureContext } from './api.ts';
import { PAL } from '../world/palette.ts';
import type { ModelKit } from './oil-models.ts';

export interface PropKit {
  root: THREE.Group;
  geo<T extends THREE.BufferGeometry>(g: T): T;
  std(color: number, rough?: number, metal?: number): THREE.Material;
  mk: ModelKit;
  ghostMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  ghostOf(g: THREE.BufferGeometry): THREE.Group;
  /** Gold pulse 0..1 for the ghosts and rings. */
  pulse(v: number): void;
  /** Make every prop drawable at a tiny scale for one frame (shader warm-up), or put it back. */
  warm(on: boolean, after: () => void): void;
}

export function createPropKit(ctx: FeatureContext, name: string): PropKit {
  const { kit, disposer, scene } = ctx;
  const root = new THREE.Group();
  root.name = name;
  scene.add(root);
  disposer.add(() => root.removeFromParent());
  const geo = <T extends THREE.BufferGeometry>(g: T): T => disposer.track(g);
  const std = (color: number, rough = 0.6, metal = 0) =>
    kit.toon(color, { roughness: rough, metalness: metal });
  const mesh = (
    parent: THREE.Object3D,
    g: THREE.BufferGeometry,
    m: THREE.Material,
    o: {
      pos?: [number, number, number];
      rot?: [number, number, number];
      ink?: boolean;
      name?: string;
    } = {},
  ) => {
    const x = new THREE.Mesh(geo(g), m);
    if (o.pos) x.position.set(...o.pos);
    if (o.rot) x.rotation.set(...o.rot);
    if (o.name) x.name = o.name;
    x.castShadow = false;
    x.receiveShadow = false;
    x.raycast = () => {};
    parent.add(x);
    if (o.ink) kit.addInk(x, 'prop');
    return x;
  };
  const ghostMat = disposer.track(
    new THREE.MeshBasicMaterial({
      color: PAL.highlight,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    }),
  );
  const edgeMat = disposer.track(
    new THREE.LineBasicMaterial({
      color: PAL.highlight,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    }),
  );
  const ringMat = disposer.track(
    new THREE.MeshBasicMaterial({
      color: PAL.highlight,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const ghostOf = (g: THREE.BufferGeometry): THREE.Group => {
    const grp = new THREE.Group();
    const m = new THREE.Mesh(geo(g), ghostMat);
    m.raycast = () => {};
    const e = new THREE.LineSegments(
      disposer.track(new THREE.EdgesGeometry(g, 30)),
      edgeMat,
    );
    e.renderOrder = 6;
    e.raycast = () => {};
    grp.add(m, e);
    grp.visible = false;
    return grp;
  };
  const warmCulled = new Map<THREE.Object3D, boolean>();
  const warmVis = new Map<THREE.Object3D, boolean>();
  return {
    root,
    geo,
    std,
    mk: { std, add: (p, g, m, o) => mesh(p, g, m, o) },
    ghostMat,
    ringMat,
    ghostOf,
    pulse(v) {
      ghostMat.opacity = 0.18 + 0.2 * v;
      ringMat.opacity = 0.6 + 0.4 * v;
    },
    warm(on, after) {
      if (on) {
        root.traverse((o) => {
          warmCulled.set(o, o.frustumCulled);
          warmVis.set(o, o.visible);
          o.frustumCulled = false;
          o.visible = true;
        });
        root.scale.setScalar(1e-4);
      } else {
        root.scale.setScalar(1);
        for (const [o, c] of warmCulled) o.frustumCulled = c;
        for (const [o, v] of warmVis) o.visible = v;
        warmCulled.clear();
        warmVis.clear();
        after();
      }
    },
  };
}

/* ---------- a hinge pose for a bike node ---------- */

export interface HingeNode {
  node: THREE.Object3D;
  /** World pose at rest (angle 0). */
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
}

/** Remember the world pose of a node. */
export function captureWorld(node: THREE.Object3D): HingeNode {
  node.updateWorldMatrix(true, false);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  node.getWorldPosition(pos);
  node.getWorldQuaternion(quat);
  return { node, pos, quat };
}

const tmpP = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpR = new THREE.Quaternion();
const tmpPq = new THREE.Quaternion();

/** Put the node where it is when swung `angle` radians about the axis through `hinge`. */
export function swingAbout(
  h: HingeNode,
  hinge: THREE.Vector3,
  axis: THREE.Vector3,
  angle: number,
  lift = 0,
): void {
  const parent = h.node.parent;
  if (!parent) return;
  tmpR.setFromAxisAngle(axis, angle);
  tmpP.copy(h.pos).sub(hinge).applyQuaternion(tmpR).add(hinge);
  tmpP.y += lift;
  tmpQ.copy(tmpR).multiply(h.quat);
  parent.updateWorldMatrix(true, false);
  h.node.position.copy(parent.worldToLocal(tmpP));
  parent.getWorldQuaternion(tmpPq).invert();
  h.node.quaternion.copy(tmpPq.multiply(tmpQ));
}

/* ---------- a live tube (plug lead) ---------- */

export interface LiveTube {
  geometry: THREE.BufferGeometry;
  /** Cubic curve through p0..p3, in the local space of the mesh. */
  set(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    p3: THREE.Vector3,
  ): void;
}

const SEG = 18;
const RAD = 7;

export function createLiveTube(radius: number): LiveTube {
  const geometry = new THREE.BufferGeometry();
  const vCount = (SEG + 1) * (RAD + 1);
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx: number[] = [];
  for (let i = 0; i < SEG; i++)
    for (let j = 0; j < RAD; j++) {
      const a = i * (RAD + 1) + j;
      const b = (i + 1) * (RAD + 1) + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  geometry.setIndex(idx);
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const c = new THREE.Vector3();
  const t = new THREE.Vector3();
  const n = new THREE.Vector3();
  const b = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const prev = new THREE.Vector3();
  const bez = (
    out: THREE.Vector3,
    u: number,
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    p3: THREE.Vector3,
  ) => {
    const k = 1 - u;
    return out
      .copy(p0)
      .multiplyScalar(k * k * k)
      .addScaledVector(p1, 3 * k * k * u)
      .addScaledVector(p2, 3 * k * u * u)
      .addScaledVector(p3, u * u * u);
  };
  return {
    geometry,
    set(p0, p1, p2, p3) {
      for (let i = 0; i <= SEG; i++) {
        const u = i / SEG;
        bez(c, u, p0, p1, p2, p3);
        bez(t, Math.min(1, u + 0.02), p0, p1, p2, p3);
        bez(prev, Math.max(0, u - 0.02), p0, p1, p2, p3);
        t.sub(prev).normalize();
        n.crossVectors(t, up);
        if (n.lengthSq() < 1e-6) n.set(1, 0, 0);
        n.normalize();
        b.crossVectors(t, n).normalize();
        for (let j = 0; j <= RAD; j++) {
          const a = (j / RAD) * Math.PI * 2;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          const k = (i * (RAD + 1) + j) * 3;
          const nx = n.x * ca + b.x * sa;
          const ny = n.y * ca + b.y * sa;
          const nz = n.z * ca + b.z * sa;
          pos[k] = c.x + nx * radius;
          pos[k + 1] = c.y + ny * radius;
          pos[k + 2] = c.z + nz * radius;
          nor[k] = nx;
          nor[k + 1] = ny;
          nor[k + 2] = nz;
        }
      }
      geometry.attributes.position!.needsUpdate = true;
      geometry.attributes.normal!.needsUpdate = true;
      geometry.computeBoundingSphere();
    },
  };
}
