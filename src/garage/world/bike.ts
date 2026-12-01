/*
 * PROXY bike: a cruiser silhouette from primitives, about 2.4 m long, nose
 * toward -Z (north), rider's right = +X. It is placeholder art (see
 * docs ASSETS register) but its node names are the real contract: a final GLB
 * with the same names drops in without touching any feature code.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../core/disposal.ts';
import type { MaterialKit } from './materials.ts';
import { atlasColumn, createPartFactory } from './build.ts';
import type { V3 } from './build.ts';
import { PAL } from './palette.ts';
import {
  PROTECTED_TAGS,
  WASH_ZONES,
  requiredBikeNodes,
  validateNodes,
  washNodeName,
} from './anchors.ts';
import type {
  BikeNodeName,
  NodeReport,
  ProtectedTag,
  WashZoneId,
} from './anchors.ts';

export type BikeRegionId = 'engine' | 'final_drive' | 'running_gear';

export interface BikeRegion {
  id: BikeRegionId;
  setHighlight(on: boolean): void;
}

export interface ProtectedPart {
  tag: ProtectedTag;
  object: THREE.Object3D;
}

export interface BikeHandle {
  root: THREE.Group;
  /** Required node by name. Throws when the contract is broken. */
  node(name: BikeNodeName): THREE.Object3D;
  /** Any node by name, or null. */
  find(name: string): THREE.Object3D | null;
  washZone(zone: WashZoneId): THREE.Mesh;
  washZones: readonly WashZoneId[];
  protectedParts: readonly ProtectedPart[];
  regions: Readonly<Record<BikeRegionId, BikeRegion>>;
  /** Solid meshes, for occlusion tests. */
  solids: readonly THREE.Mesh[];
  report: NodeReport;
}

const HALF_PI = Math.PI / 2;

export function buildBikeProxy(
  kit: MaterialKit,
  disposer: Disposer,
): BikeHandle {
  const { part, between, empty, camAnchor } = createPartFactory(kit, disposer);
  const root = new THREE.Group();
  root.name = 'bike';
  root.userData.proxy = true;

  const group = (parent: THREE.Object3D, name: string, pos: V3 = [0, 0, 0]) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(pos[0], pos[1], pos[2]);
    parent.add(g);
    return g;
  };

  const black = kit.toon(PAL.bikeBlack);
  const chrome = kit.toon(PAL.chromeCool);
  const steel = kit.toon(PAL.gunmetal);
  const tyre = kit.toon(PAL.tyre);
  const leather = kit.toon(PAL.leather);
  const red = kit.toon(PAL.oxideRed);
  const orange = kit.toon(PAL.flameOrange);
  const cream = kit.toon(PAL.cream);
  const amber = kit.toon(PAL.amber);
  const lens = kit.toon(PAL.cream, {
    emissive: PAL.amber,
    emissiveIntensity: 0.25,
  });
  const tail = kit.toon(PAL.oxideRed, {
    emissive: PAL.oxideRed,
    emissiveIntensity: 0.2,
  });

  const protectedParts: ProtectedPart[] = [];
  const protect = (o: THREE.Object3D, tag: ProtectedTag) => {
    o.userData.protected = tag;
    protectedParts.push({ tag, object: o });
    return o;
  };
  const regionMeshes: Record<BikeRegionId, THREE.Mesh[]> = {
    engine: [],
    final_drive: [],
    running_gear: [],
  };
  const inRegion = (m: THREE.Mesh, id: BikeRegionId) => {
    regionMeshes[id].push(m);
    return m;
  };

  const chassis = group(root, 'chassis');
  const steering = group(root, 'steering');
  const engine = group(root, 'engine');

  /* ---------- wheels ---------- */
  const FRONT_Z = -0.84;
  const REAR_Z = 0.8;
  const AXLE_Y = 0.33;
  const makeWheel = (name: string, z: number, width: number) => {
    const w = group(root, name, [0, AXLE_Y, z]);
    inRegion(
      part(w, new THREE.TorusGeometry(0.225, 0.105, 12, 28), tyre, {
        rot: [0, HALF_PI, 0],
        scl: [1, 1, width],
        ink: true,
      }),
      'running_gear',
    );
    const hub = part(
      w,
      new THREE.CylinderGeometry(0.15, 0.15, 0.1, 20),
      chrome,
      {
        name: `${name}_hub`,
        rot: [0, 0, HALF_PI],
      },
    );
    protect(hub, 'bearings');
    return w;
  };
  const wheelFront = makeWheel('wheel_front', FRONT_Z, 1.25);
  makeWheel('wheel_rear', REAR_Z, 1.75);
  const disc = part(
    wheelFront,
    new THREE.CylinderGeometry(0.14, 0.14, 0.012, 20),
    steel,
    {
      name: 'brake_disc_front',
      pos: [-0.1, 0, 0],
      rot: [0, 0, HALF_PI],
    },
  );
  protect(disc, 'brakes');
  inRegion(disc, 'running_gear');
  const caliper = part(
    wheelFront,
    new THREE.BoxGeometry(0.05, 0.07, 0.1),
    red,
    {
      name: 'brake_caliper_front',
      pos: [-0.11, 0.07, 0.11],
    },
  );
  protect(caliper, 'brakes');

  /* ---------- frame ---------- */
  const HEAD: V3 = [0, 0.93, -0.5];
  between(chassis, HEAD, [0, 0.72, 0.22], 0.035, black);
  between(chassis, HEAD, [0, 0.27, -0.3], 0.03, black);
  for (const s of [-1, 1]) {
    between(
      chassis,
      [0.09 * s, 0.27, -0.3],
      [0.11 * s, 0.27, 0.42],
      0.025,
      black,
    );
    between(
      chassis,
      [0.11 * s, 0.27, 0.42],
      [0.13 * s, AXLE_Y, REAR_Z],
      0.03,
      black,
    );
    between(
      chassis,
      [0.12 * s, 0.66, 0.3],
      [0.13 * s, AXLE_Y + 0.04, REAR_Z - 0.04],
      0.022,
      chrome,
    );
  }

  /* ---------- wash zones: single meshes with unique 0..1 UVs ---------- */
  const wash = {} as Record<WashZoneId, THREE.Mesh>;
  const washMesh = (
    zone: WashZoneId,
    geo: THREE.BufferGeometry,
    parent: THREE.Object3D,
    o: { pos?: V3; rot?: V3; scl?: V3 },
  ) => {
    const m = part(parent, geo, black, {
      name: washNodeName(zone),
      ink: true,
      ...o,
    });
    m.userData.washZone = zone;
    wash[zone] = m;
    return m;
  };

  // Teardrop tank: a lathe profile laid along the bike, fat at the front.
  const profile: THREE.Vector2[] = [];
  const TANK_LEN = 0.66;
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const r = 0.2 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.75);
    profile.push(new THREE.Vector2(Math.max(r, 0.001), (t - 0.5) * TANK_LEN));
  }
  // Lathe axis is +Y. Rotating +90 deg about X lays it along Z with the fat end toward the nose.
  washMesh('tank', new THREE.LatheGeometry(profile, 22), chassis, {
    pos: [0, 0.84, -0.14],
    rot: [HALF_PI + 0.07, 0, 0],
    scl: [1.0, 1, 0.74],
  });

  const fender = (
    zone: WashZoneId,
    z: number,
    start: number,
    arc: number,
    radius: number,
    widthScale: number,
  ) =>
    washMesh(zone, new THREE.TorusGeometry(radius, 0.035, 8, 22, arc), root, {
      pos: [0, AXLE_Y, z],
      rot: [0, -HALF_PI, start],
      scl: [1, 1, widthScale],
    });
  // After the -90 deg yaw the torus plane is YZ: angle 0 points south (+Z), angle 90 deg points up.
  fender('rear_fender', REAR_Z, -0.25, Math.PI * 0.72, 0.385, 3.6);
  fender('front_fender', FRONT_Z, Math.PI * 0.22, Math.PI * 0.62, 0.375, 2.6);

  for (const [zone, s] of [
    ['left_body', -1],
    ['right_body', 1],
  ] as const) {
    washMesh(zone, new THREE.SphereGeometry(1, 18, 12), chassis, {
      pos: [0.165 * s, 0.5, 0.36],
      scl: [0.035, 0.1, 0.17],
    });
  }

  // Exterior trim: headlight shell and fork shrouds merged, one atlas column each.
  const shell = atlasColumn(new THREE.SphereGeometry(0.115, 16, 12), 0, 3);
  shell.scale(1, 1, 1.25);
  shell.translate(0, 0.87, -0.7);
  const shrouds = [-1, 1].map((s, i) => {
    const g = atlasColumn(
      new THREE.CylinderGeometry(0.045, 0.045, 0.3, 12, 1, true),
      i + 1,
      3,
    );
    g.rotateX(-0.5);
    g.translate(0.13 * s, 0.8, -0.6);
    return g;
  });
  const trimGeo = mergeGeometries([shell, ...shrouds], false);
  shell.dispose();
  for (const g of shrouds) g.dispose();
  const trim = part(steering, trimGeo, chrome, {
    name: washNodeName('exterior_trim'),
    ink: true,
  });
  trim.userData.washZone = 'exterior_trim';
  wash.exterior_trim = trim;

  /* ---------- steering: forks, bars, headlight, cockpit ---------- */
  for (const s of [-1, 1]) {
    between(
      steering,
      [0.13 * s, AXLE_Y, FRONT_Z],
      [0.13 * s, 0.98, -0.49],
      0.03,
      chrome,
    );
    between(
      steering,
      [0.13 * s, 0.98, -0.49],
      [0.2 * s, 1.1, -0.42],
      0.02,
      chrome,
    );
    between(
      steering,
      [0.2 * s, 1.1, -0.42],
      [0.4 * s, 1.08, -0.3],
      0.02,
      chrome,
    );
    between(
      steering,
      [0.3 * s, 1.09, -0.36],
      [0.42 * s, 1.08, -0.29],
      0.028,
      black,
    );
    const indicator = part(
      steering,
      new THREE.SphereGeometry(0.035, 10, 8),
      amber,
      {
        name: s < 0 ? 'indicator_front_l' : 'indicator_front_r',
        pos: [0.21 * s, 0.84, -0.62],
      },
    );
    protect(indicator, 'electrical');
  }
  between(steering, [-0.15, 0.98, -0.49], [0.15, 0.98, -0.49], 0.03, chrome);
  const headlight = part(
    steering,
    new THREE.CylinderGeometry(0.095, 0.095, 0.02, 18),
    lens,
    {
      name: 'headlight_lens',
      pos: [0, 0.87, -0.835],
      rot: [HALF_PI, 0, 0],
    },
  );
  protect(headlight, 'electrical');
  part(chassis, new THREE.CylinderGeometry(0.06, 0.07, 0.03, 16), chrome, {
    name: 'cockpit_gauge',
    pos: [0, 0.99, -0.3],
    rot: [0.12, 0, 0],
  });

  /* ---------- seat, tail ---------- */
  part(chassis, new RoundedBoxGeometry(0.34, 0.1, 0.5, 2, 0.045), leather, {
    name: 'seat',
    pos: [0, 0.69, 0.33],
    rot: [-0.08, 0, 0],
    ink: true,
  });
  part(chassis, new RoundedBoxGeometry(0.26, 0.07, 0.3, 2, 0.03), leather, {
    name: 'seat_pillion',
    pos: [0, 0.76, 0.74],
    rot: [0.12, 0, 0],
    ink: true,
  });
  const tailLight = part(chassis, new THREE.SphereGeometry(0.04, 10, 8), tail, {
    name: 'tail_light',
    pos: [0, 0.53, 1.165],
    scl: [1.6, 1, 0.8],
  });
  protect(tailLight, 'electrical');

  /* ---------- flame accents on the tank (provisional original shapes) ---------- */
  for (const s of [-1, 1]) {
    const flames: [number, number, number, THREE.Material][] = [
      [-0.3, 0.86, 0.2, red],
      [-0.22, 0.9, 0.15, orange],
      [-0.2, 0.81, 0.17, orange],
      [-0.12, 0.86, 0.13, red],
    ];
    for (const [z, y, len, mat] of flames) {
      part(chassis, new THREE.ConeGeometry(0.035, len, 5), mat, {
        pos: [0.172 * s - 0.02 * s * (z + 0.3) * 2, y, z + len / 2],
        rot: [HALF_PI, 0, 0],
        scl: [0.25, 1, 1],
        shadow: false,
      });
    }
  }

  /* ---------- engine: V-twin block ---------- */
  inRegion(
    part(engine, new RoundedBoxGeometry(0.3, 0.24, 0.5, 2, 0.05), steel, {
      name: 'crankcase',
      pos: [0, 0.4, 0.04],
      ink: true,
    }),
    'engine',
  );
  for (const [name, z, tilt] of [
    ['cylinder_front', -0.11, -0.42],
    ['cylinder_rear', 0.17, 0.42],
  ] as const) {
    const cyl = group(engine, name, [0, 0.5, z + (tilt < 0 ? 0.03 : -0.03)]);
    cyl.rotation.x = tilt;
    inRegion(
      part(cyl, new THREE.CylinderGeometry(0.085, 0.095, 0.26, 14), steel, {
        pos: [0, 0.13, 0],
        ink: true,
      }),
      'engine',
    );
    for (let i = 0; i < 4; i++) {
      part(cyl, new THREE.CylinderGeometry(0.108, 0.108, 0.014, 14), chrome, {
        pos: [0, 0.05 + i * 0.055, 0],
      });
    }
    part(cyl, new THREE.CylinderGeometry(0.09, 0.1, 0.06, 14), chrome, {
      pos: [0, 0.29, 0],
    });
  }

  // Air cleaner on the right, between the cylinders.
  const pivotAir = empty(engine, 'pivot_air_cover', [0.16, 0.66, 0.03]);
  const airCover = part(
    pivotAir,
    new THREE.CylinderGeometry(0.1, 0.1, 0.045, 18),
    chrome,
    {
      name: 'air_cover',
      pos: [0.035, 0, 0],
      rot: [0, 0, HALF_PI],
      ink: true,
    },
  );
  protect(airCover, 'intake');
  inRegion(airCover, 'engine');
  const socketAir = empty(engine, 'socket_air', [0.16, 0.66, 0.03]);
  part(socketAir, new THREE.CylinderGeometry(0.075, 0.075, 0.03, 14), amber, {
    name: 'air_filter',
    rot: [0, 0, HALF_PI],
  });

  // Spark plugs: one per cylinder head, left on the front head, right on the rear.
  const plug = (side: 'l' | 'r', pos: V3) => {
    const socket = empty(engine, `socket_plug_${side}`, pos);
    const g = group(socket, `plug_${side}`);
    const s = side === 'l' ? -1 : 1;
    part(g, new THREE.CylinderGeometry(0.014, 0.014, 0.06, 8), cream, {
      pos: [0.03 * s, 0, 0],
      rot: [0, 0, HALF_PI],
    });
    part(g, new THREE.CylinderGeometry(0.022, 0.022, 0.04, 8), black, {
      pos: [0.07 * s, 0, 0],
      rot: [0, 0, HALF_PI],
    });
    protect(g, 'electrical');
  };
  plug('l', [-0.09, 0.74, -0.2]);
  plug('r', [0.09, 0.74, 0.26]);

  // Oil: filter low at the front of the crankcase, fill cap on the right, pan spot on the floor.
  const socketFilter = empty(engine, 'socket_filter', [0, 0.33, -0.22]);
  part(socketFilter, new THREE.CylinderGeometry(0.045, 0.045, 0.1, 14), cream, {
    name: 'oil_filter',
    pos: [0, 0, -0.05],
    rot: [HALF_PI, 0, 0],
    ink: true,
  });
  const pivotOil = empty(engine, 'pivot_oil', [0.14, 0.53, 0.2]);
  part(pivotOil, new THREE.CylinderGeometry(0.028, 0.028, 0.03, 12), chrome, {
    name: 'oil_cap',
    pos: [0, 0.015, 0],
  });
  empty(root, 'socket_pan', [0, 0.02, -0.1]);

  // Exhaust on the right.
  const exhaust = group(engine, 'exhaust');
  between(exhaust, [0.1, 0.62, -0.22], [0.2, 0.3, -0.2], 0.03, chrome);
  between(exhaust, [0.2, 0.3, -0.2], [0.24, 0.27, 0.3], 0.03, chrome);
  between(exhaust, [0.1, 0.62, 0.3], [0.23, 0.36, 0.36], 0.03, chrome);
  between(exhaust, [0.24, 0.27, 0.3], [0.27, 0.3, 1.1], 0.05, chrome, {
    ink: true,
  });
  between(exhaust, [0.23, 0.36, 0.36], [0.27, 0.41, 1.02], 0.045, chrome, {
    ink: true,
  });
  protect(exhaust, 'exhaust');

  /* ---------- shaft drive, right rear ---------- */
  const driveAnchor = empty(root, 'anchor_final_drive', [0.15, AXLE_Y, REAR_Z]);
  const drive = group(driveAnchor, 'final_drive');
  inRegion(
    part(drive, new THREE.CylinderGeometry(0.12, 0.12, 0.09, 18), steel, {
      rot: [0, 0, HALF_PI],
      ink: true,
    }),
    'final_drive',
  );
  inRegion(
    between(drive, [0, 0, -0.08], [-0.01, 0, -0.5], 0.04, steel),
    'final_drive',
  );
  part(drive, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10), chrome, {
    name: 'final_drive_plug',
    pos: [0.05, 0.06, 0],
    rot: [0, 0, HALF_PI],
  });
  protect(drive, 'seals');

  /* ---------- accessory sockets (empty at the start of a run) ---------- */
  empty(root, 'socket_crash_bar', [0, 0.45, -0.36]);
  empty(root, 'socket_support_l', [-0.19, 0.56, 0.8]);
  empty(root, 'socket_support_r', [0.19, 0.56, 0.8]);
  empty(root, 'socket_bag_l', [-0.3, 0.5, 0.84]);
  empty(root, 'socket_bag_r', [0.3, 0.5, 0.84]);
  empty(root, 'socket_rear_rack', [0, 0.8, 1.04]);

  /* ---------- camera anchors ---------- */
  camAnchor(root, 'cam_oil', [-0.8, 0.5, -0.75], [0, 0.34, -0.2]);
  camAnchor(root, 'cam_air', [1.05, 0.8, 0.05], [0.16, 0.64, 0.03]);
  camAnchor(root, 'cam_plugs', [-1.0, 0.98, 0.03], [0, 0.7, 0.03]);
  camAnchor(
    root,
    'cam_final_drive',
    [1.05, 0.55, 1.15],
    [0.15, AXLE_Y, REAR_Z],
  );
  camAnchor(root, 'cam_cockpit', [0, 1.28, 0.42], [0, 0.95, -0.4]);
  camAnchor(root, 'cam_wash_front', [0, 1.05, -2.3], [0, 0.6, -0.6]);
  camAnchor(root, 'cam_wash_left', [-2.2, 1.15, 0], [0, 0.6, 0]);
  camAnchor(root, 'cam_wash_right', [2.2, 1.15, 0], [0, 0.6, 0]);
  camAnchor(root, 'cam_wash_rear', [0, 1.05, 2.4], [0, 0.6, 0.7]);

  /* ---------- handle ---------- */
  const solids: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.isOutline) solids.push(m);
  });

  const regions = {} as Record<BikeRegionId, BikeRegion>;
  for (const id of Object.keys(regionMeshes) as BikeRegionId[]) {
    const hulls = regionMeshes[id].map((m) => kit.addHighlight(m));
    regions[id] = {
      id,
      setHighlight(on) {
        for (const h of hulls) h.visible = on;
      },
    };
  }

  const find = (name: string) =>
    root.getObjectByName(name) ?? (name === 'bike' ? root : null);
  const report = validateNodes(
    requiredBikeNodes(),
    (n) => find(n) !== null,
    new Set(protectedParts.map((p) => p.tag)),
  );

  return {
    root,
    node(name) {
      const o = find(name);
      if (!o) throw new Error(`Bike node "${name}" is missing`);
      return o;
    },
    find,
    washZone(zone) {
      return wash[zone];
    },
    washZones: WASH_ZONES,
    protectedParts,
    regions,
    solids,
    report,
  };
}

export { PROTECTED_TAGS };
