/*
 * Public types of the garage runtime. The runtime is brand neutral: the host
 * passes the brand (title, game config, copy) in, nothing here names a person.
 */
import type { GameConfig, Phase } from './state/types.ts';

export interface BrandConfig {
  /** Storage namespace and reskin id, for example "acme-garage". */
  id: string;
  /** Game title shown in the HUD and the start screen. */
  title: string;
  /** Objective graph, steps, items and tuning. Plain data. */
  config: GameConfig;
  /**
   * Copy lookup by dotted key (for example "objectives.wash.title"). Must
   * return the key itself when it has no entry, the runtime then falls back
   * to its own generic wording.
   */
  text(key: string): string;
}

export type ExitReason = 'user' | 'complete' | 'error';

export interface RunSummary {
  runId: string;
  phase: Phase;
  completed: readonly string[];
  discoveries: readonly string[];
}

export interface GarageOptions {
  /** Element the game fills. The host decides its size and position. */
  mount: HTMLElement;
  /** Base URL for game assets, with a trailing slash. */
  assetBaseUrl: string;
  brand: BrandConfig;
  onExit: (reason: ExitReason) => void;
  onComplete?: (summary: RunSummary) => void;
}

export interface GarageHandle {
  pause(): void;
  resume(): void;
  dispose(): void;
}

export type Translate = (
  key: string,
  vars?: Record<string, string | number>,
) => string;
