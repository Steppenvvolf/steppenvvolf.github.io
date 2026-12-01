/*
 * The garage room. buildRoom() returns the art directed interior from
 * room.glb (see room-glb.ts) when that file loaded and carries the node
 * contract, and the procedural room below otherwise.
 *
 * Procedural room: 10 x 9 x 3.8 m greybox with the nine zones as readable
 * blockout furniture, built from primitives. It is the fallback, so it keeps
 * every node name. Static blocks are merged per material. Interactive and
 * named pieces stay separate so features can find them by name.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../core/disposal.ts';
import type { MaterialKit } from './materials.ts';
import { StaticBatch, createPartFactory, projectUvs } from './build.ts';
import type { V3 } from './build.ts';
import { PAL } from './palette.ts';
import { POIS, ROOM, SHUTTER } from './layout.ts';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { buildRoomFromGltf } from './room-glb.ts';

export interface PoiNode {
  id: string;
  group: THREE.Group;
  meshes: THREE.Mesh[];
  setHighlight(on: boolean): void;
}

export interface RoomHandle {
  root: THREE.Group;
  /** Merged static meshes: walls, floor, furniture. Used for occlusion. */
  statics: THREE.Mesh[];
  pois: Map<string, PoiNode>;
  find(name: string): THREE.Object3D | null;
  setStereoPlaying(on: boolean): void;
  lights: {
    /** The one shadow caster (high tier): the pendant over the bike. */
    key: THREE.SpotLight;
    /** High tier: real shadow from the key. Low tier: a soft contact blob under the bike. */
    setShadows(on: boolean): void;
  };
}

const HALF_PI = Math.PI / 2;

export interface RoomSource {
  /** The decoded room.glb, or null when it failed to load. */
  gltf: GLTF | null;
  /** Why it is null, for the console. */
  error?: unknown;
  /** Reflection map for polished metal props. */
  env?: THREE.Texture | null;
}

/**
 * The room the game uses. `root.userData.proxy` tells which one was built:
 * false for the GLB interior, true for the procedural fallback.
 */
export function buildRoom(
  kit: MaterialKit,
  disposer: Disposer,
  source?: RoomSource,
): RoomHandle {
  // The tiling texture sets are shared by both rooms and owned by this game instance.
  for (const set of Object.values(kit.getTextures()))
    for (const tex of [set.diff, set.nor, set.arm]) disposer.track(tex);
  if (source?.gltf) {
    try {
      return buildRoomFromGltf(source.gltf, kit, disposer, { env: source.env });
    } catch (err) {
      console.warn(
        '[garage] room.glb could not be used, building the procedural room.',
        err,
      );
    }
  } else if (source) {
    console.warn(
      '[garage] room.glb failed to load, building the procedural room.',
      source.error,
    );
  }
  return buildProceduralRoom(kit, disposer);
}

export function buildProceduralRoom(
  kit: MaterialKit,
  disposer: Disposer,
): RoomHandle {
  const root = new THREE.Group();
  root.name = 'room';
  root.userData.proxy = true;
  const batch = new StaticBatch();
  const { part, empty, camAnchor } = createPartFactory(kit, disposer);

  // Real CC0 textures, tinted toward the art bible swatches. Plain colours when a set did not load.
  const concrete = kit.textured('concrete', 0xb4aea8, {
    fallback: PAL.concrete,
  });
  const concreteDark = kit.textured('concrete', 0x76716c, {
    fallback: PAL.concreteDark,
  });
  const brick = kit.textured('brick', 0xb08c7c, { fallback: PAL.rustBrick });
  const brickDark = kit.textured('brick', 0x6d4d42, {
    fallback: PAL.brickDark,
  });
  const coal = kit.toon(PAL.coal);
  const steel = kit.textured('metal', 0x7f858a, { fallback: PAL.gunmetal });
  const wood = kit.textured('wood', 0xa09284, { fallback: PAL.agedWood });
  const cream = kit.toon(PAL.cream);
  const red = kit.toon(PAL.oxideRed);
  const amber = kit.toon(PAL.amber);
  const leather = kit.toon(PAL.leather);
  const olive = kit.toon(PAL.olive);
  const chrome = kit.toon(PAL.chromeCool);
  const tile = kit.toon(0x66727a);
  const glow = kit.flat(0xf3c56b);
  const coolGlow = kit.flat(0x9fb6c9);
  const screen = kit.toon(PAL.screen, {
    emissive: PAL.screen,
    emissiveIntensity: 0.9,
  });

  const W = ROOM.width;
  const D = ROOM.depth;
  const H = ROOM.height;

  /* ---------- shell ---------- */
  batch.box(concrete, [W, 0.2, D], [0, -0.1, 0]);
  batch.box(coal, [W, 0.2, D], [0, H + 0.1, 0]);
  batch.box(brick, [0.2, H, D], [-W / 2 - 0.1, H / 2, 0]);
  batch.box(brick, [0.2, H, D], [W / 2 + 0.1, H / 2, 0]);
  batch.box(brick, [W, H, 0.2], [0, H / 2, D / 2 + 0.1]);
  // North wall around the shutter opening.
  const side = (W - SHUTTER.width) / 2;
  batch.box(
    brick,
    [side, H, 0.2],
    [-(SHUTTER.width + side) / 2, H / 2, -D / 2 - 0.1],
  );
  batch.box(
    brick,
    [side, H, 0.2],
    [(SHUTTER.width + side) / 2, H / 2, -D / 2 - 0.1],
  );
  batch.box(
    brick,
    [SHUTTER.width, H - SHUTTER.height, 0.2],
    [0, (H + SHUTTER.height) / 2, -D / 2 - 0.1],
  );
  // Darker brick skirting band so the walls read as walls, not flat cards.
  batch.box(brickDark, [0.06, 0.9, D], [-W / 2 + 0.03, 0.45, 0]);
  batch.box(brickDark, [0.06, 0.9, D], [W / 2 - 0.03, 0.45, 0]);
  batch.box(brickDark, [W, 0.9, 0.06], [0, 0.45, D / 2 - 0.03]);
  // Ceiling beams.
  for (const z of [-3, -1, 1, 3])
    batch.box(steel, [W, 0.22, 0.16], [0, H - 0.11, z]);
  // Service bay marking and drain under the bike.
  batch.box(concreteDark, [1.9, 0.01, 3.3], [0, 0.005, 0]);
  batch.box(coal, [0.22, 0.012, 0.9], [0.72, 0.008, 0.2]);
  // High window on the west wall: the source of the cool fill.
  part(root, new THREE.BoxGeometry(0.03, 0.55, 1.7), coolGlow, {
    name: 'window_west',
    pos: [-W / 2 + 0.02, 3.0, -1.0],
    shadow: false,
  });
  batch.box(steel, [0.05, 0.65, 0.06], [-W / 2 + 0.03, 3.0, -1.0]);

  /* ---------- shutter (closed) and the light under it ---------- */
  const shutter = new THREE.Group();
  shutter.name = 'shutter';
  shutter.position.set(0, 0, -D / 2);
  root.add(shutter);
  const panelGeo = new THREE.BoxGeometry(
    SHUTTER.width,
    SHUTTER.height - 0.04,
    0.06,
  );
  if (steel.userData.tileM) projectUvs(panelGeo, steel.userData.tileM);
  part(shutter, panelGeo, steel, {
    name: 'shutter_panel',
    pos: [0, SHUTTER.height / 2 + 0.02, -0.02],
  });
  for (let i = 0; i < 11; i++) {
    batch.box(
      coal,
      [SHUTTER.width, 0.035, 0.03],
      [0, 0.3 + i * 0.26, -D / 2 + 0.025],
    );
  }
  batch.box(
    coal,
    [0.12, SHUTTER.height, 0.14],
    [-SHUTTER.width / 2 - 0.06, SHUTTER.height / 2, -D / 2 + 0.07],
  );
  batch.box(
    coal,
    [0.12, SHUTTER.height, 0.14],
    [SHUTTER.width / 2 + 0.06, SHUTTER.height / 2, -D / 2 + 0.07],
  );
  part(root, new THREE.BoxGeometry(SHUTTER.width - 0.1, 0.045, 0.05), glow, {
    name: 'door_light_strip',
    pos: [0, 0.022, -D / 2 + 0.03],
    shadow: false,
  });
  const spill = disposer.track(
    new THREE.MeshBasicMaterial({
      color: 0xf3c56b,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    }),
  );
  part(root, new THREE.PlaneGeometry(SHUTTER.width - 0.2, 0.9), spill, {
    name: 'door_light_spill',
    pos: [0, 0.012, -D / 2 + 0.5],
    rot: [-HALF_PI, 0, 0],
    shadow: false,
  }).raycast = () => {};

  /* ---------- entry: the breach in the south wall ---------- */
  batch.box(coal, [1.7, 2.3, 0.04], [0, 1.15, D / 2 - 0.02]);
  for (const [x, y, s] of [
    [-1.05, 0.12, 0.24],
    [-0.8, 0.08, 0.16],
    [1.0, 0.1, 0.2],
    [1.25, 0.07, 0.14],
  ] as const) {
    batch.box(brick, [s * 1.6, s, s], [x, y, D / 2 - 0.2], [0, x, 0]);
  }

  /* ---------- pendant lamps ---------- */
  const pendants: V3[] = [
    [-3.75, 2.75, 0.5],
    [0, 2.85, 0],
    [3.8, 2.75, 1.65],
  ];
  const spots: THREE.SpotLight[] = [];
  for (const [x, y, z] of pendants) {
    batch.cyl(
      coal,
      0.012,
      0.012,
      H - y - 0.1,
      [x, (H + y) / 2 + 0.05, z],
      undefined,
      6,
    );
    batch.add(
      new THREE.ConeGeometry(0.3, 0.2, 18, 1, true),
      kit.toon(PAL.gunmetal, { side: THREE.DoubleSide }),
      [x, y + 0.08, z],
    );
    batch.add(new THREE.SphereGeometry(0.07, 12, 8), glow, [x, y, z]);
    // Soft warm pool: a wide spot with a long penumbra, aimed at the work surface below.
    const spot = new THREE.SpotLight(0xffc68e, 80, 0, 0.72, 0.95, 2);
    spot.position.set(x, y - 0.12, z);
    spot.target.position.set(x, 0.4, z);
    root.add(spot, spot.target);
    spots.push(spot);
  }

  /* ---------- mechanical bench (west wall) ---------- */
  batch.box(wood, [1.05, 0.08, 2.2], [-4.475, 0.86, 0.5]);
  batch.box(steel, [0.95, 0.82, 2.1], [-4.5, 0.41, 0.5]);
  batch.box(coal, [0.04, 0.6, 0.98], [-4.02, 0.45, -0.02]);
  batch.box(coal, [0.04, 0.6, 0.98], [-4.02, 0.45, 1.02]);
  batch.box(steel, [0.04, 1.1, 2.1], [-4.97, 1.7, 0.5]);
  // Tool wall silhouettes.
  for (let i = 0; i < 6; i++) {
    batch.box(
      chrome,
      [0.02, 0.34 - i * 0.03, 0.045],
      [-4.94, 1.85, -0.3 + i * 0.16],
      [0.2 - i * 0.05, 0, 0],
    );
  }
  batch.box(chrome, [0.02, 0.07, 0.42], [-4.94, 1.42, 0.2]);
  batch.box(red, [0.02, 0.09, 0.2], [-4.94, 1.42, 0.52]);
  batch.box(chrome, [0.02, 0.3, 0.06], [-4.94, 1.8, 1.0]);
  batch.box(chrome, [0.02, 0.08, 0.2], [-4.94, 1.94, 1.0]);
  batch.box(red, [0.34, 0.24, 0.5], [-4.6, 1.02, 1.2]);
  batch.box(coal, [0.08, 0.03, 0.2], [-4.6, 1.155, 1.2]);
  // Clean parts on a cream cloth, oil on the bench.
  batch.box(cream, [0.42, 0.012, 0.5], [-4.3, 0.906, -0.2]);
  batch.cyl(cream, 0.045, 0.045, 0.1, [-4.3, 0.96, -0.3]);
  batch.cyl(amber, 0.05, 0.05, 0.06, [-4.36, 0.94, -0.08]);
  batch.cyl(coal, 0.055, 0.055, 0.2, [-4.72, 1.0, -0.3]);
  batch.cyl(coal, 0.055, 0.055, 0.2, [-4.72, 1.0, -0.15]);
  batch.cyl(amber, 0.025, 0.025, 0.04, [-4.72, 1.12, -0.3]);

  /* ---------- design desk (north west) ---------- */
  batch.box(wood, [1.1, 0.06, 1.8], [-4.45, 0.75, -2.7]);
  batch.box(steel, [1.0, 0.72, 0.06], [-4.45, 0.36, -3.52]);
  batch.box(steel, [1.0, 0.72, 0.06], [-4.45, 0.36, -1.88]);
  batch.box(steel, [0.05, 0.3, 0.3], [-4.75, 0.93, -2.95]);
  batch.box(coal, [0.06, 0.5, 0.95], [-4.75, 1.3, -2.95]);
  part(root, new THREE.BoxGeometry(0.01, 0.44, 0.88), screen, {
    name: 'desk_screen',
    pos: [-4.715, 1.3, -2.95],
    shadow: false,
  });
  batch.box(coal, [0.16, 0.02, 0.46], [-4.35, 0.79, -2.95]);
  batch.box(cream, [0.3, 0.008, 0.22], [-4.4, 0.785, -2.25], [0, 0.3, 0]);
  // Pinned paper diagrams.
  batch.box(cream, [0.012, 0.3, 0.24], [-4.975, 1.95, -2.75]);
  batch.box(cream, [0.012, 0.24, 0.32], [-4.975, 1.95, -2.4]);
  batch.box(cream, [0.012, 0.26, 0.2], [-4.975, 1.6, -2.5]);

  /* ---------- music corner (south west) ---------- */
  batch.box(wood, [0.8, 1.0, 1.0], [-4.55, 0.5, 2.9]);
  for (const z of [2.22, 3.58]) {
    batch.box(coal, [0.42, 1.1, 0.36], [-4.7, 0.55, z]);
    batch.cyl(steel, 0.12, 0.12, 0.02, [-4.48, 0.75, z], [0, 0, HALF_PI], 16);
    batch.cyl(steel, 0.07, 0.07, 0.02, [-4.48, 0.35, z], [0, 0, HALF_PI], 14);
  }
  // Original generic poster shape: no band art, no logos.
  batch.box(cream, [0.012, 0.9, 0.66], [-4.975, 2.15, 2.9]);
  batch.box(red, [0.016, 0.74, 0.5], [-4.972, 2.15, 2.9]);
  batch.box(coal, [0.02, 0.3, 0.3], [-4.968, 2.15, 2.9], [HALF_PI / 2, 0, 0]);

  /* ---------- wash and dry utility (east wall) ---------- */
  batch.box(tile, [0.04, 2.4, 3.2], [4.975, 1.2, -1.6]);
  for (let i = 1; i < 6; i++)
    batch.box(steel, [0.045, 0.012, 3.2], [4.974, i * 0.4, -1.6]);
  batch.box(amber, [0.6, 0.55, 0.6], [4.45, 0.33, -1.05]);
  batch.box(coal, [0.5, 0.06, 0.5], [4.45, 0.03, -1.05]);
  batch.box(coal, [0.06, 0.4, 0.5], [4.72, 0.75, -1.05]);
  batch.cyl(chrome, 0.2, 0.16, 0.34, [4.42, 0.17, -2.27], undefined, 16);
  batch.box(cream, [0.03, 0.6, 0.34], [4.94, 1.15, -2.85]);
  const hook = empty(root, 'wash_hose_hook', [4.88, 1.45, -1.95]);
  part(hook, new THREE.CylinderGeometry(0.02, 0.02, 0.18, 8), steel, {
    rot: [0, 0, HALF_PI],
  });
  part(hook, new THREE.TorusGeometry(0.2, 0.035, 8, 20), coal, {
    name: 'wash_hose_coil',
    pos: [-0.04, -0.2, 0],
    rot: [0, HALF_PI, 0],
  });
  const sw = empty(root, 'wash_switch', [4.94, 1.3, -0.45]);
  part(sw, new THREE.BoxGeometry(0.03, 0.18, 0.12), cream, {});
  part(sw, new THREE.BoxGeometry(0.03, 0.06, 0.04), red, {
    name: 'wash_switch_toggle',
    pos: [-0.02, -0.02, 0],
    rot: [0, 0, 0.3],
  });
  // Drying lamp over the bay, OFF until the dry task turns it on.
  const lamp = empty(root, 'dry_lamp', [1.75, 2.7, -0.3]);
  part(lamp, new THREE.BoxGeometry(0.4, 0.12, 0.8), steel, {
    rot: [0, 0, 0.5],
  });
  part(lamp, new THREE.BoxGeometry(0.32, 0.02, 0.7), kit.toon(PAL.lampOff), {
    name: 'dry_lamp_element',
    pos: [-0.035, -0.06, 0],
    rot: [0, 0, 0.5],
    shadow: false,
  });
  batch.cyl(
    steel,
    0.02,
    0.02,
    H - 2.76,
    [1.75, (H + 2.76) / 2, -0.3],
    undefined,
    8,
  );

  /* ---------- packing bench (east wall) ---------- */
  batch.box(wood, [1.05, 0.08, 1.9], [4.475, 0.86, 1.65]);
  batch.box(steel, [0.06, 0.82, 1.8], [4.9, 0.41, 1.65]);
  batch.box(steel, [0.9, 0.82, 0.06], [4.5, 0.41, 0.76]);
  batch.box(steel, [0.9, 0.82, 0.06], [4.5, 0.41, 2.54]);
  batch.box(wood, [0.6, 0.4, 0.6], [4.55, 0.2, 1.65]);
  batch.box(leather, [0.22, 0.34, 0.46], [4.66, 1.07, 1.05]);
  batch.box(leather, [0.22, 0.34, 0.46], [4.66, 1.07, 1.6]);
  batch.cyl(olive, 0.13, 0.13, 0.6, [4.5, 1.03, 2.2], [HALF_PI, 0, 0], 14);
  batch.box(cream, [0.4, 0.008, 0.5], [4.25, 0.905, 1.3], [0, -0.2, 0]);
  batch.cyl(chrome, 0.045, 0.045, 0.16, [4.2, 0.98, 1.9]);

  /* ---------- memory shelf (south east) ---------- */
  batch.box(steel, [0.7, 2.0, 0.05], [4.65, 1.0, 2.98]);
  batch.box(steel, [0.7, 2.0, 0.05], [4.65, 1.0, 4.27]);
  for (const y of [0.5, 1.06, 1.52, 1.98])
    batch.box(wood, [0.68, 0.04, 1.26], [4.65, y, 3.625]);
  batch.box(olive, [0.4, 0.3, 0.5], [4.65, 0.67, 3.3]);
  batch.box(leather, [0.3, 0.1, 0.24], [4.6, 0.57, 3.95]);
  batch.box(cream, [0.14, 0.2, 0.05], [4.7, 2.1, 3.2]);
  batch.box(red, [0.14, 0.22, 0.05], [4.7, 2.11, 3.27]);
  batch.box(olive, [0.14, 0.18, 0.05], [4.7, 2.09, 3.34]);

  /* ---------- map frame backing (north wall, east of the shutter) ---------- */
  batch.box(wood, [1.36, 1.02, 0.04], [2.8, 1.55, -D / 2 + 0.02]);

  /* ---------- points of interest: separate, named, highlightable ---------- */
  const pois = new Map<string, PoiNode>();
  /** Draw call budget: unnamed, outline free meshes of one material become one mesh. */
  const mergeDetail = (g: THREE.Group) => {
    const by = new Map<THREE.Material, THREE.Mesh[]>();
    for (const c of g.children) {
      const m = c as THREE.Mesh;
      if (!m.isMesh || m.name || m.children.length > 0) continue;
      const list = by.get(m.material as THREE.Material);
      if (list) list.push(m);
      else by.set(m.material as THREE.Material, [m]);
    }
    for (const [mat, list] of by) {
      if (list.length < 2) continue;
      const geos = list.map((m) => {
        m.updateMatrix();
        return m.geometry.clone().applyMatrix4(m.matrix);
      });
      const merged = mergeGeometries(geos, false);
      for (const x of geos) x.dispose();
      if (!merged) continue;
      disposer.track(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      g.add(mesh);
      for (const m of list) m.removeFromParent();
    }
  };
  const poi = (id: string, build: (g: THREE.Group) => void) => {
    const def = POIS.find((p) => p.id === id);
    if (!def) throw new Error(`No layout entry for point of interest ${id}`);
    const g = new THREE.Group();
    g.name = `poi_${id}`;
    g.position.set(def.at[0], def.at[1], def.at[2]);
    root.add(g);
    build(g);
    mergeDetail(g);
    const meshes: THREE.Mesh[] = [];
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !m.userData.isOutline) {
        m.userData.poi = id;
        meshes.push(m);
      }
    });
    const hulls = meshes.map((m) => kit.addHighlight(m));
    pois.set(id, {
      id,
      group: g,
      meshes,
      setHighlight(on) {
        for (const h of hulls) h.visible = on;
      },
    });
    camAnchor(root, `cam_${id}`, def.cam, def.at);
  };

  poi('service_log', (g) => {
    part(g, new THREE.BoxGeometry(0.34, 0.03, 0.5), red, {
      pos: [0, -0.025, 0],
      ink: true,
    });
    part(g, new THREE.BoxGeometry(0.3, 0.02, 0.22), cream, {
      pos: [0, 0, -0.115],
      rot: [-0.08, 0, 0],
    });
    part(g, new THREE.BoxGeometry(0.3, 0.02, 0.22), cream, {
      pos: [0, 0, 0.115],
      rot: [0.08, 0, 0],
    });
    for (let i = 0; i < 4; i++) {
      part(g, new THREE.BoxGeometry(0.2 - (i % 2) * 0.05, 0.004, 0.012), coal, {
        pos: [0.02, 0.014, 0.05 + i * 0.04],
        shadow: false,
      });
    }
  });
  poi('design_desk', (g) => {
    part(g, new THREE.BoxGeometry(0.02, 0.3, 0.3), amber, {
      rot: [0.06, 0, 0],
    });
    part(g, new THREE.BoxGeometry(0.022, 0.03, 0.03), red, {
      pos: [0.004, 0.12, 0],
    });
  });
  const stereo: { display: THREE.Mesh | null } = { display: null };
  poi('stereo', (g) => {
    g.name = 'stereo';
    part(g, new THREE.BoxGeometry(0.42, 0.26, 0.74), steel, {
      pos: [0, -0.12, 0],
      ink: true,
    });
    stereo.display = part(
      g,
      new THREE.BoxGeometry(0.01, 0.07, 0.3),
      kit.toon(PAL.coal),
      { name: 'stereo_display', pos: [0.212, -0.07, 0], shadow: false },
    );
    for (const z of [-0.26, 0.26]) {
      part(g, new THREE.CylinderGeometry(0.04, 0.04, 0.03, 12), amber, {
        pos: [0.22, -0.15, z],
        rot: [0, 0, HALF_PI],
      });
    }
    part(g, new THREE.CylinderGeometry(0.17, 0.17, 0.02, 20), coal, {
      pos: [0, 0.03, 0],
    });
    part(g, new THREE.CylinderGeometry(0.05, 0.05, 0.022, 12), red, {
      pos: [0, 0.032, 0],
    });
  });
  const playingMat = kit.toon(PAL.amber, {
    emissive: PAL.amber,
    emissiveIntensity: 0.9,
  });
  const idleMat = kit.toon(PAL.coal);

  poi('family_drawing', (g) => {
    part(g, new THREE.BoxGeometry(0.52, 0.42, 0.02), cream);
    // Crayon proxy shapes: two tall figures, one small, a heart. No real likeness.
    part(g, new THREE.BoxGeometry(0.05, 0.2, 0.012), red, {
      pos: [0.14, -0.04, -0.012],
    });
    part(g, new THREE.BoxGeometry(0.05, 0.18, 0.012), olive, {
      pos: [0.04, -0.05, -0.012],
    });
    part(g, new THREE.BoxGeometry(0.035, 0.11, 0.012), amber, {
      pos: [-0.05, -0.085, -0.012],
    });
    part(g, new THREE.BoxGeometry(0.07, 0.07, 0.012), red, {
      pos: [-0.15, 0.09, -0.012],
      rot: [0, 0, HALF_PI / 2],
    });
  });
  poi('notebook', (g) => {
    part(g, new THREE.BoxGeometry(0.22, 0.045, 0.3), leather, { ink: true });
    part(g, new THREE.BoxGeometry(0.2, 0.03, 0.28), cream, {
      pos: [-0.012, 0, 0],
    });
    part(g, new THREE.BoxGeometry(0.03, 0.05, 0.31), red, {
      pos: [0.04, 0, 0],
    });
  });
  poi('shelf', (g) => {
    // Sealed bottles, a mug, gloves, a road patch. Bottles stay closed.
    for (const [z, h] of [
      [-0.12, 0.26],
      [0.02, 0.3],
    ] as const) {
      part(g, new THREE.CylinderGeometry(0.045, 0.045, h, 12), amber, {
        pos: [0.05, h / 2 - 0.08, z],
      });
      part(g, new THREE.CylinderGeometry(0.02, 0.02, 0.06, 8), coal, {
        pos: [0.05, h - 0.05, z],
      });
    }
    part(g, new THREE.CylinderGeometry(0.05, 0.045, 0.1, 12), cream, {
      pos: [-0.05, -0.03, 0.2],
    });
    part(g, new THREE.BoxGeometry(0.02, 0.12, 0.12), red, {
      pos: [0.1, -0.02, 0.33],
      rot: [0, 0, 0.2],
    });
  });
  poi('map', (g) => {
    part(g, new THREE.BoxGeometry(1.2, 0.86, 0.02), cream, { ink: true });
    const pts: [number, number][] = [
      [-0.45, -0.25],
      [-0.2, -0.05],
      [0.05, -0.15],
      [0.3, 0.12],
      [0.48, 0.25],
    ];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const len = Math.hypot(bx - ax, by - ay);
      part(g, new THREE.BoxGeometry(len, 0.018, 0.012), red, {
        pos: [(ax + bx) / 2, (ay + by) / 2, 0.012],
        rot: [0, 0, Math.atan2(by - ay, bx - ax)],
        shadow: false,
      });
    }
    for (const [x, y, m] of [
      [-0.3, 0.22, olive],
      [0.05, 0.28, steel],
      [0.36, -0.2, amber],
    ] as const) {
      part(g, new THREE.ConeGeometry(0.07, 0.12, 3), m, {
        pos: [x, y, 0.014],
        scl: [1, 1, 0.15],
        shadow: false,
      });
    }
  });

  /* ---------- lights ---------- */
  // Cool fill from the high window (a sky tinted hemisphere keeps the shader cost down: no extra
  // per pixel light) and the warm glow under the shutter is the emissive strip plus its spill plane.
  root.add(new THREE.HemisphereLight(0xa4b6c8, 0x4a3a30, 5));

  // The bike pendant is the one shadow caster on the high tier.
  const key = spots[1];
  // Over the bike the glossy paint would turn bronze under the full pool: a little less.
  key.intensity = 62;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 6;
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.03;
  key.shadow.radius = 4;
  disposer.add(() => key.shadow.map?.dispose());

  // Low tier: a soft blob instead of a shadow map.
  const blobCanvas = document.createElement('canvas');
  blobCanvas.width = blobCanvas.height = 128;
  const bctx = blobCanvas.getContext('2d');
  if (bctx) {
    const g = bctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(0,0,0,0.62)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, 128, 128);
  }
  const blobTex = disposer.track(new THREE.CanvasTexture(blobCanvas));
  blobTex.colorSpace = THREE.SRGBColorSpace;
  const blob = part(
    root,
    new THREE.PlaneGeometry(1.2, 2.7),
    disposer.track(
      new THREE.MeshBasicMaterial({
        map: blobTex,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    ),
    {
      name: 'contact_shadow',
      pos: [0, 0.014, 0.02],
      rot: [-HALF_PI, 0, 0],
      shadow: false,
    },
  );
  blob.raycast = () => {};
  blob.receiveShadow = false;
  blob.visible = false;

  const statics = batch.build(root, disposer, 'static');
  // The room itself casts no shadow map: the key is only for the bike (draw call budget).
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = false;
  });

  return {
    root,
    statics,
    pois,
    find: (name) => root.getObjectByName(name) ?? null,
    setStereoPlaying(on) {
      if (stereo.display) stereo.display.material = on ? playingMat : idleMat;
    },
    lights: {
      key,
      setShadows(on) {
        key.castShadow = on;
        blob.visible = !on;
      },
    },
  };
}
