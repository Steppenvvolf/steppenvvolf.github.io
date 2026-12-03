/*
 * Hand spots on the grips, read from the bike's own geometry. Bars can be swept back and down, so each
 * grip gets its own axis (principal axis of its vertices), not the X axis.
 */
import * as THREE from 'three';

export interface GripSpot {
  x: number;
  y: number;
  z: number;
  /** Grip axis, unit, pointing outward (x has the sign of the side). */
  axis: THREE.Vector3;
}

/** Dominant direction of a point cloud (power iteration on the covariance), signed so that x has `side`'s sign. */
export function principalAxis(pts: readonly THREE.Vector3[], side: 1 | -1): THREE.Vector3 {
  const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const p of pts) {
    const dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z;
    xx += dx * dx; xy += dx * dy; xz += dx * dz; yy += dy * dy; yz += dy * dz; zz += dz * dz;
  }
  const v = new THREE.Vector3(side, 0, 0);
  const w = new THREE.Vector3();
  for (let i = 0; i < 32; i++) {
    w.set(xx * v.x + xy * v.y + xz * v.z, xy * v.x + yy * v.y + yz * v.z, xz * v.x + yz * v.y + zz * v.z);
    if (w.lengthSq() < 1e-18) break;
    v.copy(w).normalize();
  }
  if (v.x * side < 0) v.negate();
  return v;
}

/**
 * Hand centres on the grips, in steering space, from a handlebar mesh: the outermost vertices on each
 * side below the mirror height are the grip ends; a hand sits 6 cm in from each end, along that grip's axis.
 * Returns null when the mesh is missing or odd (the caller keeps the old bike's numbers).
 */
export function readGrips(
  steering: THREE.Object3D,
  node: THREE.Object3D | null,
): Record<1 | -1, GripSpot> | null {
  const mesh = node as THREE.Mesh | null;
  if (!mesh?.isMesh) return null;
  steering.updateWorldMatrix(true, false);
  mesh.updateWorldMatrix(true, false);
  const pos = mesh.geometry.getAttribute('position');
  const v = new THREE.Vector3();
  const up = new THREE.Vector3();
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    steering.worldToLocal(v);
    // Bars sit 0.12 to 0.30 m above the pivot, measured upright (a steering node on the stem axis leans with the
    // rake); the mirrors and the screen are higher.
    up.copy(v).applyQuaternion(steering.quaternion);
    if (up.y > 0.12 && up.y < 0.3 && Math.abs(up.x) > 0.25) pts.push(v.clone());
  }
  const out = {} as Record<1 | -1, GripSpot>;
  for (const side of [-1, 1] as const) {
    const mine = pts.filter((p) => Math.sign(p.x) === side);
    if (mine.length < 8) return null;
    const end = mine.reduce((m, p) => Math.max(m, Math.abs(p.x)), 0);
    const band = mine.filter(
      (p) => Math.abs(p.x) > end - 0.115 && Math.abs(p.x) < end - 0.03,
    );
    if (band.length < 4) return null;
    const centre = (ps: THREE.Vector3[]) =>
      ps.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(ps.length);
    let pick = band;
    let c = centre(pick);
    let axis = principalAxis(pick, side);
    let tEnd = 0;
    const d = new THREE.Vector3();
    // Refit on the two end rings (their centres sit on the axis whatever the grip's profile, and a decimated
    // mesh keeps its ends), cut square to the current axis. The grip end is the furthest point within 3 cm
    // of the axis line.
    const onGrip = (p: THREE.Vector3) => {
      d.copy(p).sub(c);
      const t = d.dot(axis);
      return d.addScaledVector(axis, -t).length() < 0.03 ? t : null;
    };
    const span = () => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of mine) {
        const t = onGrip(p);
        if (t === null) continue;
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
      }
      return { lo, hi };
    };
    for (let pass = 0; pass < 3; pass++) {
      const { lo, hi } = span();
      if (!(hi - lo > 0.06)) break;
      const outer = mine.filter((p) => (onGrip(p) ?? -Infinity) > hi - 0.02);
      const inner = mine.filter((p) => (onGrip(p) ?? Infinity) < lo + 0.02);
      if (outer.length < 3 || inner.length < 3) break;
      const a = centre(outer);
      const b = centre(inner);
      const dir = a.clone().sub(b).normalize();
      if (dir.x * side <= 0) break;
      axis = dir;
      c = a.add(b).multiplyScalar(0.5);
      pick = [];
    }
    tEnd = span().hi;
    const spot = c.clone().addScaledVector(axis, tEnd - 0.06);
    out[side] = { x: spot.x, y: spot.y, z: spot.z, axis };
  }
  return out;
}

/** Full squeeze of a lever blade about its pivot bolt: on the R3 model the ball end meets the bar end cap at 8 degrees. */
export const LEVER_PULL = (6.5 * Math.PI) / 180;
const PIVOT_AXIS = new THREE.Vector3(0, 1, 0);
const qBlade = new THREE.Quaternion();

export interface Blade {
  node: THREE.Object3D;
  rest: THREE.Quaternion;
  /** Turn sign about local +Y that pulls the blade toward the grip. */
  pull: 1 | -1;
}

/** A lever blade node of the bike file (own pivot bolt along local +Y, extras `pull`), with its rest pose. */
export function bladeOf(node: THREE.Object3D | null | undefined): Blade | null {
  if (!node) return null;
  const pull = node.userData.pull;
  return {
    node,
    rest: node.quaternion.clone(),
    pull: typeof pull === 'number' && pull < 0 ? -1 : 1,
  };
}

/** Squeeze `u` (0 rest .. 1 full) of a blade about its own pivot. */
export function turnBlade(b: Blade, u: number): void {
  qBlade.setFromAxisAngle(PIVOT_AXIS, b.pull * LEVER_PULL * u);
  b.node.quaternion.copy(b.rest).multiply(qBlade);
}
