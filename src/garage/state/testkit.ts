// Shared helpers for the unit tests. Not part of the public API.
import assert from 'node:assert/strict';
import { gameConfig } from '../content/garage.ts';
import { initialState, reduce } from './reducer.ts';
import type {
  DispatchResult,
  GameEvent,
  Rejection,
  RunState,
  StorageLike,
} from './types.ts';

export const cfg = gameConfig;

export function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const k of Object.keys(o as object))
      deepFreeze((o as Record<string, unknown>)[k]);
  }
  return o;
}

export function clone<T>(o: T): T {
  return JSON.parse(JSON.stringify(o)) as T;
}

export function fresh(id = 'run-1'): RunState {
  return initialState(cfg, id);
}

/** Apply an event that must succeed. Input is frozen so any mutation throws. */
export function apply(s: RunState, e: GameEvent): RunState {
  const r = reduce(deepFreeze(s), e, cfg);
  assert.equal(
    r.ok,
    true,
    `expected ok for ${JSON.stringify(e)} got ${JSON.stringify(r)}`,
  );
  return (r as Extract<DispatchResult, { ok: true }>).state;
}

export function applyAll(s: RunState, events: GameEvent[]): RunState {
  let cur = s;
  for (const e of events) cur = apply(cur, e);
  return cur;
}

/** The event must be rejected with `code`, and the input must not change. */
export function reject(
  s: RunState,
  e: GameEvent | unknown,
  code: string,
): Rejection {
  const before = JSON.stringify(s);
  const r = reduce(deepFreeze(s), e as GameEvent, cfg);
  assert.equal(r.ok, false, `expected rejection for ${JSON.stringify(e)}`);
  const reason = (r as Extract<DispatchResult, { ok: false }>).reason;
  assert.equal(
    reason.code,
    code,
    `${JSON.stringify(e)} -> ${reason.code} (${reason.messageKey})`,
  );
  assert.equal(typeof reason.messageKey, 'string');
  assert.equal(JSON.stringify(s), before);
  return reason;
}

export function entered(): RunState {
  return apply(fresh(), { type: 'ENTER' });
}

export function stepEvents(task: string): GameEvent[] {
  const groups = cfg.stepGroups[task] as readonly (readonly string[])[];
  const out: GameEvent[] = [];
  for (const g of groups)
    for (const step of g) out.push({ type: 'COMMIT_STEP', task, step });
  return out;
}

export function doTask(s: RunState, task: string): RunState {
  return applyAll(s, stepEvents(task));
}

export const TASKS = [
  'oil_filter',
  'air_cleaner',
  'spark_plugs',
  'final_drive',
  'safety',
];

export function serviceDone(s: RunState = entered()): RunState {
  let cur = apply(s, { type: 'INSPECT', target: 'service_log' });
  for (const t of TASKS) cur = doTask(cur, t);
  return cur;
}

export function washDone(s: RunState = serviceDone()): RunState {
  let cur = s;
  for (const zone of cfg.wash.zones)
    cur = apply(cur, { type: 'CLEAN_ZONE', zone });
  return cur;
}

export function dryDone(s: RunState = washDone()): RunState {
  return applyAll(s, [{ type: 'ACTIVATE_DRY' }, { type: 'FINISH_DRY' }]);
}

export const EQUIP_ORDER = [
  'crash_bar',
  'support_left',
  'support_right',
  'bag_left',
  'bag_right',
  'rear_rack',
];

export function equipDone(s: RunState = dryDone()): RunState {
  return applyAll(
    s,
    EQUIP_ORDER.map((part) => ({ type: 'INSTALL', part }) as GameEvent),
  );
}

export function packDone(s: RunState = equipDone()): RunState {
  return applyAll(s, [{ type: 'AUTO_PACK' }, { type: 'SECURE_RACK' }]);
}

export function preflightDone(s: RunState = packDone()): RunState {
  return apply(s, { type: 'PREFLIGHT_CONFIRM' });
}

export function finished(s: RunState = preflightDone()): RunState {
  return apply(s, { type: 'DEPART_CONFIRM' });
}

/** Map-backed storage; can be told to throw. */
export class MemStorage implements StorageLike {
  map = new Map<string, string>();
  failGet: Error | null = null;
  failSet: Error | null = null;
  sets = 0;
  getItem(k: string): string | null {
    if (this.failGet) throw this.failGet;
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    if (this.failSet) throw this.failSet;
    this.sets++;
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}
