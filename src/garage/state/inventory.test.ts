import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reduce } from './reducer.ts';
import {
  autoPack,
  checkPlacement,
  essentialItems,
  essentialsPlaced,
  firstFit,
  itemById,
  validateLayout,
} from './inventory.ts';
import {
  apply,
  applyAll,
  cfg,
  dryDone,
  equipDone,
  preflightDone,
  reject,
  packDone,
} from './testkit.ts';
import { checklist, objectiveStatus } from './selectors.ts';
import type { GameEvent, ItemDef, Placement, RunState } from './types.ts';

const ALL_INSTALLED = [
  'crash_bar',
  'support_left',
  'support_right',
  'bag_left',
  'bag_right',
  'rear_rack',
];
const pack = (
  item: string,
  zone: string,
  x: number,
  y: number,
  rotation: 0 | 90 = 0,
): GameEvent => ({ type: 'PACK', item, zone, x, y, rotation });
const essentials = essentialItems(cfg);
const optionals = cfg.inventory.items.filter((i) => !i.required);
const item = (id: string): ItemDef => itemById(cfg, id) as ItemDef;

test('packing stays locked until all of crash bar, bags and rack are on', () => {
  let s = dryDone();
  reject(s, pack('water', 'left', 0, 0), 'locked');
  reject(s, { type: 'WEAR', item: 'helmet' }, 'locked');
  reject(s, { type: 'AUTO_PACK' }, 'locked');
  reject(s, { type: 'SECURE_RACK' }, 'locked');
  s = applyAll(s, [
    { type: 'INSTALL', part: 'support_left' },
    { type: 'INSTALL', part: 'bag_left' },
    { type: 'INSTALL', part: 'rear_rack' },
  ]);
  reject(s, pack('water', 'left', 0, 0), 'locked');
  s = applyAll(s, [
    { type: 'INSTALL', part: 'support_right' },
    { type: 'INSTALL', part: 'bag_right' },
    { type: 'INSTALL', part: 'crash_bar' },
  ]);
  apply(s, pack('water', 'left', 0, 0));
});

test('placement: bounds', () => {
  const s = equipDone();
  reject(s, pack('water', 'left', 4, 0), 'invalid_payload');
  reject(s, pack('water', 'left', 0, 2), 'invalid_payload'); // 1x2 would reach row 4 of 3
  reject(s, pack('water', 'left', -1, 0), 'invalid_payload');
  reject(s, pack('first_aid', 'left', 3, 0), 'invalid_payload'); // 2x1 at x=3 overflows
  reject(s, pack('rain_layer', 'right', 3, 2), 'invalid_payload');
  assert.equal(
    reject(s, pack('water', 'left', 4, 0), 'invalid_payload').messageKey,
    'reject.pack.bounds',
  );
  apply(s, pack('water', 'left', 3, 1)); // 1x2 fits exactly in the corner
  apply(s, pack('first_aid', 'left', 2, 2));
});

test('placement: overlap and moving an item', () => {
  let s = apply(equipDone(), pack('water', 'left', 0, 0));
  assert.equal(
    reject(s, pack('food', 'left', 0, 1), 'invalid_payload').messageKey,
    'reject.pack.occupied',
  );
  reject(s, pack('tool_roll', 'left', 0, 0), 'invalid_payload');
  s = apply(s, pack('food', 'left', 1, 0));
  // same item, same spot: duplicate
  reject(s, pack('food', 'left', 1, 0), 'duplicate');
  // moving onto its own old cells is allowed
  s = apply(s, pack('water', 'left', 0, 1));
  assert.deepEqual(s.packed.water, { zone: 'left', x: 0, y: 1, rotation: 0 });
  // moving onto another item is not
  reject(s, pack('water', 'left', 1, 0), 'invalid_payload');
  // other zone is independent
  apply(s, pack('tool_roll', 'right', 0, 0));
});

test('placement: allowed zone type and worn items', () => {
  const s = equipDone();
  assert.equal(
    reject(s, pack('bedroll', 'left', 0, 0), 'invalid_payload').messageKey,
    'reject.pack.zone',
  );
  reject(s, pack('water', 'rack', 0, 0), 'invalid_payload');
  reject(s, pack('helmet', 'left', 0, 0), 'invalid_payload');
  reject(s, { type: 'WEAR', item: 'water' }, 'invalid_payload');
  reject(s, pack('water', 'trunk', 0, 0), 'unknown_id');
  reject(s, pack('spoon', 'left', 0, 0), 'unknown_id');
  reject(s, pack('water', 'left', 0.5, 0), 'invalid_payload');
  reject(s, pack('water', 'left', 0, 0, 45 as 0), 'invalid_payload');
  reject(
    s,
    { type: 'PACK', item: 'water', zone: 'left', x: '0', y: 0, rotation: 0 },
    'invalid_payload',
  );
});

test('placement: rotation swaps width and height, only if rotatable', () => {
  const s = equipDone();
  apply(s, pack('bedroll', 'rack', 0, 0, 0));
  apply(s, pack('bedroll', 'rack', 1, 0, 0));
  reject(s, pack('bedroll', 'rack', 2, 0, 0), 'invalid_payload'); // 3 wide
  reject(s, pack('bedroll', 'rack', 0, 0, 90), 'invalid_payload'); // 2x3 in a 4x2 rack
  const r = apply(s, pack('first_aid', 'left', 0, 0, 90)); // 1x2
  assert.deepEqual(r.packed.first_aid?.rotation, 90);
  reject(r, pack('food', 'left', 0, 1, 90), 'invalid_payload'); // food 1x2 over first_aid's second cell
  apply(r, pack('food', 'left', 1, 0, 90));
  const stiff: ItemDef = { ...item('water'), rotatable: false };
  assert.deepEqual(
    checkPlacement(cfg, {}, ALL_INSTALLED, stiff, {
      zone: 'left',
      x: 0,
      y: 0,
      rotation: 90,
    }),
    { ok: false, reason: 'rotation' },
  );
  assert.deepEqual(
    checkPlacement(cfg, {}, ['bag_right'], item('water'), {
      zone: 'left',
      x: 0,
      y: 0,
      rotation: 0,
    }),
    { ok: false, reason: 'locked_zone' },
  );
});

test('unpack returns the item, nothing is ever lost, and undo works', () => {
  let s = apply(equipDone(), pack('water', 'left', 2, 1));
  s = apply(s, pack('food', 'left', 0, 0));
  const before = s.packed.water as Placement;
  const un = apply(s, { type: 'UNPACK', item: 'water' });
  assert.equal('water' in un.packed, false);
  assert.ok('food' in un.packed);
  reject(un, { type: 'UNPACK', item: 'water' }, 'wrong_order');
  reject(un, { type: 'UNPACK', item: 'spoon' }, 'unknown_id');
  const back = apply(
    un,
    pack('water', before.zone, before.x, before.y, before.rotation),
  );
  assert.deepEqual(back.packed, s.packed);
});

test('wear and unwear', () => {
  let s = apply(equipDone(), { type: 'WEAR', item: 'helmet' });
  reject(s, { type: 'WEAR', item: 'helmet' }, 'duplicate');
  reject(s, { type: 'UNWEAR', item: 'gloves' }, 'wrong_order');
  s = apply(s, { type: 'UNWEAR', item: 'helmet' });
  assert.deepEqual(s.worn, []);
});

test('SECURE_RACK needs the bedroll on the rack', () => {
  let s = equipDone();
  assert.equal(
    reject(s, { type: 'SECURE_RACK' }, 'wrong_order').expected,
    'bedroll',
  );
  s = apply(s, pack('bedroll', 'rack', 0, 0));
  s = apply(s, { type: 'SECURE_RACK' });
  assert.equal(s.rackSecured, true);
  reject(s, { type: 'SECURE_RACK' }, 'duplicate');
});

test('pack objective: completes with all essentials and a secured rack, un-completes when one leaves', () => {
  let s = apply(equipDone(), { type: 'AUTO_PACK' });
  assert.equal(s.completed.includes('pack'), false);
  assert.equal(s.phase, 'pack');
  s = apply(s, { type: 'SECURE_RACK' });
  assert.ok(s.completed.includes('pack'));
  assert.equal(s.phase, 'preflight');
  // an optional item coming and going changes nothing
  s = apply(s, pack('flask', 'right', 3, 2));
  s = apply(s, { type: 'UNPACK', item: 'flask' });
  assert.ok(s.completed.includes('pack') && s.rackSecured);
  // an essential leaving undoes the objective and the strap
  const water = s.packed.water as Placement;
  const out = apply(s, { type: 'UNPACK', item: 'water' });
  assert.equal(out.completed.includes('pack'), false);
  assert.equal(out.rackSecured, false);
  assert.equal(out.phase, 'pack');
  assert.equal(objectiveStatus(out, cfg, 'preflight'), 'locked');
  reject(out, { type: 'PREFLIGHT_CONFIRM' }, 'locked');
  const again = applyAll(out, [
    pack('water', water.zone, water.x, water.y, water.rotation),
    { type: 'SECURE_RACK' },
  ]);
  assert.ok(again.completed.includes('pack'));
  // same for worn gear and for the bedroll
  const noHelmet = apply(s, { type: 'UNWEAR', item: 'helmet' });
  assert.equal(noHelmet.completed.includes('pack'), false);
  assert.equal(noHelmet.rackSecured, false);
  const noBed = apply(s, { type: 'UNPACK', item: 'bedroll' });
  assert.equal(noBed.rackSecured, false);
  assert.equal(noBed.completed.includes('pack'), false);
  reject(noBed, { type: 'SECURE_RACK' }, 'wrong_order');
});

test('securing early still works: pack completes when the last essential lands', () => {
  let s = applyAll(equipDone(), [
    pack('bedroll', 'rack', 0, 0),
    { type: 'SECURE_RACK' },
  ]);
  assert.equal(s.completed.includes('pack'), false);
  s = apply(s, { type: 'AUTO_PACK' });
  assert.ok(s.completed.includes('pack'));
});

test('after preflight the layout is frozen', () => {
  const s = preflightDone();
  for (const e of [
    pack('flask', 'left', 0, 0),
    { type: 'UNPACK', item: 'water' },
    { type: 'WEAR', item: 'helmet' },
    { type: 'UNWEAR', item: 'helmet' },
    { type: 'AUTO_PACK' },
    { type: 'SECURE_RACK' },
  ] as GameEvent[]) {
    assert.equal(reject(s, e, 'locked').messageKey, 'lock.after_preflight');
  }
});

test('checklist exposes pack children', () => {
  const s = apply(equipDone(), { type: 'WEAR', item: 'helmet' });
  const row = checklist(s, cfg).find((r) => r.id === 'pack');
  assert.equal(row?.children?.length, essentials.length + 1);
  assert.equal(row?.children?.find((c) => c.id === 'helmet')?.status, 'done');
  assert.deepEqual(row?.progress, { done: 1, total: essentials.length + 1 });
});

// ---- auto pack ----

function mustAuto(packed: Record<string, Placement>, worn: string[] = []) {
  const r = autoPack(cfg, packed, worn, ALL_INSTALLED);
  assert.ok(r, 'auto pack must succeed');
  return r;
}

test('auto pack: essentials fit from an empty layout, deterministically', () => {
  const r = mustAuto({});
  assert.equal(essentialsPlaced(cfg, r.packed, r.worn), true);
  assert.equal(validateLayout(cfg, r.packed, ALL_INSTALLED), null);
  assert.deepEqual(r.returned, []);
  assert.deepEqual(r.worn, ['helmet', 'gloves']);
  assert.equal(r.packed.bedroll?.zone, 'rack');
  assert.deepEqual(mustAuto({}), r);
});

test('auto pack through the reducer: ok result, idempotent, reports returned items', () => {
  const s0 = equipDone();
  const first = reduce(s0, { type: 'AUTO_PACK' }, cfg);
  assert.ok(first.ok);
  if (!first.ok) return;
  assert.deepEqual(first.returned, []);
  const second = reduce(first.state, { type: 'AUTO_PACK' }, cfg);
  assert.ok(second.ok && second.state === first.state);
});

test('auto pack: optional placements that still fit are kept, others come back', () => {
  // Fill the left bag with optionals so the essentials need the space.
  const clutter: Record<string, Placement> = {
    camp_pot: { zone: 'left', x: 1, y: 0, rotation: 0 },
    book: { zone: 'left', x: 0, y: 0, rotation: 0 },
    extra_water: { zone: 'left', x: 3, y: 0, rotation: 0 },
    flask: { zone: 'left', x: 1, y: 2, rotation: 0 },
    coffee: { zone: 'left', x: 2, y: 2, rotation: 0 },
    patch: { zone: 'right', x: 3, y: 2, rotation: 0 },
  };
  assert.equal(validateLayout(cfg, clutter, ALL_INSTALLED), null);
  const r = mustAuto(clutter);
  assert.equal(essentialsPlaced(cfg, r.packed, r.worn), true);
  assert.equal(validateLayout(cfg, r.packed, ALL_INSTALLED), null);
  // the right bag was empty, so the unrelated patch stays put
  assert.deepEqual(r.packed.patch, clutter.patch);
  // anything not kept is reported, and nothing is lost: kept + returned = what we had
  const kept = Object.keys(r.packed).filter((k) => !item(k).required);
  assert.deepEqual(
    [...kept, ...r.returned].sort(),
    Object.keys(clutter).sort(),
  );
  // the reducer reports the same list
  const s = { ...equipDone(), packed: clutter } as RunState;
  const res = reduce(s, { type: 'AUTO_PACK' }, cfg);
  assert.ok(res.ok);
  if (res.ok) {
    assert.deepEqual(res.returned, r.returned);
    for (const id of r.returned) assert.equal(id in res.state.packed, false);
  }
});

test('auto pack: keeps the player essential placements when they are fine', () => {
  const mine = {
    water: { zone: 'right', x: 3, y: 0, rotation: 0 } as Placement,
  };
  const r = mustAuto(mine);
  assert.deepEqual(r.packed.water, mine.water);
});

test('auto pack: adversarial layouts never block the essentials', () => {
  // Checkerboard of tiny optionals plus a badly placed essential in each bag.
  const bad: Record<string, Placement> = {
    map_journal: { zone: 'left', x: 1, y: 1, rotation: 0 },
    water: { zone: 'right', x: 1, y: 0, rotation: 0 },
    flashlight: { zone: 'left', x: 0, y: 0, rotation: 0 },
    compass: { zone: 'left', x: 2, y: 0, rotation: 0 },
    multitool: { zone: 'left', x: 0, y: 2, rotation: 0 },
    flask: { zone: 'left', x: 3, y: 2, rotation: 0 },
    coffee: { zone: 'right', x: 0, y: 1, rotation: 0 },
    patch: { zone: 'right', x: 2, y: 2, rotation: 0 },
    camp_pot: { zone: 'right', x: 2, y: 0, rotation: 0 },
  };
  assert.equal(validateLayout(cfg, bad, ALL_INSTALLED), null);
  const r = mustAuto(bad);
  assert.equal(essentialsPlaced(cfg, r.packed, r.worn), true);
  assert.equal(validateLayout(cfg, r.packed, ALL_INSTALLED), null);
  for (const id of r.returned) assert.equal(item(id).required, false);
});

test('auto pack: 500 seeded random layouts, essentials always fit and nothing is invented or lost', () => {
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)] as T;
  const zones = ['left', 'right', 'rack'];
  for (let n = 0; n < 500; n++) {
    const layout: Record<string, Placement> = {};
    const pool = cfg.inventory.items.filter(
      (i) => i.allowedZoneType !== 'worn' && rnd() < 0.7,
    );
    for (const it of pool) {
      for (let tries = 0; tries < 8; tries++) {
        const rotation: 0 | 90 = it.rotatable && rnd() < 0.5 ? 90 : 0;
        const p: Placement = {
          zone: pick(zones),
          x: Math.floor(rnd() * 4),
          y: Math.floor(rnd() * 3),
          rotation,
        };
        if (checkPlacement(cfg, layout, ALL_INSTALLED, it, p).ok) {
          layout[it.id] = p;
          break;
        }
      }
    }
    const worn = rnd() < 0.5 ? ['helmet'] : [];
    const r = autoPack(cfg, layout, worn, ALL_INSTALLED);
    assert.ok(r, `case ${n}`);
    assert.equal(essentialsPlaced(cfg, r.packed, r.worn), true, `case ${n}`);
    assert.equal(
      validateLayout(cfg, r.packed, ALL_INSTALLED),
      null,
      `case ${n}`,
    );
    for (const id of r.returned) {
      assert.equal(item(id).required, false);
      assert.ok(id in layout);
      assert.equal(id in r.packed, false);
    }
    for (const id of Object.keys(r.packed)) {
      if (!item(id).required) assert.deepEqual(r.packed[id], layout[id]); // optionals never move
    }
  }
});

test('first fit is largest-first friendly: every essential fits an empty config', () => {
  const layout: Record<string, Placement> = {};
  const sorted = essentials
    .filter((i) => i.allowedZoneType !== 'worn')
    .sort((a, b) => b.width * b.height - a.width * a.height);
  for (const it of sorted) {
    const p = firstFit(cfg, layout, ALL_INSTALLED, it);
    assert.ok(p, it.id);
    layout[it.id] = p as Placement;
  }
  assert.equal(optionals.length, 9);
});

test('a finished run keeps its packed layout', () => {
  const s = packDone();
  assert.equal(Object.keys(s.packed).length >= 7, true);
});
