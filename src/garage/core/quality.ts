/*
 * Quality tiers and the rolling frame time monitor. Pure: no three.js, no DOM.
 */

export type QualityTier = 'low' | 'high';
export type QualitySetting = 'auto' | QualityTier;

export interface TierSpec {
  maxDpr: number;
  shadows: boolean;
  outlines: boolean;
  antialias: boolean;
}

export const TIERS: Record<QualityTier, TierSpec> = {
  low: { maxDpr: 1, shadows: false, outlines: true, antialias: false },
  high: { maxDpr: 1.75, shadows: true, outlines: true, antialias: true },
};

export const MAX_DT = 0.05;

/** Clamp a raw frame delta (seconds) so a long stall cannot teleport anything. */
export function clampDt(dt: number, max = MAX_DT): number {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return Math.min(dt, max);
}

/**
 * Render scale on a software rasteriser (SwiftShader, llvmpipe) while the quality
 * setting is `auto`. Nobody plays on one by choice, and it is fill bound, so a
 * smaller backbuffer buys 2x frame rate. An explicit Low or High is never scaled.
 */
export const SOFTWARE_SCALE = 0.6;

export function effectiveDpr(
  deviceDpr: number,
  tier: QualityTier,
  software = false,
): number {
  const d = Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1;
  const dpr = Math.min(d, TIERS[tier].maxDpr);
  return software ? dpr * SOFTWARE_SCALE : dpr;
}

/** True for the renderer names of CPU rasterisers. */
export function isSoftwareRendererName(name: string): boolean {
  return /swiftshader|llvmpipe|software|softpipe/i.test(name);
}

export interface CapabilityHints {
  coarsePointer: boolean;
  cores?: number;
  memoryGb?: number;
  maxTextureSize?: number;
  /** A CPU rasteriser (SwiftShader, llvmpipe) was detected. */
  software?: boolean;
}

/** First guess before any frame is measured. Never the user agent string. */
export function initialTier(
  setting: QualitySetting,
  hints: CapabilityHints,
): QualityTier {
  if (setting !== 'auto') return setting;
  if (hints.software) return 'low';
  if (hints.maxTextureSize !== undefined && hints.maxTextureSize < 4096)
    return 'low';
  if (hints.memoryGb !== undefined && hints.memoryGb <= 2) return 'low';
  if (hints.cores !== undefined && hints.cores <= 2) return 'low';
  if (hints.coarsePointer && (hints.cores ?? 8) <= 4) return 'low';
  return 'high';
}

/**
 * Rolling frame time monitor. Feed it raw frame deltas in milliseconds. It
 * answers "lower" once the average over a full window stays above the budget.
 * It only ever lowers: a tier never bounces back up during a session.
 */
export class FrameMonitor {
  private samples: number[] = [];
  private index = 0;
  private filled = false;
  private readonly size: number;
  private readonly budgetMs: number;

  constructor(size = 90, budgetMs = 26) {
    this.size = size;
    this.budgetMs = budgetMs;
  }

  push(ms: number): 'ok' | 'lower' {
    // A stall this long is a tab switch or a breakpoint, not a slow GPU.
    if (!Number.isFinite(ms) || ms <= 0 || ms > 500) return 'ok';
    this.samples[this.index] = ms;
    this.index = (this.index + 1) % this.size;
    if (this.index === 0) this.filled = true;
    if (!this.filled) return 'ok';
    if (this.average() > this.budgetMs) {
      this.reset();
      return 'lower';
    }
    return 'ok';
  }

  average(): number {
    const n = this.filled ? this.size : this.index;
    if (n === 0) return 0;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += this.samples[i];
    return sum / n;
  }

  reset(): void {
    this.samples = [];
    this.index = 0;
    this.filled = false;
  }
}

/**
 * Counts consecutive failing frames. A single bad frame is skipped and the
 * loop carries on; a run of them means a repeating exception, and the loop
 * must stop and tell the player instead of spinning.
 */
export class FaultGuard {
  private streak = 0;
  private readonly limit: number;
  constructor(limit = 3) {
    this.limit = limit;
  }
  /** A frame ran cleanly. */
  ok(): void {
    this.streak = 0;
  }
  /** A frame threw. Returns true when the loop should stop. */
  fail(): boolean {
    this.streak += 1;
    return this.streak >= this.limit;
  }
  reset(): void {
    this.streak = 0;
  }
}
