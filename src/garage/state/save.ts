import type {
  GameConfig,
  LoadNotice,
  Placement,
  RunState,
  StorageLike,
  StorageMode,
} from './types.ts';
import { bitCount, decodeBitsStrict, emptyBits, popcount } from './bitset.ts';
import {
  OBJ,
  equipIds,
  allStepsOf,
  groupsOf,
  hasOwn,
  isRecord,
  taskIds,
} from './graph.ts';
import {
  essentialsPlaced,
  itemById,
  rackLoaded,
  validateLayout,
} from './inventory.ts';
import { derivePhase, packComplete } from './reducer.ts';

export const SAVE_VERSION = 1;

export function runKey(brandId: string): string {
  return `cth:${brandId}:v1:run`;
}
export function prevKey(brandId: string): string {
  return `cth:${brandId}:v1:run:prev`;
}
export function settingsKey(brandId: string): string {
  return `cth:${brandId}:v1:settings`;
}

export type ParseResult =
  | { ok: true; state: RunState }
  | { ok: false; kind: 'corrupt' | 'version'; detail: string };

const bad = (detail: string): ParseResult => ({
  ok: false,
  kind: 'corrupt',
  detail,
});

function uniqueStrings(v: unknown, max = 512): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const seen = new Set<string>();
  for (const x of v) {
    if (
      typeof x !== 'string' ||
      x.length === 0 ||
      x.length > 128 ||
      seen.has(x)
    )
      return null;
    seen.add(x);
  }
  return v.slice() as string[];
}

/**
 * Validate untrusted parsed JSON and build a clean RunState from it.
 * Only whitelisted fields are copied; unknown keys anywhere make the save invalid.
 */
export function validateRunState(raw: unknown, cfg: GameConfig): ParseResult {
  if (!isRecord(raw)) return bad('not an object');
  if (
    typeof raw.schemaVersion !== 'number' ||
    !Number.isFinite(raw.schemaVersion)
  )
    return bad('no schemaVersion');
  if (raw.schemaVersion !== SAVE_VERSION)
    return {
      ok: false,
      kind: 'version',
      detail: `version ${raw.schemaVersion}`,
    };

  const allowed = [
    'schemaVersion',
    'runId',
    'phase',
    'entered',
    'completed',
    'steps',
    'wash',
    'dry',
    'installed',
    'packed',
    'worn',
    'rackSecured',
    'route',
    'discoveries',
    'hintLevel',
    'finaleCommitted',
  ];
  for (const k of Object.keys(raw))
    if (!allowed.includes(k)) return bad(`unknown key ${k}`);

  if (
    typeof raw.runId !== 'string' ||
    raw.runId.length === 0 ||
    raw.runId.length > 128
  )
    return bad('runId');
  if (typeof raw.entered !== 'boolean') return bad('entered');
  if (typeof raw.rackSecured !== 'boolean') return bad('rackSecured');
  if (typeof raw.finaleCommitted !== 'boolean') return bad('finaleCommitted');

  // completed
  const completed = uniqueStrings(raw.completed);
  if (!completed) return bad('completed');
  const objIds = cfg.objectives.map((o) => o.id);
  for (const c of completed)
    if (!objIds.includes(c)) return bad(`unknown objective ${c}`);
  for (const o of cfg.objectives) {
    if (
      completed.includes(o.id) &&
      !o.requires.every((r) => completed.includes(r))
    ) {
      return bad(`${o.id} completed without requirements`);
    }
  }

  // steps
  if (!isRecord(raw.steps)) return bad('steps');
  const steps: Record<string, string[]> = {};
  for (const t of taskIds(cfg)) steps[t] = [];
  for (const t of Object.keys(raw.steps)) {
    if (!hasOwn(cfg.stepGroups, t)) return bad(`unknown task ${t}`);
    const list = uniqueStrings(raw.steps[t]);
    if (!list) return bad(`steps.${t}`);
    const known = allStepsOf(cfg, t);
    for (const s of list)
      if (!known.includes(s)) return bad(`unknown step ${s}`);
    for (const g of groupsOf(cfg, t)) {
      const inGroup = g.filter((s) => list.includes(s)).length;
      for (let i = 0; i < g.length; i++) {
        if (list.includes(g[i] as string) !== i < inGroup)
          return bad(`steps.${t} not a prefix`);
      }
    }
    steps[t] = list;
  }
  for (const o of cfg.objectives) {
    if (!hasOwn(cfg.stepGroups, o.id)) continue;
    const st = steps[o.id] as string[];
    const full = st.length === allStepsOf(cfg, o.id).length;
    if (full !== completed.includes(o.id))
      return bad(`${o.id} steps and completion disagree`);
    if (st.length > 0 && !o.requires.every((r) => completed.includes(r)))
      return bad(`${o.id} steps without requirements`);
  }

  // wash
  const res = cfg.wash.gridResolution;
  const total = bitCount(res);
  if (!isRecord(raw.wash)) return bad('wash');
  const wash: Record<string, string> = {};
  for (const z of cfg.wash.zones) wash[z] = emptyBits(res);
  let anyBits = false;
  for (const z of Object.keys(raw.wash)) {
    if (!cfg.wash.zones.includes(z)) return bad(`unknown zone ${z}`);
    const text = raw.wash[z];
    if (typeof text !== 'string') return bad(`wash.${z}`);
    const bytes = decodeBitsStrict(text, res);
    if (!bytes) return bad(`wash.${z} bitset`);
    const count = popcount(bytes);
    if (count > 0) anyBits = true;
    if (count < total && count / total >= cfg.wash.threshold)
      return bad(`wash.${z} not normalized`);
    wash[z] = text;
  }
  const allClean = cfg.wash.zones.every(
    (z) =>
      popcount(decodeBitsStrict(wash[z] as string, res) as Uint8Array) ===
      total,
  );
  if (allClean !== completed.includes(OBJ.wash))
    return bad('wash completion mismatch');
  const washObj = cfg.objectives.find((o) => o.id === OBJ.wash);
  if (
    anyBits &&
    washObj &&
    !washObj.requires.every((r) => completed.includes(r))
  )
    return bad('wash before service');

  // dry
  const d = raw.dry;
  if (
    !isRecord(d) ||
    typeof d.activated !== 'boolean' ||
    typeof d.complete !== 'boolean'
  )
    return bad('dry');
  if (
    typeof d.elapsed !== 'number' ||
    !Number.isFinite(d.elapsed) ||
    d.elapsed < 0 ||
    d.elapsed > cfg.dry.activeSeconds
  ) {
    return bad('dry.elapsed');
  }
  for (const k of Object.keys(d))
    if (!['activated', 'elapsed', 'complete'].includes(k))
      return bad(`dry.${k}`);
  if (!d.activated && (d.elapsed !== 0 || d.complete))
    return bad('dry inactive with progress');
  if (d.complete !== (d.elapsed >= cfg.dry.activeSeconds && d.activated))
    return bad('dry complete mismatch');
  if (d.complete !== completed.includes(OBJ.dry))
    return bad('dry completion mismatch');
  const dryObj = cfg.objectives.find((o) => o.id === OBJ.dry);
  if (
    d.activated &&
    dryObj &&
    !dryObj.requires.every((r) => completed.includes(r))
  )
    return bad('dry before wash');

  // installed
  const installed = uniqueStrings(raw.installed);
  if (!installed) return bad('installed');
  const eq = equipIds(cfg);
  for (const i of installed)
    if (!eq.includes(i)) return bad(`unknown part ${i}`);
  for (const id of eq)
    if (installed.includes(id) !== completed.includes(id))
      return bad(`${id} install mismatch`);

  // packed + worn
  if (!isRecord(raw.packed)) return bad('packed');
  const packed: Record<string, Placement> = {};
  for (const id of Object.keys(raw.packed)) {
    const item = itemById(cfg, id);
    if (!item) return bad(`unknown item ${id}`);
    const p = raw.packed[id];
    if (!isRecord(p)) return bad(`packed.${id}`);
    for (const k of Object.keys(p))
      if (!['zone', 'x', 'y', 'rotation'].includes(k))
        return bad(`packed.${id}.${k}`);
    if (
      typeof p.zone !== 'string' ||
      !Number.isInteger(p.x) ||
      !Number.isInteger(p.y)
    )
      return bad(`packed.${id}`);
    if (p.rotation !== 0 && p.rotation !== 90)
      return bad(`packed.${id}.rotation`);
    packed[id] = {
      zone: p.zone,
      x: p.x as number,
      y: p.y as number,
      rotation: p.rotation,
    };
  }
  const layoutError = validateLayout(cfg, packed, installed);
  if (layoutError) return bad(`inventory: ${layoutError}`);
  const worn = uniqueStrings(raw.worn);
  if (!worn) return bad('worn');
  for (const w of worn) {
    const it = itemById(cfg, w);
    if (!it || it.allowedZoneType !== 'worn') return bad(`bad worn item ${w}`);
  }
  const packObj = cfg.objectives.find((o) => o.id === OBJ.pack);
  if (
    (Object.keys(packed).length > 0 || worn.length > 0) &&
    packObj &&
    !packObj.requires.every((r) => completed.includes(r))
  ) {
    return bad('packing before equipment');
  }
  if (raw.rackSecured && !rackLoaded(cfg, packed))
    return bad('rack secured without load');
  const partial: RunState = {
    schemaVersion: 1,
    runId: raw.runId,
    phase: 'entry',
    entered: raw.entered,
    completed,
    steps,
    wash,
    dry: { activated: d.activated, elapsed: d.elapsed, complete: d.complete },
    installed,
    packed,
    worn,
    rackSecured: raw.rackSecured,
    route: cfg.defaultRoute,
    discoveries: [],
    hintLevel: {},
    finaleCommitted: raw.finaleCommitted,
  };
  if (packComplete(partial, cfg) !== completed.includes(OBJ.pack))
    return bad('pack completion mismatch');
  if (
    essentialsPlaced(cfg, packed, worn) === false &&
    completed.includes(OBJ.pack)
  )
    return bad('pack incomplete');

  // route, discoveries, hints
  if (
    typeof raw.route !== 'string' ||
    !(cfg.routeOptions as readonly string[]).includes(raw.route)
  )
    return bad('route');
  partial.route = raw.route as RunState['route'];
  const discoveries = uniqueStrings(raw.discoveries);
  if (!discoveries) return bad('discoveries');
  for (const x of discoveries)
    if (!cfg.discoveryIds.includes(x)) return bad(`unknown discovery ${x}`);
  partial.discoveries = discoveries;
  if (!isRecord(raw.hintLevel)) return bad('hintLevel');
  const hintLevel: Record<string, number> = {};
  for (const k of Object.keys(raw.hintLevel)) {
    const lv = raw.hintLevel[k];
    if (
      !objIds.includes(k) ||
      typeof lv !== 'number' ||
      !Number.isInteger(lv) ||
      lv < 1 ||
      lv > 3
    )
      return bad(`hintLevel.${k}`);
    hintLevel[k] = lv;
  }
  partial.hintLevel = hintLevel;

  // finale and entry
  if (partial.finaleCommitted !== completed.includes(OBJ.depart))
    return bad('finale mismatch');
  if (partial.finaleCommitted) {
    for (const o of cfg.objectives)
      if (o.required && !completed.includes(o.id))
        return bad('finale before requirements');
  }
  if (!partial.entered) {
    const untouched =
      completed.length === 0 &&
      installed.length === 0 &&
      Object.keys(packed).length === 0 &&
      worn.length === 0 &&
      discoveries.length === 0 &&
      Object.keys(hintLevel).length === 0 &&
      !anyBits &&
      !d.activated &&
      !partial.rackSecured &&
      !partial.finaleCommitted &&
      Object.values(steps).every((l) => l.length === 0);
    if (!untouched) return bad('progress before entering');
  }
  partial.phase = derivePhase(partial, cfg);
  return { ok: true, state: partial };
}

export function parseRun(text: string | null, cfg: GameConfig): ParseResult {
  if (typeof text !== 'string' || text.length === 0 || text.length > 2_000_000)
    return bad('empty');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return bad('json');
  }
  return validateRunState(data, cfg);
}

export function serializeRun(state: RunState): string {
  return JSON.stringify(state);
}

export interface LoadResult {
  state: RunState | null;
  notice: LoadNotice;
}

export interface Persistence {
  mode(): StorageMode;
  load(): LoadResult;
  /** True when a snapshot was actually written to storage. */
  write(state: RunState): boolean;
  /** Used by RESET: drops the old snapshot and writes the fresh state. True when written. */
  writeFresh(state: RunState): boolean;
}

/** Storage wrapper with run/prev snapshots. Any storage exception switches to memory mode. */
export function createPersistence(
  storage: StorageLike | null | undefined,
  brandId: string,
  cfg: GameConfig,
): Persistence {
  let mode: StorageMode = storage ? 'local' : 'memory';
  let lastGoodRaw: string | null = null;

  const guard = <T>(fn: () => T, fallback: T): T => {
    if (mode === 'memory' || !storage) return fallback;
    try {
      return fn();
    } catch {
      mode = 'memory';
      return fallback;
    }
  };

  return {
    mode: () => mode,

    load(): LoadResult {
      if (!storage) return { state: null, notice: null };
      let rawRun: string | null = null;
      let rawPrev: string | null = null;
      try {
        const probe = `cth:${brandId}:v1:probe`;
        storage.setItem(probe, '1');
        storage.removeItem(probe);
        rawRun = storage.getItem(runKey(brandId));
        rawPrev = storage.getItem(prevKey(brandId));
      } catch {
        mode = 'memory';
        return { state: null, notice: 'blocked' };
      }
      if (rawRun === null && rawPrev === null)
        return { state: null, notice: null };
      if (rawRun !== null) {
        const r = parseRun(rawRun, cfg);
        if (r.ok) {
          lastGoodRaw = rawRun;
          return { state: r.state, notice: null };
        }
        if (r.kind === 'version') return { state: null, notice: 'version' };
      }
      if (rawPrev !== null) {
        const r = parseRun(rawPrev, cfg);
        if (r.ok) {
          lastGoodRaw = rawPrev;
          // Restore the good snapshot as the current one.
          guard(
            () => storage.setItem(runKey(brandId), rawPrev as string),
            undefined,
          );
          return { state: r.state, notice: null };
        }
        if (r.kind === 'version' && rawRun === null)
          return { state: null, notice: 'version' };
      }
      return { state: null, notice: 'corrupt' };
    },

    write(state: RunState): boolean {
      const raw = serializeRun(state);
      if (raw === lastGoodRaw) return false;
      return guard(() => {
        if (lastGoodRaw !== null)
          (storage as StorageLike).setItem(prevKey(brandId), lastGoodRaw);
        (storage as StorageLike).setItem(runKey(brandId), raw);
        lastGoodRaw = raw;
        return true;
      }, false);
    },

    writeFresh(state: RunState): boolean {
      const raw = serializeRun(state);
      return guard(() => {
        (storage as StorageLike).removeItem(prevKey(brandId));
        (storage as StorageLike).setItem(runKey(brandId), raw);
        lastGoodRaw = raw;
        return true;
      }, false);
    },
  };
}
