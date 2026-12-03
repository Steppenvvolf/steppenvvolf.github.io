import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HAPTICS,
  IDLE_NUDGE_S,
  SLOT_NEAR_K,
  createIdleNudge,
  cursorFor,
  slotState,
  tooltipAt,
  whyNot,
} from './feedback-math.ts';
import type { CursorInput } from './feedback-math.ts';

const base: CursorInput = {
  mode: 'focus',
  touch: false,
  pressed: false,
  over: 'none',
  holding: 'none',
  refused: false,
};
const c = (p: Partial<CursorInput>) => cursorFor({ ...base, ...p });

test('cursor: touch and menus never draw a state', () => {
  assert.equal(c({ touch: true, over: 'turn', holding: 'turn' }), 'default');
  assert.equal(c({ mode: 'menu', over: 'use' }), 'default');
});

test('cursor: the garage view drags to look, usable objects are pressed', () => {
  assert.equal(c({ mode: 'explore' }), 'grab');
  assert.equal(c({ mode: 'explore', pressed: true }), 'grabbing');
  assert.equal(c({ mode: 'explore', over: 'use' }), 'pointer');
  assert.equal(c({ mode: 'explore', over: 'use', pressed: true }), 'pointer');
});

test('cursor: task targets say how they are used', () => {
  assert.equal(c({}), 'default');
  assert.equal(c({ pressed: true }), 'default');
  assert.equal(c({ over: 'turn' }), 'turn');
  assert.equal(c({ over: 'drag' }), 'grab');
  assert.equal(c({ over: 'tap' }), 'pointer');
  assert.equal(c({ over: 'turn', refused: true }), 'blocked');
  assert.equal(c({ refused: true }), 'default');
});

test('cursor: what is in hand wins over what is under the pointer', () => {
  assert.equal(c({ holding: 'turn', over: 'none' }), 'turn');
  assert.equal(c({ holding: 'part', over: 'tap' }), 'grabbing');
  assert.equal(c({ holding: 'part', refused: true }), 'blocked');
  assert.equal(c({ mode: 'explore', holding: 'part' }), 'grabbing');
});

test('idle nudge fires once after the limit and re-arms on touch', () => {
  const n = createIdleNudge();
  let fired = 0;
  for (let i = 0; i < 60 * 20; i++) if (n.tick(1 / 60, true)) fired++;
  assert.equal(fired, 1);
  n.touch();
  assert.equal(n.idle(), 0);
  let at = -1;
  for (let i = 1; i <= 60 * 10; i++)
    if (n.tick(1 / 60, true)) {
      at = i / 60;
      break;
    }
  assert.ok(Math.abs(at - IDLE_NUDGE_S) < 1 / 30, `fired at ${at}`);
});

test('idle nudge: time only counts while allowed, the same at any frame rate', () => {
  const n = createIdleNudge(8);
  for (let i = 0; i < 600; i++) assert.equal(n.tick(1 / 60, false), false);
  assert.equal(n.idle(), 0);
  const times = [30, 60, 144].map((fps) => {
    const m = createIdleNudge(8);
    for (let i = 1; i < fps * 20; i++) if (m.tick(1 / fps, true)) return i / fps;
    return -1;
  });
  for (const t of times) assert.ok(Math.abs(t - 8) <= 1 / 30 + 1e-9, `${t}`);
  // A long hitch counts as a quarter second at most.
  const h = createIdleNudge(8);
  assert.equal(h.tick(30, true), false);
  assert.equal(h.idle(), 0.25);
});

test('slot proximity: far, near, over, and refused only for a part that does not fit', () => {
  const r = 40;
  assert.equal(slotState(0, 0, r, true), 'over');
  assert.equal(slotState(r, 0, r, true), 'over');
  assert.equal(slotState(r * 1.5, 0, r, true), 'near');
  assert.equal(slotState(r * SLOT_NEAR_K + 1, 0, r, true), 'far');
  assert.equal(slotState(r * 1.5, 0, r, false), 'refused');
  assert.equal(slotState(0, 0, r, false), 'refused');
  assert.equal(slotState(r * SLOT_NEAR_K + 1, 0, r, false), 'far');
  // A task that cannot say makes no promise.
  assert.equal(slotState(0, 0, r, null), 'far');
  assert.equal(slotState(0, 0, 0, true), 'far');
  assert.equal(slotState(Number.NaN, 0, r, true), 'far');
});

test('wrong-action reason names the step that comes first', () => {
  assert.deepEqual(
    whyNot({
      event: { type: 'COMMIT_STEP', task: 'air_cleaner', step: 'old_removed' },
      code: 'wrong_order',
      messageKey: 'reject.wrong_order',
      expected: 'cover_open',
    }),
    {
      key: 'fb.why.first',
      stepKey: 'steps.air_cleaner.cover_open',
      fallback: 'reject.wrong_order',
    },
  );
});

test('wrong-action reason keeps every other specific message', () => {
  const keep = (code: string, messageKey: string, type = 'COMMIT_STEP', expected?: string) =>
    whyNot({ event: { type, task: 'oil_filter' }, code, messageKey, expected });
  assert.deepEqual(keep('duplicate', 'reject.duplicate'), {
    key: 'reject.duplicate',
    fallback: 'reject.duplicate',
  });
  assert.equal(keep('locked', 'lock.oil_filter').key, 'lock.oil_filter');
  assert.equal(keep('wrong_order', 'reject.wrong_order', 'COMMIT_STEP').key, 'reject.wrong_order');
  assert.equal(keep('wrong_order', 'reject.wrong_order', 'COMMIT_STEP', '').key, 'reject.wrong_order');
  assert.equal(keep('wrong_order', 'reject.rack.empty', 'PACK', 'bedroll').key, 'reject.rack.empty');
  assert.equal(
    whyNot({ event: { type: 'COMMIT_STEP', task: 3 }, code: 'wrong_order', messageKey: 'm', expected: 'x' }).key,
    'm',
  );
});

test('haptics stay short', () => {
  for (const v of Object.values(HAPTICS)) {
    const list = typeof v === 'number' ? [v] : v;
    const total = list.reduce((a, b) => a + b, 0);
    assert.ok(total <= 200, `pattern too long: ${total} ms`);
  }
});

test('tooltip sits beside the pointer and stays on screen', () => {
  assert.deepEqual(tooltipAt(100, 100, 120, 30, 1000, 800), { x: 116, y: 120 });
  const right = tooltipAt(990, 100, 120, 30, 1000, 800);
  assert.ok(right.x + 120 <= 992 && right.x < 990);
  const bottom = tooltipAt(100, 790, 120, 30, 1000, 800);
  assert.ok(bottom.y + 30 <= 792 && bottom.y < 790);
  const tiny = tooltipAt(5, 5, 400, 30, 300, 200);
  assert.equal(tiny.x, 8);
});
