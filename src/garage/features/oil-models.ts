/*
 * Procedural models for the oil task, built in code: a drain pan with a spout,
 * a carry handle and stiffening ribs; the right canister filter (ribs, a
 * printed band, a hex nut) and two look-alikes with clearly different
 * silhouettes; an oil bottle with a flip spout and a label band; a gear oil
 * bottle with a handle; a ratchet head with a socket. Lathe and extrude
 * geometry with small bevels, merged per material so every part is a handful
 * of draw calls. Labels are abstract bars and stripes: no brands, no grades.
 * Everything is created through the feature disposer and the shared kit
 * materials, so a new art pass on the kit reaches these parts too.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const HALF_PI = Math.PI / 2;

export interface ModelKit {
  std(color: number, rough?: number, metal?: number): THREE.Material;
  /** Create a mesh under `parent` (raycast off, shadows off, tracked geometry). */
  add(
    parent: THREE.Object3D,
    g: THREE.BufferGeometry,
    m: THREE.Material,
    o?: {
      pos?: [number, number, number];
      rot?: [number, number, number];
      ink?: boolean;
      name?: string;
    },
  ): THREE.Mesh;
}

/* ---------- geometry helpers ---------- */

/** Merge geometries (made non indexed first, so indexed and plain ones can mix). */
export function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    for (const k of Object.keys(n.attributes))
      if (k !== 'position' && k !== 'normal' && k !== 'uv')
        n.deleteAttribute(k);
    return n;
  });
  const out = mergeGeometries(flat, false);
  for (const g of flat) g.dispose();
  return out ?? new THREE.BufferGeometry();
}

/** Points of an arc, used to round the corners of a lathe profile. */
export function arc(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  n = 5,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

/** A solid of revolution around +Y from (radius, y) points. */
export function lathe(
  profile: readonly (readonly [number, number])[],
  segments = 32,
): THREE.LatheGeometry {
  // LatheGeometry faces outward when the profile runs counter clockwise in (r, y), closed back to the start.
  let area = 0;
  for (let i = 0; i < profile.length; i++) {
    const [r0, y0] = profile[i];
    const [r1, y1] = profile[(i + 1) % profile.length];
    area += r0 * y1 - r1 * y0;
  }
  const list = area < 0 ? [...profile].reverse() : profile;
  return new THREE.LatheGeometry(
    list.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)),
    segments,
  );
}

/** Rounded rectangle outline in the XY plane, centred. */
export function roundedRect(
  w: number,
  d: number,
  r: number,
  hole?: { w: number; d: number; r: number },
): THREE.Shape {
  const path = (
    s: THREE.Path | THREE.Shape,
    W: number,
    D: number,
    R: number,
  ) => {
    const x = -W / 2;
    const y = -D / 2;
    const k = Math.min(R, W / 2 - 1e-4, D / 2 - 1e-4);
    s.moveTo(x + k, y);
    s.lineTo(x + W - k, y);
    s.quadraticCurveTo(x + W, y, x + W, y + k);
    s.lineTo(x + W, y + D - k);
    s.quadraticCurveTo(x + W, y + D, x + W - k, y + D);
    s.lineTo(x + k, y + D);
    s.quadraticCurveTo(x, y + D, x, y + D - k);
    s.lineTo(x, y + k);
    s.quadraticCurveTo(x, y, x + k, y);
  };
  const shape = new THREE.Shape();
  path(shape, w, d, r);
  if (hole) {
    const h = new THREE.Path();
    path(h, hole.w, hole.d, hole.r);
    shape.holes.push(h);
  }
  return shape;
}

/**
 * Extrude a shape that lies in XY along +Z, then stand it up: the shape plane becomes XZ and the
 * extrusion runs along +Y from 0 to `height`. Shape y maps to world -z.
 */
export function slab(
  shape: THREE.Shape,
  height: number,
  bevel = 0.003,
): THREE.BufferGeometry {
  const b = Math.min(bevel, height * 0.45);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.0005, height - 2 * b),
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 8,
  });
  g.translate(0, 0, b);
  g.rotateX(-HALF_PI);
  return g;
}

/** A tube along points, for handles and wire loops. */
export function wire(
  pts: readonly (readonly [number, number, number])[],
  radius: number,
  radial = 8,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(
    pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    false,
    'catmullrom',
    0.4,
  );
  return new THREE.TubeGeometry(curve, 24, radius, radial, false);
}

/** `n` small bevelled blocks around a circle of radius r, standing on it (long side along +Y). */
function blocksAround(
  n: number,
  r: number,
  w: number,
  h: number,
  t: number,
  y: number,
  from = 0,
  to = Math.PI * 2,
): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const a = n === 1 ? from : from + ((to - from) * i) / (n - 1 || 1);
    const g = new RoundedBoxGeometry(t, h, w, 1, Math.min(t, w, h) * 0.3);
    g.translate(r + t / 2 - 0.0004, y, 0);
    g.rotateY(-a);
    out.push(g);
  }
  return out;
}

/* ---------- drain pan ---------- */

export interface PanModel {
  /** Silhouette used for the "put it here" ghost. */
  ghostGeo: THREE.BufferGeometry;
  /** Flat oil surface; set its y between floor and rim. */
  oil: THREE.Mesh;
  /** Y of the oil surface at fill 0 and 1. */
  fillLo: number;
  fillHi: number;
}

export function buildPan(
  mk: ModelKit,
  parent: THREE.Group,
  size: { x: number; y: number; z: number },
  oilColor: number,
): PanModel {
  const { x: W, y: H, z: D } = size;
  const R = 0.04;
  const floor = 0.011;
  const wallT = 0.012;
  const steel = mk.std(0x3f6a86, 0.45, 0.4);
  const dark = mk.std(0x1c2227, 0.6, 0.3);
  const steelPieces: THREE.BufferGeometry[] = [];

  // Floor and walls: a bevelled tray; the rim rolls outward into a lip.
  steelPieces.push(slab(roundedRect(W, D, R), floor, 0.004));
  steelPieces.push(
    slab(
      roundedRect(W - 0.004, D - 0.004, R - 0.002, {
        w: W - 2 * wallT,
        d: D - 2 * wallT,
        r: R - 0.01,
      }),
      H - 0.012,
      0.002,
    ).translate(0, 0.006, 0),
  );
  steelPieces.push(
    slab(
      roundedRect(W + 0.016, D + 0.016, R + 0.008, {
        w: W - 2 * wallT - 0.004,
        d: D - 2 * wallT - 0.004,
        r: R - 0.012,
      }),
      0.011,
      0.003,
    ).translate(0, H - 0.011, 0),
  );
  // Two stiffening ribs and a pressed foot on each long side.
  for (const s of [-1, 1]) {
    steelPieces.push(
      new RoundedBoxGeometry(0.2, 0.012, 0.005, 1, 0.002).translate(
        0,
        H * 0.5,
        s * (D / 2 + 0.001),
      ),
    );
    steelPieces.push(
      new RoundedBoxGeometry(0.005, 0.012, 0.2 - 0.07, 1, 0.002).translate(
        s * (W / 2 + 0.001),
        H * 0.5,
        0,
      ),
    );
  }
  // Pour spout: a wedge lip at the front (-Z) end, with a dark channel on top.
  const spout = new THREE.Shape();
  spout.moveTo(-0.045, 0);
  spout.lineTo(0.045, 0);
  spout.lineTo(0.02, 0.06);
  spout.lineTo(-0.02, 0.06);
  spout.closePath();
  steelPieces.push(
    slab(spout, 0.014, 0.003).translate(0, H - 0.014, -D / 2 - 0.004),
  );
  const channel = new THREE.Shape();
  channel.moveTo(-0.026, 0);
  channel.lineTo(0.026, 0);
  channel.lineTo(0.008, 0.052);
  channel.lineTo(-0.008, 0.052);
  channel.closePath();
  const dk = slab(channel, 0.003, 0.0008).translate(
    0,
    H - 0.0025,
    -D / 2 + 0.002,
  );
  mk.add(parent, merge(steelPieces), steel, { ink: true, name: 'pan_body' });
  mk.add(parent, dk, dark, { name: 'pan_spout_channel' });

  // Carry handle: a bent wire with a grip sleeve at the rear (+Z) end.
  const hz = D / 2 + 0.012;
  mk.add(
    parent,
    merge([
      wire(
        [
          [-0.045, H * 0.78, hz - 0.01],
          [-0.052, H * 0.9, hz + 0.028],
          [-0.03, H * 1.05, hz + 0.05],
          [0.03, H * 1.05, hz + 0.05],
          [0.052, H * 0.9, hz + 0.028],
          [0.045, H * 0.78, hz - 0.01],
        ],
        0.0055,
      ),
    ]),
    steel,
    { name: 'pan_handle' },
  );
  mk.add(
    parent,
    new THREE.CylinderGeometry(0.0095, 0.0095, 0.07, 14).rotateZ(HALF_PI),
    dark,
    { pos: [0, H * 1.05, hz + 0.05], name: 'pan_grip' },
  );

  // Oil surface: a flat slab that fits the inside of the tray.
  const oil = mk.add(
    parent,
    slab(
      roundedRect(W - 2 * wallT - 0.002, D - 2 * wallT - 0.002, R - 0.012),
      0.004,
      0.0012,
    ),
    mk.std(oilColor, 0.22, 0.1),
    { name: 'pan_oil' },
  );
  oil.castShadow = false;
  oil.visible = false;

  const ghostGeo = merge([
    slab(roundedRect(W + 0.016, D + 0.016, R + 0.008), H, 0.002),
    slab(spout, 0.014, 0.002).translate(0, H - 0.014, -D / 2 - 0.004),
  ]);
  return { ghostGeo, oil, fillLo: floor + 0.002, fillHi: H - 0.02 };
}

/* ---------- canister filters ---------- */

export interface FilterColors {
  body: number;
  band: number;
  mark: number;
  dark: number;
}

/** The right filter: a round canister along -Z from the mounting face. */
export function buildCanister(
  mk: ModelKit,
  spin: THREE.Group,
  r: number,
  len: number,
  c: FilterColors,
): void {
  const body = mk.std(c.body, 0.42, 0.2);
  const band = mk.std(c.band, 0.65);
  const mark = mk.std(c.mark, 0.6);
  const dark = mk.std(c.dark, 0.7, 0.3);
  const brass = mk.std(0xcf9f3c, 0.35, 0.7);
  // Everything is built along +Y (mounting face at y 0), then laid down toward -Z.
  const lay = (g: THREE.BufferGeometry) => g.rotateX(-HALF_PI);

  // Base plate with a rolled edge, then the can with a rolled seam and a domed end.
  const bodyProfile: [number, number][] = [
    [0.0, 0.0],
    [r + 0.003, 0.0],
    ...arc(r + 0.003, 0.0035, 0.0035, -HALF_PI, 0, 3),
    [r + 0.0065, 0.0105],
    [r + 0.0015, 0.0112],
    ...arc(r, 0.0125, 0.0013, -HALF_PI, 0, 2),
    [r, len - 0.016],
    ...arc(r - 0.014, len - 0.016, 0.014, 0, HALF_PI * 0.95, 8),
    [r * 0.62, len - 0.0006],
    [r * 0.5, len],
    [0.0, len],
  ];
  mk.add(spin, lay(lathe(bodyProfile, 40)), body, {
    ink: true,
    name: 'filter_can',
  });

  // Gasket ring on the mounting face.
  mk.add(
    spin,
    lay(
      lathe(
        [
          [r * 0.46, 0],
          [r * 0.9, 0],
          [r * 0.9, -0.0016],
          [r * 0.46, -0.0016],
        ],
        28,
      ),
    ),
    dark,
    {},
  );

  // Printed band: cream ring, two dark stripes and a row of abstract text blocks.
  const y0 = len * 0.3;
  const y1 = len * 0.62;
  const bandGeo = lathe(
    [
      [r + 0.0004, y0],
      [r + 0.0011, y0 + 0.0008],
      [r + 0.0011, y1 - 0.0008],
      [r + 0.0004, y1],
    ],
    40,
  );
  mk.add(spin, lay(bandGeo), band, { name: 'filter_band' });
  const stripes = [
    lathe(
      [
        [r + 0.0011, y0 + 0.003],
        [r + 0.0016, y0 + 0.003],
        [r + 0.0016, y0 + 0.0055],
        [r + 0.0011, y0 + 0.0055],
      ],
      40,
    ),
    lathe(
      [
        [r + 0.0011, y1 - 0.0055],
        [r + 0.0016, y1 - 0.0055],
        [r + 0.0016, y1 - 0.003],
        [r + 0.0011, y1 - 0.003],
      ],
      40,
    ),
  ];
  const mid = (y0 + y1) / 2;
  const blocks = [
    ...blocksAround(
      9,
      r + 0.0011,
      0.011,
      0.0075,
      0.0012,
      mid + 0.0035,
      0.2,
      Math.PI * 1.8,
    ),
    ...blocksAround(
      6,
      r + 0.0011,
      0.007,
      0.0065,
      0.0012,
      mid - 0.0055,
      0.6,
      Math.PI * 1.5,
    ),
  ];
  mk.add(spin, lay(merge([...stripes, ...blocks])), mark, {
    name: 'filter_print',
  });

  // Grip ribs on the shoulder: 24 bevelled bars, the way to see the canister turn.
  const ribs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 24; i++) {
    const g = new RoundedBoxGeometry(0.0034, 0.02, 0.0042, 1, 0.0012);
    g.translate(r + 0.0006, len - 0.026, 0);
    g.rotateY((i / 24) * Math.PI * 2);
    ribs.push(g);
  }
  mk.add(spin, lay(merge(ribs)), body, { name: 'filter_ribs' });

  // Hex nut on the dome.
  mk.add(
    spin,
    lay(
      new THREE.CylinderGeometry(r * 0.34, r * 0.38, 0.014, 6).translate(
        0,
        len + 0.005,
        0,
      ),
    ),
    brass,
    { ink: true, name: 'filter_nut' },
  );
}

/** Look-alike one: a square cartridge. Wide, short, flat faced. */
export function buildBoxFilter(mk: ModelKit, spin: THREE.Group): void {
  const body = mk.std(0x55583d, 0.55, 0.1);
  const dark = mk.std(0x24201d, 0.7);
  const cream = mk.std(0xe9d8b7, 0.7);
  mk.add(
    spin,
    merge([
      new RoundedBoxGeometry(0.094, 0.094, 0.082, 3, 0.014).translate(
        0,
        0,
        -0.05,
      ),
      new RoundedBoxGeometry(0.056, 0.056, 0.024, 2, 0.008).translate(
        0,
        0,
        -0.103,
      ),
    ]),
    body,
    { ink: true, name: 'box_body' },
  );
  mk.add(
    spin,
    merge([
      new RoundedBoxGeometry(0.108, 0.108, 0.012, 2, 0.004).translate(
        0,
        0,
        -0.006,
      ),
      ...[-0.026, 0, 0.026].map((y) =>
        new RoundedBoxGeometry(0.098, 0.006, 0.008, 1, 0.002).translate(
          0,
          y,
          -0.093,
        ),
      ),
    ]),
    dark,
    {},
  );
  mk.add(
    spin,
    new RoundedBoxGeometry(0.05, 0.034, 0.003, 1, 0.001).translate(
      0,
      0.001,
      -0.0925,
    ),
    cream,
    {},
  );
}

/** Look-alike two: a tall, narrow, many sided cartridge with a long neck. */
export function buildSlimFilter(mk: ModelKit, spin: THREE.Group): void {
  const body = mk.std(0x4c6a7a, 0.45, 0.25);
  const dark = mk.std(0x24201d, 0.7);
  const gold = mk.std(0xcf9f3c, 0.4, 0.6);
  const lay = (g: THREE.BufferGeometry) => g.rotateX(-HALF_PI);
  mk.add(
    spin,
    lay(
      lathe(
        [
          [0, 0.012],
          [0.027, 0.012],
          [0.027, 0.07],
          [0.0235, 0.074],
          [0.0235, 0.082],
          [0.027, 0.086],
          [0.027, 0.13],
          [0.021, 0.152],
          [0.0135, 0.166],
          [0.0125, 0.19],
          [0, 0.19],
        ],
        8,
      ),
    ),
    body,
    { ink: true, name: 'slim_body' },
  );
  mk.add(
    spin,
    lay(
      lathe(
        [
          [0, 0],
          [0.037, 0],
          [0.037, 0.005],
          [0.031, 0.012],
          [0, 0.012],
        ],
        8,
      ),
    ),
    dark,
    {},
  );
  mk.add(
    spin,
    lay(
      new THREE.CylinderGeometry(0.016, 0.018, 0.016, 6).translate(0, 0.198, 0),
    ),
    gold,
    {},
  );
  mk.add(
    spin,
    lay(
      lathe(
        [
          [0.0275, 0.098],
          [0.0285, 0.098],
          [0.0285, 0.108],
          [0.0275, 0.108],
        ],
        8,
      ),
    ),
    gold,
    {},
  );
}

/* ---------- bottles ---------- */

/** Profile of the oil bottle: the opening is at y 0, the body hangs down. */
function oilBottleProfile(): [number, number][] {
  const pts: [number, number][] = [
    [0.0128, 0],
    [0.0165, -0.002],
    [0.0165, -0.022],
    [0.0158, -0.025],
  ];
  // Shoulder: a smooth S from the neck to the full body radius.
  const n = 10;
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    const s = k * k * (3 - 2 * k);
    pts.push([0.0158 + (0.0405 - 0.0158) * s, -0.025 - 0.05 * k]);
  }
  pts.push([0.0408, -0.15], ...arc(0.0328, -0.15, 0.008, 0, -HALF_PI, 4));
  pts.push([0.0, -0.158]);
  return pts;
}

export interface BottleModel {
  ghostGeo: THREE.BufferGeometry;
  /** The flip spout cap, so a pour can lift it. */
  cap: THREE.Object3D;
}

export function buildOilBottle(mk: ModelKit, parent: THREE.Group): BottleModel {
  const body = mk.std(0xd9a449, 0.32, 0.1);
  const dark = mk.std(0x24201d, 0.6, 0.1);
  const cream = mk.std(0xe9d8b7, 0.7);
  const red = mk.std(0xb64230, 0.6);
  const profile = oilBottleProfile();
  const bodyGeo = lathe(profile, 36);
  mk.add(
    parent,
    merge([
      bodyGeo,
      // Tamper ring under the spout.
      lathe(
        [
          [0.0165, -0.012],
          [0.0195, -0.012],
          [0.0195, -0.0165],
          [0.0165, -0.0165],
        ],
        24,
      ),
      // A grip handle on the shoulder side.
      wire(
        [
          [0.0, -0.058, 0.034],
          [0.0, -0.068, 0.062],
          [0.0, -0.1, 0.066],
          [0.0, -0.126, 0.044],
          [0.0, -0.13, 0.0395],
        ],
        0.0058,
      ),
    ]),
    body,
    { ink: true, name: 'oil_bottle_body' },
  );
  // Label band: a cream ring with a red stripe and abstract text bars (no words, no brand).
  const lb = (r: number) => r + 0.0006;
  mk.add(
    parent,
    lathe(
      [
        [lb(0.0408), -0.082],
        [lb(0.0408) + 0.0008, -0.0825],
        [lb(0.0408) + 0.0008, -0.1385],
        [lb(0.0408), -0.139],
      ],
      36,
    ),
    cream,
    { name: 'oil_label' },
  );
  mk.add(
    parent,
    merge([
      lathe(
        [
          [0.0415, -0.088],
          [0.0422, -0.088],
          [0.0422, -0.0925],
          [0.0415, -0.0925],
        ],
        36,
      ),
      ...blocksAround(
        7,
        0.0415,
        0.012,
        0.0075,
        0.0012,
        -0.114,
        0.3,
        Math.PI * 1.7,
      ),
      ...blocksAround(
        5,
        0.0415,
        0.008,
        0.0055,
        0.0012,
        -0.128,
        0.5,
        Math.PI * 1.5,
      ),
    ]),
    red,
    { name: 'oil_label_print' },
  );
  // Flip spout: a nozzle on the neck and a hinged cap lying back.
  mk.add(
    parent,
    lathe(
      [
        [0.0118, 0.0],
        [0.0168, 0.0],
        [0.0168, 0.004],
        [0.0125, 0.012],
        [0.0102, 0.02],
        [0.0102, 0.022],
        [0.0075, 0.022],
        [0.0075, 0.0],
      ],
      24,
    ),
    dark,
    { name: 'oil_spout' },
  );
  const cap = new THREE.Group();
  cap.name = 'oil_bottle_cap';
  cap.position.set(0, 0.006, 0.014);
  parent.add(cap);
  mk.add(
    cap,
    lathe(
      [
        [0, 0.0],
        [0.0155, 0.0],
        [0.0155, 0.026],
        [0.012, 0.03],
        [0, 0.03],
      ],
      20,
    ).translate(0, 0, -0.014),
    dark,
    { name: 'oil_flip_cap' },
  );
  cap.rotation.x = 1.9;
  return { ghostGeo: bodyGeo.clone(), cap };
}

export function buildGearBottle(mk: ModelKit, parent: THREE.Group): void {
  const body = mk.std(0x4c6a7a, 0.4, 0.15);
  const dark = mk.std(0x24201d, 0.6);
  const cream = mk.std(0xe9d8b7, 0.7);
  const steel = mk.std(0x2f3a41, 0.6, 0.3);
  // A square-shouldered jug: rounded slab body, a neck, a screw cap with ribs and a loop handle.
  const jug = slab(roundedRect(0.1, 0.062, 0.016), 0.125, 0.008)
    .rotateX(Math.PI)
    .translate(0, -0.03, 0);
  const neck = lathe(
    [
      [0.0155, -0.002],
      [0.0175, -0.004],
      [0.0175, -0.03],
      [0.026, -0.04],
      [0.0, -0.04],
    ],
    20,
  );
  mk.add(
    parent,
    merge([
      jug,
      neck,
      wire(
        [
          [0.049, -0.05, 0],
          [0.071, -0.052, 0],
          [0.078, -0.085, 0],
          [0.07, -0.118, 0],
          [0.049, -0.122, 0],
        ],
        0.0075,
      ),
    ]),
    body,
    { ink: true, name: 'gear_bottle_body' },
  );
  const ribs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 18; i++) {
    const g = new RoundedBoxGeometry(0.003, 0.02, 0.004, 1, 0.001);
    g.translate(0.0205, 0.011, 0);
    g.rotateY((i / 18) * Math.PI * 2);
    ribs.push(g);
  }
  mk.add(
    parent,
    merge([
      lathe(
        [
          [0, 0.0],
          [0.0215, 0.0],
          [0.0215, 0.022],
          [0.019, 0.025],
          [0, 0.025],
        ],
        20,
      ),
      ...ribs,
    ]),
    dark,
    { name: 'gear_cap' },
  );
  mk.add(
    parent,
    new RoundedBoxGeometry(0.074, 0.056, 0.0668, 2, 0.004).translate(
      0,
      -0.1,
      0,
    ),
    cream,
    { name: 'gear_label' },
  );
  mk.add(
    parent,
    merge([
      new RoundedBoxGeometry(0.058, 0.008, 0.069, 1, 0.002).translate(
        0,
        -0.084,
        0,
      ),
      new RoundedBoxGeometry(0.03, 0.006, 0.069, 1, 0.002).translate(
        -0.012,
        -0.108,
        0,
      ),
      new RoundedBoxGeometry(0.04, 0.005, 0.069, 1, 0.002).translate(
        -0.007,
        -0.12,
        0,
      ),
    ]),
    steel,
    {},
  );
}

/* ---------- ratchet and socket ---------- */

export interface RatchetModel {
  /** Axis of the socket is +Y. The socket sits at the origin. */
  group: THREE.Group;
}

/** A ratchet head with a hex socket. The hand sprite supplies the handle and the arm, so none is modelled. */
export function buildRatchet(mk: ModelKit, parent: THREE.Group): RatchetModel {
  const group = new THREE.Group();
  group.name = 'oil_ratchet';
  parent.add(group);
  const chrome = mk.std(0xcdd3d8, 0.25, 0.9);
  const steel = mk.std(0x7d868c, 0.35, 0.8);
  const hexShape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const x = Math.cos(a) * 0.038;
    const y = Math.sin(a) * 0.038;
    if (i === 0) hexShape.moveTo(x, y);
    else hexShape.lineTo(x, y);
  }
  hexShape.closePath();
  const bore = new THREE.Path();
  bore.absarc(0, 0, 0.0295, 0, Math.PI * 2, true);
  hexShape.holes.push(bore);
  // Socket: a bevelled hex sleeve with a knurled ring.
  mk.add(
    group,
    merge([
      slab(hexShape, 0.03, 0.0035).translate(0, 0.005, 0),
      lathe(
        [
          [0.0372, 0.034],
          [0.0415, 0.034],
          [0.0415, 0.038],
          [0.0372, 0.038],
        ],
        24,
      ),
    ]),
    chrome,
    { ink: true, name: 'socket' },
  );
  // Ratchet head: a bevelled disc, a reversing lever and the stub handle toward +Z.
  mk.add(
    group,
    merge([
      lathe(
        [
          [0.0, 0.038],
          [0.043, 0.038],
          ...arc(0.043, 0.0415, 0.0035, -HALF_PI, 0, 3),
          [0.0465, 0.0535],
          ...arc(0.043, 0.0535, 0.0035, 0, HALF_PI, 3),
          [0.0, 0.057],
        ],
        32,
      ),
    ]),
    steel,
    { ink: true, name: 'ratchet_head' },
  );
  group.visible = false;
  return { group };
}
