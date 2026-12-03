/*
 * Static image based lighting: a PMREM of a small procedural garage (generated
 * in code, nothing downloaded) gives the chrome, clearcoat and glass something
 * to reflect: dark brick walls, two warm pendant lamps, a cool window, a lit
 * shutter. Kept dim so the pendant pools stay the main light. The real thing
 * (a CubeCamera bake of the room) is Tier 2 in docs/garage/MATERIALS-PLAN.md.
 */
import * as THREE from 'three';
import type { Disposer } from '../core/disposal.ts';
import { applyPreset, classifyMaterial } from './material-presets.ts';

/** Colours above 1 are fine: the PMREM target is half float. */
function glow(hex: number, k: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(hex).multiplyScalar(k),
    side: THREE.DoubleSide,
  });
}

/** A garage the size of ours, seen from the bike at eye height (origin). Exported for tests and the Tier 2 swap. */
export function buildGarageEnvScene(): THREE.Scene {
  const scene = new THREE.Scene();
  const W = 9;
  const D = 11;
  const H = 4.2;
  const eye = 1.2;
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(W, H, D),
    new THREE.MeshBasicMaterial({ color: 0x2a1a14, side: THREE.BackSide }),
  );
  room.position.y = H / 2 - eye;
  scene.add(room);
  // Dark concrete floor a touch lighter than the walls, so the underside of the tank is not black.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshBasicMaterial({ color: 0x1c1b1a, side: THREE.DoubleSide }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -eye + 0.01;
  scene.add(floor);
  const panel = (m: THREE.Material, w: number, h: number) =>
    new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  // Two warm pendants overhead.
  for (const x of [-1.6, 1.8]) {
    const lamp = panel(glow(0xffc27a, 9), 0.9, 0.9);
    lamp.rotation.x = Math.PI / 2;
    lamp.position.set(x, H - eye - 0.05, x > 0 ? -1.5 : 1.2);
    scene.add(lamp);
  }
  // Cool daylight window on the left wall, a lit shutter ahead, a warm strip along its foot.
  const win = panel(glow(0xbfd8ff, 5), 1.6, 1.1);
  win.rotation.y = Math.PI / 2;
  win.position.set(-W / 2 + 0.02, 1.0, 0.4);
  scene.add(win);
  const shutter = panel(glow(0x6f7f9c, 1.4), 4.2, 2.8);
  shutter.position.set(0, 1.0, -D / 2 + 0.02);
  scene.add(shutter);
  const strip = panel(glow(0xffb24d, 5), 4.2, 0.12);
  strip.position.set(0, -eye + 0.15, -D / 2 + 0.03);
  scene.add(strip);
  // Warm string lights along the ceiling beam behind the bike.
  const beam = panel(glow(0xffd9a0, 3), 3.6, 0.1);
  beam.position.set(0, 2.2, D / 2 - 0.03);
  beam.rotation.y = Math.PI;
  scene.add(beam);
  return scene;
}
export interface Environment {
  /** The current reflection map (a new object after `rebuild`). */
  texture(): THREE.Texture;
  /**
   * Render the map again and point every material that used the old one at the
   * new one. A lost WebGL context leaves the old render target empty.
   */
  rebuild(): void;
  /**
   * Replace the procedural map with a render of the loaded room, once, from `position` (bike
   * centre, about saddle height). `hide` objects (the bike) are skipped. Returns the cost in
   * ms, or null when it could not be done (the procedural map stays). Kept for `rebuild()`.
   */
  bakeRoom(opts: BakeOptions): number | null;
}

export interface BakeOptions {
  hide: THREE.Object3D[];
  position: THREE.Vector3;
  /** Cube face size in px: 256 on high, 128 on low. */
  size: number;
}

export function applyEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  disposer: Disposer,
): Environment {
  // Only the bike reflects the environment (see applyBikeReflections): the room is rough and diffuse,
  // and sampling a cube map on every room pixel is the most expensive thing a software renderer does.
  const buildProcedural = (): THREE.WebGLRenderTarget => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = buildGarageEnvScene();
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
  /** One CubeCamera render of the scene, then PMREM. null if the render fails. */
  const buildBaked = (o: BakeOptions): THREE.WebGLRenderTarget | null => {
    const cubeRT = new THREE.WebGLCubeRenderTarget(o.size, {
      type: THREE.HalfFloatType,
      generateMipmaps: false,
    });
    const cam = new THREE.CubeCamera(0.05, 40, cubeRT);
    cam.position.copy(o.position);
    scene.add(cam);
    const was = o.hide.map((h) => h.visible);
    o.hide.forEach((h) => (h.visible = false));
    const pmrem = new THREE.PMREMGenerator(renderer);
    try {
      cam.update(renderer, scene);
      return pmrem.fromCubemap(cubeRT.texture);
    } catch {
      return null;
    } finally {
      o.hide.forEach((h, i) => (h.visible = was[i]));
      scene.remove(cam);
      pmrem.dispose();
      cubeRT.dispose();
    }
  };
  let baked: BakeOptions | null = null;
  const make = (): THREE.WebGLRenderTarget =>
    (baked && buildBaked(baked)) || buildProcedural();
  let target = buildProcedural();
  let gone = false;
  disposer.add(() => {
    gone = true;
    target.dispose();
  });
  const swap = (next: THREE.WebGLRenderTarget): void => {
    const old = target;
    target = next;
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.envMap === old.texture) {
          std.envMap = target.texture;
          std.needsUpdate = true;
        }
      }
    });
    if (scene.environment === old.texture) scene.environment = target.texture;
    old.dispose();
  };
  return {
    texture: () => target.texture,
    rebuild() {
      if (gone) return;
      swap(make());
    },
    bakeRoom(opts) {
      if (gone) return null;
      const t0 = performance.now();
      const next = buildBaked(opts);
      if (!next) return null;
      baked = opts;
      swap(next);
      return performance.now() - t0;
    },
  };
}

/**
 * Give the bike materials the reflection map and tune them by registry preset (material-presets.ts).
 * `intensity` is the scene dial for materials without a preset and for the shared atlas.
 */
export function applyBikeReflections(
  bike: THREE.Object3D,
  env: THREE.Texture,
  intensity = 0.55,
  tier: 'low' | 'high' = 'high',
): void {
  bike.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial) continue;
      std.envMap = env;
      const id = classifyMaterial(std.name, std.userData);
      if (id) {
        applyPreset(std, id, {
          tier,
          // The mirror head is the one deliberately strong mirror; atlas follows the scene dial.
          env: std.userData.mirrorGlass
            ? 1.4
            : id === 'atlas'
              ? intensity
              : undefined,
        });
      } else {
        std.envMapIntensity = intensity;
        std.needsUpdate = true;
      }
    }
  });
}
