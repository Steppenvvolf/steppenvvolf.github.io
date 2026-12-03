/*
 * Everything the game downloads before the first frame: the bike GLB, the room
 * GLB and the room textures. Progress is the real share of bytes received
 * (sizes from the asset register), never a timer.
 */
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import {
  BIKE_GLB_BYTES,
  BIKE_LOD1_GLB_BYTES,
  loadBikeGltf,
} from './bike-glb.ts';
import type { QualityTier } from '../core/quality.ts';
import { ROOM_GLB_BYTES, disposeGltf, loadRoomGltf } from './room-glb.ts';
import { TEXTURE_FILES, loadRoomTextures } from './textures.ts';
import {
  PROP_GLB_TOTAL_BYTES,
  disposePropScenes,
  loadPropScenes,
  setPropScenes,
} from './prop-glb.ts';
import type { TextureId, TextureSet } from './materials.ts';
import { loadOverrides } from './overrides.ts';
import type { OverridePack } from './overrides.ts';

export interface GameAssets {
  /** null when the GLB failed: the game then builds the procedural proxy. */
  bike: GLTF | null;
  bikeError: unknown;
  /** null when the GLB failed: the game then builds the procedural room. */
  room: GLTF | null;
  roomError: unknown;
  textures: Partial<Record<TextureId, TextureSet>>;
  failedTextures: string[];
  /** Packing bench props that did not load (the feature builds the coded model for these). */
  failedProps: string[];
  /** Code-built model overrides from /garage/models/overrides/manifest.json (empty when the manifest is). */
  overrides: OverridePack;
}

const TEXTURE_BYTES = Object.values(TEXTURE_FILES).reduce(
  (n, t) => n + t.bytes,
  0,
);

export async function loadGameAssets(
  base: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  tier: QualityTier = 'high',
): Promise<GameAssets> {
  // The low tier downloads the light bike file (same node names, so nothing else changes).
  const low = tier === 'low';
  const bikeTotal = low ? BIKE_LOD1_GLB_BYTES : BIKE_GLB_BYTES;
  const total = bikeTotal + ROOM_GLB_BYTES + TEXTURE_BYTES + PROP_GLB_TOTAL_BYTES;
  let bikeBytes = 0;
  let roomBytes = 0;
  let texBytes = 0;
  let propBytes = 0;
  const report = () =>
    onProgress(Math.min(1, (bikeBytes + roomBytes + texBytes + propBytes) / total));
  report();

  const bikeP = loadBikeGltf(
    `${base}models/${low ? 'bike-lod1.glb' : 'bike.glb'}`,
    (f) => {
      bikeBytes = f * bikeTotal;
      report();
    },
    signal,
  )
    .then((gltf) => ({ gltf, error: null as unknown }))
    .catch((error: unknown) => ({ gltf: null, error }));
  const roomP = loadRoomGltf(
    `${base}models/room.glb`,
    (f) => {
      roomBytes = f * ROOM_GLB_BYTES;
      report();
    },
    signal,
  )
    .then((gltf) => ({ gltf, error: null as unknown }))
    .catch((error: unknown) => ({ gltf: null, error }));
  const texP = loadRoomTextures(
    base,
    (n) => {
      texBytes += n;
      report();
    },
    signal,
  );
  const propP = loadPropScenes(
    base,
    (n) => {
      propBytes += n;
      report();
    },
    signal,
  );
  const overP = loadOverrides(base, signal);
  const [b, r, t, pr, overrides] = await Promise.all([bikeP, roomP, texP, propP, overP]);
  if (signal?.aborted) {
    // Exit during loading: the caller ignores the result, so release it here.
    if (r.gltf) disposeGltf(r.gltf);
    if (b.gltf) disposeGltf(b.gltf);
    disposePropScenes(pr.scenes);
    for (const set of Object.values(t.sets))
      for (const tex of [set.diff, set.nor, set.arm]) tex.dispose();
    throw new DOMException('Aborted', 'AbortError');
  }
  onProgress(1);
  setPropScenes(pr.scenes);
  return {
    bike: b.gltf,
    bikeError: b.error,
    room: r.gltf,
    roomError: r.error,
    textures: t.sets,
    failedTextures: t.failed,
    failedProps: pr.failed,
    overrides,
  };
}
