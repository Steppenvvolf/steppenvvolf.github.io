/*
 * Everything the game downloads before the first frame: the bike GLB, the room
 * GLB and the room textures. Progress is the real share of bytes received
 * (sizes from the asset register), never a timer.
 */
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BIKE_GLB_BYTES, loadBikeGltf } from './bike-glb.ts';
import { ROOM_GLB_BYTES, disposeGltf, loadRoomGltf } from './room-glb.ts';
import { TEXTURE_FILES, loadRoomTextures } from './textures.ts';
import type { TextureId, TextureSet } from './materials.ts';

export interface GameAssets {
  /** null when the GLB failed: the game then builds the procedural proxy. */
  bike: GLTF | null;
  bikeError: unknown;
  /** null when the GLB failed: the game then builds the procedural room. */
  room: GLTF | null;
  roomError: unknown;
  textures: Partial<Record<TextureId, TextureSet>>;
  failedTextures: string[];
}

const TEXTURE_BYTES = Object.values(TEXTURE_FILES).reduce(
  (n, t) => n + t.bytes,
  0,
);

export async function loadGameAssets(
  base: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<GameAssets> {
  const total = BIKE_GLB_BYTES + ROOM_GLB_BYTES + TEXTURE_BYTES;
  let bikeBytes = 0;
  let roomBytes = 0;
  let texBytes = 0;
  const report = () =>
    onProgress(Math.min(1, (bikeBytes + roomBytes + texBytes) / total));
  report();

  const bikeP = loadBikeGltf(
    `${base}models/bike.glb`,
    (f) => {
      bikeBytes = f * BIKE_GLB_BYTES;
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
  const [b, r, t] = await Promise.all([bikeP, roomP, texP]);
  if (signal?.aborted) {
    // Exit during loading: the caller ignores the result, so release it here.
    if (r.gltf) disposeGltf(r.gltf);
    if (b.gltf) disposeGltf(b.gltf);
    for (const set of Object.values(t.sets))
      for (const tex of [set.diff, set.nor, set.arm]) tex.dispose();
    throw new DOMException('Aborted', 'AbortError');
  }
  onProgress(1);
  return {
    bike: b.gltf,
    bikeError: b.error,
    room: r.gltf,
    roomError: r.error,
    textures: t.sets,
    failedTextures: t.failed,
  };
}
