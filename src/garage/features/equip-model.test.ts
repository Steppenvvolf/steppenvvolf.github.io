import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameConfig } from '../content/garage.ts';
import {
  EQUIP_PARTS,
  PART_DEFS,
  available,
  checkAttach,
  installedCount,
  isPart,
  mirrorOf,
  mountsFor,
  nextAvailable,
  remaining,
} from './equip-model.ts';
import { initialState, reduce } from '../state/reducer.ts';
import { dryDone } from '../state/testkit.ts';
import type { RunState } from '../state/types.ts';

test('the six parts match the equip objectives and their requirements in the config', () => {
  const equip = gameConfig.objectives.filter((o) => o.phase === 'equip');
  assert.deepEqual(
    [...EQUIP_PARTS].sort(),
    equip.map((o) => o.id).sort(),
  );
  for (const o of equip) {
    const need = PART_DEFS[o.id as keyof typeof PART_DEFS].needs;
    const wantsDry = o.requires.filter((r) => r !== 'dry');
    assert.deepEqual(wantsDry, need ? [need] : [], o.id);
  }
});

test('every part has a node, a socket and one or two fasteners', () => {
  const nodes = new Set<string>();
  for (const p of EQUIP_PARTS) {
    const d = PART_DEFS[p];
    assert.equal(d.id, p);
    assert.ok(d.node && d.socket.startsWith('socket_'));
    assert.ok(d.fasteners === 1 || d.fasteners === 2);
    nodes.add(d.node);
  }
  assert.equal(nodes.size, 6);
  assert.equal(isPart('bag_left'), true);
  assert.equal(isPart('oil_filter'), false);
});

test('left and right are mirrored and the centre parts have no twin', () => {
  assert.equal(mirrorOf('bag_left'), 'bag_right');
  assert.equal(mirrorOf('bag_right'), 'bag_left');
  assert.equal(mirrorOf('support_left'), 'support_right');
  assert.equal(mirrorOf('crash_bar'), null);
  assert.equal(mirrorOf('rear_rack'), null);
  assert.deepEqual(mountsFor('bag_left'), ['bag_left', 'bag_right']);
  assert.deepEqual(mountsFor('rear_rack'), ['rear_rack']);
  for (const p of EQUIP_PARTS) {
    const t = mirrorOf(p);
    if (t) assert.equal(mirrorOf(t), p);
  }
});

test('availability: supports and the independent parts first, bags only after their support', () => {
  assert.deepEqual(available([]), [
    'crash_bar',
    'support_left',
    'support_right',
    'rear_rack',
  ]);
  assert.deepEqual(available(['support_left']), [
    'crash_bar',
    'support_right',
    'bag_left',
    'rear_rack',
  ]);
  assert.equal(nextAvailable([]), 'crash_bar');
  assert.equal(nextAvailable([...EQUIP_PARTS]), null);
  assert.deepEqual(remaining(['crash_bar']), EQUIP_PARTS.slice(1));
  assert.equal(installedCount(['crash_bar', 'zzz']), 1);
});

test('attach checks: own mount, wrong side, wrong place, missing support, duplicate, dry gate', () => {
  assert.deepEqual(checkAttach([], 'crash_bar', 'crash_bar'), { ok: true });
  assert.deepEqual(checkAttach([], 'support_left', 'support_left'), {
    ok: true,
  });
  const side = checkAttach([], 'support_left', 'support_right');
  assert.equal(side.ok, false);
  if (!side.ok) {
    assert.equal(side.reason, 'wrong_side');
    assert.equal(side.need, 'support_right');
  }
  const place = checkAttach([], 'crash_bar', 'rear_rack');
  assert.equal(place.ok === false && place.reason, 'wrong_side');
  assert.equal(place.ok === false && place.need, undefined);
  const sup = checkAttach([], 'bag_left', 'bag_left');
  assert.deepEqual(sup, {
    ok: false,
    reason: 'needs_support',
    need: 'support_left',
  });
  assert.deepEqual(checkAttach(['support_right'], 'bag_left', 'bag_left'), {
    ok: false,
    reason: 'needs_support',
    need: 'support_left',
  });
  assert.deepEqual(checkAttach(['support_left'], 'bag_left', 'bag_left'), {
    ok: true,
  });
  assert.deepEqual(checkAttach(['crash_bar'], 'crash_bar', 'crash_bar'), {
    ok: false,
    reason: 'duplicate',
  });
  assert.deepEqual(checkAttach([], 'crash_bar', 'crash_bar', false), {
    ok: false,
    reason: 'locked',
  });
});

test('the model agrees with the reducer on every ordering rule', () => {
  const dried: RunState = dryDone();
  const tryInstall = (s: RunState, part: string) =>
    reduce(s, { type: 'INSTALL', part }, gameConfig);
  for (const p of EQUIP_PARTS) {
    const model = checkAttach([], p, p).ok;
    const real = tryInstall(dried, p).ok;
    assert.equal(real, model, `${p} from nothing`);
  }
  const withSupport = (() => {
    const r = tryInstall(dried, 'support_left');
    assert.ok(r.ok);
    return r.ok ? r.state : dried;
  })();
  for (const p of EQUIP_PARTS) {
    const model = checkAttach(withSupport.installed, p, p).ok;
    assert.equal(tryInstall(withSupport, p).ok, model, `${p} after support`);
  }
  // Nothing can be installed before the bike is dry.
  const wet = initialState(gameConfig, 'wet');
  assert.equal(reduce(wet, { type: 'INSTALL', part: 'crash_bar' }, gameConfig).ok, false);
});
