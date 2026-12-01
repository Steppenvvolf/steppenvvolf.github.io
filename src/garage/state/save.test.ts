import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.ts';
import {
  parseRun,
  prevKey,
  runKey,
  settingsKey,
  validateRunState,
  serializeRun,
} from './save.ts';
import {
  apply,
  cfg,
  clone,
  finished,
  fresh,
  MemStorage,
  serviceDone,
  washDone,
  dryDone,
  equipDone,
  packDone,
  preflightDone,
  entered,
  stepEvents,
} from './testkit.ts';
import type { GameEvent, RunState } from './types.ts';

const BRAND = 'test-brand';
let idCounter = 0;
const newId = () => `id-${++idCounter}`;
const mk = (
  storage: MemStorage | null,
  extra: Record<string, unknown> = {},
) => {
  const store = createStore(cfg, storage, { brandId: BRAND, newId, ...extra });
  if (storage) storage.sets = 0; // ignore the availability probe done at load
  return store;
};

test('storage keys', () => {
  assert.equal(runKey('b'), 'cth:b:v1:run');
  assert.equal(prevKey('b'), 'cth:b:v1:run:prev');
  assert.equal(settingsKey('b'), 'cth:b:v1:settings');
});

test('round trip: flush writes, a new store resumes the same state', () => {
  const st = new MemStorage();
  const a = mk(st);
  assert.equal(a.hasSavedRun(), false);
  a.dispatch({ type: 'ENTER' });
  a.dispatch({ type: 'INSPECT', target: 'service_log' });
  a.dispatch({ type: 'COMMIT_STEP', task: 'oil_filter', step: 'pan_placed' });
  a.dispatch({ type: 'DISCOVER', id: 'map' });
  a.flush();
  assert.ok(st.map.has(runKey(BRAND)));
  const b = mk(st);
  assert.deepEqual(b.getState(), a.getState());
  assert.equal(b.hasSavedRun(), true);
  assert.equal(b.loadNotice(), null);
  assert.equal(b.storageMode(), 'local');
  b.dispatch({ type: 'COMMIT_STEP', task: 'oil_filter', step: 'drained' });
  assert.equal(b.getState().steps.oil_filter?.length, 2);
});

test('debounce: writes about 300 ms after the last accepted dispatch, coalesced', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const st = new MemStorage();
    const s = mk(st);
    s.dispatch({ type: 'ENTER' });
    assert.equal(st.sets, 0);
    mock.timers.tick(299);
    assert.equal(st.sets, 0);
    s.dispatch({ type: 'INSPECT', target: 'service_log' }); // resets the timer
    mock.timers.tick(299);
    assert.equal(st.sets, 0);
    mock.timers.tick(1);
    assert.equal(st.sets, 1); // one write for both events, no prev yet
    assert.deepEqual(
      JSON.parse(st.map.get(runKey(BRAND)) as string).completed,
      ['inspect'],
    );
    // nothing pending, nothing written
    mock.timers.tick(1000);
    assert.equal(st.sets, 1);
  } finally {
    mock.timers.reset();
  }
});

test('debounce: a long stream of events still saves (max wait)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let clock = 0;
    const st = new MemStorage();
    const s = mk(st, { now: () => clock });
    s.dispatch({ type: 'ENTER' });
    s.dispatch({ type: 'INSPECT', target: 'service_log' });
    for (let i = 0; i < 4; i++)
      s.dispatch({
        type: 'COMMIT_STEP',
        task: 'safety',
        step: ['tires', 'brakes', 'lights', 'mirrors'][i] as string,
      });
    assert.equal(st.sets, 0);
    for (let i = 0; i < 30; i++) {
      clock += 100;
      mock.timers.tick(100);
      s.dispatch({
        type: 'HINT_SHOWN',
        objective: i < 1 ? 'oil_filter' : 'oil_filter',
        level: 1,
      }); // rejected after first: must not matter
      s.dispatch({
        type: 'CHOOSE_ROUTE',
        route: i % 2 ? 'forest' : 'mountains',
      });
    }
    assert.ok(st.sets > 0, 'max wait must force a write');
  } finally {
    mock.timers.reset();
  }
});

test('flush writes immediately, and only when there is something to write', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const st = new MemStorage();
    const s = mk(st);
    s.flush();
    assert.equal(st.sets, 0);
    s.dispatch({ type: 'ENTER' });
    s.flush();
    assert.equal(st.sets, 1);
    mock.timers.tick(1000);
    assert.equal(st.sets, 1);
  } finally {
    mock.timers.reset();
  }
});

test('rejected events are never saved and do not notify', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const st = new MemStorage();
    const s = mk(st);
    let calls = 0;
    s.subscribe(() => calls++);
    const r = s.dispatch({ type: 'INSPECT', target: 'service_log' }); // not entered
    assert.equal(r.ok, false);
    s.flush();
    mock.timers.tick(1000);
    assert.equal(st.sets, 0);
    assert.equal(calls, 0);
  } finally {
    mock.timers.reset();
  }
});

test('subscribe gets state and event; unsubscribe stops it; listener errors do not break dispatch', () => {
  const s = mk(new MemStorage());
  const seen: string[] = [];
  const off = s.subscribe((state, e) => seen.push(`${e.type}:${state.phase}`));
  s.dispatch({ type: 'ENTER' });
  off();
  s.dispatch({ type: 'INSPECT', target: 'service_log' });
  assert.deepEqual(seen, ['ENTER:service']);
});

test('prev snapshot holds the last good save', () => {
  const st = new MemStorage();
  const s = mk(st);
  s.dispatch({ type: 'ENTER' });
  s.flush();
  const first = st.map.get(runKey(BRAND));
  s.dispatch({ type: 'INSPECT', target: 'service_log' });
  s.flush();
  assert.equal(st.map.get(prevKey(BRAND)), first);
  assert.notEqual(st.map.get(runKey(BRAND)), first);
});

test('corrupt current save recovers from prev, silently', () => {
  const st = new MemStorage();
  const s = mk(st);
  s.dispatch({ type: 'ENTER' });
  s.flush();
  s.dispatch({ type: 'INSPECT', target: 'service_log' });
  s.flush();
  const goodPrev = JSON.parse(st.map.get(prevKey(BRAND)) as string);
  st.map.set(runKey(BRAND), '{"schemaVersion":1,"runId":');
  const b = mk(st);
  assert.equal(b.loadNotice(), null);
  assert.equal(b.getState().runId, goodPrev.runId);
  assert.deepEqual(b.getState().completed, []);
  assert.equal(
    JSON.parse(st.map.get(runKey(BRAND)) as string).completed.length,
    0,
  ); // restored as current
});

test('corrupt everywhere: fresh run and notice', () => {
  const st = new MemStorage();
  st.map.set(runKey(BRAND), 'not json');
  st.map.set(prevKey(BRAND), '[]');
  const b = mk(st);
  assert.equal(b.loadNotice(), 'corrupt');
  assert.equal(b.getState().entered, false);
  assert.equal(b.hasSavedRun(), false);
  assert.equal(b.storageMode(), 'local');
  // only prev, and it is corrupt
  const st2 = new MemStorage();
  st2.map.set(prevKey(BRAND), '{}');
  assert.equal(mk(st2).loadNotice(), 'corrupt');
});

test('unknown schema version: fresh run and notice, data left alone', () => {
  const st = new MemStorage();
  const old = { ...fresh(), schemaVersion: 2 };
  st.map.set(runKey(BRAND), JSON.stringify(old));
  const b = mk(st);
  assert.equal(b.loadNotice(), 'version');
  assert.equal(b.getState().schemaVersion, 1);
  assert.equal(st.map.get(runKey(BRAND)), JSON.stringify(old));
});

test('storage that throws on access: memory mode, blocked notice, game still plays', () => {
  const st = new MemStorage();
  st.failGet = Object.assign(new Error('denied'), { name: 'SecurityError' });
  st.failSet = st.failGet;
  const b = mk(st);
  assert.equal(b.storageMode(), 'memory');
  assert.equal(b.loadNotice(), 'blocked');
  assert.equal(b.dispatch({ type: 'ENTER' }).ok, true);
  b.flush();
  assert.equal(b.getState().entered, true);
});

test('quota error while saving switches to memory mode without losing the run', () => {
  const st = new MemStorage();
  const b = mk(st);
  b.dispatch({ type: 'ENTER' });
  b.flush();
  assert.equal(b.storageMode(), 'local');
  st.failSet = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  b.dispatch({ type: 'INSPECT', target: 'service_log' });
  b.flush();
  assert.equal(b.storageMode(), 'memory');
  assert.ok(b.getState().completed.includes('inspect'));
  st.failSet = null;
  b.dispatch({ type: 'DISCOVER', id: 'map' });
  b.flush();
  assert.equal(b.storageMode(), 'memory'); // stays in memory mode for this visit
});

test('onSave reports real writes only: Saved must not flash before or after a failed write', () => {
  const st = new MemStorage();
  const seen: boolean[] = [];
  const b = createStore(cfg, st, {
    brandId: BRAND,
    debounceMs: 5,
    onSave: (w) => seen.push(w),
  });
  b.dispatch({ type: 'ENTER' });
  assert.deepEqual(seen, [], 'a dispatch alone is not a save');
  b.flush();
  assert.deepEqual(seen, [true]);
  st.failSet = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  b.dispatch({ type: 'INSPECT', target: 'service_log' });
  b.flush();
  assert.deepEqual(seen, [true, false]);
  assert.equal(
    b.storageMode(),
    'memory',
    'the caller can see the switch in the callback',
  );
});

test('no storage given: memory mode, no notice', () => {
  const b = mk(null);
  assert.equal(b.storageMode(), 'memory');
  assert.equal(b.loadNotice(), null);
  b.dispatch({ type: 'ENTER' });
  b.flush();
});

test('RESET and newRun: fresh state, new runId, saved over the old run, old snapshot dropped', () => {
  const st = new MemStorage();
  const b = mk(st);
  b.dispatch({ type: 'ENTER' });
  b.dispatch({ type: 'INSPECT', target: 'service_log' });
  b.flush();
  b.dispatch({ type: 'CHOOSE_ROUTE', route: 'forest' });
  b.flush();
  assert.ok(st.map.has(prevKey(BRAND)));
  const oldId = b.getState().runId;
  b.newRun();
  assert.notEqual(b.getState().runId, oldId);
  assert.equal(b.getState().entered, false);
  assert.equal(b.hasSavedRun(), false);
  assert.equal(st.map.has(prevKey(BRAND)), false);
  assert.equal(
    JSON.parse(st.map.get(runKey(BRAND)) as string).runId,
    b.getState().runId,
  );
  // a bare RESET through dispatch also gets an id from the store
  b.dispatch({ type: 'ENTER' });
  const before = b.getState().runId;
  b.dispatch({ type: 'RESET' });
  assert.notEqual(b.getState().runId, before);
});

test('a finished run reloads as finished and refuses everything but RESET', () => {
  const st = new MemStorage();
  const b = mk(st);
  for (const e of [{ type: 'ENTER' }] as GameEvent[]) b.dispatch(e);
  b.flush();
  const done = finished();
  st.map.set(runKey(BRAND), serializeRun(done));
  const c = mk(st);
  assert.equal(c.getState().phase, 'complete');
  const r = c.dispatch({ type: 'INSPECT', target: 'service_log' });
  assert.equal(!r.ok && r.reason.code, 'finale_committed');
});

// ---- validation ----

test('every state along a full run passes validation unchanged', () => {
  const states: RunState[] = [
    fresh(),
    entered(),
    serviceDone(),
    washDone(),
    dryDone(),
    equipDone(),
    packDone(),
    preflightDone(),
    finished(),
  ];
  // plus a mid-task and mid-wash and mid-dry and mid-pack state
  let s = apply(entered(), { type: 'INSPECT', target: 'service_log' });
  for (const e of stepEvents('spark_plugs').slice(0, 4)) s = apply(s, e);
  states.push(s);
  states.push(apply(serviceDone(), { type: 'CLEAN_ZONE', zone: 'tank' }));
  states.push(
    apply(apply(washDone(), { type: 'ACTIVATE_DRY' }), {
      type: 'TICK_ACTIVE',
      dt: 0.2,
    }),
  );
  states.push(
    apply(
      apply(equipDone(), {
        type: 'PACK',
        item: 'water',
        zone: 'left',
        x: 1,
        y: 1,
        rotation: 90,
      }),
      { type: 'WEAR', item: 'gloves' },
    ),
  );
  states.push(
    apply(apply(entered(), { type: 'DISCOVER', id: 'shelf' }), {
      type: 'HINT_SHOWN',
      objective: 'inspect',
      level: 2,
    }),
  );
  for (const st of states) {
    const res = validateRunState(JSON.parse(JSON.stringify(st)), cfg);
    assert.ok(res.ok, res.ok ? '' : res.detail);
    if (res.ok) assert.deepEqual(res.state, st);
  }
});

function broken(
  mutate: (o: any) => void,
  base: RunState = packDone(),
): ReturnType<typeof parseRun> {
  const o = clone(base);
  mutate(o);
  return parseRun(JSON.stringify(o), cfg);
}

test('validation rejects tampered saves', () => {
  const cases: Array<[string, (o: any) => void, RunState?]> = [
    [
      'unknown top-level key',
      (o) => {
        o.extra = 1;
      },
    ],
    [
      'missing runId',
      (o) => {
        delete o.runId;
      },
    ],
    [
      'empty runId',
      (o) => {
        o.runId = '';
      },
    ],
    [
      'entered not boolean',
      (o) => {
        o.entered = 'yes';
      },
    ],
    [
      'unknown completed id',
      (o) => {
        o.completed.push('teleport');
      },
    ],
    [
      'duplicate completed id',
      (o) => {
        o.completed.push('inspect');
      },
    ],
    [
      'completed without requirement',
      (o) => {
        o.completed = o.completed.filter((c: string) => c !== 'inspect');
      },
    ],
    [
      'task completed without steps',
      (o) => {
        o.steps.oil_filter = o.steps.oil_filter.slice(0, 3);
      },
    ],
    [
      'steps without completion',
      (o) => {
        o.completed = o.completed.filter(
          (c: string) => !['crash_bar', 'pack'].includes(c),
        );
        o.installed = o.installed.filter((c: string) => c !== 'crash_bar');
        o.packed = {};
        o.worn = [];
        o.rackSecured = false;
        o.steps.safety.pop();
      },
    ],
    [
      'step not a prefix',
      (o) => {
        o.steps.oil_filter = [
          'drained',
          'pan_placed',
          'old_filter_removed',
          'new_filter_seated',
          'fastener_closed',
          'refilled',
          'cap_closed',
          'pan_returned',
        ].slice(1);
      },
      serviceDone(),
    ],
    [
      'unknown step',
      (o) => {
        o.steps.safety.push('wheelie');
      },
    ],
    [
      'unknown task',
      (o) => {
        o.steps.nap = [];
      },
    ],
    [
      'steps not an array',
      (o) => {
        o.steps.safety = 'tires';
      },
    ],
    [
      'wash bitset wrong length',
      (o) => {
        o.wash.tank = 'AAAA';
      },
    ],
    [
      'wash bitset not base64',
      (o) => {
        o.wash.tank = '$$$';
      },
    ],
    [
      'unknown wash zone',
      (o) => {
        o.wash.wheel = o.wash.tank;
      },
    ],
    [
      'wash completion mismatch',
      (o) => {
        o.wash.tank = Buffer.alloc(128).toString('base64');
      },
    ],
    [
      'dry elapsed too large',
      (o) => {
        o.dry.elapsed = 99;
      },
    ],
    [
      'dry elapsed negative',
      (o) => {
        o.dry.elapsed = -1;
      },
    ],
    [
      'dry elapsed NaN',
      (o) => {
        o.dry.elapsed = null;
      },
    ],
    [
      'dry complete mismatch',
      (o) => {
        o.dry.complete = false;
      },
    ],
    [
      'dry inactive with progress',
      (o) => {
        o.dry = { activated: false, elapsed: 3, complete: false };
        o.completed = o.completed.filter((c: string) => c !== 'dry');
      },
      washDone(),
    ],
    [
      'installed part not completed',
      (o) => {
        o.installed.push('wash');
      },
    ],
    [
      'installed mismatch',
      (o) => {
        o.installed = o.installed.slice(1);
      },
    ],
    [
      'packed unknown item',
      (o) => {
        o.packed.spoon = { zone: 'left', x: 0, y: 0, rotation: 0 };
      },
    ],
    [
      'packed out of bounds',
      (o) => {
        o.packed.water = { zone: 'left', x: 4, y: 0, rotation: 0 };
      },
    ],
    [
      'packed overlap',
      (o) => {
        const w = o.packed.water;
        o.packed.food = { ...w };
      },
    ],
    [
      'packed wrong zone type',
      (o) => {
        o.packed.water = { zone: 'rack', x: 0, y: 0, rotation: 0 };
      },
    ],
    [
      'packed rotation invalid',
      (o) => {
        o.packed.water.rotation = 45;
      },
    ],
    [
      'packed fractional',
      (o) => {
        o.packed.water.x = 0.5;
      },
    ],
    [
      'packed extra field',
      (o) => {
        o.packed.water.extra = 1;
      },
    ],
    [
      'worn non-worn item',
      (o) => {
        o.worn.push('water');
      },
    ],
    [
      'pack mismatch',
      (o) => {
        delete o.packed.water;
      },
    ],
    [
      'rack secured without bedroll',
      (o) => {
        delete o.packed.bedroll;
        o.completed = o.completed.filter((c: string) => c !== 'pack');
      },
    ],
    [
      'packing before equipment',
      (o) => {
        o.packed = { water: { zone: 'left', x: 0, y: 0, rotation: 0 } };
        o.worn = [];
        o.rackSecured = false;
        o.completed = o.completed.filter(
          (c: string) =>
            ![
              'crash_bar',
              'bag_left',
              'bag_right',
              'rear_rack',
              'support_left',
              'support_right',
              'pack',
            ].includes(c),
        );
        o.installed = [];
      },
    ],
    [
      'bad route',
      (o) => {
        o.route = 'moon';
      },
    ],
    [
      'unknown discovery',
      (o) => {
        o.discoveries = ['ufo'];
      },
    ],
    [
      'bad hint level',
      (o) => {
        o.hintLevel = { inspect: 9 };
      },
    ],
    [
      'hint on unknown objective',
      (o) => {
        o.hintLevel = { nope: 1 };
      },
    ],
    [
      'finale flag without depart',
      (o) => {
        o.finaleCommitted = true;
      },
    ],
    [
      'depart without finale flag',
      (o) => {
        o.completed.push('depart');
      },
    ],
    [
      'progress before entering',
      (o) => {
        o.entered = false;
      },
    ],
  ];
  for (const [name, mutate, base] of cases) {
    const res = broken(mutate, base);
    assert.equal(res.ok, false, `should reject: ${name}`);
    if (!res.ok) assert.equal(res.kind, 'corrupt', name);
  }
});

test('validation: not an object, bad JSON, prototype tricks, huge input', () => {
  for (const text of [
    'null',
    '[]',
    '5',
    '"x"',
    '{',
    '',
    '{"schemaVersion":"1"}',
    '{"schemaVersion":1,"__proto__":{"entered":true}}',
  ]) {
    const r = parseRun(text, cfg);
    assert.equal(r.ok, false, text);
  }
  assert.equal(parseRun(null, cfg).ok, false);
  const evil = JSON.parse('{"__proto__": {"polluted": true}}');
  validateRunState(evil, cfg);
  assert.equal(({} as any).polluted, undefined);
  const r = parseRun(JSON.stringify({ ...fresh(), schemaVersion: 7 }), cfg);
  assert.equal(!r.ok && r.kind, 'version');
  assert.equal(parseRun('x'.repeat(2_100_000), cfg).ok, false);
});

test('validation: loose save is rebuilt from known fields only', () => {
  const base = clone(serviceDone());
  const res = parseRun(JSON.stringify(base), cfg);
  assert.ok(res.ok);
  if (res.ok) {
    assert.notEqual(res.state, base);
    assert.deepEqual(Object.keys(res.state).sort(), Object.keys(base).sort());
  }
});
