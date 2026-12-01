/*
 * Pure maths of the packing overlay: which cell a pointer is over, where an
 * item's footprint lands, whether a placement is valid (it calls the same
 * checkPlacement the reducer uses, so the ghost can never disagree with the
 * state layer), keyboard movement across the three grids, the list of valid
 * placements for tap mode, and the advisory left/right balance. No DOM, no
 * three.js: node:test imports this file.
 */
import type { GameConfig, ItemDef, Placement } from '../state/types.ts';
import { checkPlacement, footprint, itemById } from '../state/inventory.ts';
import type { PackedMap, PlaceCheck } from '../state/inventory.ts';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Cell {
  x: number;
  y: number;
}

export interface Cursor extends Placement {}

export type Dir = 'left' | 'right' | 'up' | 'down';

/** Cell under a client point for a grid drawn in `rect`, or null when outside the grid. */
export function cellFromPoint(
  rect: Rect,
  cols: number,
  rows: number,
  px: number,
  py: number,
): Cell | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const fx = (px - rect.left) / rect.width;
  const fy = (py - rect.top) / rect.height;
  if (fx < 0 || fy < 0 || fx >= 1 || fy >= 1) return null;
  return { x: Math.floor(fx * cols), y: Math.floor(fy * rows) };
}

/**
 * Top left cell of a footprint that is held by its middle: the pointer cell
 * is the centre cell of the footprint (rounded toward the start for even sizes).
 */
export function anchorForPointer(
  item: ItemDef,
  rotation: 0 | 90,
  cell: Cell,
): Cell {
  const { w, h } = footprint(item, rotation);
  return { x: cell.x - Math.floor((w - 1) / 2), y: cell.y - Math.floor((h - 1) / 2) };
}

/** The cells a placement covers. */
export function footprintCells(item: ItemDef, p: Placement): Cell[] {
  const { w, h } = footprint(item, p.rotation);
  const out: Cell[] = [];
  for (let dy = 0; dy < h; dy++)
    for (let dx = 0; dx < w; dx++) out.push({ x: p.x + dx, y: p.y + dy });
  return out;
}

/** Same rule as the reducer: PACK is accepted exactly when this is ok. */
export function validate(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
  item: ItemDef,
  p: Placement,
): PlaceCheck {
  return checkPlacement(cfg, packed, installed, item, p, item.id);
}

/** Dotted copy key of a failure (neutral wording, see strings.en.reject.pack). */
export function reasonKey(reason: string): string {
  return `reject.pack.${reason}`;
}

/** Is a cell of a zone inside the footprint of a placement? */
export function coversCell(
  item: ItemDef,
  p: Placement,
  zone: string,
  cell: Cell,
): boolean {
  if (p.zone !== zone) return false;
  const { w, h } = footprint(item, p.rotation);
  return cell.x >= p.x && cell.x < p.x + w && cell.y >= p.y && cell.y < p.y + h;
}

/** Every valid placement of an item (both rotations when it turns). Used by tap mode. */
export function validPlacements(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
  item: ItemDef,
  rotation?: 0 | 90,
): Placement[] {
  const out: Placement[] = [];
  if (item.allowedZoneType === 'worn') return out;
  const rots: (0 | 90)[] =
    rotation !== undefined ? [rotation] : item.rotatable ? [0, 90] : [0];
  for (const zone of Object.keys(cfg.inventory.zones)) {
    const z = cfg.inventory.zones[zone]!;
    for (const r of rots) {
      for (let y = 0; y < z.height; y++)
        for (let x = 0; x < z.width; x++) {
          const p: Placement = { zone, x, y, rotation: r };
          if (validate(cfg, packed, installed, item, p).ok) out.push(p);
        }
    }
  }
  return out;
}

/** Cells (per zone) where a tap would place the item at all: the highlighted squares. */
export function highlightCells(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
  item: ItemDef,
  rotation: 0 | 90,
): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const p of validPlacements(cfg, packed, installed, item, rotation)) {
    const z = cfg.inventory.zones[p.zone]!;
    let set = out.get(p.zone);
    if (!set) out.set(p.zone, (set = new Set()));
    set.add(p.y * z.width + p.x);
  }
  return out;
}

/** Placement for a tap on a cell: the footprint anchored at the tapped cell, else the nearest valid anchor that still covers it. */
export function placementForTap(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
  item: ItemDef,
  rotation: 0 | 90,
  zone: string,
  cell: Cell,
): Placement | null {
  const direct: Placement = { zone, x: cell.x, y: cell.y, rotation };
  if (validate(cfg, packed, installed, item, direct).ok) return direct;
  const centred = anchorForPointer(item, rotation, cell);
  const c: Placement = { zone, x: centred.x, y: centred.y, rotation };
  if (validate(cfg, packed, installed, item, c).ok) return c;
  for (const p of validPlacements(cfg, packed, installed, item, rotation)) {
    if (p.zone === zone && coversCell(item, p, zone, cell)) return p;
  }
  return null;
}

/** Zone order used by the keyboard: left bag, right bag, rack. */
export function zoneOrder(cfg: GameConfig): string[] {
  return Object.keys(cfg.inventory.zones);
}

/**
 * One arrow key step of the keyboard cursor. Stays inside the zone; moving
 * past an edge hops to the neighbouring grid (left <-> right, bags -> rack,
 * rack -> bags). The cursor is always kept inside the zone bounds.
 */
export function stepCursor(
  cfg: GameConfig,
  item: ItemDef,
  cur: Cursor,
  dir: Dir,
): Cursor {
  const order = zoneOrder(cfg);
  const bags = order.filter((z) => cfg.inventory.zoneInfo[z]?.type === 'bag');
  const racks = order.filter((z) => cfg.inventory.zoneInfo[z]?.type === 'rack');
  const dims = (zone: string, rotation: 0 | 90) => {
    const z = cfg.inventory.zones[zone]!;
    const f = footprint(item, rotation);
    return { maxX: Math.max(0, z.width - f.w), maxY: Math.max(0, z.height - f.h) };
  };
  const clampTo = (zone: string, x: number, y: number): Cursor => {
    const d = dims(zone, cur.rotation);
    return {
      zone,
      x: Math.min(d.maxX, Math.max(0, x)),
      y: Math.min(d.maxY, Math.max(0, y)),
      rotation: cur.rotation,
    };
  };
  const { maxX, maxY } = dims(cur.zone, cur.rotation);
  let { x, y } = cur;
  const isBag = bags.includes(cur.zone);
  const bi = bags.indexOf(cur.zone);
  if (dir === 'left') {
    if (x > 0) return clampTo(cur.zone, x - 1, y);
    if (isBag && bi > 0) return clampTo(bags[bi - 1]!, 99, y);
    return clampTo(cur.zone, x, y);
  }
  if (dir === 'right') {
    if (x < maxX) return clampTo(cur.zone, x + 1, y);
    if (isBag && bi < bags.length - 1) return clampTo(bags[bi + 1]!, 0, y);
    return clampTo(cur.zone, x, y);
  }
  if (dir === 'up') {
    if (y > 0) return clampTo(cur.zone, x, y - 1);
    if (!isBag && bags.length > 0) return clampTo(bags[0]!, x, 99);
    return clampTo(cur.zone, x, y);
  }
  if (y < maxY) return clampTo(cur.zone, x, y + 1);
  if (isBag && racks.length > 0) return clampTo(racks[0]!, x, 0);
  return clampTo(cur.zone, x, y);
}

/** Keep a cursor valid after a rotation (the footprint changed shape). */
export function clampCursor(cfg: GameConfig, item: ItemDef, cur: Cursor): Cursor {
  const z = cfg.inventory.zones[cur.zone];
  if (!z) return cur;
  const f = footprint(item, cur.rotation);
  return {
    zone: cur.zone,
    rotation: cur.rotation,
    x: Math.min(Math.max(0, z.width - f.w), Math.max(0, cur.x)),
    y: Math.min(Math.max(0, z.height - f.h), Math.max(0, cur.y)),
  };
}

/** First zone that can take the item, for the keyboard cursor start. */
export function startCursor(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
  item: ItemDef,
): Cursor {
  const first = validPlacements(cfg, packed, installed, item)[0];
  if (first) return first;
  const zone =
    zoneOrder(cfg).find(
      (z) => cfg.inventory.zoneInfo[z]?.type === item.allowedZoneType,
    ) ?? zoneOrder(cfg)[0]!;
  return { zone, x: 0, y: 0, rotation: 0 };
}

export interface Balance {
  left: number;
  right: number;
  /** -1 (all left) .. 1 (all right), 0 when even or empty. */
  tilt: number;
  label: 'left' | 'right' | 'even';
}

/** Advisory balance: occupied cells in the left bag against the right bag. Never a rule. */
export function balance(cfg: GameConfig, packed: PackedMap): Balance {
  let left = 0;
  let right = 0;
  for (const id of Object.keys(packed)) {
    const def = itemById(cfg, id);
    const p = packed[id]!;
    if (!def) continue;
    const f = footprint(def, p.rotation);
    if (p.zone === 'left') left += f.w * f.h;
    else if (p.zone === 'right') right += f.w * f.h;
  }
  const total = left + right;
  const tilt = total === 0 ? 0 : (right - left) / total;
  const label = Math.abs(tilt) < 0.2 ? 'even' : tilt < 0 ? 'left' : 'right';
  return { left, right, tilt, label };
}

/** Share of a zone's cells that are filled, 0..1. */
export function fillRatio(cfg: GameConfig, packed: PackedMap, zone: string): number {
  const z = cfg.inventory.zones[zone];
  if (!z) return 0;
  let used = 0;
  for (const id of Object.keys(packed)) {
    const p = packed[id]!;
    const def = itemById(cfg, id);
    if (!def || p.zone !== zone) continue;
    const f = footprint(def, p.rotation);
    used += f.w * f.h;
  }
  return Math.min(1, used / (z.width * z.height));
}

/** Essentials still missing (worn ones by the worn list, the rest by the packed map). */
export function missingEssentials(
  cfg: GameConfig,
  packed: PackedMap,
  worn: readonly string[],
): string[] {
  const out: string[] = [];
  for (const it of cfg.inventory.items) {
    if (!it.required) continue;
    if (it.allowedZoneType === 'worn' ? !worn.includes(it.id) : !(it.id in packed))
      out.push(it.id);
  }
  return out;
}
