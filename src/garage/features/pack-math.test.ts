import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameConfig as cfg } from '../content/garage.ts';
import { itemById, checkPlacement, autoPack } from '../state/inventory.ts';
import type { PackedMap } from '../state/inventory.ts';
import type { Placement } from '../state/types.ts';
import {
  anchorForPointer,
  balance,
  cellFromPoint,
  clampCursor,
  coversCell,
  fillRatio,
  footprintCells,
  highlightCells,
  missingEssentials,
  placementForTap,
  reasonKey,
  startCursor,
  stepCursor,
  validate,
  validPlacements,
} from './pack-math.ts';
import { text } from '../content/garage.ts';

const installed = ['bag_left', 'bag_right', 'rear_rack'];
const item = (id: string) => itemById(cfg, id)!;
const rect = { left: 100, top: 50, width: 400, height: 300 };

test('cellFromPoint maps pixels to cells and rejects the outside', () => {
  assert.deepEqual(cellFromPoint(rect, 4, 3, 100, 50), { x: 0, y: 0 });
  assert.deepEqual(cellFromPoint(rect, 4, 3, 499.9, 349.9), { x: 3, y: 2 });
  assert.deepEqual(cellFromPoint(rect, 4, 3, 250, 160), { x: 1, y: 1 });
  assert.equal(cellFromPoint(rect, 4, 3, 99, 100), null);
  assert.equal(cellFromPoint(rect, 4, 3, 500, 100), null);
  assert.equal(cellFromPoint(rect, 4, 3, 200, 350), null);
  assert.equal(cellFromPoint({ ...rect, width: 0 }, 4, 3, 100, 100), null);
});

test('anchorForPointer holds an item by its middle', () => {
  assert.deepEqual(anchorForPointer(item('bedroll'), 0, { x: 1, y: 1 }), { x: 0, y: 1 - 0 });
  assert.deepEqual(anchorForPointer(item('rain_layer'), 0, { x: 2, y: 2 }), { x: 2, y: 2 });
  assert.deepEqual(anchorForPointer(item('water'), 90, { x: 2, y: 1 }), { x: 2, y: 1 });
  assert.deepEqual(anchorForPointer(item('water'), 0, { x: 2, y: 1 }), { x: 2, y: 1 });
  assert.deepEqual(anchorForPointer(item('patch'), 0, { x: 3, y: 2 }), { x: 3, y: 2 });
});

test('footprintCells and coversCell agree', () => {
  const p: Placement = { zone: 'left', x: 1, y: 1, rotation: 90 };
  const cells = footprintCells(item('water'), p);
  assert.equal(cells.length, 2);
  assert.deepEqual(cells, [{ x: 1, y: 1 }, { x: 2, y: 1 }]);
  for (const c of cells) assert.ok(coversCell(item('water'), p, 'left', c));
  assert.ok(!coversCell(item('water'), p, 'right', cells[0]!));
  assert.ok(!coversCell(item('water'), p, 'left', { x: 3, y: 1 }));
});

test('validate mirrors checkPlacement for every cell, item and rotation', () => {
  const packed: PackedMap = {
    first_aid: { zone: 'left', x: 0, y: 0, rotation: 0 },
    bedroll: { zone: 'rack', x: 0, y: 0, rotation: 0 },
  };
  let seen = 0;
  for (const it of cfg.inventory.items) {
    for (const zone of Object.keys(cfg.inventory.zones)) {
      const z = cfg.inventory.zones[zone]!;
      for (const rotation of [0, 90] as const)
        for (let y = -1; y <= z.height; y++)
          for (let x = -1; x <= z.width; x++) {
            const p = { zone, x, y, rotation };
            assert.deepEqual(
              validate(cfg, packed, installed, it, p),
              checkPlacement(cfg, packed, installed, it, p, it.id),
            );
            seen++;
          }
    }
  }
  assert.ok(seen > 1000);
});

test('rejections: out of bounds, occupied, locked bag, rotation, zone', () => {
  const packed: PackedMap = { first_aid: { zone: 'left', x: 0, y: 0, rotation: 0 } };
  const r = (id: string, p: Placement, inst = installed) => {
    const res = validate(cfg, packed, inst, item(id), p);
    return res.ok ? 'ok' : res.reason;
  };
  assert.equal(r('food', { zone: 'left', x: 3, y: 0, rotation: 0 }), 'bounds');
  assert.equal(r('food', { zone: 'left', x: 1, y: 0, rotation: 0 }), 'occupied');
  assert.equal(r('food', { zone: 'left', x: 2, y: 0, rotation: 0 }), 'ok');
  assert.equal(r('food', { zone: 'rack', x: 0, y: 0, rotation: 0 }), 'zone');
  assert.equal(r('helmet', { zone: 'left', x: 0, y: 2, rotation: 0 }), 'worn');
  assert.equal(r('patch', { zone: 'left', x: 3, y: 2, rotation: 0 }, ['bag_right']), 'locked_zone');
  assert.equal(r('patch', { zone: 'left', x: 3, y: 2, rotation: 90 }), 'ok');
  assert.equal(r('map_journal', { zone: 'left', x: 3, y: 2, rotation: 0 }), 'ok');
});

test('every failure reason has neutral copy', () => {
  for (const reason of ['zone', 'worn', 'rotation', 'bounds', 'occupied', 'locked_zone']) {
    const key = reasonKey(reason);
    const t = text(key);
    assert.notEqual(t, key, key);
    assert.ok(!/fail|error|wrong|invalid|bad/i.test(t), t);
  }
});

test('validPlacements: an empty bag offers every in bounds spot', () => {
  const list = validPlacements(cfg, {}, installed, item('bedroll'));
  // Rack 4x2: bedroll 3x2 fits at x 0..1 (2 spots), rotated 2x3 does not fit.
  assert.equal(list.length, 2);
  assert.ok(list.every((p) => p.zone === 'rack' && p.rotation === 0));
  const water = validPlacements(cfg, {}, installed, item('water'), 0);
  // 1x2 in two 4x3 bags: 4 columns x 2 rows x 2 bags
  assert.equal(water.length, 16);
  assert.equal(validPlacements(cfg, {}, installed, item('helmet')).length, 0);
});

test('highlightCells marks exactly the anchors of valid placements', () => {
  const packed: PackedMap = { rain_layer: { zone: 'left', x: 0, y: 0, rotation: 0 } };
  const map = highlightCells(cfg, packed, installed, item('patch'), 0);
  const left = map.get('left')!;
  assert.ok(!left.has(0) && !left.has(1) && !left.has(4) && !left.has(5));
  assert.ok(left.has(2) && left.has(11));
  assert.equal(map.get('rack')?.size ?? 0, 0);
});

test('placementForTap prefers the tapped anchor and falls back to a covering one', () => {
  const direct = placementForTap(cfg, {}, installed, item('food'), 0, 'left', { x: 1, y: 1 });
  assert.deepEqual(direct, { zone: 'left', x: 1, y: 1, rotation: 0 });
  // Tapping the last column of a 2 wide item: anchor shifts so it stays in bounds.
  const edge = placementForTap(cfg, {}, installed, item('food'), 0, 'left', { x: 3, y: 0 });
  assert.ok(edge && edge.x === 2 && coversCell(item('food'), edge, 'left', { x: 3, y: 0 }));
  const packed: PackedMap = { rain_layer: { zone: 'left', x: 0, y: 0, rotation: 0 } };
  assert.equal(placementForTap(cfg, packed, installed, item('food'), 0, 'left', { x: 0, y: 0 }), null);
});

test('stepCursor moves inside a grid and hops between grids', () => {
  const f = item('food'); // 2x1
  let c = { zone: 'left', x: 0, y: 0, rotation: 0 as 0 | 90 };
  c = stepCursor(cfg, f, c, 'right');
  assert.deepEqual(c, { zone: 'left', x: 1, y: 0, rotation: 0 });
  c = stepCursor(cfg, f, c, 'right');
  assert.equal(c.zone, 'left');
  assert.equal(c.x, 2);
  c = stepCursor(cfg, f, c, 'right');
  assert.deepEqual(c, { zone: 'right', x: 0, y: 0, rotation: 0 });
  c = stepCursor(cfg, f, c, 'left');
  assert.deepEqual(c, { zone: 'left', x: 2, y: 0, rotation: 0 });
  c = stepCursor(cfg, f, c, 'up');
  assert.equal(c.y, 0);
  c = stepCursor(cfg, f, c, 'down');
  c = stepCursor(cfg, f, c, 'down');
  c = stepCursor(cfg, f, c, 'down');
  assert.equal(c.zone, 'rack');
  assert.equal(c.y, 0);
  c = stepCursor(cfg, f, c, 'up');
  assert.equal(c.zone, 'left');
  assert.equal(c.y, 2);
});

test('clampCursor keeps a rotated footprint inside the zone', () => {
  const c = clampCursor(cfg, item('food'), { zone: 'left', x: 3, y: 2, rotation: 90 });
  assert.deepEqual(c, { zone: 'left', x: 3, y: 1, rotation: 90 });
  const d = clampCursor(cfg, item('water'), { zone: 'rack', x: 3, y: 1, rotation: 0 });
  assert.equal(d.y, 0);
});

test('startCursor lands on a valid spot when one exists', () => {
  const c = startCursor(cfg, {}, installed, item('bedroll'));
  assert.ok(validate(cfg, {}, installed, item('bedroll'), c).ok);
  assert.equal(c.zone, 'rack');
});

test('balance is advisory and symmetric', () => {
  assert.equal(balance(cfg, {}).label, 'even');
  const l: PackedMap = { rain_layer: { zone: 'left', x: 0, y: 0, rotation: 0 } };
  assert.equal(balance(cfg, l).label, 'left');
  const r: PackedMap = { rain_layer: { zone: 'right', x: 0, y: 0, rotation: 0 } };
  assert.equal(balance(cfg, r).label, 'right');
  const both: PackedMap = {
    rain_layer: { zone: 'left', x: 0, y: 0, rotation: 0 },
    camp_pot: { zone: 'right', x: 0, y: 0, rotation: 0 },
  };
  assert.deepEqual(balance(cfg, both), { left: 4, right: 4, tilt: 0, label: 'even' });
  // Rack items do not tilt the bike.
  assert.equal(balance(cfg, { bedroll: { zone: 'rack', x: 0, y: 0, rotation: 0 } }).label, 'even');
});

test('fillRatio and missingEssentials', () => {
  const packed: PackedMap = { rain_layer: { zone: 'left', x: 0, y: 0, rotation: 0 } };
  assert.equal(fillRatio(cfg, packed, 'left'), 4 / 12);
  assert.equal(fillRatio(cfg, packed, 'right'), 0);
  assert.equal(fillRatio(cfg, packed, 'nope'), 0);
  assert.equal(missingEssentials(cfg, {}, []).length, 9);
  const res = autoPack(cfg, {}, [], installed)!;
  assert.deepEqual(missingEssentials(cfg, res.packed, res.worn), []);
  assert.deepEqual(missingEssentials(cfg, res.packed, ['helmet']), ['gloves']);
});
