/*
 * The render runtime: one renderer, one requestAnimationFrame loop, one clock.
 * The loop only runs while the game is started, visible, not paused and the
 * WebGL context is alive. Everything it registers goes through the shared
 * AbortSignal or the disposal registry.
 */
import * as THREE from 'three';
import type { Disposer } from './disposal.ts';
import { RendererUnavailableError } from './errors.ts';
import {
  FaultGuard,
  FrameMonitor,
  TIERS,
  clampDt,
  effectiveDpr,
  initialTier,
  isSoftwareRendererName,
} from './quality.ts';
import type { QualitySetting, QualityTier } from './quality.ts';

export interface RuntimeOptions {
  container: HTMLElement;
  signal: AbortSignal;
  disposer: Disposer;
  quality: QualitySetting;
  /** Simulation step. dt is clamped, in seconds, and only advances while active. */
  onFrame(dt: number, activeTime: number): void;
  onResize?(width: number, height: number, pixelRatio: number): void;
  onTierChange?(tier: QualityTier, automatic: boolean): void;
  onHidden?(): void;
  onContextLost?(): void;
  onContextRestored?(): void;
  /** The loop threw on several frames in a row and has stopped itself. setPaused(false) restarts it. */
  onFault?(err: unknown): void;
}

export interface Runtime {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  start(): void;
  setPaused(paused: boolean): void;
  isPaused(): boolean;
  /** Draw a single frame without advancing the clock (menus, resize while paused). */
  renderOnce(): void;
  setQuality(setting: QualitySetting): void;
  tier(): QualityTier;
  activeTime(): number;
  isContextLost(): boolean;
}

/** Cheap capability probe that needs no three.js. */
export function hasWebGL(): boolean {
  try {
    // three r187 needs WebGL 2 and throws on WebGL 1.
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Reads the unmasked renderer name from a throwaway context. Empty when unknown. */
function probeRendererName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return '';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return '';
  }
}

export function createRuntime(opts: RuntimeOptions): Runtime {
  const { container, signal, disposer } = opts;

  const canvas = document.createElement('canvas');
  canvas.className = 'cth-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  container.appendChild(canvas);

  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const nav = navigator as Navigator & { deviceMemory?: number };
  let setting: QualitySetting = opts.quality;
  // Known before the context exists, so the first context is already created without MSAA.
  const software =
    opts.quality === 'auto' && isSoftwareRendererName(probeRendererName());
  let tier: QualityTier = initialTier(setting, {
    coarsePointer: coarse,
    cores: navigator.hardwareConcurrency,
    memoryGb: nav.deviceMemory,
    software,
  });

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: TIERS[tier].antialias,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    canvas.remove();
    throw new RendererUnavailableError(
      err instanceof Error ? err.message : 'WebGL renderer unavailable',
    );
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x0b0a09, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  if (setting === 'auto' && renderer.capabilities.maxTextureSize < 4096)
    tier = 'low';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 40);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const monitor = new FrameMonitor();
  let raf = 0;
  let started = false;
  let paused = false;
  let lost = false;
  let disposed = false;
  let faulted = false;
  const guard = new FaultGuard(3);
  let last = 0;
  let active = 0;

  const visible = () => document.visibilityState !== 'hidden';
  const shouldRun = () =>
    started && !paused && !lost && !disposed && !faulted && visible();

  const applySize = () => {
    const w = Math.max(1, Math.floor(container.clientWidth));
    const h = Math.max(1, Math.floor(container.clientHeight));
    const dpr = effectiveDpr(
      window.devicePixelRatio,
      tier,
      software && setting === 'auto',
    );
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Keep the horizontal field of view usable on short landscape phones.
    camera.fov = w / h > 2 ? 60 : 68;
    camera.updateProjectionMatrix();
    opts.onResize?.(w, h, dpr);
  };

  const draw = () => {
    if (lost || disposed) return;
    renderer.render(scene, camera);
  };

  const frame = (now: number) => {
    raf = 0;
    if (!shouldRun()) return;
    const rawMs = last ? now - last : 16.7;
    last = now;
    try {
      const dt = clampDt(rawMs / 1000);
      active += dt;
      opts.onFrame(dt, active);
      draw();
      guard.ok();
      if (
        setting === 'auto' &&
        tier === 'high' &&
        monitor.push(rawMs) === 'lower'
      ) {
        setTier('low', true);
      }
    } catch (err) {
      console.error('[garage] frame failed', err);
      if (guard.fail()) {
        // A repeating exception: stop instead of spinning, and say so.
        faulted = true;
        guard.reset();
        try {
          opts.onFault?.(err);
        } catch (inner) {
          console.error('[garage] fault handler failed', inner);
        }
      }
    } finally {
      // One bad frame never kills the loop; only a streak does (faulted).
      if (!raf && shouldRun()) raf = requestAnimationFrame(frame);
    }
  };

  const sync = () => {
    if (shouldRun()) {
      if (!raf) {
        last = 0;
        monitor.reset();
        raf = requestAnimationFrame(frame);
      }
    } else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  function setTier(next: QualityTier, automatic: boolean) {
    if (next === tier) return;
    tier = next;
    applySize();
    opts.onTierChange?.(tier, automatic);
  }

  const ro = new ResizeObserver(() => {
    if (disposed) return;
    applySize();
    if (!shouldRun()) draw();
  });
  ro.observe(container);
  // A browser zoom or a move to another screen changes the device pixel ratio without a resize.
  window.addEventListener(
    'resize',
    () => {
      applySize();
      if (!shouldRun()) draw();
    },
    { signal },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!visible()) opts.onHidden?.();
      sync();
    },
    { signal },
  );
  canvas.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault();
      lost = true;
      sync();
      opts.onContextLost?.();
    },
    { signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      lost = false;
      applySize();
      opts.onContextRestored?.();
      draw();
      sync();
    },
    { signal },
  );

  disposer.add(() => {
    disposed = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    ro.disconnect();
    renderer.renderLists.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  });

  applySize();
  opts.onTierChange?.(tier, false);

  return {
    renderer,
    canvas,
    scene,
    camera,
    start() {
      started = true;
      sync();
    },
    setPaused(p) {
      paused = p;
      if (!p) {
        faulted = false;
        guard.reset();
      }
      sync();
      if (p) draw();
    },
    isPaused: () => paused,
    renderOnce: draw,
    setQuality(next) {
      setting = next;
      if (next !== 'auto') setTier(next, false);
    },
    tier: () => tier,
    activeTime: () => active,
    isContextLost: () => lost,
  };
}
