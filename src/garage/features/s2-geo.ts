/*
 * Small geometry and texture helpers for the final drive and safety props:
 * a prop kit (kit materials, tracked geometry, no raycast, no shadows), lathe
 * and rounded box builders, merging, and the soft glow texture used by lamps.
 * Everything goes through the feature disposer.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FeatureContext } from './api.ts';

export interface PropKit {
  /** Kit toon material for a colour. */
  std(color: number, rough?: number, metal?: number): THREE.Material;
  /** Unlit colour (glow, screens). */
  flat(color: number): THREE.MeshBasicMaterial;
  /** A mesh under `parent`: raycast off, shadows off, geometry tracked. */
  add(
    parent: THREE.Object3D,
    g: THREE.BufferGeometry,
    m: THREE.Material,
    o?: {
      pos?: [number, number, number];
      rot?: [number, number, number];
      ink?: boolean;
      name?: string;
    },
  ): THREE.Mesh;
  /** A tracked transparent additive material. */
  glowMat(color: number, opacity: number): THREE.MeshBasicMaterial;
  glowTex(): THREE.Texture;
  track<T extends { dispose(): void }>(x: T): T;
}

export function createPropKit(ctx: FeatureContext): PropKit {
  const { kit, disposer } = ctx;
  let tex: THREE.Texture | null = null;
  return {
    std: (color, rough = 0.6, metal = 0) =>
      kit.toon(color, { roughness: rough, metalness: metal }),
    flat: (color) => kit.flat(color),
    add(parent, g, m, o = {}) {
      const x = new THREE.Mesh(disposer.track(g), m);
      if (o.pos) x.position.set(...o.pos);
      if (o.rot) x.rotation.set(...o.rot);
      if (o.name) x.name = o.name;
      x.castShadow = false;
      x.receiveShadow = false;
      x.raycast = () => {};
      parent.add(x);
      if (o.ink) kit.addInk(x, 'prop');
      return x;
    },
    glowMat(color, opacity) {
      return disposer.track(
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
    },
    glowTex() {
      if (tex) return tex;
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      if (g) {
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
      }
      tex = disposer.track(new THREE.CanvasTexture(c));
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    },
    track: (x) => disposer.track(x),
  };
}

/** Merge geometries (made non indexed first, so indexed and plain ones can mix). */
export function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    for (const k of Object.keys(n.attributes))
      if (k !== 'position' && k !== 'normal' && k !== 'uv')
        n.deleteAttribute(k);
    return n;
  });
  const out = mergeGeometries(flat, false);
  for (const g of flat) g.dispose();
  return out ?? new THREE.BufferGeometry();
}

/** A rounded box of the given size moved to `pos` (and turned by `rot`). */
export function rbox(
  w: number,
  h: number,
  d: number,
  r: number,
  pos: [number, number, number] = [0, 0, 0],
  rot: [number, number, number] = [0, 0, 0],
): THREE.BufferGeometry {
  const g = new RoundedBoxGeometry(
    w,
    h,
    d,
    2,
    Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4),
  );
  if (rot[0] || rot[1] || rot[2])
    g.applyMatrix4(
      new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)),
    );
  g.translate(...pos);
  return g;
}

/** A cylinder along an axis ('x' | 'y' | 'z') centred at `pos`. */
export function cyl(
  rTop: number,
  rBottom: number,
  len: number,
  axis: 'x' | 'y' | 'z' = 'y',
  pos: [number, number, number] = [0, 0, 0],
  seg = 16,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, len, seg);
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(...pos);
  return g;
}

/** Lathe from an (r, y) profile; faces point outward whichever way the profile runs. */
export function lathe(
  profile: readonly (readonly [number, number])[],
  seg = 24,
): THREE.LatheGeometry {
  let area = 0;
  for (let i = 0; i < profile.length; i++) {
    const [r0, y0] = profile[i] as readonly [number, number];
    const [r1, y1] = profile[(i + 1) % profile.length] as readonly [
      number,
      number,
    ];
    area += r0 * y1 - r1 * y0;
  }
  const list = area < 0 ? [...profile].reverse() : profile;
  return new THREE.LatheGeometry(
    list.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)),
    seg,
  );
}

/** A torus ring lying in the YZ plane (axis along X) or XZ (axis Y). */
export function ring(
  radius: number,
  tube: number,
  axis: 'x' | 'y' | 'z' = 'x',
  pos: [number, number, number] = [0, 0, 0],
): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(radius, tube, 8, 28);
  if (axis === 'x') g.rotateY(Math.PI / 2);
  else if (axis === 'y') g.rotateX(Math.PI / 2);
  g.translate(...pos);
  return g;
}
