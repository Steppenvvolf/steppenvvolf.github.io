/*
 * Node name contract for the bike and the room. Features look nodes up by
 * these names, never by array index, so a final GLB can replace the proxy as
 * long as it carries the same names. Pure: no three.js.
 */

export const BIKE_STRUCTURE = [
  'bike',
  'chassis',
  'steering',
  'engine',
  'wheel_front',
  'wheel_rear',
] as const;

/** Parts that later milestones remove, swap or animate. */
export const BIKE_PARTS = [
  'oil_filter',
  'oil_cap',
  'air_cover',
  'air_filter',
  'plug_l',
  'plug_r',
  'final_drive',
] as const;

export const BIKE_ANCHORS = [
  'socket_filter',
  'pivot_oil',
  'socket_pan',
  'pivot_air_cover',
  'socket_air',
  'socket_plug_l',
  'socket_plug_r',
  'anchor_final_drive',
  'socket_crash_bar',
  'socket_support_l',
  'socket_support_r',
  'socket_bag_l',
  'socket_bag_r',
  'socket_rear_rack',
  'cam_oil',
  'cam_air',
  'cam_plugs',
  'cam_final_drive',
  'cam_cockpit',
  'cam_wash_front',
  'cam_wash_left',
  'cam_wash_right',
  'cam_wash_rear',
] as const;

/**
 * Service nodes of the remodel bike files: the oil drain seat (local +Y = the way the bolt comes out) and two
 * service cameras. The export check (gltf_tools.mjs) requires them; the game uses them when present and falls
 * back without them, so they are not in requiredBikeNodes() and an older bike file still loads.
 */
export const BIKE_SERVICE_NODES = [
  'socket_oil_drain',
  'cam_oil_drain',
  'cam_plugs_r',
] as const;

export const WASH_ZONES = [
  'front_fender',
  'rear_fender',
  'tank',
  'left_body',
  'right_body',
  'exterior_trim',
] as const;

export const PROTECTED_TAGS = [
  'electrical',
  'intake',
  'exhaust',
  'brakes',
  'seals',
  'bearings',
] as const;

export const ROOM_ANCHORS = [
  'shutter',
  'door_light_strip',
  'wash_hose_hook',
  'wash_switch',
  'dry_lamp',
  'dry_lamp_element',
  'stereo',
  'cam_service_log',
] as const;

export type BikeStructureName = (typeof BIKE_STRUCTURE)[number];
export type BikePartName = (typeof BIKE_PARTS)[number];
export type BikeAnchorName = (typeof BIKE_ANCHORS)[number];
export type WashZoneId = (typeof WASH_ZONES)[number];
export type ProtectedTag = (typeof PROTECTED_TAGS)[number];
export type WashZoneNodeName = `wash_${WashZoneId}`;
export type BikeNodeName =
  BikeStructureName | BikePartName | BikeAnchorName | WashZoneNodeName;
export type RoomAnchorName = (typeof ROOM_ANCHORS)[number];

export const washNodeName = (zone: WashZoneId): WashZoneNodeName =>
  `wash_${zone}`;

/** Every node name the bike must carry. */
export function requiredBikeNodes(): BikeNodeName[] {
  return [
    ...BIKE_STRUCTURE,
    ...BIKE_PARTS,
    ...BIKE_ANCHORS,
    ...WASH_ZONES.map(washNodeName),
  ];
}

export interface NodeReport {
  missing: string[];
  /** Protected tags that no part carries. */
  untagged: string[];
  ok: boolean;
}

/**
 * Check a scene against the contract. `has` answers whether a named node
 * exists, `tags` is the set of protected tags found on parts.
 */
export function validateNodes(
  required: readonly string[],
  has: (name: string) => boolean,
  tags: ReadonlySet<string> = new Set(PROTECTED_TAGS),
): NodeReport {
  const missing = required.filter((n) => !has(n));
  const untagged = PROTECTED_TAGS.filter((t) => !tags.has(t));
  return {
    missing,
    untagged,
    ok: missing.length === 0 && untagged.length === 0,
  };
}
