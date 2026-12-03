/*
 * The memory shelf bottles, as data: the fixed order, the silhouette of each
 * bottle, the look of its label, and where each one stands on the shelf. No
 * three.js here, so the order, the navigation and the layout are unit tested
 * (bottles-model.test.ts). All the words (names, card text, label lines) live
 * in content/garage.ts under strings.en.bottles.
 */

/** The nine bottles, in the order the owner asked for. The card navigation follows this order. */
export const BOTTLE_IDS = [
  'jack',
  'elijah',
  'nikka',
  'woodford',
  'fourroses',
  'vinjak',
  'rakija',
  'medvedja',
  'brlja',
] as const;

export type BottleId = (typeof BOTTLE_IDS)[number];

export const BOTTLE_COUNT = BOTTLE_IDS.length;

export const bottleIndex = (id: string): number =>
  (BOTTLE_IDS as readonly string[]).indexOf(id);

/** Previous (dir -1) or next (dir 1) bottle, wrapping round the shelf. */
export function stepBottle(
  index: number,
  dir: 1 | -1,
  n: number = BOTTLE_COUNT,
): number {
  if (n <= 0) return 0;
  return (((index + dir) % n) + n) % n;
}

/* ---------- silhouettes (metres, bottle standing on the shelf, facing the player) ---------- */

export type BodyKind = 'round' | 'square' | 'flat';
export type CapKind = 'screw' | 'cork' | 'foil';

export interface Silhouette {
  /** round: a lathe. square: an extruded rounded square with a round shoulder. flat: a lathe squashed into a flask. */
  kind: BodyKind;
  /** Width across the body (the diameter for a round bottle). */
  w: number;
  /** Depth front to back (equals w unless the bottle is flat). */
  d: number;
  /** Straight part of the body. */
  bodyH: number;
  /** Rounded shoulder up to the neck. */
  shoulderH: number;
  neckR: number;
  neckH: number;
  /** Corner radius of a square body. */
  corner: number;
  /** Radius at the shoulder over radius at the base: below 1 tapers upward. */
  taper: number;
  cap: { kind: CapKind; color: number; head?: number; h: number; r: number };
  /** Colour of the spirit, wine or home made drink below the fill line. */
  liquid: number;
  /** Colour of the glass above the fill line. */
  glass: number;
  /** Fill line as a fraction of the height to the base of the neck. */
  fill: number;
}

export const SILHOUETTES: Record<BottleId, Silhouette> = {
  // Square body, sloped round shoulders, black screw cap.
  jack: {
    kind: 'square',
    w: 0.072,
    d: 0.072,
    bodyH: 0.155,
    shoulderH: 0.04,
    neckR: 0.0135,
    neckH: 0.028,
    corner: 0.012,
    taper: 1,
    cap: { kind: 'screw', color: 0x1a1816, h: 0.025, r: 0.0175 },
    liquid: 0x5a2d10,
    glass: 0x8d8576,
    fill: 0.92,
  },
  // Round, short shoulder, cork stopper with a dark head.
  elijah: {
    kind: 'round',
    w: 0.079,
    d: 0.079,
    bodyH: 0.15,
    shoulderH: 0.032,
    neckR: 0.0165,
    neckH: 0.045,
    corner: 0,
    taper: 1,
    cap: { kind: 'cork', color: 0xb08a5a, head: 0x2a1a12, h: 0.034, r: 0.0165 },
    liquid: 0x7b3c12,
    glass: 0x9a8f78,
    fill: 0.9,
  },
  // Compact squat square bottle, short neck.
  nikka: {
    kind: 'square',
    w: 0.078,
    d: 0.078,
    bodyH: 0.115,
    shoulderH: 0.03,
    neckR: 0.015,
    neckH: 0.02,
    corner: 0.014,
    taper: 1,
    cap: { kind: 'screw', color: 0x1d1b1a, h: 0.022, r: 0.0175 },
    liquid: 0x8a4a14,
    glass: 0x8f8a7c,
    fill: 0.92,
  },
  // Flat flask: wide and thin, broad shoulders, cork with a dark topper.
  woodford: {
    kind: 'flat',
    w: 0.1,
    d: 0.052,
    bodyH: 0.115,
    shoulderH: 0.05,
    neckR: 0.0165,
    neckH: 0.03,
    corner: 0,
    taper: 1,
    cap: { kind: 'cork', color: 0xb08a5a, head: 0x1f1a17, h: 0.03, r: 0.0165 },
    liquid: 0x7d3b10,
    glass: 0x9a927f,
    fill: 0.92,
  },
  // Tall round bottle with a slight taper and a red cap.
  fourroses: {
    kind: 'round',
    w: 0.072,
    d: 0.072,
    bodyH: 0.17,
    shoulderH: 0.05,
    neckR: 0.0145,
    neckH: 0.032,
    corner: 0,
    taper: 0.94,
    cap: { kind: 'screw', color: 0x8a1d18, h: 0.026, r: 0.018 },
    liquid: 0x8b4a14,
    glass: 0x98907e,
    fill: 0.93,
  },
  // Elegant round brandy bottle with a long taper and a long neck.
  vinjak: {
    kind: 'round',
    w: 0.072,
    d: 0.072,
    bodyH: 0.15,
    shoulderH: 0.07,
    neckR: 0.0145,
    neckH: 0.06,
    corner: 0,
    taper: 1,
    cap: { kind: 'cork', color: 0x9a7348, head: 0x3a2416, h: 0.028, r: 0.0155 },
    liquid: 0x7a3d10,
    glass: 0x8c6a3c,
    fill: 0.9,
  },
  // Plain reused clear bottle, home made plum brandy, cork stopper.
  rakija: {
    kind: 'round',
    w: 0.08,
    d: 0.08,
    bodyH: 0.14,
    shoulderH: 0.04,
    neckR: 0.016,
    neckH: 0.04,
    corner: 0,
    taper: 1,
    cap: { kind: 'cork', color: 0xc09a68, h: 0.03, r: 0.017 },
    liquid: 0xcdbf7c,
    glass: 0xdfe6e0,
    fill: 0.9,
  },
  // Bordeaux style wine bottle, dark green glass, foil capsule.
  medvedja: {
    kind: 'round',
    w: 0.074,
    d: 0.074,
    bodyH: 0.19,
    shoulderH: 0.04,
    neckR: 0.0145,
    neckH: 0.045,
    corner: 0,
    taper: 1,
    cap: { kind: 'foil', color: 0x5a1010, h: 0.035, r: 0.0168 },
    liquid: 0x1e3a22,
    glass: 0x1e3a22,
    fill: 1,
  },
  // Old reused bottle, dusty glass, cloudy home made rakija, cork stopper.
  brlja: {
    kind: 'round',
    w: 0.074,
    d: 0.074,
    bodyH: 0.15,
    shoulderH: 0.05,
    neckR: 0.016,
    neckH: 0.04,
    corner: 0,
    taper: 1,
    cap: { kind: 'cork', color: 0xc09a68, h: 0.03, r: 0.0175 },
    liquid: 0xb39a5e,
    glass: 0xb9b9a2,
    fill: 0.9,
  },
};

export const silhouetteHeight = (s: Silhouette): number =>
  s.bodyH + s.shoulderH + s.neckH + s.cap.h;

/* ---------- labels ---------- */

export type LabelFont = 'display' | 'serif' | 'sans' | 'hand';
export type LabelMotif = 'none' | 'dots' | 'hex' | 'stripe' | 'frame';

/** The look of one label. The words come from strings.en.bottles.<id>.label1, label2 and labelSub. */
export interface LabelDesign {
  bg: number;
  fg: number;
  accent: number;
  font: LabelFont;
  motif: LabelMotif;
}

export const LABELS: Record<BottleId, LabelDesign> = {
  jack: { bg: 0x141312, fg: 0xf0e7d5, accent: 0xb9ad96, font: 'display', motif: 'frame' },
  elijah: { bg: 0xe8dcc0, fg: 0x3a1c10, accent: 0x8a2c1c, font: 'serif', motif: 'stripe' },
  nikka: { bg: 0x1c2330, fg: 0xf0e7d5, accent: 0xd0a94a, font: 'sans', motif: 'frame' },
  woodford: { bg: 0xefe3c8, fg: 0x2d1a10, accent: 0x7a4a22, font: 'serif', motif: 'stripe' },
  fourroses: { bg: 0xe6c24a, fg: 0x3a1010, accent: 0xa8231c, font: 'display', motif: 'dots' },
  vinjak: { bg: 0x7a1a22, fg: 0xf2d68a, accent: 0xf2d68a, font: 'serif', motif: 'frame' },
  rakija: { bg: 0xe9dfc6, fg: 0x3a1a4a, accent: 0x6a2f7a, font: 'hand', motif: 'dots' },
  medvedja: { bg: 0x2a0f14, fg: 0xe0bd72, accent: 0xa8231c, font: 'serif', motif: 'frame' },
  brlja: { bg: 0xe9dfc6, fg: 0x3b2208, accent: 0x9a5a12, font: 'hand', motif: 'stripe' },
};

/* ---------- where they stand ---------- */

/**
 * The memory shelf in room coordinates, from room.glb / rg_east.py (build_memory): the unit stands against
 * the east wall (x 5), open to the west. Boards are 1.26 m wide along z (3.0 to 4.25) and 0.68 deep
 * (x 4.31 to 4.99). `top` is the upper face of each board.
 */
export const SHELF = {
  wallX: 5,
  frontX: 4.31,
  zMin: 3.0,
  zMax: 4.25,
  /** Upper faces of the second and third board. */
  boards: [1.0775, 1.5375] as const,
  /** Free height above each board. */
  clearance: [0.4, 0.4] as const,
} as const;

export interface Slot {
  id: BottleId;
  row: 0 | 1;
  x: number;
  y: number;
  z: number;
  /** Turn about +Y on top of "facing the player" (radians). */
  yaw: number;
}

/** Row 1 is the upper board (the five whiskies), row 0 the lower board (brandy, wine, home made). */
const ROWS: { row: 0 | 1; ids: readonly BottleId[]; z0: number; gap: number }[] = [
  { row: 1, ids: ['jack', 'elijah', 'nikka', 'woodford', 'fourroses'], z0: 3.46, gap: 0.016 },
  { row: 0, ids: ['vinjak', 'rakija', 'medvedja', 'brlja'], z0: 3.1, gap: 0.03 },
];

/** Small fixed jitter so the row does not look ruled: deterministic, no random. */
const JITTER = [0.1, -0.07, 0.12, -0.05, 0.08, -0.11, 0.06, -0.09, 0.04];

export function layoutSlots(): Slot[] {
  const out: Slot[] = [];
  for (const r of ROWS) {
    let z = r.z0;
    for (const id of r.ids) {
      const s = SILHOUETTES[id];
      const i = bottleIndex(id);
      const half = s.w / 2;
      out.push({
        id,
        row: r.row,
        x: 4.64 - (i % 2) * 0.02,
        y: SHELF.boards[r.row],
        z: z + half,
        yaw: JITTER[i] ?? 0,
      });
      z += s.w + r.gap;
    }
  }
  // Keep the public order: the slot list follows BOTTLE_IDS.
  return out.sort((a, b) => bottleIndex(a.id) - bottleIndex(b.id));
}

/**
 * Flask fill tint of each drink (the pack feature's chooser pours these into the flask): whiskies amber, Vinjak a
 * deeper amber, the two home-made brandies pale and faintly yellow (Brlja greyer, slightly cloudy), Medveda Krv dark red.
 */
export const FLASK_LIQUID: Record<BottleId, number> = {
  jack: 0xc77a22,
  elijah: 0xc2701c,
  nikka: 0xbf7a24,
  woodford: 0xc4741f,
  fourroses: 0xcf8a2a,
  vinjak: 0x9a5214,
  rakija: 0xe8e2b4,
  medvedja: 0x6a1220,
  brlja: 0xcfc48a,
};
