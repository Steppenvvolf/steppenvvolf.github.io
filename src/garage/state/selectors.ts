import type {
  ChecklistRow,
  GameConfig,
  ObjectiveId,
  Phase,
  RunState,
  Status,
  StepId,
  TaskId,
  ZoneId,
} from './types.ts';
import { decodeBits, bitCount, popcount } from './bitset.ts';
import {
  groupsOf,
  hasOwn,
  isTask,
  objectiveById,
  allStepsOf,
  OBJ,
} from './graph.ts';
import { essentialItems, essentialsPlaced, rackLoaded } from './inventory.ts';

export function phase(s: RunState): Phase {
  return s.phase;
}

export function isUnlocked(
  s: RunState,
  cfg: GameConfig,
  id: ObjectiveId,
): boolean {
  const o = objectiveById(cfg, id);
  if (!o || !s.entered) return false;
  return o.requires.every((r) => s.completed.includes(r));
}

/** Dotted key into strings.en, or null when the objective is unlocked. */
export function lockReason(
  s: RunState,
  cfg: GameConfig,
  id: ObjectiveId,
): string | null {
  const o = objectiveById(cfg, id);
  if (!o) return 'reject.unknown_id';
  if (!s.entered) return 'lock.not_entered';
  for (const r of o.requires) if (!s.completed.includes(r)) return `lock.${r}`;
  return null;
}

export function washCoverage(
  s: RunState,
  cfg: GameConfig,
  zone: ZoneId,
): number {
  if (!hasOwn(s.wash, zone)) return 0;
  const bytes = decodeBits(s.wash[zone] as string, cfg.wash.gridResolution);
  if (!bytes) return 0;
  return popcount(bytes) / bitCount(cfg.wash.gridResolution);
}

export function zoneClean(s: RunState, cfg: GameConfig, zone: ZoneId): boolean {
  return washCoverage(s, cfg, zone) >= 1;
}

export function allZonesClean(s: RunState, cfg: GameConfig): boolean {
  return cfg.wash.zones.every((z) => zoneClean(s, cfg, z));
}

function started(s: RunState, cfg: GameConfig, id: ObjectiveId): boolean {
  if (isTask(cfg, id))
    return hasOwn(s.steps, id) && (s.steps[id] as StepId[]).length > 0;
  if (id === OBJ.wash)
    return cfg.wash.zones.some((z) => washCoverage(s, cfg, z) > 0);
  if (id === OBJ.dry) return s.dry.activated;
  if (id === OBJ.pack)
    return Object.keys(s.packed).length > 0 || s.worn.length > 0;
  return false;
}

export function objectiveStatus(
  s: RunState,
  cfg: GameConfig,
  id: ObjectiveId,
): Status {
  if (!objectiveById(cfg, id)) return 'locked';
  if (s.completed.includes(id)) return 'done';
  if (!isUnlocked(s, cfg, id)) return 'locked';
  return started(s, cfg, id) ? 'active' : 'available';
}

/** First objective in config order that is unlocked and not done. */
export function nextObjective(
  s: RunState,
  cfg: GameConfig,
): ObjectiveId | null {
  for (const o of cfg.objectives) {
    if (!s.completed.includes(o.id) && isUnlocked(s, cfg, o.id)) return o.id;
  }
  return null;
}

export function taskProgress(
  s: RunState,
  cfg: GameConfig,
  task: TaskId,
): { done: number; total: number } {
  const total = allStepsOf(cfg, task).length;
  const done = hasOwn(s.steps, task) ? (s.steps[task] as StepId[]).length : 0;
  return { done, total };
}

/** Next allowed step id per group. */
function pendingSteps(s: RunState, cfg: GameConfig, task: TaskId): StepId[] {
  const committed = hasOwn(s.steps, task) ? (s.steps[task] as StepId[]) : [];
  const out: StepId[] = [];
  for (const g of groupsOf(cfg, task)) {
    let n = 0;
    while (n < g.length && committed.includes(g[n] as string)) n++;
    if (n < g.length) out.push(g[n] as string);
  }
  return out;
}

/** First uncommitted step that is allowed now, or null (locked, finished or unknown task). */
export function nextStep(
  s: RunState,
  cfg: GameConfig,
  task: TaskId,
): StepId | null {
  if (
    !isTask(cfg, task) ||
    !isUnlocked(s, cfg, task) ||
    s.completed.includes(task)
  )
    return null;
  return pendingSteps(s, cfg, task)[0] ?? null;
}

function progressOf(
  s: RunState,
  cfg: GameConfig,
  id: ObjectiveId,
): { done: number; total: number } {
  if (isTask(cfg, id)) return taskProgress(s, cfg, id);
  if (id === OBJ.wash) {
    return {
      done: cfg.wash.zones.filter((z) => zoneClean(s, cfg, z)).length,
      total: cfg.wash.zones.length,
    };
  }
  if (id === OBJ.pack) {
    const ess = essentialItems(cfg);
    const placed = ess.filter((i) =>
      i.allowedZoneType === 'worn'
        ? s.worn.includes(i.id)
        : hasOwn(s.packed, i.id),
    ).length;
    return { done: placed + (s.rackSecured ? 1 : 0), total: ess.length + 1 };
  }
  return { done: s.completed.includes(id) ? 1 : 0, total: 1 };
}

function childrenOf(
  s: RunState,
  cfg: GameConfig,
  id: ObjectiveId,
): ChecklistRow[] | undefined {
  if (isTask(cfg, id)) {
    const committed = hasOwn(s.steps, id) ? (s.steps[id] as StepId[]) : [];
    const pending = isUnlocked(s, cfg, id) ? pendingSteps(s, cfg, id) : [];
    return allStepsOf(cfg, id).map((step) => ({
      id: step,
      titleKey: `steps.${id}.${step}`,
      status: committed.includes(step)
        ? 'done'
        : pending.includes(step)
          ? 'available'
          : 'locked',
      progress: { done: committed.includes(step) ? 1 : 0, total: 1 },
    }));
  }
  if (id === OBJ.wash) {
    return cfg.wash.zones.map((z) => {
      const clean = zoneClean(s, cfg, z);
      const cov = washCoverage(s, cfg, z);
      return {
        id: z,
        titleKey: `wash.zones.${z}`,
        status: clean
          ? 'done'
          : !isUnlocked(s, cfg, id)
            ? 'locked'
            : cov > 0
              ? 'active'
              : 'available',
        progress: { done: clean ? 1 : 0, total: 1 },
      } satisfies ChecklistRow;
    });
  }
  if (id === OBJ.pack) {
    const unlocked = isUnlocked(s, cfg, id);
    const rows: ChecklistRow[] = essentialItems(cfg).map((it) => {
      const placed =
        it.allowedZoneType === 'worn'
          ? s.worn.includes(it.id)
          : hasOwn(s.packed, it.id);
      return {
        id: it.id,
        titleKey: `items.${it.id}`,
        status: placed ? 'done' : unlocked ? 'available' : 'locked',
        progress: { done: placed ? 1 : 0, total: 1 },
      } satisfies ChecklistRow;
    });
    rows.push({
      id: 'rack_secured',
      titleKey: 'pack.rack_secured',
      status: s.rackSecured
        ? 'done'
        : unlocked && rackLoaded(cfg, s.packed)
          ? 'available'
          : 'locked',
      progress: { done: s.rackSecured ? 1 : 0, total: 1 },
    });
    return rows;
  }
  return undefined;
}

/** Rows for the notebook, one per objective in config order. */
export function checklist(s: RunState, cfg: GameConfig): ChecklistRow[] {
  return cfg.objectives.map((o) => {
    const row: ChecklistRow = {
      id: o.id,
      titleKey: `objectives.${o.id}.title`,
      status: objectiveStatus(s, cfg, o.id),
      progress: progressOf(s, cfg, o.id),
    };
    const kids = childrenOf(s, cfg, o.id);
    if (kids) row.children = kids;
    return row;
  });
}

/** Pack objective helper for the UI: every essential placed or worn (rack strap not counted). */
export function essentialsReady(s: RunState, cfg: GameConfig): boolean {
  return essentialsPlaced(cfg, s.packed, s.worn);
}
