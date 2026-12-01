import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reduce } from './reducer.ts';
import { bitsFromCells, emptyBits, fullBits } from './bitset.ts';
import {
  EQUIP_ORDER,
  TASKS,
  apply,
  applyAll,
  cfg,
  doTask,
  dryDone,
  entered,
  equipDone,
  finished,
  fresh,
  packDone,
  preflightDone,
  reject,
  serviceDone,
  stepEvents,
  washDone,
} from './testkit.ts';
import { checklist, objectiveStatus, phase } from './selectors.ts';
import type { GameEvent } from './types.ts';

const RES = cfg.wash.gridResolution;
const TOTAL = RES * RES;

test('initial state and ENTER', () => {
  const s = fresh();
  assert.equal(s.phase, 'entry');
  assert.equal(phase(s), 'entry');
  assert.equal(s.route, 'open-road');
  const e = apply(s, { type: 'ENTER' });
  assert.equal(e.phase, 'service');
  reject(e, { type: 'ENTER' }, 'duplicate');
});

test('events before ENTER are locked, nothing mutates', () => {
  const s = fresh();
  reject(s, { type: 'INSPECT', target: 'service_log' }, 'locked');
  reject(s, { type: 'DISCOVER', id: 'map' }, 'locked');
  reject(s, { type: 'CHOOSE_ROUTE', route: 'forest' }, 'locked');
});

test('malformed events and unknown ids are rejected', () => {
  const s = entered();
  reject(s, null, 'invalid_payload');
  reject(s, { type: 'NOPE' }, 'invalid_payload');
  reject(s, { type: 'INSPECT', target: 5 }, 'invalid_payload');
  reject(s, { type: 'INSPECT', target: 'bench' }, 'unknown_id');
  reject(s, { type: 'COMMIT_STEP', task: 'nope', step: 'x' }, 'unknown_id');
  reject(
    s,
    { type: 'COMMIT_STEP', task: 'oil_filter', step: 'nope' },
    'unknown_id',
  );
  reject(
    s,
    { type: 'COMMIT_STEP', task: 'oil_filter', step: 3 },
    'invalid_payload',
  );
  reject(
    s,
    { type: 'COMMIT_STEP', task: 'safety', step: 'pan_placed' },
    'unknown_id',
  );
  reject(s, { type: 'DISCOVER', id: 'nothing' }, 'unknown_id');
  reject(s, { type: 'CHOOSE_ROUTE', route: 'moon' }, 'unknown_id');
  reject(s, { type: 'INSTALL', part: 'wash' }, 'unknown_id');
  reject(s, { type: 'HINT_SHOWN', objective: 'nope', level: 1 }, 'unknown_id');
});

test('dependency closure: nothing past inspect before inspect', () => {
  const s = entered();
  for (const t of TASKS) {
    const first = (
      cfg.stepGroups[t] as readonly (readonly string[])[]
    )[0]![0] as string;
    const r = reject(
      s,
      { type: 'COMMIT_STEP', task: t, step: first },
      'locked',
    );
    assert.equal(r.messageKey, 'lock.inspect');
  }
  reject(s, { type: 'ACTIVATE_DRY' }, 'locked');
  reject(s, { type: 'CLEAN_ZONE', zone: 'tank' }, 'locked');
  reject(s, { type: 'INSTALL', part: 'crash_bar' }, 'locked');
  reject(s, { type: 'PREFLIGHT_CONFIRM' }, 'locked');
  reject(s, { type: 'DEPART_CONFIRM' }, 'locked');
  reject(s, { type: 'AUTO_PACK' }, 'locked');
});

test('inspect completes once, via service_log only', () => {
  const s = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  assert.ok(s.completed.includes('inspect'));
  reject(s, { type: 'INSPECT', target: 'service_log' }, 'duplicate');
});

test('oil filter: full happy path completes the task in the same transition', () => {
  let s = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  const events = stepEvents('oil_filter');
  assert.equal(events.length, 8);
  for (let i = 0; i < events.length; i++) {
    assert.equal(s.completed.includes('oil_filter'), false);
    s = apply(s, events[i] as GameEvent);
  }
  assert.ok(s.completed.includes('oil_filter'));
  assert.equal(s.steps.oil_filter?.length, 8);
});

test('oil filter: every wrong-order attempt is rejected with the expected step', () => {
  const base = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  const steps = cfg.serviceSteps.oil_filter as readonly string[];
  for (let have = 0; have < steps.length; have++) {
    let s = base;
    for (let i = 0; i < have; i++)
      s = apply(s, {
        type: 'COMMIT_STEP',
        task: 'oil_filter',
        step: steps[i] as string,
      });
    for (let j = 0; j < steps.length; j++) {
      if (j === have) continue;
      const code = j < have ? 'duplicate' : 'wrong_order';
      const r = reject(
        s,
        { type: 'COMMIT_STEP', task: 'oil_filter', step: steps[j] as string },
        code,
      );
      if (code === 'wrong_order') assert.equal(r.expected, steps[have]);
    }
  }
});

test('committing the last step again after completion is a duplicate', () => {
  const s = doTask(
    apply(entered(), { type: 'INSPECT', target: 'service_log' }),
    'air_cleaner',
  );
  reject(
    s,
    { type: 'COMMIT_STEP', task: 'air_cleaner', step: 'cover_closed' },
    'duplicate',
  );
});

test('spark plugs: cylinders are independent, each sequential', () => {
  let s = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  reject(
    s,
    { type: 'COMMIT_STEP', task: 'spark_plugs', step: 'left_replaced' },
    'wrong_order',
  );
  s = apply(s, {
    type: 'COMMIT_STEP',
    task: 'spark_plugs',
    step: 'right_removed',
  });
  reject(
    s,
    { type: 'COMMIT_STEP', task: 'spark_plugs', step: 'right_lead_connected' },
    'wrong_order',
  );
  s = apply(s, {
    type: 'COMMIT_STEP',
    task: 'spark_plugs',
    step: 'left_removed',
  });
  s = apply(s, {
    type: 'COMMIT_STEP',
    task: 'spark_plugs',
    step: 'right_replaced',
  });
  s = apply(s, {
    type: 'COMMIT_STEP',
    task: 'spark_plugs',
    step: 'left_replaced',
  });
  s = apply(s, {
    type: 'COMMIT_STEP',
    task: 'spark_plugs',
    step: 'left_lead_connected',
  });
  assert.equal(s.completed.includes('spark_plugs'), false);
  s = apply(s, {
    type: 'COMMIT_STEP',
    task: 'spark_plugs',
    step: 'right_lead_connected',
  });
  assert.ok(s.completed.includes('spark_plugs'));
});

test('safety: any order, completes after the fifth', () => {
  const order = ['controls', 'tires', 'mirrors', 'lights', 'brakes'];
  let s = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  order.forEach((step, i) => {
    assert.equal(s.completed.includes('safety'), false);
    s = apply(s, { type: 'COMMIT_STEP', task: 'safety', step });
    if (i === 2)
      reject(
        s,
        { type: 'COMMIT_STEP', task: 'safety', step: 'tires' },
        'duplicate',
      );
  });
  assert.ok(s.completed.includes('safety'));
});

test('service tasks can finish in any order', () => {
  let s = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  for (const t of [
    'final_drive',
    'safety',
    'oil_filter',
    'spark_plugs',
    'air_cleaner',
  ])
    s = doTask(s, t);
  assert.equal(objectiveStatus(s, cfg, 'wash'), 'available');
  assert.equal(s.phase, 'wash');
});

test('wash is locked until the whole service is done', () => {
  let s = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  for (const t of TASKS.slice(0, 4)) s = doTask(s, t);
  const r = reject(s, { type: 'CLEAN_ZONE', zone: 'tank' }, 'locked');
  assert.equal(r.messageKey, 'lock.safety');
  reject(
    s,
    { type: 'WASH_SAMPLE', zone: 'tank', bits: fullBits(RES) },
    'locked',
  );
  assert.equal(s.phase, 'service');
});

test('wash: bits OR in, counted once, monotonic', () => {
  const s0 = serviceDone();
  const a = Array.from({ length: 100 }, (_, i) => i);
  const s1 = apply(s0, {
    type: 'WASH_SAMPLE',
    zone: 'tank',
    bits: bitsFromCells(RES, a),
  });
  assert.equal(s1.phase, 'wash');
  const cov = (s: typeof s1) => {
    let n = 0;
    const b = Buffer.from(s.wash.tank as string, 'base64');
    for (const byte of b) for (let k = 0; k < 8; k++) if (byte & (1 << k)) n++;
    return n / TOTAL;
  };
  assert.equal(cov(s1), 100 / TOTAL);
  // the same patch again changes nothing and returns the same state object
  const again = reduce(
    s1,
    { type: 'WASH_SAMPLE', zone: 'tank', bits: bitsFromCells(RES, a) },
    cfg,
  );
  assert.equal(again.ok, true);
  assert.equal(again.ok && again.state, s1);
  // overlapping patch adds only new cells
  const b = Array.from({ length: 100 }, (_, i) => i + 50);
  const s2 = apply(s1, {
    type: 'WASH_SAMPLE',
    zone: 'tank',
    bits: bitsFromCells(RES, b),
  });
  assert.equal(cov(s2), 150 / TOTAL);
  // an empty sample never removes cells
  const s3 = apply(s2, {
    type: 'WASH_SAMPLE',
    zone: 'tank',
    bits: emptyBits(RES),
  });
  assert.equal(cov(s3), 150 / TOTAL);
  // other zones untouched
  assert.equal(s3.wash.rear_fender, emptyBits(RES));
});

test('wash: reaching the threshold normalizes the zone to fully clean', () => {
  const s0 = serviceDone();
  const need = Math.ceil(cfg.wash.threshold * TOTAL);
  const below = apply(s0, {
    type: 'WASH_SAMPLE',
    zone: 'tank',
    bits: bitsFromCells(
      RES,
      Array.from({ length: need - 1 }, (_, i) => i),
    ),
  });
  assert.notEqual(below.wash.tank, fullBits(RES));
  const at = apply(s0, {
    type: 'WASH_SAMPLE',
    zone: 'tank',
    bits: bitsFromCells(
      RES,
      Array.from({ length: need }, (_, i) => i),
    ),
  });
  assert.equal(at.wash.tank, fullBits(RES));
  // CLEAN_ZONE on a clean zone is a duplicate
  reject(at, { type: 'CLEAN_ZONE', zone: 'tank' }, 'duplicate');
});

test('wash: six clean zones complete the objective, via samples or taps', () => {
  let s = serviceDone();
  const zones = cfg.wash.zones;
  for (const z of zones.slice(0, 5)) {
    s = apply(s, { type: 'WASH_SAMPLE', zone: z, bits: fullBits(RES) });
    assert.equal(s.completed.includes('wash'), false);
  }
  s = apply(s, { type: 'CLEAN_ZONE', zone: zones[5] as string });
  assert.ok(s.completed.includes('wash'));
  assert.equal(s.phase, 'dry');
  // spraying after the wash is a harmless no-op
  const r = reduce(
    s,
    { type: 'WASH_SAMPLE', zone: 'tank', bits: fullBits(RES) },
    cfg,
  );
  assert.equal(r.ok && r.state, s);
});

test('wash: payload validation', () => {
  const s = serviceDone();
  reject(
    s,
    { type: 'WASH_SAMPLE', zone: 'wheel', bits: fullBits(RES) },
    'unknown_id',
  );
  reject(
    s,
    { type: 'WASH_SAMPLE', zone: 'tank', bits: 'AAAA' },
    'invalid_payload',
  );
  reject(
    s,
    { type: 'WASH_SAMPLE', zone: 'tank', bits: '!!!!' },
    'invalid_payload',
  );
  reject(s, { type: 'WASH_SAMPLE', zone: 'tank', bits: 12 }, 'invalid_payload');
  reject(s, { type: 'CLEAN_ZONE', zone: 7 }, 'invalid_payload');
});

test('dry: requires wash, ticks clamp to 0.25 s, completes at 12 s', () => {
  const s0 = washDone();
  reject(serviceDone(), { type: 'ACTIVATE_DRY' }, 'locked');
  reject(s0, { type: 'TICK_ACTIVE', dt: 0.1 }, 'wrong_order');
  reject(s0, { type: 'FINISH_DRY' }, 'wrong_order');
  let s = apply(s0, { type: 'ACTIVATE_DRY' });
  reject(s, { type: 'ACTIVATE_DRY' }, 'duplicate');
  reject(s, { type: 'TICK_ACTIVE', dt: Number.NaN }, 'invalid_payload');
  reject(s, { type: 'TICK_ACTIVE', dt: 'x' }, 'invalid_payload');
  s = apply(s, { type: 'TICK_ACTIVE', dt: 100 });
  assert.equal(s.dry.elapsed, 0.25);
  s = apply(s, { type: 'TICK_ACTIVE', dt: -5 });
  assert.equal(s.dry.elapsed, 0.25);
  for (let i = 0; i < 46; i++) s = apply(s, { type: 'TICK_ACTIVE', dt: 0.25 });
  assert.equal(s.dry.elapsed, 11.75);
  assert.equal(s.dry.complete, false);
  s = apply(s, { type: 'TICK_ACTIVE', dt: 0.25 });
  assert.equal(s.dry.elapsed, 12);
  assert.ok(s.dry.complete && s.completed.includes('dry'));
  assert.equal(s.phase, 'equip');
  reject(s, { type: 'TICK_ACTIVE', dt: 0.1 }, 'duplicate');
  reject(s, { type: 'FINISH_DRY' }, 'duplicate');
});

test('dry: FINISH_DRY completes only after ACTIVATE_DRY', () => {
  const s = apply(apply(washDone(), { type: 'ACTIVATE_DRY' }), {
    type: 'FINISH_DRY',
  });
  assert.ok(s.dry.complete && s.completed.includes('dry'));
  assert.equal(s.dry.elapsed, 12);
});

test('equip: dependencies, duplicates and unknown parts', () => {
  const s0 = dryDone();
  reject(s0, { type: 'INSTALL', part: 'bag_left' }, 'locked');
  reject(s0, { type: 'INSTALL', part: 'bag_right' }, 'locked');
  let s = apply(s0, { type: 'INSTALL', part: 'support_left' });
  reject(s, { type: 'INSTALL', part: 'bag_right' }, 'locked');
  s = apply(s, { type: 'INSTALL', part: 'bag_left' });
  reject(s, { type: 'INSTALL', part: 'bag_left' }, 'duplicate');
  reject(s, { type: 'INSTALL', part: 'pack' }, 'unknown_id');
  reject(s, { type: 'INSTALL', part: 5 }, 'invalid_payload');
  assert.deepEqual(s.installed, ['support_left', 'bag_left']);
  s = apply(s, { type: 'INSTALL', part: 'rear_rack' });
  assert.equal(s.phase, 'equip');
  s = applyAll(s, [
    { type: 'INSTALL', part: 'support_right' },
    { type: 'INSTALL', part: 'bag_right' },
  ]);
  assert.equal(s.phase, 'equip');
  s = apply(s, { type: 'INSTALL', part: 'crash_bar' });
  assert.equal(s.phase, 'pack');
  assert.equal(s.installed.length, EQUIP_ORDER.length);
});

test('equip is locked before dry is done', () => {
  const s = apply(washDone(), { type: 'ACTIVATE_DRY' });
  reject(s, { type: 'INSTALL', part: 'crash_bar' }, 'locked');
});

test('phase follows the first incomplete required objective in config order', () => {
  assert.equal(entered().phase, 'service');
  assert.equal(serviceDone().phase, 'wash');
  assert.equal(washDone().phase, 'dry');
  assert.equal(dryDone().phase, 'equip');
  assert.equal(equipDone().phase, 'pack');
  assert.equal(packDone().phase, 'preflight');
  assert.equal(preflightDone().phase, 'depart');
  assert.equal(finished().phase, 'complete');
});

test('discoveries are idempotent and never gate anything', () => {
  let s = entered();
  s = apply(s, { type: 'DISCOVER', id: 'map' });
  reject(s, { type: 'DISCOVER', id: 'map' }, 'duplicate');
  assert.deepEqual(s.discoveries, ['map']);
  // gameplay is unaffected
  assert.equal(objectiveStatus(s, cfg, 'inspect'), 'available');
  apply(s, { type: 'INSPECT', target: 'service_log' });
});

test('route choice and hints', () => {
  let s = entered();
  s = apply(s, { type: 'CHOOSE_ROUTE', route: 'forest' });
  assert.equal(s.route, 'forest');
  reject(s, { type: 'CHOOSE_ROUTE', route: 'forest' }, 'duplicate');
  s = apply(s, { type: 'HINT_SHOWN', objective: 'inspect', level: 1 });
  reject(
    s,
    { type: 'HINT_SHOWN', objective: 'inspect', level: 1 },
    'duplicate',
  );
  reject(
    s,
    { type: 'HINT_SHOWN', objective: 'inspect', level: 4 },
    'invalid_payload',
  );
  reject(
    s,
    { type: 'HINT_SHOWN', objective: 'inspect', level: 1.5 },
    'invalid_payload',
  );
  reject(s, { type: 'HINT_SHOWN', objective: 'wash', level: 1 }, 'locked');
  s = apply(s, { type: 'HINT_SHOWN', objective: 'inspect', level: 3 });
  assert.equal(s.hintLevel.inspect, 3);
  reject(
    s,
    { type: 'HINT_SHOWN', objective: 'inspect', level: 2 },
    'duplicate',
  );
});

test('preflight needs every earlier required objective and is not repeatable', () => {
  const s = equipDone();
  reject(s, { type: 'PREFLIGHT_CONFIRM' }, 'locked');
  const p = packDone(s);
  const pf = apply(p, { type: 'PREFLIGHT_CONFIRM' });
  assert.ok(pf.completed.includes('preflight'));
  reject(pf, { type: 'PREFLIGHT_CONFIRM' }, 'duplicate');
  reject(p, { type: 'DEPART_CONFIRM' }, 'locked');
});

test('finale: atomic, idempotent, and everything else is rejected afterwards', () => {
  const s = finished();
  assert.ok(s.finaleCommitted);
  assert.ok(s.completed.includes('depart'));
  assert.equal(s.phase, 'complete');
  reject(s, { type: 'DEPART_CONFIRM' }, 'duplicate');
  const others: GameEvent[] = [
    { type: 'ENTER' },
    { type: 'INSPECT', target: 'service_log' },
    { type: 'DISCOVER', id: 'map' },
    { type: 'CHOOSE_ROUTE', route: 'forest' },
    { type: 'UNPACK', item: 'water' },
    { type: 'AUTO_PACK' },
    { type: 'TICK_ACTIVE', dt: 0.1 },
    { type: 'PREFLIGHT_CONFIRM' },
    { type: 'HINT_SHOWN', objective: 'depart', level: 1 },
  ];
  for (const e of others) reject(s, e, 'finale_committed');
});

test('RESET returns a fresh state with a new runId, also after the finale', () => {
  const s = finished();
  const r = apply(s, { type: 'RESET', runId: 'run-2' });
  assert.equal(r.runId, 'run-2');
  assert.equal(r.entered, false);
  assert.equal(r.phase, 'entry');
  assert.equal(r.completed.length, 0);
  const derived = apply(s, { type: 'RESET' });
  assert.notEqual(derived.runId, s.runId);
});

test('reducer never mutates its input and is deterministic', () => {
  const a = washDone();
  const b = washDone();
  assert.deepEqual(a, b);
  // apply() freezes inputs, so a mutation would have thrown above
});

test('checklist rows reflect progress', () => {
  let s = entered();
  let rows = checklist(s, cfg);
  assert.equal(rows.length, cfg.objectives.length);
  assert.equal(rows[0]?.status, 'available');
  assert.equal(rows[1]?.status, 'locked');
  s = apply(s, { type: 'INSPECT', target: 'service_log' });
  s = apply(s, { type: 'COMMIT_STEP', task: 'oil_filter', step: 'pan_placed' });
  rows = checklist(s, cfg);
  const oil = rows.find((r) => r.id === 'oil_filter');
  assert.equal(oil?.status, 'active');
  assert.deepEqual(oil?.progress, { done: 1, total: 8 });
  assert.equal(oil?.children?.[1]?.status, 'available');
  assert.equal(oil?.children?.[2]?.status, 'locked');
  assert.equal(oil?.titleKey, 'objectives.oil_filter.title');
});
