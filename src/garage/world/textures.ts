/*
 * Room textures: four CC0 Poly Haven sets at 1K, stored as WebP in
 * public/garage/textures/ (register: docs/garage/ASSETS.md). Each set is a
 * diffuse (sRGB), a GL normal map and an ARM map (R ambient occlusion, G
 * roughness, B metalness), which three reads straight from one texture.
 * Loading never throws: a set that fails simply leaves the room on plain
 * colours.
 */
import * as THREE from 'three';
import type { TextureId, TextureSet } from './materials.ts';

/** Real size of one tile in metres, from the source dimensions. */
export const TEXTURE_FILES: Record<
  TextureId,
  { file: string; tileM: number; bytes: number }
> = {
  brick: { file: 'brick', tileM: 1.4, bytes: 517452 },
  concrete: { file: 'concrete', tileM: 3, bytes: 167888 },
  wood: { file: 'wood', tileM: 0.55, bytes: 339362 },
  metal: { file: 'metal', tileM: 2, bytes: 215726 },
};

export interface TextureLoadResult {
  sets: Partial<Record<TextureId, TextureSet>>;
  failed: string[];
}

export async function loadRoomTextures(
  base: string,
  onBytes: (deltaBytes: number) => void,
  signal?: AbortSignal,
): Promise<TextureLoadResult> {
  const sets: Partial<Record<TextureId, TextureSet>> = {};
  const failed: string[] = [];
  const loader = new THREE.TextureLoader();
  const one = async (
    name: string,
    kind: 'diff' | 'nor' | 'arm',
    color: boolean,
  ) => {
    const url = `${base}textures/${name}-${kind}-1k.webp`;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`${url} ${res.status}`);
    const blob = await res.blob();
    onBytes(blob.size);
    const obj = URL.createObjectURL(blob);
    try {
      const tex = await loader.loadAsync(obj);
      tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return tex;
    } finally {
      URL.revokeObjectURL(obj);
    }
  };
  await Promise.all(
    (Object.keys(TEXTURE_FILES) as TextureId[]).map(async (id) => {
      const { file, tileM } = TEXTURE_FILES[id];
      try {
        const [diff, nor, arm] = await Promise.all([
          one(file, 'diff', true),
          one(file, 'nor', false),
          one(file, 'arm', false),
        ]);
        sets[id] = { diff, nor, arm, tileM };
      } catch (err) {
        if (signal?.aborted) throw err;
        failed.push(id);
        console.warn(`[garage] texture set "${id}" failed to load`, err);
      }
    }),
  );
  return { sets, failed };
}
