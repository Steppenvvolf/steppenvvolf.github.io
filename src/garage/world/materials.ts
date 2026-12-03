/*
 * Material kit shared by the room, the bike and feature props. Art bible look:
 * PBR surfaces (MeshStandardMaterial, textured where the room has real
 * textures) plus a selective ink layer: inverted hull outlines with a constant
 * pixel thickness, used on the bike and hero props only. The method is still
 * called toon() so feature code written against the greybox keeps working.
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
  roughness?: number;
  metalness?: number;
}

/** Room texture sets (see textures.ts). Maps are shared, never disposed per material. */
export interface TextureSet {
  diff: THREE.Texture;
  nor: THREE.Texture;
  arm: THREE.Texture;
  /** Real world size of one tile, metres. Used to project UVs on merged boxes. */
  tileM: number;
}
export type TextureId = 'brick' | 'concrete' | 'wood' | 'metal';

export interface MaterialKit {
  /** PBR material with the given base colour (kept under its old name). */
  toon(
    color: number,
    opts?: ToonOptions,
  ): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  /** Textured PBR material. Falls back to a plain colour when the texture set did not load. */
  textured(
    id: TextureId,
    tint: number,
    opts?: { roughness?: number; side?: THREE.Side; fallback?: number },
  ): THREE.MeshLambertMaterial;
  setTextures(sets: Partial<Record<TextureId, TextureSet>>): void;
  /** The texture sets that loaded (shared maps: never dispose them through a material). */
  getTextures(): Partial<Record<TextureId, TextureSet>>;
  /** Unlit colour, for glow strips and screens. */
  flat(color: number): THREE.MeshBasicMaterial;
  /** Add a dark ink outline hull as a child of the mesh. */
  /** Ink outline. `bike` outlines (the silhouette) stay on every tier, `prop` ones are dropped on the low tier (draw calls). */
  addInk(mesh: THREE.Mesh, group?: 'bike' | 'prop'): void;
  setInkReduced(on: boolean): void;
  /** Add a hidden highlight hull (cream/mustard). Returns it so callers can toggle it. */
  addHighlight(mesh: THREE.Mesh): THREE.Mesh;
  setResolution(w: number, h: number): void;
  setInkVisible(on: boolean): void;
  setHighlightPulse(v: number): void;
}

export function createMaterialKit(disposer: Disposer): MaterialKit {
  const toonCache = new Map<
    string,
    THREE.MeshStandardMaterial | THREE.MeshLambertMaterial
  >();
  const texCache = new Map<string, THREE.MeshLambertMaterial>();
  let texSets: Partial<Record<TextureId, TextureSet>> = {};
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
  const inkMat = makeOutline(PAL.ink, 2);
  const hiMat = makeOutline(PAL.highlight, 4);
  const hiBase = new THREE.Color(PAL.highlight);
  const hiAlt = new THREE.Color(PAL.cream);

  // Hull geometry: weld by position so split normals cannot open gaps.
  const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
  const hullOf = (geo: THREE.BufferGeometry) => {
    let h = hullCache.get(geo);
    if (!h) {
      const g = new THREE.BufferGeometry();
      // Plain float positions: a decoded GLB may carry quantised, normalised ints.
      const pos = geo.getAttribute('position');
      const f = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        f[i * 3] = pos.getX(i);
        f[i * 3 + 1] = pos.getY(i);
        f[i * 3 + 2] = pos.getZ(i);
      }
      g.setAttribute('position', new THREE.BufferAttribute(f, 3));
      if (geo.index) g.setIndex(geo.index);
      h = disposer.track(mergeVertices(g, 1e-4));
      h.computeVertexNormals();
      // The outline is pushed out on screen, so give the culling sphere a little room: a hull
      // that is just off screen still draws its sliver, one that is clearly off screen costs nothing.
      h.computeBoundingSphere();
      if (h.boundingSphere)
        h.boundingSphere.radius = h.boundingSphere.radius * 1.1 + 0.05;
      hullCache.set(geo, h);
    }
    return h;
  };
  const inkHulls: THREE.Mesh[] = [];
  const propHulls = new Set<THREE.Mesh>();
  let reduced = false;
  let inkOn = true;

  const hull = (mesh: THREE.Mesh, mat: THREE.Material) => {
    const o = new THREE.Mesh(hullOf(mesh.geometry), mat);
    o.raycast = () => {};
    o.userData.isOutline = true;
    o.frustumCulled = true;
    o.castShadow = false;
    o.receiveShadow = false;
    mesh.add(o);
    return o;
  };

  return {
    toon(color, opts = {}) {
      const key = `${color}:${opts.emissive ?? 0}:${opts.emissiveIntensity ?? 0}:${opts.side ?? 0}:${opts.roughness ?? -1}:${opts.metalness ?? -1}`;
      let m = toonCache.get(key);
      if (!m) {
        const isChrome = color === PAL.chromeCool || color === PAL.chrome;
        const isSteel = color === PAL.gunmetal;
        const shiny =
          isChrome ||
          isSteel ||
          opts.roughness !== undefined ||
          opts.metalness !== undefined;
        // Matte surfaces use the cheaper Lambert shader: the room is rough and diffuse, and the
        // fragment cost of full PBR on every wall pixel is what a software renderer chokes on.
        m = disposer.track(
          shiny
            ? new THREE.MeshStandardMaterial({
                color,
                roughness: opts.roughness ?? (isChrome ? 0.2 : 0.5),
                metalness: opts.metalness ?? (isChrome ? 1 : isSteel ? 0.6 : 0),
                emissive: opts.emissive ?? 0x000000,
                emissiveIntensity: opts.emissiveIntensity ?? 0,
                side: opts.side ?? THREE.FrontSide,
              })
            : new THREE.MeshLambertMaterial({
                color,
                emissive: opts.emissive ?? 0x000000,
                emissiveIntensity: opts.emissiveIntensity ?? 0,
                side: opts.side ?? THREE.FrontSide,
              }),
        );
        toonCache.set(key, m);
      }
      return m;
    },
    setTextures(sets) {
      texSets = sets;
    },
    getTextures() {
      return texSets;
    },
    textured(id, tint, opts = {}) {
      const key = `${id}:${tint}:${opts.roughness ?? -1}:${opts.side ?? 0}`;
      let m = texCache.get(key);
      if (!m) {
        const set = texSets[id];
        m = disposer.track(
          new THREE.MeshLambertMaterial({
            color: set ? tint : (opts.fallback ?? tint),
            side: opts.side ?? THREE.FrontSide,
            map: set?.diff ?? null,
            normalMap: set?.nor ?? null,
            aoMap: set?.arm ?? null,
          }),
        );
        if (set) m.userData.tileM = set.tileM;
        texCache.set(key, m);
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
    addInk(mesh, group = 'prop') {
      const o = hull(mesh, inkMat);
      if (group === 'prop') propHulls.add(o);
      o.visible = inkOn && !(reduced && group === 'prop');
      inkHulls.push(o);
    },
    setInkReduced(on) {
      reduced = on;
      for (const o of inkHulls) o.visible = inkOn && !(on && propHulls.has(o));
    },
    addHighlight(mesh) {
      const o = hull(mesh, hiMat);
      o.visible = false;
      o.renderOrder = 2;
      return o;
    },
    setResolution(w, h) {
      res.set(Math.max(1, w), Math.max(1, h));
      // Ink weight follows the render height so it reads the same on a phone and a desktop.
      inkMat.uniforms.uThick.value =
        1.2 + 0.9 * Math.min(2, Math.max(0.5, h / 1000));
    },
    setInkVisible(on) {
      inkOn = on;
      for (const o of inkHulls)
        o.visible = on && !(reduced && propHulls.has(o));
    },
    setHighlightPulse(v) {
      (hiMat.uniforms.uColor.value as THREE.Color).copy(hiBase).lerp(hiAlt, v);
    },
  };
}
