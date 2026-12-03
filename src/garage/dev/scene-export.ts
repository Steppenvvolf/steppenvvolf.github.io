/*
 * DEV ONLY. Exports the live game world as one GLB for the Blender round trip (docs/garage/ASSET-ROUNDTRIP.md).
 *
 * Loaded by game.ts through a dynamic import behind `import.meta.env.DEV && ?export=scene`, so the production
 * build contains neither this file nor three's GLTFExporter. tools/garage-scene/export.mjs drives it: it opens
 * /garage/?export=scene in headless Chromium, waits for the download of garage-scene.glb, and reads
 * window.__garageSceneExport for the report.
 *
 * What goes out: every visible-or-hidden-by-state mesh of the world (room, bike, props, code-built props).
 * What stays out: lights, cameras, ink and highlight hulls, pick boxes (material.visible = false), occluders,
 * shader materials (mirror reflectors, particles, streams), points, sprites, lines and anything named like a
 * ghost, ring, beacon or collider. Node names and userData are kept. Every top-level node, and every node whose
 * own file differs from its parent's, gets userData.source: `room`, `bike`, `prop:<file>` or `code:<module>:<name>`.
 */
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { skipReason } from '../world/scene-rules.ts';
import { nameAnonymousRoots } from '../world/overrides.ts';
import { POIS } from '../world/layout.ts';

export interface SceneExportInput {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  room: THREE.Object3D;
  bike: THREE.Object3D;
}

export interface SceneExportReport {
  done: boolean;
  bytes: number;
  topLevel: { name: string; source: string; meshes: number; tris: number }[];
  skipped: Record<string, number>;
  failed: string[];
  /** Per-item GLBs for the code-built roots (download names: <root>.glb with a `code-built__` prefix). */
  codeBuilt: string[];
  lights: number;
  cameras: string[];
  error?: string;
}

/** Code-built root name (prefix) -> the module that builds it. Unknown roots are reported as `code:unknown:<name>`. */
const MODULE_BY_PREFIX: [RegExp, string][] = [
  [/^oil_|^oil$|^drain_/, 'oil-props'],
  [/^shelf_bottles|^bottle/, 'bottles-props'],
  [/^pack_|^flask_station|^station_/, 'pack-props'],
  [/^tool_cart|^cart/, 'toolcart'],
  [/^balls?($|_)/, 'balls'],
  [/^route_/, 'route'],
  [/^air_/, 'air-props'],
  [/^fd_|^final/, 'finaldrive-props'],
  [/^depart_|^outside|^sun|^cockpit|^hands?_/, 'depart-world'],
  [/^plug|^pl_/, 'plugs-props'],
  [/^safety|^valve|^gauge|^fire_|^ext_|^s2_/, 'safety-props'],
  [/^equip|^rack|^peg|^board|^rail/, 'equip'],
  [/^wash_/, 'wash'],
  [/^dry_|^led|^halo/, 'dry'],
  [/^svc_|^kit_/, 'svc-kit'],
  [/^tray|^task_/, 'task-kit'],
];

/**
 * glTF has no light map slot. The room's baked lighting rides in `lightMap` (second UV set), so it goes out in the
 * emissive slot of a standard material (same texture, channel 1, same intensity). import_scene.py turns that back
 * into "base colour x light map" in Blender. Other materials pass through.
 */
const materialCache = new Map<THREE.Material, THREE.Material>();
function exportMaterial(m: THREE.Material): THREE.Material {
  const src = m as THREE.MeshBasicMaterial;
  if (!src.lightMap) return m;
  let out = materialCache.get(m);
  if (!out) {
    out = new THREE.MeshStandardMaterial({
      name: m.name,
      color: src.color,
      map: src.map,
      vertexColors: src.vertexColors,
      side: src.side,
      transparent: m.transparent,
      alphaTest: m.alphaTest,
      roughness: 1,
      metalness: 0,
      emissive: 0xffffff,
      emissiveMap: src.lightMap,
      emissiveIntensity: src.lightMapIntensity,
    });
    out.userData.lightmapped = true;
    materialCache.set(m, out);
  }
  return out;
}

function moduleFor(name: string): string {
  for (const [re, mod] of MODULE_BY_PREFIX) if (re.test(name)) return mod;
  return 'unknown';
}

function countTris(o: THREE.Object3D): { meshes: number; tris: number } {
  let meshes = 0;
  let tris = 0;
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    tris += (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
  });
  return { meshes, tris: Math.round(tris) };
}

/** Build the export tree: a pruned copy (shared geometry and materials) of the real scene. */
function buildExportScene(input: SceneExportInput, skipped: Record<string, number>): THREE.Scene {
  const out = new THREE.Scene();
  out.name = 'garage-scene';
  out.userData.units = 'm';
  out.userData.axes = 'three.js Y-up, -Z north, game frame';

  const lightAims: [THREE.Object3D, THREE.Vector3][] = [];
  const copy = (o: THREE.Object3D, inherited: string, top: boolean, prevModule = 'unknown'): THREE.Object3D | null => {
    const light = o as THREE.Light;
    if (light.isLight) {
      if (!(o as THREE.DirectionalLight).isDirectionalLight && !(o as THREE.PointLight).isPointLight && !(o as THREE.SpotLight).isSpotLight) {
        // Hemisphere and ambient fill have no glTF form: they go into the scene extras (environment) instead.
        skipped['light-fill'] = (skipped['light-fill'] ?? 0) + 1;
        return null;
      }
    }
    const why = light.isLight ? null : skipReason(o);
    if (why) {
      skipped[why] = (skipped[why] ?? 0) + 1;
      return null;
    }
    const c = o.clone(false);
    c.name = o.name;
    c.visible = true;
    c.userData = { ...o.userData };
    if (!o.visible) c.userData.gameVisible = false;
    let src = inherited;
    if (o === input.room) src = 'room';
    else if (o === input.bike) src = 'bike';
    else if (typeof o.userData.glbSource === 'string') {
      src = o.userData.glbSource;
      // The decoded scene of a prop file is called 'Scene' or nothing: call it after the file so Blender shows what it is.
      if (!c.name || c.name === 'Scene') c.name = `prop_${src.replace(/^prop:/, '').replace(/\.glb$/, '').replace(/[\\/]/g, '_')}`;
    }
    else if (top && light.isLight) src = 'light';
    else if (top) src = `code:${moduleFor(o.name) === 'unknown' ? prevModule : moduleFor(o.name)}:${o.name}`;
    delete c.userData.glbSource;
    const cm = c as THREE.Mesh;
    if (cm.isMesh)
      cm.material = Array.isArray(cm.material) ? cm.material.map(exportMaterial) : exportMaterial(cm.material);
    if (light.isLight) {
      const tgt = (o as THREE.DirectionalLight).target;
      if (tgt) lightAims.push([c, tgt.getWorldPosition(new THREE.Vector3())]);
      c.userData.lightKind = (o as THREE.Light).type;
    }
    if (top || src !== inherited) c.userData.source = src;
    for (const ch of o.children) {
      const cc = copy(ch, src, false);
      if (cc) c.add(cc);
    }
    return c;
  };

  // Top-level nodes the code never named get a stable name from their build order (same rule as nameAnonymousRoots).
  nameAnonymousRoots(input.scene);
  let prevModule = 'unknown';
  for (const ch of input.scene.children) {
    // Focus anchors (cam_*) are plain Object3Ds: they become real glTF cameras.
    if (/^cam_/.test(ch.name) && !(ch as THREE.Camera).isCamera && !countTris(ch).meshes) {
      const c = new THREE.PerspectiveCamera(input.camera.fov, input.camera.aspect, 0.05, 100);
      c.name = ch.name;
      ch.updateWorldMatrix(true, false);
      ch.matrixWorld.decompose(c.position, c.quaternion, c.scale);
      c.userData.source = 'camera';
      out.add(c);
      continue;
    }
    const cc = copy(ch, '', true, prevModule);
    if (cc) {
      out.add(cc);
      const m = /^code:([^:]+):/.exec(String(cc.userData.source));
      if (m && m[1] !== 'unknown') prevModule = m[1];
    }
  }
  out.updateMatrixWorld(true);
  // three aims directional and spot lights at a target object; glTF aims them down the node's -Z. Bake the aim in.
  for (const [l, target] of lightAims) {
    l.lookAt(target);
  }
  out.updateMatrixWorld(true);

  // Fill lights and the look of the browser view travel as scene extras, for the Blender world.
  const fills: Record<string, unknown>[] = [];
  input.scene.traverse((o) => {
    const h = o as THREE.HemisphereLight;
    const a = o as THREE.AmbientLight;
    if (h.isHemisphereLight)
      fills.push({ kind: 'hemisphere', sky: h.color.getHexString(), ground: h.groundColor.getHexString(), intensity: h.intensity, visible: o.visible });
    else if (a.isAmbientLight) fills.push({ kind: 'ambient', color: a.color.getHexString(), intensity: a.intensity, visible: o.visible });
  });
  const bg = input.scene.background as THREE.Color | THREE.Texture | null;
  out.userData.environment = {
    fills,
    toneMapping: input.renderer.toneMapping,
    exposure: input.renderer.toneMappingExposure,
    background: bg && (bg as THREE.Color).isColor ? (bg as THREE.Color).getHexString() : null,
    note: 'The game reflection map is a procedural PMREM room; Blender gets a world built from the fill lights.',
  };

  // Cameras: the player's start view, and one per task focus point (named after the task).
  const cam = input.camera;
  const mk = (name: string, pos: THREE.Vector3, look: THREE.Vector3 | null): void => {
    const c = new THREE.PerspectiveCamera(cam.fov, cam.aspect, 0.05, 100);
    c.name = name;
    c.position.copy(pos);
    if (look) c.lookAt(look);
    else c.quaternion.copy(cam.getWorldQuaternion(new THREE.Quaternion()));
    c.userData.source = 'camera';
    out.add(c);
  };
  mk('cam_start', cam.getWorldPosition(new THREE.Vector3()), null);
  for (const p of POIS) mk(`cam_${p.id}`, new THREE.Vector3(...p.cam), new THREE.Vector3(...p.at));
  return out;
}

function tuneTextures(root: THREE.Object3D, maxSize: number): void {
  void maxSize;
  // Opaque maps go out as JPEG (the lightmaps would be tens of MB of PNG). A texture that any alpha material
  // samples (the decals share the room atlas) stays PNG, or its alpha channel is lost.
  const alphaTex = new Set<THREE.Texture>();
  const all = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const alpha = mat.transparent || (mat as THREE.MeshStandardMaterial).alphaTest > 0;
      for (const v of Object.values(mat)) {
        const t = v as THREE.Texture | null;
        if (!t || !t.isTexture) continue;
        all.add(t);
        if (alpha) alphaTex.add(t);
      }
    }
  });
  for (const t of all) t.userData.mimeType = alphaTex.has(t) ? 'image/png' : 'image/jpeg';
}

function parse(exporter: GLTFExporter, root: THREE.Object3D): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    exporter.parse(
      root,
      (res) => resolve(res as ArrayBuffer),
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
      { binary: true, onlyVisible: false, includeCustomExtensions: false, maxTextureSize: 4096 },
    );
  });
}

function download(buf: ArrayBuffer, name: string): void {
  const url = URL.createObjectURL(new Blob([buf], { type: 'model/gltf-binary' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function countKind(root: THREE.Object3D, flag: string): number {
  let n = 0;
  root.traverse((o) => {
    if ((o as unknown as Record<string, unknown>)[flag]) n++;
  });
  return n;
}

function nodeCount(scene: THREE.Scene): number {
  let n = 0;
  scene.traverse(() => n++);
  return n;
}

/** Wait until the scene stops growing (lazy GLBs such as the bottles arrive after the game is built), then export. */
export function exportSceneWhenSettled(input: SceneExportInput): void {
  const host = globalThis as unknown as { __garageSceneExport?: SceneExportReport };
  host.__garageSceneExport = { done: false, bytes: 0, topLevel: [], skipped: {}, failed: [], codeBuilt: [], lights: 0, cameras: [] };
  const started = performance.now();
  let last = -1;
  let stable = 0;
  const timer = setInterval(() => {
    const n = nodeCount(input.scene);
    stable = n === last ? stable + 1 : 0;
    last = n;
    if (stable < 6 || performance.now() - started < 4000) return;
    clearInterval(timer);
    void run(input, host.__garageSceneExport!);
  }, 500);
}

async function run(input: SceneExportInput, report: SceneExportReport): Promise<void> {
  try {
    const skipped: Record<string, number> = {};
    const out = buildExportScene(input, skipped);
    tuneTextures(out, 4096);
    report.skipped = skipped;
    report.topLevel = out.children.map((c) => ({
      name: c.name,
      source: String(c.userData.source),
      ...countTris(c),
    }));
    const exporter = new GLTFExporter();
    let buf: ArrayBuffer;
    try {
      buf = await parse(exporter, out);
    } catch (err) {
      // One broken object must not lose the rest: drop top-level nodes that cannot be exported on their own.
      report.error = `whole-scene export failed (${String(err)}); retrying per object`;
      for (const c of [...out.children]) {
        try {
          await parse(exporter, new THREE.Scene().add(c.clone(true)));
        } catch {
          report.failed.push(c.name);
          out.remove(c);
        }
      }
      buf = await parse(exporter, out);
    }
    report.bytes = buf.byteLength;
    download(buf, 'garage-scene.glb');
    // One GLB per code-built root, in the root's LOCAL frame (root transform reset, children and names intact).
    // These are the drop-in originals for the override loader (public/garage/models/overrides).
    for (const c of out.children) {
      if (!String(c.userData.source).startsWith('code:') || !countTris(c).meshes) continue;
      try {
        const item = c.clone(true);
        item.position.set(0, 0, 0);
        item.quaternion.identity();
        item.scale.set(1, 1, 1);
        const one = new THREE.Scene();
        one.name = c.name;
        one.add(item);
        one.updateMatrixWorld(true);
        const b = await parse(exporter, one);
        report.codeBuilt.push(c.name);
        download(b, `code-built__${c.name}.glb`);
        await new Promise((r) => setTimeout(r, 150));
      } catch (err) {
        report.failed.push(`${c.name}: ${String(err)}`);
      }
    }
    report.lights = countKind(out, 'isLight');
    report.cameras = out.children.filter((c) => (c as THREE.Camera).isCamera).map((c) => c.name);
    report.done = true;
  } catch (err) {
    report.error = String(err);
    report.done = true;
  }
}
