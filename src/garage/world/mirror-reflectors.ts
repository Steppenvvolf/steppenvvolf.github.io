/*
 * Live rear-view mirrors. One round Reflector per mirror glass patch of the bike's `mirrors` mesh, fitted
 * from the geometry (mirror-fit.ts), parented to that mesh so it follows steering and the idle shiver.
 * They exist and render only while the saddle view is on: a Reflector draws the scene again, so outside
 * the saddle the glass stays the cheap env-mapped chrome (bike-glb.ts mirrorGlass + applyBikeReflections).
 */
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { fitMirrorDiscs } from './mirror-fit.ts';
import type { Disposer } from '../core/disposal.ts';

export interface MirrorReflectors {
  /** Show the live mirrors (true) or fall back to the env-mapped glass (false). */
  setActive(on: boolean): void;
  readonly count: number;
}

export interface MirrorReflectorOptions {
  /** The bike root; the mirror mesh is found under it by name, the glass by its `mirrorGlass` tag. */
  bike: THREE.Object3D;
  tier: () => 'low' | 'high';
  /** Objects that must not appear in the mirror (rider's hands, dash). */
  hide?: () => THREE.Object3D[];
  disposer: Disposer;
  meshName?: string;
}

export function reflectorSize(tier: 'low' | 'high'): number {
  return tier === 'low' ? 128 : 256;
}

const AXIS_Z = new THREE.Vector3(0, 0, 1);

export function createMirrorReflectors(
  opts: MirrorReflectorOptions,
): MirrorReflectors | null {
  const mesh = opts.bike.getObjectByName(opts.meshName ?? 'mirrors') as
    | THREE.Mesh
    | undefined;
  if (!mesh?.isMesh || !Array.isArray(mesh.material)) return null;
  const glassIndex = mesh.material.findIndex((m) => m.userData.mirrorGlass);
  const group = mesh.geometry.groups.find((g) => g.materialIndex === glassIndex);
  const pos = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.index;
  if (glassIndex < 0 || !group || !pos || !index) return null;
  const glass = mesh.material[glassIndex];

  const discs = fitMirrorDiscs(
    pos.array,
    index.array,
    group.start,
    group.count,
    2,
  );
  if (discs.length === 0) return null;

  // The glass faces the rider (+Z in bike space): flip a fitted normal that came out the other way.
  opts.bike.updateMatrixWorld(true);
  const toBike = new THREE.Matrix4()
    .copy(opts.bike.matrixWorld)
    .invert()
    .multiply(mesh.matrixWorld);
  const nm = new THREE.Matrix3().getNormalMatrix(toBike);

  let reflectors: Reflector[] | null = null;
  let size = 0;

  const build = (px: number): Reflector[] => {
    const made = discs.map((d) => {
      const n = new THREE.Vector3(...d.normal);
      if (n.clone().applyMatrix3(nm).z < 0) n.negate();
      const geo = new THREE.CircleGeometry(d.radius * 0.96, 40);
      const r = new Reflector(geo, {
        textureWidth: px,
        textureHeight: px,
        clipBias: 0.003,
        // A little cool and dark, like the glass it replaces; the shader overlays this on the image.
        color: 0x8c9298,
        multisample: px <= 128 ? 0 : 2,
      });
      r.name = 'mirror_reflector';
      r.quaternion.setFromUnitVectors(AXIS_Z, n);
      // A hair in front of the glass patch so the two do not z-fight.
      r.position
        .set(...d.centre)
        .addScaledVector(n, Math.max(d.radius * 0.02, 1e-5));
      r.castShadow = false;
      r.receiveShadow = false;
      r.visible = false;
      mesh.add(r);
      opts.disposer.track(geo);
      opts.disposer.add(() => r.dispose());
      return r;
    });
    // Keep the other mirror, the hands and the dash out of each mirror's own render: cheaper, and no
    // nested reflector pass.
    for (const r of made) {
      const own = r.onBeforeRender;
      r.onBeforeRender = function (this: Reflector, ...args) {
        const hidden = [
          ...made.filter((o) => o !== r),
          ...(opts.hide?.() ?? []),
        ].filter((o) => o.visible);
        for (const o of hidden) o.visible = false;
        own.apply(this, args);
        for (const o of hidden) o.visible = true;
      } as typeof r.onBeforeRender;
    }
    return made;
  };

  const api: MirrorReflectors = {
    count: discs.length,
    setActive(next) {
      // Low tier: the plain glass. Each live mirror draws the whole scene again (two extra passes
      // while seated), which the low tier's draw budget does not have.
      if (next && opts.tier() === 'low') next = false;
      if (next) {
        const px = reflectorSize(opts.tier());
        if (!reflectors) {
          reflectors = build(px);
          size = px;
        } else if (px !== size) {
          for (const r of reflectors) r.getRenderTarget().setSize(px, px);
          size = px;
        }
      }
      if (reflectors) for (const r of reflectors) r.visible = next;
      glass.visible = !next;
    },
  };
  opts.disposer.add(() => {
    glass.visible = true;
  });
  return api;
}
