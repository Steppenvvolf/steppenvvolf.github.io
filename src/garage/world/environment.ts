/*
 * Static image based lighting: a PMREM of three's RoomEnvironment (generated
 * in code, nothing downloaded) gives the chrome, clearcoat and glass something
 * to reflect. Kept dim so the pendant pools stay the main light.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Disposer } from '../core/disposal.ts';

export interface Environment {
  /** The current reflection map (a new object after `rebuild`). */
  texture(): THREE.Texture;
  /**
   * Render the map again and point every material that used the old one at the
   * new one. A lost WebGL context leaves the old render target empty.
   */
  rebuild(): void;
}

export function applyEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  disposer: Disposer,
): Environment {
  // Only the bike reflects the environment (see applyBikeReflections): the room is rough and diffuse,
  // and sampling a cube map on every room pixel is the most expensive thing a software renderer does.
  const build = (): THREE.WebGLRenderTarget => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = new RoomEnvironment();
    const target = pmrem.fromScene(env, 0.04);
    env.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    pmrem.dispose();
    return target;
  };
  let target = build();
  let gone = false;
  disposer.add(() => {
    gone = true;
    target.dispose();
  });
  return {
    texture: () => target.texture,
    rebuild() {
      if (gone) return;
      const old = target;
      target = build();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        for (const mat of Array.isArray(m.material)
          ? m.material
          : [m.material]) {
          const std = mat as THREE.MeshStandardMaterial;
          if (std.envMap === old.texture) {
            std.envMap = target.texture;
            std.needsUpdate = true;
          }
        }
      });
      if (scene.environment === old.texture) scene.environment = target.texture;
      old.dispose();
    },
  };
}

/** Give the bike materials the reflection map. */
export function applyBikeReflections(
  bike: THREE.Object3D,
  env: THREE.Texture,
  intensity = 0.55,
): void {
  bike.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const std = mat as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        std.envMap = env;
        // The black saddle leather reflects the warm pendant and the room like brown glass: keep it dull.
        std.envMapIntensity = std.userData.leatherBlack ? 0.12 : intensity;
        std.needsUpdate = true;
      }
    }
  });
}
