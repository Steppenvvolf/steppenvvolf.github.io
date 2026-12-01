import type {
  GameConfig,
  ObjectiveDef,
  ObjectiveId,
  StepId,
  TaskId,
} from './types.ts';

/** Structural ids the reducer needs to know about. Everything else comes from config. */
export const OBJ = {
  inspect: 'inspect',
  wash: 'wash',
  dry: 'dry',
  pack: 'pack',
  preflight: 'preflight',
  depart: 'depart',
} as const;

export const SERVICE_LOG_TARGET = 'service_log';

export function hasOwn(o: object, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function objectiveById(
  cfg: GameConfig,
  id: string,
): ObjectiveDef | undefined {
  for (const o of cfg.objectives) if (o.id === id) return o;
  return undefined;
}

export function isTask(cfg: GameConfig, id: string): boolean {
  return hasOwn(cfg.stepGroups, id);
}

export function groupsOf(
  cfg: GameConfig,
  task: TaskId,
): readonly (readonly StepId[])[] {
  return hasOwn(cfg.stepGroups, task)
    ? (cfg.stepGroups[task] as readonly (readonly StepId[])[])
    : [];
}

export function allStepsOf(cfg: GameConfig, task: TaskId): StepId[] {
  const out: StepId[] = [];
  for (const g of groupsOf(cfg, task)) out.push(...g);
  return out;
}

export function equipIds(cfg: GameConfig): ObjectiveId[] {
  return cfg.objectives.filter((o) => o.phase === 'equip').map((o) => o.id);
}

export function taskIds(cfg: GameConfig): TaskId[] {
  return Object.keys(cfg.stepGroups);
}
