import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gameConfig as cfg, strings, text } from '../content/garage.ts';
import { checklist } from './selectors.ts';
import { entered } from './testkit.ts';

const en = strings.en;

test('config matches the design contract when it is available locally', (t) => {
  const path = new URL(
    '../../../docs/garage/design/config/game-design.json',
    import.meta.url,
  );
  if (!existsSync(path)) return t.skip('design package not present');
  const j = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(cfg.objectives, j.objectives);
  assert.deepEqual(cfg.serviceSteps, j.serviceSteps);
  assert.deepEqual(cfg.wash, j.wash);
  assert.deepEqual(cfg.dry, j.dry);
  assert.deepEqual(cfg.inventory.items, j.inventory.items);
  assert.deepEqual(cfg.inventory.zones, j.inventory.zones);
  assert.equal(cfg.ending, j.ending);
  assert.deepEqual(cfg.routeOptions, j.routeOptions);
});

test('step groups flatten to the flat step lists', () => {
  for (const task of Object.keys(cfg.serviceSteps)) {
    assert.deepEqual(
      (cfg.stepGroups[task] as readonly (readonly string[])[]).flat(),
      cfg.serviceSteps[task],
    );
  }
  assert.equal(cfg.stepGroups.oil_filter?.length, 1);
  assert.equal(cfg.stepGroups.spark_plugs?.length, 2);
  assert.equal(cfg.stepGroups.safety?.length, 5);
});

test('objective graph is closed and acyclic in config order', () => {
  const seen = new Set<string>();
  for (const o of cfg.objectives) {
    for (const r of o.requires)
      assert.ok(seen.has(r), `${o.id} requires ${r} before it is defined`);
    seen.add(o.id);
  }
});

test('every key the game can emit has English copy', () => {
  for (const o of cfg.objectives) {
    assert.ok(
      text(`objectives.${o.id}.title`) !== `objectives.${o.id}.title`,
      o.id,
    );
    assert.ok(
      text(`objectives.${o.id}.instruction`) !==
        `objectives.${o.id}.instruction`,
      o.id,
    );
    assert.ok(text(`lock.${o.id}`) !== `lock.${o.id}`, `lock.${o.id}`);
    const hints = en.hints[o.id as keyof typeof en.hints];
    assert.equal(hints?.length, 3, `hints ${o.id}`);
  }
  for (const [task, steps] of Object.entries(cfg.serviceSteps)) {
    for (const s of steps)
      assert.notEqual(text(`steps.${task}.${s}`), `steps.${task}.${s}`);
  }
  for (const z of cfg.wash.zones)
    assert.notEqual(text(`wash.zones.${z}`), `wash.zones.${z}`);
  for (const i of cfg.inventory.items)
    assert.notEqual(text(`items.${i.id}`), `items.${i.id}`);
  for (const d of cfg.discoveryIds)
    assert.notEqual(text(`story.${d}.line`), `story.${d}.line`);
  for (const r of cfg.routeOptions)
    assert.notEqual(text(`routes.${r}.title`), `routes.${r}.title`);
  for (const code of [
    'unknown_id',
    'locked',
    'wrong_order',
    'duplicate',
    'invalid_payload',
    'finale_committed',
  ]) {
    assert.notEqual(text(`reject.${code}`), `reject.${code}`);
  }
  for (const k of ['not_entered', 'after_preflight', 'done'])
    assert.notEqual(text(`lock.${k}`), `lock.${k}`);
  for (const k of ['empty'])
    assert.notEqual(text(`reject.rack.${k}`), `reject.rack.${k}`);
  for (const k of [
    'zone',
    'worn',
    'rotation',
    'bounds',
    'occupied',
    'locked_zone',
    'nofit',
  ]) {
    assert.notEqual(text(`reject.pack.${k}`), `reject.pack.${k}`);
  }
  assert.notEqual(text('reject.not_packed'), 'reject.not_packed');
  assert.notEqual(text('reject.unknown_event'), 'reject.unknown_event');
  assert.notEqual(text('reject.invalid_bits'), 'reject.invalid_bits');
});

test('checklist title keys resolve', () => {
  const walk = (rows: ReturnType<typeof checklist>) => {
    for (const r of rows) {
      assert.notEqual(text(r.titleKey), r.titleKey, r.titleKey);
      if (r.children) walk(r.children);
    }
  };
  walk(checklist(entered(), cfg));
});

test('required copy from the design docs', () => {
  assert.equal(en.lock.oil_filter, 'Finish the service first.');
  assert.equal(en.captions.intro, 'Every journey starts somewhere.');
  assert.equal(en.captions.objective, 'Find out what the bike needs.');
  assert.equal(en.captions.end, cfg.ending);
  assert.equal(en.captions.end, '…CHASE THE HORIZON!');
  assert.equal(
    en.story.design_desk.line,
    "If it feels harder than it should, there's probably a better way.",
  );
  assert.equal(
    en.story.family_drawing.line,
    "The best things I build aren't things.",
  );
  assert.equal(
    en.story.notebook.line,
    'Take care of what is yours to do. Let the road be the road.',
  );
});

test('text() is safe with odd keys', () => {
  assert.equal(text('nope.nothing'), 'nope.nothing');
  assert.equal(text('__proto__.x'), '__proto__.x');
  assert.equal(text('captions'), 'captions');
});

test('copy contains no en or em dashes', () => {
  const dump = JSON.stringify(strings) + JSON.stringify(cfg);
  const dashes = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
  assert.equal(dashes.test(dump), false);
});
