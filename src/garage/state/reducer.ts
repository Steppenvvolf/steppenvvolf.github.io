import type {
  DispatchResult,
  GameConfig,
  GameEvent,
  ObjectiveId,
  Phase,
  Placement,
  RejectionCode,
  RunState,
} from './types.ts';
import {
  bitCount,
  decodeBits,
  encodeBase64,
  emptyBits,
  equalBytes,
  fullBytes,
  orBytes,
  popcount,
} from './bitset.ts';
import {
  OBJ,
  SERVICE_LOG_TARGET,
  allStepsOf,
  equipIds,
  groupsOf,
  hasOwn,
  isRecord,
  isTask,
} from './graph.ts';
import {
  autoPack,
  checkPlacement,
  essentialItems,
  essentialsPlaced,
  itemById,
  rackLoaded,
} from './inventory.ts';
import { allZonesClean, lockReason } from './selectors.ts';

const MAX_DT = 0.25;

function no(
  code: RejectionCode,
  messageKey?: string,
  expected?: string,
): DispatchResult {
  const reason: { code: RejectionCode; messageKey: string; expected?: string } =
    {
      code,
      messageKey: messageKey ?? `reject.${code}`,
    };
  if (expected !== undefined) reason.expected = expected;
  return { ok: false, reason };
}

export function derivePhase(s: RunState, cfg: GameConfig): Phase {
  if (!s.entered) return 'entry';
  if (s.finaleCommitted) return 'complete';
  for (const o of cfg.objectives) {
    if (o.required && !s.completed.includes(o.id)) return o.phase;
  }
  return 'complete';
}

export function initialState(cfg: GameConfig, runId: string): RunState {
  const wash: Record<string, string> = {};
  const blank = emptyBits(cfg.wash.gridResolution);
  for (const z of cfg.wash.zones) wash[z] = blank;
  const steps: Record<string, string[]> = {};
  for (const t of Object.keys(cfg.stepGroups)) steps[t] = [];
  return {
    schemaVersion: 1,
    runId,
    phase: 'entry',
    entered: false,
    completed: [],
    steps,
    wash,
    dry: { activated: false, elapsed: 0, complete: false },
    installed: [],
    packed: {},
    worn: [],
    rackSecured: false,
    route: cfg.defaultRoute,
    discoveries: [],
    hintLevel: {},
    finaleCommitted: false,
  };
}

/** Whether the pack objective should currently count as complete. */
export function packComplete(s: RunState, cfg: GameConfig): boolean {
  return (
    essentialsPlaced(cfg, s.packed, s.worn) &&
    (!cfg.inventory.rackSecureRequired || s.rackSecured)
  );
}

function finish(next: RunState, cfg: GameConfig): DispatchResult {
  return { ok: true, state: { ...next, phase: derivePhase(next, cfg) } };
}

function withCompleted(s: RunState, id: ObjectiveId): ObjectiveId[] {
  return s.completed.includes(id) ? s.completed : [...s.completed, id];
}

/** Re-evaluate the pack objective after any inventory change. */
function syncPack(s: RunState, cfg: GameConfig): RunState {
  const want = packComplete(s, cfg);
  const has = s.completed.includes(OBJ.pack);
  if (want === has) return s;
  return {
    ...s,
    completed: want
      ? [...s.completed, OBJ.pack]
      : s.completed.filter((c) => c !== OBJ.pack),
  };
}

function lockedResult(
  s: RunState,
  cfg: GameConfig,
  id: ObjectiveId,
): DispatchResult | null {
  const why = lockReason(s, cfg, id);
  return why ? no('locked', why) : null;
}

/** PACK, UNPACK, WEAR, UNWEAR, SECURE_RACK, AUTO_PACK share this gate. */
function packGate(s: RunState, cfg: GameConfig): DispatchResult | null {
  const l = lockedResult(s, cfg, OBJ.pack);
  if (l) return l;
  if (s.completed.includes(OBJ.preflight))
    return no('locked', 'lock.after_preflight');
  return null;
}

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

export function reduce(
  state: RunState,
  e: GameEvent,
  cfg: GameConfig,
): DispatchResult {
  if (!isRecord(e) || typeof (e as { type?: unknown }).type !== 'string') {
    return no('invalid_payload', 'reject.unknown_event');
  }
  const ev = e as Record<string, unknown> & { type: string };

  if (ev.type === 'RESET') {
    const id =
      typeof ev.runId === 'string' &&
      ev.runId.length > 0 &&
      ev.runId.length <= 128
        ? ev.runId
        : `${state.runId}+`;
    return { ok: true, state: initialState(cfg, id) };
  }

  if (state.finaleCommitted) {
    return ev.type === 'DEPART_CONFIRM'
      ? no('duplicate')
      : no('finale_committed');
  }

  if (ev.type === 'ENTER') {
    if (state.entered) return no('duplicate');
    return finish({ ...state, entered: true }, cfg);
  }
  if (!state.entered) return no('locked', 'lock.not_entered');

  switch (ev.type) {
    case 'INSPECT': {
      if (typeof ev.target !== 'string') return no('invalid_payload');
      if (ev.target !== SERVICE_LOG_TARGET) return no('unknown_id');
      if (state.completed.includes(OBJ.inspect)) return no('duplicate');
      return finish(
        { ...state, completed: withCompleted(state, OBJ.inspect) },
        cfg,
      );
    }

    case 'DISCOVER': {
      if (typeof ev.id !== 'string') return no('invalid_payload');
      if (!cfg.discoveryIds.includes(ev.id)) return no('unknown_id');
      if (state.discoveries.includes(ev.id)) return no('duplicate');
      return finish(
        { ...state, discoveries: [...state.discoveries, ev.id] },
        cfg,
      );
    }

    case 'COMMIT_STEP': {
      const { task, step } = ev;
      if (typeof task !== 'string' || typeof step !== 'string')
        return no('invalid_payload');
      if (!isTask(cfg, task)) return no('unknown_id');
      const groups = groupsOf(cfg, task);
      const group = groups.find((g) => g.includes(step));
      if (!group) return no('unknown_id');
      const locked = lockedResult(state, cfg, task);
      if (locked) return locked;
      const committed = hasOwn(state.steps, task)
        ? (state.steps[task] as string[])
        : [];
      if (state.completed.includes(task) || committed.includes(step))
        return no('duplicate');
      let n = 0;
      while (n < group.length && committed.includes(group[n] as string)) n++;
      if (group[n] !== step)
        return no('wrong_order', 'reject.wrong_order', group[n]);
      const nextCommitted = [...committed, step];
      const next: RunState = {
        ...state,
        steps: { ...state.steps, [task]: nextCommitted },
      };
      if (nextCommitted.length === allStepsOf(cfg, task).length)
        next.completed = withCompleted(state, task);
      return finish(next, cfg);
    }

    case 'WASH_SAMPLE':
    case 'CLEAN_ZONE': {
      const zone = ev.zone;
      if (typeof zone !== 'string') return no('invalid_payload');
      if (!cfg.wash.zones.includes(zone)) return no('unknown_id');
      const locked = lockedResult(state, cfg, OBJ.wash);
      if (locked) return locked;
      const res = cfg.wash.gridResolution;
      const total = bitCount(res);
      const current = decodeBits(state.wash[zone] as string, res);
      if (!current) return no('invalid_payload');
      const alreadyClean = popcount(current) >= total;
      let merged: Uint8Array;
      if (ev.type === 'CLEAN_ZONE') {
        if (alreadyClean) return no('duplicate');
        merged = fullBytes(res);
      } else {
        if (typeof ev.bits !== 'string') return no('invalid_payload');
        const incoming = decodeBits(ev.bits, res);
        if (!incoming) return no('invalid_payload', 'reject.invalid_bits');
        merged = orBytes(current, incoming);
        if (equalBytes(merged, current)) return { ok: true, state }; // nothing new: cells count once
      }
      if (popcount(merged) / total >= cfg.wash.threshold)
        merged = fullBytes(res);
      let next: RunState = {
        ...state,
        wash: { ...state.wash, [zone]: encodeBase64(merged) },
      };
      if (allZonesClean(next, cfg))
        next = { ...next, completed: withCompleted(next, OBJ.wash) };
      return finish(next, cfg);
    }

    case 'ACTIVATE_DRY': {
      const locked = lockedResult(state, cfg, OBJ.dry);
      if (locked) return locked;
      if (state.dry.activated) return no('duplicate');
      return finish(
        { ...state, dry: { activated: true, elapsed: 0, complete: false } },
        cfg,
      );
    }

    case 'TICK_ACTIVE': {
      if (typeof ev.dt !== 'number' || !Number.isFinite(ev.dt))
        return no('invalid_payload');
      const locked = lockedResult(state, cfg, OBJ.dry);
      if (locked) return locked;
      if (!state.dry.activated)
        return no('wrong_order', 'reject.wrong_order', 'ACTIVATE_DRY');
      if (state.dry.complete) return no('duplicate');
      const dt = Math.min(MAX_DT, Math.max(0, ev.dt));
      const elapsed = Math.min(cfg.dry.activeSeconds, state.dry.elapsed + dt);
      const complete = elapsed >= cfg.dry.activeSeconds;
      const next: RunState = {
        ...state,
        dry: { activated: true, elapsed, complete },
      };
      if (complete) next.completed = withCompleted(state, OBJ.dry);
      return finish(next, cfg);
    }

    case 'FINISH_DRY': {
      const locked = lockedResult(state, cfg, OBJ.dry);
      if (locked) return locked;
      if (!state.dry.activated)
        return no('wrong_order', 'reject.wrong_order', 'ACTIVATE_DRY');
      if (state.dry.complete) return no('duplicate');
      return finish(
        {
          ...state,
          dry: {
            activated: true,
            elapsed: cfg.dry.activeSeconds,
            complete: true,
          },
          completed: withCompleted(state, OBJ.dry),
        },
        cfg,
      );
    }

    case 'INSTALL': {
      if (typeof ev.part !== 'string') return no('invalid_payload');
      if (!equipIds(cfg).includes(ev.part)) return no('unknown_id');
      const locked = lockedResult(state, cfg, ev.part);
      if (locked) return locked;
      if (state.installed.includes(ev.part)) return no('duplicate');
      return finish(
        {
          ...state,
          installed: [...state.installed, ev.part],
          completed: withCompleted(state, ev.part),
        },
        cfg,
      );
    }

    case 'PACK': {
      const { item, zone, x, y, rotation } = ev;
      if (typeof item !== 'string' || typeof zone !== 'string')
        return no('invalid_payload');
      if (!isInt(x) || !isInt(y) || (rotation !== 0 && rotation !== 90))
        return no('invalid_payload');
      const def = itemById(cfg, item);
      if (!def || !hasOwn(cfg.inventory.zones, zone)) return no('unknown_id');
      const gate = packGate(state, cfg);
      if (gate) return gate;
      const p: Placement = { zone, x, y, rotation };
      const chk = checkPlacement(
        cfg,
        state.packed,
        state.installed,
        def,
        p,
        def.id,
      );
      if (!chk.ok) return no('invalid_payload', `reject.pack.${chk.reason}`);
      const old = hasOwn(state.packed, item) ? state.packed[item] : undefined;
      if (
        old &&
        old.zone === zone &&
        old.x === x &&
        old.y === y &&
        old.rotation === rotation
      )
        return no('duplicate');
      return finish(
        syncPack({ ...state, packed: { ...state.packed, [item]: p } }, cfg),
        cfg,
      );
    }

    case 'UNPACK': {
      if (typeof ev.item !== 'string') return no('invalid_payload');
      const def = itemById(cfg, ev.item);
      if (!def) return no('unknown_id');
      const gate = packGate(state, cfg);
      if (gate) return gate;
      if (!hasOwn(state.packed, ev.item))
        return no('wrong_order', 'reject.not_packed');
      const packed = { ...state.packed };
      delete packed[ev.item];
      return finish(
        syncPack(
          {
            ...state,
            packed,
            rackSecured: def.required ? false : state.rackSecured,
          },
          cfg,
        ),
        cfg,
      );
    }

    case 'WEAR': {
      if (typeof ev.item !== 'string') return no('invalid_payload');
      const def = itemById(cfg, ev.item);
      if (!def) return no('unknown_id');
      if (def.allowedZoneType !== 'worn')
        return no('invalid_payload', 'reject.pack.zone');
      const gate = packGate(state, cfg);
      if (gate) return gate;
      if (state.worn.includes(ev.item)) return no('duplicate');
      return finish(
        syncPack({ ...state, worn: [...state.worn, ev.item] }, cfg),
        cfg,
      );
    }

    case 'UNWEAR': {
      if (typeof ev.item !== 'string') return no('invalid_payload');
      const def = itemById(cfg, ev.item);
      if (!def) return no('unknown_id');
      if (def.allowedZoneType !== 'worn')
        return no('invalid_payload', 'reject.pack.zone');
      const gate = packGate(state, cfg);
      if (gate) return gate;
      if (!state.worn.includes(ev.item))
        return no('wrong_order', 'reject.not_packed');
      return finish(
        syncPack(
          {
            ...state,
            worn: state.worn.filter((w) => w !== ev.item),
            rackSecured: def.required ? false : state.rackSecured,
          },
          cfg,
        ),
        cfg,
      );
    }

    case 'SECURE_RACK': {
      const gate = packGate(state, cfg);
      if (gate) return gate;
      if (state.rackSecured) return no('duplicate');
      if (!rackLoaded(cfg, state.packed)) {
        const missing = essentialItems(cfg).find(
          (i) => i.allowedZoneType === 'rack' && !hasOwn(state.packed, i.id),
        );
        return no('wrong_order', 'reject.rack.empty', missing?.id);
      }
      return finish(syncPack({ ...state, rackSecured: true }, cfg), cfg);
    }

    case 'AUTO_PACK': {
      const gate = packGate(state, cfg);
      if (gate) return gate;
      const res = autoPack(cfg, state.packed, state.worn, state.installed);
      if (!res) return no('invalid_payload', 'reject.pack.nofit');
      const sameLayout =
        res.returned.length === 0 &&
        res.worn.length === state.worn.length &&
        Object.keys(res.packed).length === Object.keys(state.packed).length &&
        Object.keys(res.packed).every((k) => {
          const a = res.packed[k] as Placement;
          const b = hasOwn(state.packed, k)
            ? (state.packed[k] as Placement)
            : undefined;
          return (
            !!b &&
            a.zone === b.zone &&
            a.x === b.x &&
            a.y === b.y &&
            a.rotation === b.rotation
          );
        });
      if (sameLayout) return { ok: true, state, returned: [] };
      const next = syncPack(
        { ...state, packed: res.packed, worn: res.worn },
        cfg,
      );
      const done = finish(next, cfg);
      return done.ok
        ? { ok: true, state: done.state, returned: res.returned }
        : done;
    }

    case 'CHOOSE_ROUTE': {
      if (typeof ev.route !== 'string') return no('invalid_payload');
      if (!(cfg.routeOptions as readonly string[]).includes(ev.route))
        return no('unknown_id');
      if (state.route === ev.route) return no('duplicate');
      return finish({ ...state, route: ev.route as RunState['route'] }, cfg);
    }

    case 'HINT_SHOWN': {
      if (
        typeof ev.objective !== 'string' ||
        !isInt(ev.level) ||
        ev.level < 1 ||
        ev.level > 3
      ) {
        return no('invalid_payload');
      }
      if (!cfg.objectives.some((o) => o.id === ev.objective))
        return no('unknown_id');
      const locked = lockedResult(state, cfg, ev.objective);
      if (locked) return locked;
      if (state.completed.includes(ev.objective))
        return no('locked', 'lock.done');
      const cur = hasOwn(state.hintLevel, ev.objective)
        ? (state.hintLevel[ev.objective] as number)
        : 0;
      if (ev.level <= cur) return no('duplicate');
      return finish(
        {
          ...state,
          hintLevel: { ...state.hintLevel, [ev.objective]: ev.level },
        },
        cfg,
      );
    }

    case 'PREFLIGHT_CONFIRM': {
      if (state.completed.includes(OBJ.preflight)) return no('duplicate');
      const locked = lockedResult(state, cfg, OBJ.preflight);
      if (locked) return locked;
      for (const o of cfg.objectives) {
        if (o.id === OBJ.preflight) break;
        if (o.required && !state.completed.includes(o.id))
          return no('locked', `lock.${o.id}`);
      }
      return finish(
        { ...state, completed: withCompleted(state, OBJ.preflight) },
        cfg,
      );
    }

    case 'DEPART_CONFIRM': {
      if (!state.completed.includes(OBJ.preflight))
        return no('locked', `lock.${OBJ.preflight}`);
      return finish(
        {
          ...state,
          finaleCommitted: true,
          completed: withCompleted(state, OBJ.depart),
        },
        cfg,
      );
    }

    default:
      return no('invalid_payload', 'reject.unknown_event');
  }
}
