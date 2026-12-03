/*
 * Test helper: load a game GLB in plain Node (no DOM, no WebGL). Images are
 * stripped from the glTF JSON before three's GLTFLoader parses it (the image
 * loaders need a browser), the meshopt streams are decoded with the same
 * decoder the game uses. Geometry, node names, extras and transforms come out
 * exactly as in the browser. Never imported by the game.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

interface GltfJson {
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  materials?: Record<string, unknown>[];
  textures?: unknown[];
  images?: unknown[];
  samplers?: unknown[];
}

const TEXTURE_KEYS = [
  'baseColorTexture',
  'metallicRoughnessTexture',
  'normalTexture',
  'occlusionTexture',
  'emissiveTexture',
  'clearcoatTexture',
  'clearcoatRoughnessTexture',
  'clearcoatNormalTexture',
  'sheenColorTexture',
  'sheenRoughnessTexture',
  'specularTexture',
  'specularColorTexture',
  'transmissionTexture',
  'thicknessTexture',
  'iridescenceTexture',
  'iridescenceThicknessTexture',
  'anisotropyTexture',
];

/** Remove every texture reference from a material (and its extensions), recursively. */
function stripTextures(o: unknown): void {
  if (!o || typeof o !== 'object') return;
  const rec = o as Record<string, unknown>;
  for (const k of TEXTURE_KEYS) delete rec[k];
  for (const v of Object.values(rec)) stripTextures(v);
}

/** Copy of a GLB with images, textures and samplers removed from its JSON chunk. */
export function glbWithoutImages(buf: Uint8Array): ArrayBuffer {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB');
  let at = 12;
  let json: GltfJson | null = null;
  let bin: Uint8Array | null = null;
  while (at < buf.byteLength) {
    const len = dv.getUint32(at, true);
    const type = dv.getUint32(at + 4, true);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === CHUNK_BIN) bin = body;
    at += 8 + len;
  }
  if (!json) throw new Error('GLB without a JSON chunk');
  for (const m of json.materials ?? []) stripTextures(m);
  delete json.textures;
  delete json.images;
  delete json.samplers;
  const drop = new Set(['EXT_texture_webp', 'KHR_texture_basisu', 'KHR_texture_transform']);
  json.extensionsUsed = (json.extensionsUsed ?? []).filter((e) => !drop.has(e));
  json.extensionsRequired = (json.extensionsRequired ?? []).filter(
    (e) => !drop.has(e),
  );
  let text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (n: number) => (4 - (n % 4)) % 4;
  const jsonLen = text.length + pad(text.length);
  const binLen = bin ? bin.length + pad(bin.length) : 0;
  const total = 12 + 8 + jsonLen + (bin ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  o.setUint32(0, GLB_MAGIC, true);
  o.setUint32(4, 2, true);
  o.setUint32(8, total, true);
  o.setUint32(12, jsonLen, true);
  o.setUint32(16, CHUNK_JSON, true);
  out.set(text, 20);
  for (let i = text.length; i < jsonLen; i++) out[20 + i] = 0x20;
  if (bin) {
    const b = 20 + jsonLen;
    o.setUint32(b, binLen, true);
    o.setUint32(b + 4, CHUNK_BIN, true);
    out.set(bin, b + 8);
  }
  text = new Uint8Array(0);
  return out.buffer;
}

/** Parse a GLB file's bytes into a three.js scene without textures. */
export async function parseGlbHeadless(bytes: Uint8Array): Promise<GLTF> {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(glbWithoutImages(bytes), '');
  gltf.scene.updateMatrixWorld(true);
  return gltf;
}

/** Bike root (the `bike` node, as buildBikeFromGltf takes it). */
export function bikeRoot(gltf: GLTF): THREE.Object3D {
  return gltf.scene.getObjectByName('bike') ?? gltf.scene;
}
