/*
 * 3D props of the air cleaner task, built in code: a pleated paper element
 * (new and clean, old and dirty) with a rubber gasket on one face and a plate
 * with a red arrow on the other, the toggle latches that ride on the cover,
 * and the ghosts that mark where things go. The element is modelled along
 * +Y, gasket at -Y; the feature stands it up along the bike's +X axis.
 * Geometry is merged per material; materials come from the shared kit.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PAL } from '../world/palette.ts';
import { arc, lathe, merge, slab } from './oil-models.ts';
import type { ModelKit } from './oil-models.ts';

const HALF_PI = Math.PI / 2;

/** Mulberry32: a small deterministic generator, so the grime is the same every time. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ElementDims {
  r: number;
  len: number;
}

/** Build one element under `parent`: pleats, core, gasket, plate, arrow. `dirty` greys and darkens it. */
export function buildElement(
  mk: ModelKit,
  parent: THREE.Object3D,
  dims: ElementDims,
  dirty: boolean,
): void {
  const { r, len } = dims;
  const ri = r * 0.5;
  const y0 = -len / 2;
  const y1 = len / 2;
  const gasketH = len * 0.2;
  const plateH = len * 0.16;
  const paper = mk.std(dirty ? 0x4a4036 : 0xe3cf9c, 0.95, 0);
  const paperDark = mk.std(dirty ? 0x2a241e : 0xc9b27a, 0.95, 0);
  const rubber = mk.std(dirty ? 0x2d2b29 : 0x1d1c1b, 0.7, 0);
  const metal = mk.std(dirty ? 0x6d655b : 0xc4c8ca, dirty ? 0.7 : 0.4, 0.5);
  const core = mk.std(dirty ? 0x5a5249 : 0x969ba0, 0.5, 0.6);
  const red = mk.std(PAL.oxideRed, 0.6, 0);

  // Pleats: a star of small teeth around a round bore, extruded along the axis.
  const teeth = 34;
  const star = new THREE.Shape();
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2;
    const rr = i % 2 === 0 ? r : r - r * 0.12;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i === 0) star.moveTo(x, y);
    else star.lineTo(x, y);
  }
  star.closePath();
  const bore = new THREE.Path();
  bore.absarc(0, 0, ri, 0, Math.PI * 2, true);
  star.holes.push(bore);
  const pleatH = len - gasketH - plateH + 0.002;
  mk.add(
    parent,
    slab(star, pleatH, 0.0008).translate(0, y0 + gasketH - 0.001, 0),
    paper,
    { name: dirty ? 'air_old_pleats' : 'air_new_pleats' },
  );
  // A darker ring just inside the bore, so the folds read as depth.
  mk.add(
    parent,
    lathe(
      [
        [ri, y0 + gasketH],
        [ri + r * 0.12, y0 + gasketH],
        [ri + r * 0.12, y1 - plateH],
        [ri, y1 - plateH],
      ],
      28,
    ),
    paperDark,
    { name: 'air_pleat_core' },
  );
  // Perforated core tube with three beads.
  mk.add(
    parent,
    merge([
      lathe(
        [
          [ri - 0.0025, y0],
          [ri, y0],
          [ri, y1],
          [ri - 0.0025, y1],
        ],
        24,
      ),
      ...[0.3, 0.5, 0.7].map((u) =>
        lathe(
          [
            [ri - 0.003, y0 + len * u - 0.0015],
            [ri + 0.0008, y0 + len * u - 0.0015],
            [ri + 0.0008, y0 + len * u + 0.0015],
            [ri - 0.003, y0 + len * u + 0.0015],
          ],
          24,
        ),
      ),
    ]),
    core,
    { name: 'air_core' },
  );
  // Rubber gasket flange on the -Y face.
  mk.add(
    parent,
    lathe(
      [
        [ri - 0.003, y0],
        [r + 0.006, y0],
        ...arc(
          r + 0.006,
          y0 + gasketH * 0.5,
          gasketH * 0.5,
          -HALF_PI,
          HALF_PI,
          4,
        ),
        [r, y0 + gasketH],
        [ri - 0.003, y0 + gasketH],
      ],
      32,
    ),
    rubber,
    { ink: true, name: 'air_gasket' },
  );
  // End plate on the +Y face with a small handle bump.
  mk.add(
    parent,
    lathe(
      [
        [0, y1 - plateH],
        [r + 0.002, y1 - plateH],
        [r + 0.002, y1 - 0.001],
        [r * 0.55, y1],
        [r * 0.3, y1],
        [r * 0.3, y1 + 0.004],
        [r * 0.18, y1 + 0.006],
        [0, y1 + 0.006],
      ],
      28,
    ),
    metal,
    { ink: true, name: 'air_plate' },
  );
  // The red arrow that marks the outer face.
  mk.add(parent, new THREE.ConeGeometry(0.0055, 0.012, 10), red, {
    pos: [r * 0.74, y1 + 0.005, 0],
    name: 'air_arrow',
  });

  if (dirty) {
    // Dust and soot on the pleats: small flat flecks, two tones, the same every time.
    const rand = rng(7);
    const dust: THREE.BufferGeometry[] = [];
    const soot: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 90; i++) {
      const a = rand() * Math.PI * 2;
      const y = y0 + gasketH + rand() * (len - gasketH - plateH);
      const s = 0.0025 + rand() * 0.004;
      const g = new RoundedBoxGeometry(s, s * 0.6, s * 1.3, 1, s * 0.2);
      g.rotateY(rand() * Math.PI);
      g.translate(0, 0, 0);
      g.translate(
        Math.cos(a) * (r - r * 0.04),
        y,
        Math.sin(a) * (r - r * 0.04),
      );
      (i % 3 === 0 ? soot : dust).push(g);
    }
    mk.add(parent, merge(dust), mk.std(0x7d7364, 1, 0), { name: 'air_dust' });
    mk.add(parent, merge(soot), mk.std(0x151311, 1, 0), { name: 'air_soot' });
    // A grey crust on the face plate.
    const crust: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 22; i++) {
      const a = rand() * Math.PI * 2;
      const rr = r * (0.35 + rand() * 0.6);
      const s = 0.004 + rand() * 0.005;
      const g = new THREE.CylinderGeometry(s, s, 0.0012, 7);
      g.translate(Math.cos(a) * rr, y1 + 0.0006, Math.sin(a) * rr);
      crust.push(g);
    }
    mk.add(parent, merge(crust), mk.std(0x2b2723, 1, 0), { name: 'air_crust' });
  }
}

/** Ghost hull of the element in its right orientation: body, flange at the engine end, arrow out. */
export function elementGhostGeometry(dims: ElementDims): THREE.BufferGeometry {
  const { r, len } = dims;
  const body = new THREE.CylinderGeometry(r, r, len, 28, 1);
  const flange = new THREE.CylinderGeometry(
    r + 0.007,
    r + 0.007,
    len * 0.18,
    28,
    1,
  );
  flange.translate(0, -len / 2 + len * 0.09, 0);
  const arrow = new THREE.ConeGeometry(0.008, 0.016, 10);
  arrow.translate(r * 0.74, len / 2 + 0.008, 0);
  return merge([body, flange, arrow]);
}

export interface LatchModel {
  group: THREE.Group;
  /** Rotates about the latch pivot. 0 closed, 1 open. */
  setOpen(u: number): void;
}

/** A small toggle latch: a base plate, a lever and a hook ring. Built in metres, pivot at the origin. */
export function buildLatch(mk: ModelKit, parent: THREE.Object3D): LatchModel {
  const group = new THREE.Group();
  group.name = 'air_latch';
  parent.add(group);
  const dark = mk.std(0x1b1a19, 0.55, 0.5);
  const chrome = mk.std(0xcdd3d8, 0.25, 0.9);
  const red = mk.std(PAL.oxideRed, 0.55, 0);
  // Base plate and pivot pin in one mesh.
  mk.add(
    group,
    merge([
      new RoundedBoxGeometry(0.011, 0.018, 0.03, 2, 0.003).translate(
        0,
        0.002,
        0,
      ),
      new THREE.CylinderGeometry(0.0036, 0.0036, 0.034, 10).rotateX(HALF_PI),
    ]),
    dark,
    { name: 'air_latch_base' },
  );
  const lever = new THREE.Group();
  group.add(lever);
  mk.add(
    lever,
    new RoundedBoxGeometry(0.006, 0.036, 0.016, 2, 0.002).translate(0, 0.02, 0),
    chrome,
    { name: 'air_latch_lever' },
  );
  // A red grip at the end of the lever, so the flip reads against the chrome.
  mk.add(
    lever,
    new THREE.CylinderGeometry(0.0065, 0.0065, 0.019, 12)
      .rotateX(HALF_PI)
      .translate(0, 0.038, 0),
    red,
    { name: 'air_latch_grip' },
  );
  return {
    group,
    setOpen(u) {
      lever.rotation.z = -2.3 * u;
    },
  };
}
