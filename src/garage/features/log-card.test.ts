import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByPhase } from './log-card.ts';
import { gameConfig as cfg } from '../content/garage.ts';
import { checklist } from '../state/selectors.ts';
import { entered } from '../state/testkit.ts';

test('the log page groups the same rows the notebook shows, in config order', () => {
  const rows = checklist(entered(), cfg);
  const phases = new Map(cfg.objectives.map((o) => [o.id as string, o.phase]));
  const groups = groupByPhase(rows, (id) => phases.get(id));
  assert.deepEqual(groups.flatMap((g) => g.rows.map((r) => r.id)), rows.map((r) => r.id));
  assert.equal(groups[0].phase, 'service');
  assert.ok(groups[0].rows.some((r) => r.id === 'inspect'));
  assert.equal(groups.length, new Set(groups.map((g) => g.phase)).size);
});
