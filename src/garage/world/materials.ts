/*
 * Toon look shared by the whole greybox: MeshToonMaterial with a 3 step
 * gradient and inverted hull outlines with a constant pixel thickness. Same
 * recipe as the site hero bike.
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../core/disposal.ts';
import { PAL } from './palette.ts';

const OUTLINE_VERT = /* glsl */ `
  uniform float uThick;
  uniform vec2 uRes;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec3 nView = normalize(normalMatrix * normal);
    vec2 dir = nView.xy;
    float len = length(dir);
    dir = len > 1e-4 ? dir / len : vec2(0.0);
    clip.xy += dir * (uThick * 2.0 / uRes) * clip.w;
    gl_Position = clip;
  }
`;
const OUTLINE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  void main() { gl_FragColor = vec4(uColor, 1.0); }
`;

export interface ToonOptions {
  emissive?: number;
  emissiveIntensity?: number;
  side?: THREE.Side;
}

export interface MaterialKit {
  toon(color: number, opts?: ToonOptions): THREE.MeshToonMaterial;
  /** Unlit colour, for glow strips and screens. */
  flat(color: number): THREE.MeshBasicMaterial;
  /** Add a dark ink outline hull as a child of the mesh. */
  addInk(mesh: THREE.Mesh): void;
  /** Add a hidden highlight hull (cream/mustard). Returns it so callers can toggle it. */
  addHighlight(mesh: THREE.Mesh): THREE.Mesh;
  setResolution(w: number, h: number): void;
  setInkVisible(on: boolean): void;
  setHighlightPulse(v: number): void;
}

export function createMaterialKit(disposer: Disposer): MaterialKit {
  const gradient = disposer.track(
    new THREE.DataTexture(
      new Uint8Array([70, 150, 255]),
      3,
      1,
      THREE.RedFormat,
    ),
  );
  gradient.minFilter = THREE.NearestFilter;
  gradient.magFilter = THREE.NearestFilter;
  gradient.generateMipmaps = false;
  gradient.needsUpdate = true;

  const toonCache = new Map<string, THREE.MeshToonMaterial>();
  const flatCache = new Map<number, THREE.MeshBasicMaterial>();
  const res = new THREE.Vector2(1, 1);

  const makeOutline = (color: number, px: number) =>
    disposer.track(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        uniforms: {
          uThick: { value: px },
          uRes: { value: res },
          uColor: { value: new THREE.Color(color) },
        },
        vertexShader: OUTLINE_VERT,
        fragmentShader: OUTLINE_FRAG,
        fog: false,
        toneMapped: false,
      }),
    );
  const inkMat = makeOutline(PAL.ink, 2.2);
  const hiMat = makeOutline(PAL.highlight, 4);
  const hiBase = new THREE.Color(PAL.highlight);
  const hiAlt = new THREE.Color(PAL.cream);

  // Hull geometry: weld by position so split normals cannot open gaps.
  const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
  const hullOf = (geo: THREE.BufferGeometry) => {
    let h = hullCache.get(geo);
    if (!h) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', geo.getAttribute('position'));
      if (geo.index) g.setIndex(geo.index);
      h = disposer.track(mergeVertices(g, 1e-4));
      h.computeVertexNormals();
      hullCache.set(geo, h);
    }
    return h;
  };
  const inkHulls: THREE.Mesh[] = [];
  let inkOn = true;

  const hull = (mesh: THREE.Mesh, mat: THREE.Material) => {
    const o = new THREE.Mesh(hullOf(mesh.geometry), mat);
    o.raycast = () => {};
    o.userData.isOutline = true;
    o.frustumCulled = false;
    o.castShadow = false;
    o.receiveShadow = false;
    mesh.add(o);
    return o;
  };

  return {
    toon(color, opts = {}) {
      const key = `${color}:${opts.emissive ?? 0}:${opts.emissiveIntensity ?? 0}:${opts.side ?? 0}`;
      let m = toonCache.get(key);
      if (!m) {
        m = disposer.track(
          new THREE.MeshToonMaterial({
            color,
            gradientMap: gradient,
            emissive: opts.emissive ?? 0x000000,
            emissiveIntensity: opts.emissiveIntensity ?? 0,
            side: opts.side ?? THREE.FrontSide,
          }),
        );
        toonCache.set(key, m);
      }
      return m;
    },
    flat(color) {
      let m = flatCache.get(color);
      if (!m) {
        m = disposer.track(new THREE.MeshBasicMaterial({ color }));
        flatCache.set(color, m);
      }
      return m;
    },
    addInk(mesh) {
      const o = hull(mesh, inkMat);
      o.visible = inkOn;
      inkHulls.push(o);
    },
    addHighlight(mesh) {
      const o = hull(mesh, hiMat);
      o.visible = false;
      o.renderOrder = 2;
      return o;
    },
    setResolution(w, h) {
      res.set(Math.max(1, w), Math.max(1, h));
    },
    setInkVisible(on) {
      inkOn = on;
      for (const o of inkHulls) o.visible = on;
    },
    setHighlightPulse(v) {
      (hiMat.uniforms.uColor.value as THREE.Color).copy(hiBase).lerp(hiAlt, v);
    },
  };
}
