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
  };
  /** The DOM focus panel. `panel.custom` is free space for task specific controls. */
  panel: FocusPanel;
  ui: {
    toast(text: string): void;
    announce(text: string): void;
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
}

export type Feature = (ctx: FeatureContext) => void;
