/*
 * A focus gesture sink that turns a tap (no drag) on the 3D view into a pick
 * among some meshes. It never looks around: a focus session owns the view.
 * Every tap path has a button twin in the panel, this is only the shortcut.
 */
import * as THREE from 'three';
import type { FeatureContext } from './api.ts';
import type { GestureSink } from '../input/router.ts';

export function createTapPick(
  ctx: FeatureContext,
  targets: () => readonly THREE.Object3D[],
  onHit: (hit: THREE.Object3D) => void,
): GestureSink {
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let start: { x: number; y: number; id: number } | null = null;
  let moved = false;
  return {
    down(x, y, id) {
      start = { x, y, id };
      moved = false;
    },
    move(x, y) {
      if (start && Math.hypot(x - start.x, y - start.y) > 10) moved = true;
    },
    up(x, y) {
      const s = start;
      start = null;
      if (!s || moved) return;
      const r = ctx.renderer.domElement.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      ndc.set(((x - r.left) / r.width) * 2 - 1, -(((y - r.top) / r.height) * 2 - 1));
      ctx.camera.updateMatrixWorld();
      ray.setFromCamera(ndc, ctx.camera);
      const hit = ray.intersectObjects([...targets()], false)[0];
      if (hit) onHit(hit.object);
    },
    cancel() {
      start = null;
    },
  };
}
