/*
 * The garage interior from /garage/models/room.glb: a generated Blender scene
 * (source: the room generator in the art source folder) with the lighting
 * baked into two lightmap atlases. Builds the same RoomHandle the procedural
 * room returns.
 *
 * The file carries its contract in names:
 * - material "<kind>__<atlas>": kind brick, concrete, wood (tiling textures the
 *   game already loads, tinted by vertex colour), vc (vertex colour times the
 *   art atlas), xtra (the same on a second atlas: posters and the jacket, drawn double sided), chrome
 *   (polished metal), paint (the candy red tool chest, clearcoat), glaze (glazed ceramic tiles: glossy and reflective like chrome on the high tier,
 *   merged into the props on the low tier), emit (unlit), decal (alpha), occ (never drawn).
 * - the lightmap sits in the emissive slot on the second UV set.
 * - nodes keep the names features look up (shutter, wash_hose_hook, poi_*...).
 * Everything is unlit and lightmapped, so the only dynamic lights left are the
 * two that light the bike.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../core/disposal.ts';
import type { MaterialKit, TextureId } from './materials.ts';
import { createPartFactory } from './build.ts';
import { POIS } from './layout.ts';
import { applyPreset } from './material-presets.ts';
import { ROOM_ANCHORS } from './anchors.ts';
import type { PoiNode, RoomHandle } from './room.ts';

export const ROOM_GLB_BYTES = 6636956;

const HALF_PI = Math.PI / 2;

/** Release everything a decoded GLB holds on the CPU and the GPU. */
export function disposeGltf(gltf: GLTF): void {
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mat)) {
        const tex = v as THREE.Texture | null;
        if (tex && tex.isTexture) tex.dispose();
      }
      mat.dispose();
    }
  });
}

/**
 * Fetch and decode the GLB. `onProgress` gets 0..1 from the bytes received.
 * The fetch stops with `signal`. A result that arrives after the abort is
 * disposed and the promise rejects, so nothing leaks into a closed game.
 */
export async function loadRoomGltf(
  url: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<GLTF> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  const total = Number(res.headers.get('content-length')) || ROOM_GLB_BYTES;
  let data: ArrayBuffer;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(Math.min(0.99, got / total));
    }
    const all = new Uint8Array(got);
    let at = 0;
    for (const c of chunks) {
      all.set(c, at);
      at += c.length;
    }
    data = all.buffer;
  } else {
    data = await res.arrayBuffer();
  }
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const base = url.slice(0, url.lastIndexOf('/') + 1);
  const gltf = await loader.parseAsync(data, base);
  if (signal?.aborted) {
    disposeGltf(gltf);
    throw new DOMException('Aborted', 'AbortError');
  }
  return gltf;
}

/** Plain colour that stands in for a tiling texture that did not load. */
const TILE_FALLBACK: Record<string, number> = {
  brick: 0x9b5a48,
  concrete: 0x8a8782,
  wood: 0x8a5a3c,
};

export interface RoomGlbOptions {
  /** Reflection map for the few polished metal props (high tier only). */
  env?: THREE.Texture | null;
}

/**
 * Build the handle. Throws when the file does not carry the node contract, so
 * the caller can fall back to the procedural room.
 */
export function buildRoomFromGltf(
  gltf: GLTF,
  kit: MaterialKit,
  disposer: Disposer,
  opts: RoomGlbOptions = {},
): RoomHandle {
  const root = new THREE.Group();
  root.name = 'room';
  root.userData.proxy = false;
  for (const c of [...gltf.scene.children]) root.add(c);
  const { part, camAnchor } = createPartFactory(kit, disposer);

  const meta = root.getObjectByName('room_meta');
  const lmScale = Number(meta?.userData.lm_scale ?? 8);
  // MeshBasicMaterial divides the lightmap by PI: put it back, then undo the bake's range scale.
  const lmIntensity = Math.PI * lmScale;

  /* ---------- materials, one per name ---------- */
  const sets = kit.getTextures();
  const made = new Map<string, THREE.Material>();
  const seenTex = new Set<THREE.Texture>();
  const own = <T extends THREE.Texture | null>(tex: T): T => {
    if (tex && !seenTex.has(tex)) {
      seenTex.add(tex);
      disposer.track(tex);
    }
    return tex;
  };
  // Glossy kinds: a lit, reflective material for the high tier and the flat lightmapped one for the low tier.
  type Gloss = 'chrome' | 'glaze' | 'paint';
  const isGloss = (k: string): k is Gloss =>
    k === 'chrome' || k === 'glaze' || k === 'paint';
  const glossLit: Partial<Record<Gloss, THREE.MeshPhysicalMaterial>> = {};
  const glossFlat: Partial<Record<Gloss, THREE.MeshBasicMaterial>> = {};

  const materialFor = (src: THREE.MeshStandardMaterial): THREE.Material => {
    const hit = made.get(src.name);
    if (hit) return hit;
    const [kind] = src.name.split('__');
    const atlas = own(src.map);
    const light = own(src.emissiveMap);
    if (atlas) atlas.anisotropy = 4;
    if (light) {
      // Lightmaps are smooth: no mip chain, so islands cannot bleed into each other at a distance.
      light.generateMipmaps = false;
      light.minFilter = THREE.LinearFilter;
      light.magFilter = THREE.LinearFilter;
      light.colorSpace = THREE.SRGBColorSpace;
      light.channel = 1;
      light.needsUpdate = true;
    }
    let m: THREE.Material;
    if (kind in TILE_FALLBACK) {
      const set = sets[kind as TextureId];
      m = new THREE.MeshBasicMaterial({
        color: set ? 0xffffff : TILE_FALLBACK[kind],
        map: set?.diff ?? null,
        aoMap: set?.arm ?? null,
        aoMapIntensity: 0.85,
        vertexColors: true,
        lightMap: light,
        lightMapIntensity: lmIntensity,
      });
    } else if (kind === 'emit') {
      m = new THREE.MeshBasicMaterial({
        map: atlas,
        vertexColors: true,
        toneMapped: false,
      });
    } else if (kind === 'decal') {
      m = new THREE.MeshBasicMaterial({
        map: atlas,
        color: 0xb8b2aa,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
    } else if (kind === 'occ') {
      m = new THREE.MeshBasicMaterial({ visible: false });
    } else {
      m = new THREE.MeshBasicMaterial({
        map: atlas,
        vertexColors: true,
        lightMap: light,
        lightMapIntensity: lmIntensity,
        // Leaves and cards are single faces.
        side:
          kind === 'vc' || kind === 'xtra' ? THREE.DoubleSide : THREE.FrontSide,
      });
      if (isGloss(kind)) {
        const glaze = kind === 'glaze';
        glossFlat[kind] = m as THREE.MeshBasicMaterial;
        // Glazed ceramic: a dielectric, very smooth surface. The reflection map gives the sheen and the soft
        // highlights of the room's light panels; the base colour stays the bake's.
        const lit = disposer.track(
          new THREE.MeshPhysicalMaterial({
            vertexColors: true,
            // The dynamic hemisphere fill adds light a basic material never gets: the glaze takes less of it.
            color: glaze ? 0xa8a8a8 : 0xffffff,
            metalness: glaze ? 0 : 0.82,
            roughness: glaze ? 0.2 : 0.32,
            // A clear glaze coat over the tile: sharp reflections of the room's light panels.
            clearcoat: glaze ? 1 : 0,
            clearcoatRoughness: 0.06,
            envMap: opts.env ?? null,
            envMapIntensity: glaze ? 2.4 : 0.9,
            lightMap: light,
            lightMapIntensity: lmIntensity,
          }),
        );
        if (kind === 'paint') {
          // Candy red tool chest: clearcoat over a slightly metallic base (a red tint in the reflections). The colour
          // factor keeps it as bright as the flat low tier: the glaze balance (0xa8 at env 2.4) with less env light
          // and 30 % metal (less diffuse) gives about 0xd0.
          lit.color.setHex(0xd0d0d0);
          lit.metalness = 0.3;
          lit.roughness = 0.34;
          lit.clearcoat = 1;
          lit.clearcoatRoughness = 0.05;
          // Panels and their chamfers share vertices in the GLB: face normals keep big panels flat in the reflection.
          lit.flatShading = true;
          applyPreset(lit, 'paint', { env: 1.6 });
        }
        lit.name = `${src.name}:lit`;
        glossLit[kind] = lit;
      }
    }
    m.name = src.name;
    disposer.track(m);
    made.set(src.name, m);
    return m;
  };

  const statics: THREE.Mesh[] = [];
  const chromeMeshes: THREE.Mesh[] = [];
  const glossKind = new Map<THREE.Mesh, Gloss>();
  let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial;
    disposer.track(m.geometry);
    disposer.track(src);
    const kind = src.name.split('__')[0];
    m.material = materialFor(src);
    m.castShadow = false;
    m.receiveShadow = false;
    if (kind === 'occ') {
      // Low poly stand in for the walls and the big furniture: line of sight and spray hits.
      m.visible = false;
      statics.push(m);
      return;
    }
    if (kind === 'decal') m.raycast = () => {};
    if (isGloss(kind)) {
      m.geometry.computeVertexNormals();
      chromeMeshes.push(m);
      glossKind.set(m, kind);
    }
    const idx = m.geometry.index;
    triangles +=
      (idx ? idx.count : m.geometry.getAttribute('position').count) / 3;
    if (m.name.startsWith('static_')) {
      m.matrixAutoUpdate = false;
      m.updateMatrix();
    }
  });
  root.userData.triangles = triangles;

  /* ---------- points of interest ---------- */
  const pois = new Map<string, PoiNode>();
  for (const def of POIS) {
    if (def.virtual) continue;
    const isStereo = def.id === 'stereo';
    const name = isStereo ? 'stereo' : `poi_${def.id}`;
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`room.glb has no node "${name}"`);
    let group: THREE.Group;
    if ((node as THREE.Mesh).isMesh) {
      // The feature API wants a group at the object's centre: wrap the single mesh.
      group = new THREE.Group();
      group.name = name;
      group.position.copy(node.position);
      node.name = `${name}_mesh`;
      node.position.set(0, 0, 0);
      (node.parent ?? root).add(group);
      group.add(node);
    } else {
      group = node as THREE.Group;
    }
    const meshes: THREE.Mesh[] = [];
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !m.userData.isOutline) {
        m.userData.poi = def.id;
        meshes.push(m);
      }
    });
    const hulls = meshes.map((m) => kit.addHighlight(m));
    pois.set(def.id, {
      id: def.id,
      group,
      meshes,
      setHighlight(on) {
        for (const h of hulls) h.visible = on;
      },
    });
    camAnchor(root, `cam_${def.id}`, def.cam, def.at);
  }

  /* ---------- draw call budget: one prop mesh draws the small named pieces too ---------- */
  // The points of interest, the stereo, the hose coil and the lamp head share the prop material. They
  // stay in the scene as pick targets with their names, highlight hulls and positions, but an invisible
  // material: their triangles are drawn by `static_props`. A feature that wants to MOVE one of them must
  // give it a visible material again (userData.drawnBy says who draws it). Unlit pieces (bulbs, screens,
  // window) join through a lightmap texel of constant light, and on the low tier the polished metal
  // joins as well.
  const props = root.getObjectByName('static_props') as THREE.Mesh | null;
  const emitMesh = root.getObjectByName('static_emit') as THREE.Mesh | null;
  let propsHigh: THREE.BufferGeometry | null = null;
  let propsLow: THREE.BufferGeometry | null = null;
  const emitUv = meta?.userData.emit_uv as number[] | undefined;
  if (props) {
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(props.matrixWorld).invert();
    const rel = (m: THREE.Mesh) =>
      new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    const proxies: THREE.Mesh[] = [];
    for (const p of pois.values())
      for (const m of p.meshes)
        if (m.material === props.material && m.name !== 'stereo_display')
          proxies.push(m);
    for (const name of ['wash_hose_coil', 'dry_lamp_head']) {
      const m = root.getObjectByName(name) as THREE.Mesh | null;
      if (m?.isMesh && m.material === props.material) proxies.push(m);
    }
    const base = [props, ...proxies].map((m) => floatCopy(m.geometry, rel(m)));
    if (emitMesh && emitUv) {
      const g = floatCopy(emitMesh.geometry, rel(emitMesh));
      const uv1 = g.getAttribute('uv1') as THREE.BufferAttribute;
      for (let i = 0; i < uv1.count; i++) uv1.setXY(i, emitUv[0], emitUv[1]);
      base.push(g);
    }
    const metal = chromeMeshes.map((m) => floatCopy(m.geometry, rel(m)));
    const high = mergeGeometries(base, false);
    const low = mergeGeometries([...base, ...metal], false);
    for (const g of [...base, ...metal]) g.dispose();
    if (high && low) {
      propsHigh = disposer.track(high);
      propsLow = disposer.track(low);
      props.geometry = propsHigh;
      const pick = disposer.track(
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      pick.name = 'pick_only';
      for (const m of proxies) {
        m.material = pick;
        m.userData.drawnBy = 'static_props';
      }
      if (emitMesh && emitUv) emitMesh.visible = false;
    } else {
      high?.dispose();
      low?.dispose();
    }
  }

  // The same for the points of interest that carry a photo texture (the notebook and the shelf mug): their
  // triangles are drawn by `static_xtra` (posters, jacket and the bench props share one atlas and one call).
  const xtra = root.getObjectByName('static_xtra') as THREE.Mesh | null;
  if (xtra) {
    root.updateMatrixWorld(true);
    const invX = new THREE.Matrix4().copy(xtra.matrixWorld).invert();
    const proxiesX: THREE.Mesh[] = [];
    for (const p of pois.values())
      for (const m of p.meshes)
        if (m.material === xtra.material) proxiesX.push(m);
    // Review B45G: named pieces that are GLB props (hose coil, lamp head, stereo body) are drawn by `static_xtra` too.
    for (const name of ['wash_hose_coil', 'dry_lamp_head', 'stereo_body', 'wash_switch_plate']) {
      const m = root.getObjectByName(name) as THREE.Mesh | null;
      if (m?.isMesh && m.material === xtra.material && !proxiesX.includes(m))
        proxiesX.push(m);
    }
    if (proxiesX.length) {
      const parts = [xtra, ...proxiesX].map((m) =>
        floatCopy(
          m.geometry,
          new THREE.Matrix4().multiplyMatrices(invX, m.matrixWorld),
        ),
      );
      const merged = mergeGeometries(parts, false);
      for (const g of parts) g.dispose();
      if (merged) {
        xtra.geometry = disposer.track(merged);
        const pickX = disposer.track(
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        pickX.name = 'pick_only';
        for (const m of proxiesX) {
          m.material = pickX;
          m.userData.drawnBy = 'static_xtra';
        }
      }
    }
  }

  /* ---------- contract ---------- */
  const missing = ROOM_ANCHORS.filter((n) => !root.getObjectByName(n));
  if (missing.length)
    throw new Error(`room.glb is missing nodes: ${missing.join(', ')}`);

  /* ---------- stereo display ---------- */
  const display = root.getObjectByName('stereo_display') as THREE.Mesh | null;
  const idleMat = display?.material as THREE.Material | undefined;
  const playingMat = disposer.track(
    new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false }),
  );

  /* ---------- the warm spill under the door: kept as a node for the door animation ---------- */
  const strip = root.getObjectByName('door_light_strip');
  const spill = part(
    root,
    new THREE.PlaneGeometry(3.4, 0.9),
    disposer.track(
      new THREE.MeshBasicMaterial({
        color: 0xf3c56b,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      }),
    ),
    {
      name: 'door_light_spill',
      pos: [0, 0.012, (strip?.position.z ?? -4.47) + 0.47],
      rot: [-HALF_PI, 0, 0],
      shadow: false,
    },
  );
  spill.raycast = () => {};
  spill.receiveShadow = false;
  // The glow itself is baked into the floor. The plane only matters once the door moves.
  spill.visible = false;

  /* ---------- lights: only the bike is lit dynamically ---------- */
  const key = new THREE.SpotLight(0xffc68e, 70, 0, 0.72, 0.95, 2);
  key.position.set(0, 2.73, 0);
  key.target.position.set(0, 0.4, 0);
  root.add(key, key.target);
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 6;
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.03;
  key.shadow.radius = 4;
  disposer.add(() => key.shadow.map?.dispose());
  // Cool sky from the window side, warm bounce from the floor.
  const fill = new THREE.HemisphereLight(0xb4c6d8, 0x5a4636, 4.2);
  fill.name = 'bike_fill';
  root.add(fill);

  // High tier: the floor is unlit, so a shadow only plane catches the bike's shadow.
  const catcher = part(
    root,
    new THREE.PlaneGeometry(3.4, 4.4),
    disposer.track(new THREE.ShadowMaterial({ opacity: 0.5 })),
    {
      name: 'shadow_catcher',
      pos: [0, 0.009, 0],
      rot: [-HALF_PI, 0, 0],
      shadow: false,
    },
  );
  catcher.receiveShadow = true;
  catcher.raycast = () => {};
  catcher.visible = false;

  // Low tier: a soft blob instead of a shadow map.
  const blobCanvas = document.createElement('canvas');
  blobCanvas.width = blobCanvas.height = 128;
  const bctx = blobCanvas.getContext('2d');
  if (bctx) {
    const g = bctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(0,0,0,0.6)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, 128, 128);
  }
  const blobTex = disposer.track(new THREE.CanvasTexture(blobCanvas));
  blobTex.colorSpace = THREE.SRGBColorSpace;
  const blob = part(
    root,
    new THREE.PlaneGeometry(1.2, 2.7),
    disposer.track(
      new THREE.MeshBasicMaterial({
        map: blobTex,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    ),
    {
      name: 'contact_shadow',
      pos: [0, 0.014, 0.02],
      rot: [-HALF_PI, 0, 0],
      shadow: false,
    },
  );
  blob.raycast = () => {};
  blob.receiveShadow = false;
  blob.visible = false;

  return {
    root,
    statics,
    pois,
    find: (name) => root.getObjectByName(name) ?? null,
    setStereoPlaying(on) {
      if (display && idleMat) display.material = on ? playingMat : idleMat;
    },
    lights: {
      key,
      setShadows(on) {
        key.castShadow = on;
        catcher.visible = on;
        blob.visible = !on;
        // The same switch is the quality tier: polished metal gets real reflections on the high one.
        const lit = !!(on && opts.env);
        if (props && propsHigh && propsLow) {
          props.geometry = lit ? propsHigh : propsLow;
          for (const m of chromeMeshes) m.visible = lit;
        }
        for (const m of chromeMeshes) {
          const kind = glossKind.get(m) as Gloss;
          const mat = (lit ? glossLit[kind] : null) ?? glossFlat[kind];
          if (mat) m.material = mat;
        }
      },
    },
  };
}

/** Float copy of a (possibly quantised) geometry, moved by `matrix`: position, both UV sets, colour. */
function floatCopy(
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const count = geo.getAttribute('position').count;
  for (const [name, size] of [
    ['position', 3],
    ['uv', 2],
    ['uv1', 2],
    ['color', 3],
  ] as const) {
    const src = geo.getAttribute(name);
    const f = new Float32Array(count * size);
    if (src)
      for (let i = 0; i < count; i++) {
        f[i * size] = src.getX(i);
        f[i * size + 1] = src.getY(i);
        if (size === 3) f[i * size + 2] = src.getZ(i);
      }
    else if (name === 'color') f.fill(1);
    out.setAttribute(name, new THREE.BufferAttribute(f, size));
  }
  if (geo.index) out.setIndex(geo.index.clone());
  out.applyMatrix4(matrix);
  return out;
}
