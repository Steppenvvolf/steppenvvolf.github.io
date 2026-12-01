/*
 * 3D props of the spark plug task, built in code and modelled along +Y with
 * the origin on the seat of the plug in the head: a threaded plug with a metal
 * hex, a ribbed ceramic insulator, a terminal and an electrode (new and bright,
 * or worn with a sooty tip), a ribbed rubber boot, a deep plug socket and a
 * wide look alike. The feature stands them up along the bike's X axis.
 * Geometry is merged per material; materials come from the shared kit.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PAL } from '../world/palette.ts';
import { arc, lathe, merge, slab } from './oil-models.ts';
import type { ModelKit } from './oil-models.ts';

const HALF_PI = Math.PI / 2;

export const PLUG = {
  /** Length of the thread that sits in the head (metres). */
  thread: 0.019,
  /** The look alike has a longer reach. */
  threadLong: 0.028,
  /** Length of the plug outside the head, up to the terminal. */
  outside: 0.066,
  /** The boot covers the insulator from here to its end. */
  bootFrom: 0.016,
  bootTo: 0.078,
} as const;

/** A tooth profile for the thread: points (r, y) from the axis at the tip up to the seat. */
function threadProfile(len: number, r: number): [number, number][] {
  const pts: [number, number][] = [[0, -len]];
  const pitch = 0.0016;
  const n = Math.max(4, Math.round(len / pitch));
  for (let i = 0; i <= n; i++) {
    const y = -len + (len * i) / n;
    pts.push([r * (i % 2 === 0 ? 0.88 : 1), y]);
  }
  pts.push([0, 0]);
  return pts;
}

export interface PlugBuild {
  group: THREE.Group;
  /** Everything but the hex and the paint mark: hidden while a seated plug sits under its boot (fewer draw calls). */
  inner: THREE.Group;
}

/** One plug under `parent`. `soot` makes the worn one: dark tip, grimy metal, dull ceramic. */
export function buildPlug(
  mk: ModelKit,
  parent: THREE.Object3D,
  o: { thread: number; soot: boolean; name: string },
): PlugBuild {
  const { thread, soot } = o;
  const group = new THREE.Group();
  group.name = o.name;
  parent.add(group);
  const inner = new THREE.Group();
  inner.name = `${o.name}_inner`;
  group.add(inner);
  const steel = mk.std(
    soot ? 0x6d6a64 : 0xc3c8cb,
    soot ? 0.7 : 0.3,
    soot ? 0.5 : 0.9,
  );
  const dark = mk.std(0x151311, 0.95, 0);
  const ceramic = mk.std(soot ? 0xa59a88 : 0xf3efe4, 0.5, 0);
  const brass = mk.std(soot ? 0x8a6c2c : 0xcf9f3c, 0.35, 0.7);
  const red = mk.std(PAL.oxideRed, 0.6, 0);

  mk.add(inner, lathe(threadProfile(thread, 0.0068), 14), steel, {
    name: 'plug_thread',
  });
  // Seat washer and the metal hex with a paint mark so a turn can be seen.
  mk.add(
    group,
    merge([
      lathe(
        [
          [0.0075, 0],
          [0.0099, 0],
          [0.0099, 0.0018],
          [0.0075, 0.0018],
        ],
        20,
      ),
      new THREE.CylinderGeometry(0.0092, 0.0092, 0.015, 6).translate(
        0,
        0.0093,
        0,
      ),
    ]),
    steel,
    { ink: true, name: 'plug_hex' },
  );
  mk.add(
    group,
    new RoundedBoxGeometry(0.0016, 0.006, 0.0042, 1, 0.0006).translate(
      0.0083,
      0.0105,
      0,
    ),
    red,
    { name: 'plug_mark' },
  );
  // Ribbed ceramic insulator.
  mk.add(
    inner,
    lathe(
      [
        [0, 0.0168],
        [0.0066, 0.0168],
        [0.0066, 0.0185],
        [0.0056, 0.0196],
        [0.0056, 0.04],
        [0.0064, 0.0412],
        [0.0064, 0.0432],
        [0.0054, 0.0444],
        [0.0054, 0.056],
        [0, 0.056],
      ],
      20,
    ),
    ceramic,
    { name: 'plug_ceramic' },
  );
  // Terminal stud and nut.
  mk.add(
    inner,
    merge([
      new THREE.CylinderGeometry(0.0022, 0.0022, 0.012, 10).translate(
        0,
        0.06,
        0,
      ),
      new THREE.CylinderGeometry(0.0034, 0.0034, 0.004, 8).translate(
        0,
        0.0645,
        0,
      ),
    ]),
    brass,
    { name: 'plug_terminal' },
  );
  // Electrodes: a centre pin and the bent ground strap over it.
  const tipY = -thread;
  mk.add(
    inner,
    merge([
      new THREE.CylinderGeometry(0.0009, 0.0011, 0.0036, 8).translate(
        0,
        tipY - 0.0004,
        0,
      ),
      new RoundedBoxGeometry(0.0016, 0.0058, 0.0034, 1, 0.0004).translate(
        0.0062,
        tipY - 0.0022,
        0,
      ),
      new RoundedBoxGeometry(0.0066, 0.0016, 0.0034, 1, 0.0004).translate(
        0.0032,
        tipY - 0.0049,
        0,
      ),
    ]),
    soot ? mk.std(0x4a4640, 0.8, 0.4) : mk.std(0xd9dde0, 0.25, 0.95),
    { name: 'plug_electrode' },
  );
  if (soot) {
    // Soot: a black collar on the nose, a crust round the pin and a few flecks.
    mk.add(
      inner,
      merge([
        lathe(
          [
            [0.0021, tipY + 0.0006],
            [0.0052, tipY + 0.0006],
            ...arc(0.0052, tipY + 0.0034, 0.0028, -HALF_PI, 0, 3),
            [0.0074, tipY + 0.0062],
            [0.0074, tipY + 0.0096],
            [0.0021, tipY + 0.0096],
          ],
          16,
        ),
        new THREE.SphereGeometry(0.0017, 8, 6).translate(
          0.0006,
          tipY - 0.0014,
          0.0004,
        ),
        new THREE.SphereGeometry(0.0012, 6, 5).translate(
          0.0058,
          tipY - 0.0047,
          0.0008,
        ),
        new THREE.CylinderGeometry(0.0072, 0.0072, 0.0018, 14).translate(
          0,
          tipY + 0.0108,
          0,
        ),
      ]),
      dark,
      { name: 'plug_soot' },
    );
  }
  return { group, inner };
}

/** The rubber boot with its mouth toward the plug and the lead leaving at the far end. Origin at the plug seat. */
export function buildBoot(mk: ModelKit, parent: THREE.Object3D): THREE.Mesh {
  const rubber = mk.std(0x1b1a19, 0.6, 0);
  const m = mk.add(
    parent,
    merge([
      lathe(
        [
          [0.0064, PLUG.bootFrom],
          [0.0114, PLUG.bootFrom],
          [0.0114, PLUG.bootFrom + 0.0036],
          [0.0098, PLUG.bootFrom + 0.0052],
          [0.0098, 0.03],
          [0.0112, 0.0312],
          [0.0112, 0.0326],
          [0.0098, 0.0338],
          [0.0098, 0.039],
          [0.0112, 0.0402],
          [0.0112, 0.0416],
          [0.0098, 0.0428],
          [0.0092, 0.05],
          [0.0066, 0.062],
          [0.0052, 0.07],
          ...arc(0.0042, 0.07, 0.0042, 0, HALF_PI, 4).map(
            ([r, y]) => [r + 0.0004, y + 0.0036] as [number, number],
          ),
          [0, PLUG.bootTo + 0.0004],
        ],
        20,
      ),
    ]),
    rubber,
    { ink: true, name: 'plug_boot' },
  );
  // A small metal ferrule where the boot meets the plug, so the pull has something to grab.
  mk.add(
    parent,
    lathe(
      [
        [0.0108, PLUG.bootFrom - 0.0004],
        [0.0121, PLUG.bootFrom - 0.0004],
        [0.0121, PLUG.bootFrom + 0.0012],
        [0.0108, PLUG.bootFrom + 0.0012],
      ],
      20,
    ),
    mk.std(0xb8b0a0, 0.3, 0.9),
    { name: 'plug_ferrule' },
  );
  return m;
}

/** Hull of the boot for the ghost at the seat. */
export function bootGhostGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(
    0.0105,
    0.0105,
    PLUG.bootTo - PLUG.bootFrom,
    14,
  );
  g.translate(0, (PLUG.bootTo + PLUG.bootFrom) / 2, 0);
  return g;
}

/** Hull of a plug for the ghost. */
export function plugGhostGeometry(): THREE.BufferGeometry {
  return merge([
    new THREE.CylinderGeometry(0.0095, 0.0095, 0.0168, 6).translate(
      0,
      0.0084,
      0,
    ),
    new THREE.CylinderGeometry(0.0058, 0.0058, 0.04, 12).translate(
      0,
      0.0368,
      0,
    ),
  ]);
}

function hexShape(circum: number, bore: number): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const x = Math.cos(a) * circum;
    const y = Math.sin(a) * circum;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, bore, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return s;
}

/**
 * A deep plug socket with its drive stub and ratchet head, origin at the seat of the plug it fits
 * over (the socket body spans the hex and the insulator). `wide` is the look alike: short and fat.
 */
export function buildSocket(
  mk: ModelKit,
  parent: THREE.Object3D,
  wide: boolean,
  name: string,
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  parent.add(group);
  const chrome = mk.std(0xcdd3d8, 0.25, 0.9);
  const steel = mk.std(0x7d868c, 0.35, 0.8);
  const outer = wide ? 0.0185 : 0.0128;
  const bore = wide ? 0.0155 : 0.0098;
  const height = wide ? 0.034 : 0.075;
  mk.add(
    group,
    merge([
      slab(hexShape(outer, bore), height, 0.0012).translate(0, 0.002, 0),
      lathe(
        [
          [outer * 0.84, 0.002 + height * 0.62],
          [outer * 1.02, 0.002 + height * 0.62],
          [outer * 1.02, 0.002 + height * 0.7],
          [outer * 0.84, 0.002 + height * 0.7],
        ],
        20,
      ),
    ]),
    chrome,
    { ink: true, name: `${name}_body` },
  );
  const top = 0.002 + height;
  mk.add(
    group,
    merge([
      new RoundedBoxGeometry(0.0095, 0.0075, 0.0095, 1, 0.0012).translate(
        0,
        top + 0.0035,
        0,
      ),
      lathe(
        [
          [0, top + 0.007],
          [wide ? 0.026 : 0.0185, top + 0.007],
          ...arc(wide ? 0.026 : 0.0185, top + 0.0095, 0.0025, -HALF_PI, 0, 3),
          [wide ? 0.0285 : 0.0212, top + 0.0155],
          ...arc(wide ? 0.026 : 0.0185, top + 0.0155, 0.0025, 0, HALF_PI, 3),
          [0, top + 0.018],
        ],
        26,
      ),
    ]),
    steel,
    { ink: true, name: `${name}_head` },
  );
  group.visible = false;
  return group;
}
