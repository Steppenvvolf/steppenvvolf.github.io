import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIKE_ANCHORS,
  BIKE_SERVICE_NODES,
  PROTECTED_TAGS,
  WASH_ZONES,
  requiredBikeNodes,
  validateNodes,
  washNodeName,
} from './anchors.ts';

test('the bike contract lists every anchor the later milestones need', () => {
  const need = [
    'socket_filter',
    'pivot_oil',
    'socket_pan',
    'pivot_air_cover',
    'socket_air',
    'socket_plug_l',
    'socket_plug_r',
    'anchor_final_drive',
    'socket_crash_bar',
    'socket_support_l',
    'socket_support_r',
    'socket_bag_l',
    'socket_bag_r',
    'socket_rear_rack',
    'cam_oil',
    'cam_air',
    'cam_plugs',
    'cam_final_drive',
    'cam_cockpit',
    'cam_wash_front',
    'cam_wash_left',
    'cam_wash_right',
    'cam_wash_rear',
  ];
  for (const n of need)
    assert.ok((BIKE_ANCHORS as readonly string[]).includes(n), n);
  assert.equal(WASH_ZONES.length, 6);
  assert.equal(PROTECTED_TAGS.length, 6);
  const all = requiredBikeNodes();
  assert.equal(new Set(all).size, all.length, 'no duplicate node names');
  assert.ok(all.includes(washNodeName('tank')));
});

test('service nodes are their own list, outside the required contract', () => {
  assert.deepEqual(
    [...BIKE_SERVICE_NODES],
    ['socket_oil_drain', 'cam_oil_drain', 'cam_plugs_r'],
  );
  const all: readonly string[] = requiredBikeNodes();
  for (const n of BIKE_SERVICE_NODES) assert.ok(!all.includes(n), n);
});

test('a complete scene validates', () => {
  const r = validateNodes(requiredBikeNodes(), () => true);
  assert.deepEqual(r, { missing: [], untagged: [], ok: true });
});

test('missing nodes and missing protected tags are reported by name', () => {
  const r = validateNodes(
    requiredBikeNodes(),
    (n) => n !== 'socket_filter' && n !== 'cam_oil',
    new Set(['electrical']),
  );
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['socket_filter', 'cam_oil']);
  assert.deepEqual(r.untagged, [
    'intake',
    'exhaust',
    'brakes',
    'seals',
    'bearings',
  ]);
});
