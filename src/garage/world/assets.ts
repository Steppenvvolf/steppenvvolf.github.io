/*
 * Everything the game downloads before the first frame: the bike GLB and the
 * room textures. Progress is the real share of bytes received (bike 605 KB,
 * textures from the register), never a timer.
 */
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BIKE_GLB_BYTES, loadBikeGltf } from './bike-glb.ts';
import { TEXTURE_FILES, loadRoomTextures } from './textures.ts';
import type { TextureId, TextureSet } from './materials.ts';

export interface GameAssets {
  /** null when the GLB failed: the game then builds the procedural proxy. */
  bike: GLTF | null;
  bikeError: unknown;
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
  const total = BIKE_GLB_BYTES + TEXTURE_BYTES;
  let bikeBytes = 0;
  let texBytes = 0;
  const report = () => onProgress(Math.min(1, (bikeBytes + texBytes) / total));
  report();

  const bikeP = loadBikeGltf(`${base}models/bike.glb`, (f) => {
    bikeBytes = f * BIKE_GLB_BYTES;
    report();
  })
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
  const [b, t] = await Promise.all([bikeP, texP]);
  onProgress(1);
  return {
    bike: b.gltf,
    bikeError: b.error,
    textures: t.sets,
    failedTextures: t.failed,
  };
}
