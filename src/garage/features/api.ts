/*
 * The contract features build on. A feature is a function that receives this
 * context, registers interactables and reacts to state. It never reaches into
 * the runtime, the renderer or the input router directly.
 */
import type * as THREE from 'three';
import type { Translate } from '../types.ts';
import type {
  DispatchResult,
  GameConfig,
  GameEvent,
  RunState,
  Settings,
  Store,
} from '../state/types.ts';
import type { RoomHandle } from '../world/room.ts';
import type { BikeHandle, BikeRegionId } from '../world/bike.ts';
import type { Picker } from '../interaction/registry.ts';
import type { FocusPanel, FocusPanelSpec } from '../ui/ui.ts';
import type { GestureSink } from '../input/router.ts';
import type { GarageAudio } from '../audio/audio.ts';
import type { MaterialKit } from '../world/materials.ts';
import type { Disposer } from '../core/disposal.ts';
import type { ModalHandle, ModalOptions } from '../ui/modal.ts';
import type { NamedAabb } from '../world/layout.ts';
import type { gsap as Gsap } from 'gsap';

export interface FocusSession {
  /** Unique id, usually the objective or object id. */
  id: string;
  /** Camera anchor (a cam_* node). */
  cam: THREE.Object3D;
  panel: FocusPanelSpec;
  /** Canvas drags go here while the session is open. Always pair with step buttons. */
  gestures?: GestureSink;
  /** R key or the rotate button. */
  onRotate?(): void;
  /** Runs when the session ends for any reason (Back, Escape, travel, restart, dispose). */
  onLeave?(): void;
}

/** Read only view of the walking player (a shared object, refreshed on every call). */
export interface PlayerView {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  eye: number;
  radius: number;
}

/** Hooks a feature can hang on the input, all returning an unsubscribe. */
export interface InputHooks {
  /** A click or tap on the canvas (not a drag). Return true when the feature used it; the normal pick is then skipped. */
  click(fn: (device: 'keyboard' | 'mouse' | 'touch') => boolean): () => void;
  /** The throw key. */
  throwKey(fn: () => void): () => void;
  /** E (or the Interact button) when nothing interactive is aimed at. Return true when used. */
  interactFallback(fn: () => boolean): () => void;
  /** A new run starts (scene reset). */
  reset(fn: () => void): () => void;
}

export interface FeatureContext {
  t: Translate;
  config: GameConfig;
  store: Store;
  /** Dispatch and show the rejection reason to the player when there is one. */
  dispatch(e: GameEvent): DispatchResult;
  settings(): Settings;
  reducedMotion(): boolean;
  /** Current render tier. Low tier drops particles and dynamic effects. */
  tier(): 'low' | 'high';
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  room: RoomHandle;
  bike: BikeHandle;
  /** Interactable registry and picker. */
  picker: Picker;
  focus: {
    begin(session: FocusSession): void;
    leave(): void;
    current(): string | null;
    /** Move to another anchor inside the same session. */
    moveCamera(anchor: THREE.Object3D): void;
    /** 0..1 of how far the view is into focus, on the move's own clock and easing (drives the task zoom). */
    blend(): number;
  };
  /**
   * FOV control for features that own the camera (the ride-out). `framing(1)` switches to the authored
   * framing FOV (independent of the player setting); `boost(deg)` adds degrees on top (speed kick).
   */
  fov: { framing(k: number): void; boost(deg: number): void };
  /** The DOM focus panel. `panel.custom` is free space for task specific controls. */
  panel: FocusPanel;
  ui: {
    toast(text: string): void;
    announce(text: string): void;
    /** Open a dialog on the modal stack: inert background, Tab trap, Escape closes, focus returns. */
    modal(el: HTMLElement, opts?: ModalOptions): ModalHandle;
    caption(text: string, ms?: number): void;
  };
  audio: GarageAudio;
  /** GSAP on the game clock: tweens freeze while paused. Killed on dispose. */
  gsap: typeof Gsap;
  /** Shared materials, ink outlines and focus highlights. Use it for feature props so they follow the art pass. */
  kit: MaterialKit;
  /** Disposal registry: register geometries/textures/materials a feature creates. */
  disposer: Disposer;
  /** Light up bike regions for a few seconds of active time. */
  flashRegions(ids: readonly BikeRegionId[], seconds: number): void;
  /** Per frame callback (clamped dt, active time). Returns an unsubscribe. */
  onFrame(fn: (dt: number, time: number) => void): () => void;
  /** State change callback, also called once right away and after a restart. */
  onState(fn: (state: RunState, event: GameEvent | null) => void): () => void;
  /** Base URL of the game assets, with a trailing slash. */
  assetBaseUrl: string;
  /** Walking player (position, yaw 0 = north, pitch up positive). */
  player(): PlayerView;
  /** True while walking is allowed: not paused, no menu, no focus task, not travelling. */
  canAct(): boolean;
  /** Furniture colliders (footprint plus height, bike box included at its layout size). */
  colliders: readonly NamedAabb[];
  /** World box of the loaded bike (visible meshes), measured at load. */
  bikeBox: THREE.Box3;
  /** The DOM layer of the HUD (buttons and hints go here). */
  hudRoot: HTMLElement;
  /** True when the touch controls are on. */
  isTouch(): boolean;
  hooks: InputHooks;
  /** The renderer, for look controls of the finale (exposure). Never resize or dispose it. */
  renderer: THREE.WebGLRenderer;
  /** Fade travel to a station of the station list (leaves focus first). False for an unknown id. */
  travel(station: string): boolean;
  /**
   * The end card waits while a hold is open (the departure cinematic).
   * release() shows it at once when the run is complete. Both are idempotent.
   */
  finale: { hold(): void; release(): void };
}

export type Feature = (ctx: FeatureContext) => void;
