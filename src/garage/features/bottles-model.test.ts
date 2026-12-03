import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOTTLE_COUNT,
  BOTTLE_IDS,
  LABELS,
  SHELF,
  SILHOUETTES,
  bottleIndex,
  layoutSlots,
  silhouetteHeight,
  stepBottle,
} from './bottles-model.ts';
import { strings, text } from '../content/garage.ts';

test('nine bottles in the owner order', () => {
  assert.equal(BOTTLE_COUNT, 9);
  assert.deepEqual(
    BOTTLE_IDS.map((id) => text(`bottles.${id}.name`)),
    [
      "Jack Daniel's",
      'Elijah Craig',
      'Nikka whisky',
      'Woodford Reserve',
      'Four Roses',
      'Vinjak Rubin',
      'Domaća Šljivovica',
      'Medveđa Krv',
      'Domaća Brlja',
    ],
  );
  assert.equal(bottleIndex('woodford'), 3);
  assert.equal(bottleIndex('nope'), -1);
});

test('previous and next wrap round the shelf', () => {
  assert.equal(stepBottle(0, 1), 1);
  assert.equal(stepBottle(8, 1), 0);
  assert.equal(stepBottle(0, -1), 8);
  assert.equal(stepBottle(4, -1), 3);
  let i = 3;
  for (let k = 0; k < BOTTLE_COUNT; k++) i = stepBottle(i, 1);
  assert.equal(i, 3);
});

test('every bottle has a silhouette, a label look and all its words', () => {
  for (const id of BOTTLE_IDS) {
    assert.ok(SILHOUETTES[id], id);
    assert.ok(LABELS[id], id);
    for (const f of ['name', 'type', 'origin', 'about', 'take', 'label1'])
      assert.ok(text(`bottles.${id}.${f}`) !== `bottles.${id}.${f}`, `${id}.${f}`);
    assert.ok(text(`bottles.${id}.label2`) !== `bottles.${id}.label2`, id);
    assert.ok(text(`bottles.${id}.labelSub`) !== `bottles.${id}.labelSub`, id);
  }
});

test('bottle text has no en or em dashes and no tool mentions', () => {
  const json = JSON.stringify(strings.en.bottles) + JSON.stringify(strings.en.servicelog);
  assert.ok(!json.includes(String.fromCharCode(0x2013)) && !json.includes(String.fromCharCode(0x2014)));
  assert.ok(!/\bAI\b|Claude|GPT/i.test(json));
});

test('silhouettes fit under the board above and are distinct shapes', () => {
  for (const id of BOTTLE_IDS) assert.ok(silhouetteHeight(SILHOUETTES[id]) < SHELF.clearance[0], id);
  assert.equal(SILHOUETTES.jack.kind, 'square');
  assert.equal(SILHOUETTES.nikka.kind, 'square');
  assert.equal(SILHOUETTES.woodford.kind, 'flat');
  assert.ok(SILHOUETTES.woodford.d < SILHOUETTES.woodford.w * 0.6);
  assert.ok(SILHOUETTES.nikka.bodyH < SILHOUETTES.jack.bodyH);
});

test('layout: inside the shelf, on a board, no two bottles overlap', () => {
  const slots = layoutSlots();
  assert.deepEqual(slots.map((s) => s.id), [...BOTTLE_IDS]);
  for (const s of slots) {
    const half = SILHOUETTES[s.id].w / 2;
    assert.ok(s.z - half >= SHELF.zMin && s.z + half <= SHELF.zMax, s.id);
    assert.ok(s.x >= SHELF.frontX && s.x <= SHELF.wallX, s.id);
    assert.equal(s.y, SHELF.boards[s.row]);
  }
  for (const a of slots)
    for (const b of slots) {
      if (a === b || a.row !== b.row) continue;
      const gap = Math.abs(a.z - b.z) - (SILHOUETTES[a.id].w + SILHOUETTES[b.id].w) / 2;
      assert.ok(gap > 0.005, `${a.id}/${b.id} gap ${gap}`);
    }
});
