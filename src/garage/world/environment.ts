/*
 * Static image based lighting: a PMREM of three's RoomEnvironment (generated
 * in code, nothing downloaded) gives the chrome, clearcoat and glass something
 * to reflect. Kept dim so the pendant pools stay the main light.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Disposer } from '../core/disposal.ts';

export function applyEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  disposer: Disposer,
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new RoomEnvironment();
  const target = pmrem.fromScene(env, 0.04);
  // Only the bike reflects the environment (see applyBikeReflections): the room is rough and diffuse,
  // and sampling a cube map on every room pixel is the most expensive thing a software renderer does.
  env.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  disposer.add(() => target.dispose());
  return target.texture;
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
        std.envMapIntensity = intensity;
        std.needsUpdate = true;
      }
    }
  });
}
