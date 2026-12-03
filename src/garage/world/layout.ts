/*
 * Greybox layout as plain data: room size, colliders, stations and the points
 * of interest. Metres, Y up, north = -Z, east = +X. Pure (no three.js) so the
 * unit tests can prove every stand point is free and inside the room.
 */
import type { Aabb2 } from '../player/collision.ts';

export const ROOM = {
  width: 10,
  depth: 9,
  height: 3.8,
  minX: -5,
  maxX: 5,
  minZ: -4.5,
  maxZ: 4.5,
} as const;

export const ROOM_BOUNDS: Aabb2 = { minX: -5, maxX: 5, minZ: -4.5, maxZ: 4.5 };

export const PLAYER = { radius: 0.3, eye: 1.65, speed: 2, reach: 2.5 } as const;

export const SPAWN = { x: 0, z: 3.3, yaw: 0 } as const;

export const SHUTTER = { width: 3.6, height: 3.0 } as const;

export interface NamedAabb extends Aabb2 {
  id: string;
  /** Height of the blocker, used only for the debug view and line of sight. */
  height: number;
}

const box = (
  id: string,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  height: number,
): NamedAabb => ({ id, minX, maxX, minZ, maxZ, height });

/** Simplified colliders: one box per furniture group, clutter has none. */
export const COLLIDERS: readonly NamedAabb[] = [
  box('col_design_desk', -5, -3.9, -3.6, -1.8, 0.78),
  box('col_mech_bench', -5, -3.95, -0.6, 1.6, 0.9),
  box('col_tool_chest', -5, -4.42, -1.62, -0.78, 1.05),
  box('col_music_corner', -5, -4.1, 2.0, 4.5, 1.1),
  box('col_washer', 4.05, 4.85, -1.45, -0.65, 0.7),
  box('col_bucket', 4.2, 4.65, -2.5, -2.05, 0.35),
  box('col_packing_bench', 3.95, 5, 0.7, 2.6, 0.9),
  box('col_shelf', 4.3, 5, 2.95, 4.3, 2.0),
  box('col_bike', -0.5, 0.5, -1.28, 1.28, 1.2),
  // Tool cart beside the bike (features/toolcart.ts CART_AT -2.03, -1.2; GLB cart 0.41 x 0.9 m, long side along z) plus a hand of margin.
  box('col_tool_cart', -2.3, -1.76, -1.7, -0.7, 0.55),
  // ROOM2 set dressing: fridge (north west corner), amp stack and vinyl crate (south west), tyre stack, jars shelf and
  // pegboard side (north east corner), potted plant by the fuse box (south).
  box('col_nw_fridge', -5, -4.42, -4.5, -3.87, 1.0),
  box('col_sw_stack', -4.1, -2.7, 4.08, 4.5, 1.0),
  box('col_ne_corner', 3.65, 5, -4.5, -3.45, 2.0),
  box('col_s_plant', 1.9, 2.3, 4.1, 4.5, 1.0),
];

/** Clearance added round the measured bike when its collider is built at load time. */
export const BIKE_COLLIDER_MARGIN = 0.03;

/**
 * The collider list with `col_bike` fitted to the footprint of the loaded bike (x and z of its bounding
 * box plus the margin), so every bike file gets a box of its own size. Height and every other box are kept.
 */
export function collidersForBike(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  margin = BIKE_COLLIDER_MARGIN,
): NamedAabb[] {
  const ok =
    [minX, maxX, minZ, maxZ].every(Number.isFinite) &&
    maxX > minX &&
    maxZ > minZ;
  return COLLIDERS.map((c) =>
    c.id === 'col_bike' && ok
      ? {
          ...c,
          minX: minX - margin,
          maxX: maxX + margin,
          minZ: minZ - margin,
          maxZ: maxZ + margin,
        }
      : c,
  );
}

export type StationId =
  | 'entry'
  | 'bench'
  | 'bike'
  | 'wash'
  | 'packing'
  | 'music'
  | 'desk'
  | 'memory'
  | 'map';

export interface StandPoint {
  /** Where the player stands. Always a free spot. */
  x: number;
  z: number;
  /** What the player faces after arriving. */
  look: readonly [number, number, number];
}

export interface StationDef extends StandPoint {
  id: StationId;
  /** Zone centre from the level design doc, for reference and tests. */
  zone: readonly [number, number];
}

export const STATIONS: readonly StationDef[] = [
  { id: 'entry', zone: [0, 3.3], x: 0, z: 3.3, look: [0, 1.0, 0] },
  { id: 'bench', zone: [-3.6, 0.5], x: -3.3, z: 0.5, look: [-4.4, 0.95, 0.5] },
  { id: 'bike', zone: [0, 0], x: -1.7, z: 0.1, look: [0, 0.7, 0] },
  { id: 'wash', zone: [3.7, -1.5], x: 3.2, z: -1.6, look: [4.9, 1.2, -1.6] },
  // The look height keeps the rack below the HUD buttons on a short landscape phone (a flatter pitch than the bench items alone would give).
  { id: 'packing', zone: [3.7, 1.9], x: 3.3, z: 1.65, look: [4.4, 1.15, 1.65] },
  { id: 'music', zone: [-3.7, 2.7], x: -3.4, z: 2.9, look: [-4.5, 1.0, 2.9] },
  {
    id: 'desk',
    zone: [-3.5, -2.7],
    x: -3.25,
    z: -2.7,
    look: [-4.5, 1.1, -2.7],
  },
  { id: 'memory', zone: [3.6, 3.3], x: 3.5, z: 3.6, look: [4.6, 1.2, 3.6] },
  { id: 'map', zone: [0, -3.8], x: 2.8, z: -3.5, look: [2.8, 1.55, -4.5] },
];

export type PoiKind = 'task' | 'story';

export interface PoiDef {
  id: string;
  station: StationId;
  kind: PoiKind;
  /** Centre of the object, used for reach and line of sight. */
  at: readonly [number, number, number];
  /** Where the station list puts the player to face it. */
  stand: StandPoint;
  /** Focus camera pose: eye position, looking at `at`. Named cam_<id> in the scene. */
  cam: readonly [number, number, number];
  /** No node in the room: the task feature builds it on the bike. Only the stand point and the list entry are used. */
  virtual?: boolean;
}

/** Points of interest that exist in M1. Later milestones add the task ones. */
export const POIS: readonly PoiDef[] = [
  {
    id: 'service_log',
    station: 'bench',
    kind: 'task',
    at: [-4.3, 0.95, 0.5],
    stand: { x: -3.3, z: 0.5, look: [-4.3, 0.95, 0.5] },
    cam: [-3.72, 1.62, 0.5],
  },
  {
    id: 'design_desk',
    station: 'desk',
    kind: 'story',
    at: [-4.96, 1.55, -2.1],
    stand: { x: -3.25, z: -2.1, look: [-4.96, 1.55, -2.1] },
    cam: [-4.05, 1.55, -2.1],
  },
  {
    id: 'stereo',
    station: 'music',
    kind: 'story',
    at: [-4.55, 1.25, 2.9],
    stand: { x: -3.4, z: 2.9, look: [-4.55, 1.25, 2.9] },
    cam: [-3.75, 1.4, 2.9],
  },
  {
    id: 'family_drawing',
    station: 'memory',
    kind: 'story',
    at: [3.3, 1.6, 4.46],
    stand: { x: 3.3, z: 3.3, look: [3.3, 1.6, 4.46] },
    cam: [3.3, 1.6, 3.55],
  },
  {
    id: 'notebook',
    station: 'memory',
    kind: 'story',
    at: [4.55, 1.12, 3.3],
    stand: { x: 3.6, z: 3.3, look: [4.55, 1.12, 3.3] },
    cam: [3.95, 1.4, 3.3],
  },
  {
    id: 'shelf',
    station: 'memory',
    kind: 'story',
    // Looks at the middle of the two bottle boards (y 1.08 and 1.54), from far enough back to frame both rows.
    at: [4.6, 1.4, 3.65],
    // The player faces the upper board (the whisky row) so the aim lands on a bottle, not on the flask below.
    stand: { x: 3.6, z: 3.65, look: [4.6, 1.62, 3.8] },
    cam: [3.3, 1.45, 3.65],
  },
  {
    id: 'map',
    station: 'map',
    kind: 'story',
    at: [2.8, 1.55, -4.44],
    stand: { x: 2.8, z: -3.5, look: [2.8, 1.55, -4.44] },
    cam: [2.8, 1.55, -3.4],
  },
  // Service tasks on the bike. The air cleaner sits on the right side, the plugs on both cylinders.
  {
    id: 'air_cleaner',
    station: 'bike',
    kind: 'task',
    virtual: true,
    at: [0.18, 0.56, 0],
    stand: { x: 1.45, z: -0.1, look: [0.18, 0.56, 0] },
    cam: [1.15, 0.85, 0.1],
  },
  {
    id: 'spark_plugs',
    station: 'bike',
    kind: 'task',
    virtual: true,
    at: [-0.14, 0.52, -0.18],
    stand: { x: -1.45, z: -0.55, look: [-0.14, 0.52, -0.18] },
    cam: [-1.1, 0.95, 0],
  },
];

/** Yaw (radians, 0 = north) that faces a target from a spot. */
export function yawToward(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
): number {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

/** Pitch that faces a target from eye height. */
export function pitchToward(
  fromX: number,
  fromZ: number,
  eye: number,
  to: readonly [number, number, number],
): number {
  const flat = Math.hypot(to[0] - fromX, to[2] - fromZ);
  return Math.atan2(to[1] - eye, flat);
}

export function stationById(id: StationId): StationDef {
  const s = STATIONS.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown station ${id}`);
  return s;
}
