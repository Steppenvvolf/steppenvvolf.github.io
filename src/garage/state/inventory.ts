import type { GameConfig, ItemDef, ItemId, Placement } from './types.ts';
import { hasOwn } from './graph.ts';

export type PackedMap = Record<ItemId, Placement>;

export type PlaceFailure =
  'zone' | 'worn' | 'rotation' | 'bounds' | 'occupied' | 'locked_zone';
export type PlaceCheck = { ok: true } | { ok: false; reason: PlaceFailure };

export function itemById(cfg: GameConfig, id: string): ItemDef | undefined {
  for (const it of cfg.inventory.items) if (it.id === id) return it;
  return undefined;
}

export function essentialItems(cfg: GameConfig): ItemDef[] {
  return cfg.inventory.items.filter((i) => i.required);
}

export function wornItems(cfg: GameConfig): ItemDef[] {
  return cfg.inventory.items.filter((i) => i.allowedZoneType === 'worn');
}

export function footprint(
  item: ItemDef,
  rotation: 0 | 90,
): { w: number; h: number } {
  return rotation === 90
    ? { w: item.height, h: item.width }
    : { w: item.width, h: item.height };
}

export function zoneIds(cfg: GameConfig): string[] {
  return Object.keys(cfg.inventory.zones);
}

/**
 * Pure placement check. `installed` is the list of installed part ids (a zone needs its part).
 * `ignoreId` excludes one item from overlap tests (used when moving a placed item).
 */
export function checkPlacement(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
  item: ItemDef,
  p: Placement,
  ignoreId?: string,
): PlaceCheck {
  if (item.allowedZoneType === 'worn') return { ok: false, reason: 'worn' };
  if (
    !hasOwn(cfg.inventory.zones, p.zone) ||
    !hasOwn(cfg.inventory.zoneInfo, p.zone)
  ) {
    return { ok: false, reason: 'zone' };
  }
  const info = cfg.inventory.zoneInfo[p.zone]!;
  if (info.type !== item.allowedZoneType) return { ok: false, reason: 'zone' };
  if (!installed.includes(info.requires))
    return { ok: false, reason: 'locked_zone' };
  if (p.rotation === 90 && !item.rotatable)
    return { ok: false, reason: 'rotation' };
  const zone = cfg.inventory.zones[p.zone]!;
  const { w, h } = footprint(item, p.rotation);
  if (!Number.isInteger(p.x) || !Number.isInteger(p.y))
    return { ok: false, reason: 'bounds' };
  if (p.x < 0 || p.y < 0 || p.x + w > zone.width || p.y + h > zone.height) {
    return { ok: false, reason: 'bounds' };
  }
  for (const otherId of Object.keys(packed)) {
    if (otherId === ignoreId || otherId === item.id) continue;
    const o = packed[otherId]!;
    if (o.zone !== p.zone) continue;
    const od = itemById(cfg, otherId);
    if (!od) continue;
    const of = footprint(od, o.rotation);
    if (
      p.x < o.x + of.w &&
      o.x < p.x + w &&
      p.y < o.y + of.h &&
      o.y < p.y + h
    ) {
      return { ok: false, reason: 'occupied' };
    }
  }
  return { ok: true };
}

/** Whole-layout validation (used when loading a save). Returns an error string or null. */
export function validateLayout(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
): string | null {
  const placedSoFar: PackedMap = {};
  for (const id of Object.keys(packed)) {
    const item = itemById(cfg, id);
    if (!item) return `unknown item ${id}`;
    const p = packed[id]!;
    const res = checkPlacement(cfg, placedSoFar, installed, item, p);
    if (!res.ok) return `${id}: ${res.reason}`;
    placedSoFar[id] = p;
  }
  return null;
}

/** First fit scan: zones in config order, rows then columns, rotation 0 then 90. */
export function firstFit(
  cfg: GameConfig,
  packed: PackedMap,
  installed: readonly string[],
  item: ItemDef,
): Placement | null {
  for (const zone of zoneIds(cfg)) {
    const z = cfg.inventory.zones[zone]!;
    for (let y = 0; y < z.height; y++) {
      for (let x = 0; x < z.width; x++) {
        for (const rotation of [0, 90] as const) {
          if (rotation === 90 && !item.rotatable) continue;
          const p: Placement = { zone, x, y, rotation };
          if (checkPlacement(cfg, packed, installed, item, p).ok) return p;
        }
      }
    }
  }
  return null;
}

/** Largest first, ties by config order. */
function bySizeDesc(cfg: GameConfig, items: ItemDef[]): ItemDef[] {
  const index = (i: ItemDef) => cfg.inventory.items.indexOf(i);
  return items
    .slice()
    .sort(
      (a, b) => b.width * b.height - a.width * a.height || index(a) - index(b),
    );
}

export function essentialsPlaced(
  cfg: GameConfig,
  packed: PackedMap,
  worn: readonly string[],
): boolean {
  for (const it of essentialItems(cfg)) {
    if (it.allowedZoneType === 'worn') {
      if (!worn.includes(it.id)) return false;
    } else if (!hasOwn(packed, it.id)) return false;
  }
  return true;
}

/** True when every required rack-type item sits in a rack zone. */
export function rackLoaded(cfg: GameConfig, packed: PackedMap): boolean {
  for (const it of essentialItems(cfg)) {
    if (it.allowedZoneType !== 'rack') continue;
    const p = hasOwn(packed, it.id) ? packed[it.id] : undefined;
    if (!p) return false;
    const info = hasOwn(cfg.inventory.zoneInfo, p.zone)
      ? cfg.inventory.zoneInfo[p.zone]
      : undefined;
    if (!info || info.type !== 'rack') return false;
  }
  return true;
}

export interface AutoPackResult {
  packed: PackedMap;
  worn: string[];
  returned: string[];
}

/**
 * Deterministic auto-pack. Essentials always win:
 *  A. keep the player's essential placements, first-fit the missing ones (largest first);
 *  B. if A fails, lay all essentials out again from an empty layout (largest first).
 * Optional items are then re-added at their old spot when they still fit; the rest are returned.
 * Returns null only if the config itself cannot hold its essentials.
 */
export function autoPack(
  cfg: GameConfig,
  packed: PackedMap,
  worn: readonly string[],
  installed: readonly string[],
): AutoPackResult | null {
  const essentials = bySizeDesc(
    cfg,
    essentialItems(cfg).filter((i) => i.allowedZoneType !== 'worn'),
  );

  const attempt = (keep: boolean): PackedMap | null => {
    const layout: PackedMap = {};
    if (keep) {
      for (const it of essentials) {
        if (hasOwn(packed, it.id)) layout[it.id] = packed[it.id]!;
      }
    }
    for (const it of essentials) {
      if (hasOwn(layout, it.id)) continue;
      const p = firstFit(cfg, layout, installed, it);
      if (!p) return null;
      layout[it.id] = p;
    }
    return layout;
  };

  const layout = attempt(true) ?? attempt(false);
  if (!layout) return null;

  const returned: string[] = [];
  for (const it of cfg.inventory.items) {
    if (it.required || it.allowedZoneType === 'worn') continue;
    if (!hasOwn(packed, it.id)) continue;
    const old = packed[it.id]!;
    if (checkPlacement(cfg, layout, installed, it, old).ok) layout[it.id] = old;
    else returned.push(it.id);
  }

  const newWorn = worn.slice();
  for (const it of essentialItems(cfg)) {
    if (it.allowedZoneType === 'worn' && !newWorn.includes(it.id))
      newWorn.push(it.id);
  }
  return { packed: layout, worn: newWorn, returned };
}
