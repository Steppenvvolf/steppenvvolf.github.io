// Pure game-state types for the garage game. No DOM, no three.js.

export type Phase =
  | 'entry'
  | 'service'
  | 'wash'
  | 'dry'
  | 'equip'
  | 'pack'
  | 'preflight'
  | 'depart'
  | 'complete';

export type Status = 'locked' | 'available' | 'active' | 'done';

export type ObjectiveId = string;
export type TaskId = string;
export type StepId = string;
export type ZoneId = string;
export type ItemId = string;
export type RouteId = 'open-road' | 'mountains' | 'forest';
export type ZoneType = 'bag' | 'rack' | 'worn';

export interface ObjectiveDef {
  id: ObjectiveId;
  requires: readonly ObjectiveId[];
  phase: Phase;
  required: boolean;
}

export interface ItemDef {
  id: ItemId;
  width: number;
  height: number;
  allowedZoneType: ZoneType;
  required: boolean;
  rotatable: boolean;
}

export interface InventoryZoneDef {
  width: number;
  height: number;
}

export interface InventoryZoneInfo {
  /** 'bag' or 'rack'. Items whose allowedZoneType matches may be placed here. */
  type: 'bag' | 'rack';
  /** Objective id (an installed part) that must be installed before this zone is usable. */
  requires: ObjectiveId;
}

export interface GameConfig {
  schemaVersion: number;
  brandId: string;
  title: string;
  locale: string;
  phases: readonly Phase[];
  objectives: readonly ObjectiveDef[];
  /** Flat step list per task, in the order of game-design.json. */
  serviceSteps: Readonly<Record<TaskId, readonly StepId[]>>;
  /** Step groups per task: each group is sequential, groups are independent. */
  stepGroups: Readonly<Record<TaskId, readonly (readonly StepId[])[]>>;
  wash: {
    zones: readonly ZoneId[];
    threshold: number;
    gridResolution: number;
    sampleHz: number;
    protectedTags: readonly string[];
    clothAlternative: boolean;
  };
  dry: { activeSeconds: number; pauseWhenHidden: boolean };
  inventory: {
    zones: Readonly<Record<string, InventoryZoneDef>>;
    zoneInfo: Readonly<Record<string, InventoryZoneInfo>>;
    items: readonly ItemDef[];
    rackSecureRequired: boolean;
  };
  /** Story objects that can be inspected. Never gate anything. */
  discoveryIds: readonly string[];
  routeOptions: readonly RouteId[];
  defaultRoute: RouteId;
  hintSeconds: readonly number[];
  controls: Readonly<Record<string, string | readonly string[]>>;
  movement: { speedMps: number; cameraHeightM: number; reachM: number };
  qualityTargets: Readonly<Record<string, number>>;
  music: { provider: string; spotifyInGame: boolean };
  ending: string;
}

export interface Placement {
  zone: string;
  x: number;
  y: number;
  rotation: 0 | 90;
}

export interface RunState {
  schemaVersion: 1;
  runId: string;
  /** Derived from the other fields after every transition, stored for convenience. */
  phase: Phase;
  entered: boolean;
  completed: ObjectiveId[];
  /** Committed step ids per task. */
  steps: Record<TaskId, StepId[]>;
  /** Per zone: base64 of a gridResolution x gridResolution bitset (1 = clean). */
  wash: Record<ZoneId, string>;
  dry: { activated: boolean; elapsed: number; complete: boolean };
  installed: ObjectiveId[];
  packed: Record<ItemId, Placement>;
  worn: ItemId[];
  rackSecured: boolean;
  route: RouteId;
  discoveries: string[];
  hintLevel: Record<string, number>;
  finaleCommitted: boolean;
}

export type GameEvent =
  | { type: 'ENTER' }
  | { type: 'INSPECT'; target: string }
  | { type: 'DISCOVER'; id: string }
  | { type: 'COMMIT_STEP'; task: TaskId; step: StepId }
  | { type: 'WASH_SAMPLE'; zone: ZoneId; bits: string }
  | { type: 'CLEAN_ZONE'; zone: ZoneId }
  | { type: 'ACTIVATE_DRY' }
  | { type: 'TICK_ACTIVE'; dt: number }
  | { type: 'FINISH_DRY' }
  | { type: 'INSTALL'; part: ObjectiveId }
  | {
      type: 'PACK';
      item: ItemId;
      zone: string;
      x: number;
      y: number;
      rotation: 0 | 90;
    }
  | { type: 'UNPACK'; item: ItemId }
  | { type: 'WEAR'; item: ItemId }
  | { type: 'UNWEAR'; item: ItemId }
  | { type: 'SECURE_RACK' }
  | { type: 'AUTO_PACK' }
  | { type: 'CHOOSE_ROUTE'; route: RouteId }
  | { type: 'HINT_SHOWN'; objective: ObjectiveId; level: number }
  /** `runId` is filled in by the store (injectable id function). The pure reducer derives one if missing. */
  | { type: 'RESET'; runId?: string }
  | { type: 'PREFLIGHT_CONFIRM' }
  | { type: 'DEPART_CONFIRM' };

export type RejectionCode =
  | 'unknown_id'
  | 'locked'
  | 'wrong_order'
  | 'duplicate'
  | 'invalid_payload'
  | 'finale_committed';

export interface Rejection {
  code: RejectionCode;
  /** Dotted path into strings.en (content/garage.ts). */
  messageKey: string;
  /** What would have been accepted instead (for example the next step id). */
  expected?: string;
}

export type DispatchResult =
  | {
      ok: true;
      state: RunState;
      /** AUTO_PACK only: optional items that were returned to the shelf. */
      returned?: string[];
    }
  | { ok: false; reason: Rejection };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type LoadNotice = null | 'corrupt' | 'version' | 'blocked';
export type StorageMode = 'local' | 'memory';

export interface Store {
  getState(): RunState;
  dispatch(e: GameEvent): DispatchResult;
  subscribe(fn: (s: RunState, e: GameEvent) => void): () => void;
  flush(): void;
  storageMode(): StorageMode;
  loadNotice(): LoadNotice;
  hasSavedRun(): boolean;
  newRun(): void;
}

export interface StoreOptions {
  brandId?: string;
  now?: () => number;
  debounceMs?: number;
  /** Id source for runId. Defaults to crypto.randomUUID when available. */
  newId?: () => string;
  /**
   * Called after every save attempt. `written` is true only when a snapshot
   * reached storage; a failed write also flips storageMode() to 'memory'.
   */
  onSave?: (written: boolean) => void;
}

export interface ChecklistRow {
  id: string;
  titleKey: string;
  status: Status;
  progress: { done: number; total: number };
  children?: ChecklistRow[];
}

export type ReducedMotion = 'system' | 'on' | 'off';
export type QualitySetting = 'auto' | 'low' | 'high';

export interface Settings {
  muted: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  lookSensitivity: number;
  /** Look sensitivity of finger drags (touch), separate from the mouse. */
  touchLookSensitivity: number;
  invertY: boolean;
  pointerLock: boolean;
  textScale: 1 | 1.15 | 1.3;
  reducedMotion: ReducedMotion;
  /** Horizontal field of view in degrees, measured at 16:9. */
  fov: number;
  /** Camera shake in the ride-out. Separate from reduced motion. */
  cameraShake: boolean;
  quality: QualitySetting;
  hints: boolean;
  assisted: boolean;
  /** Short vibrations on touch devices (presses, ticks, a part seated). Ignored without a touch screen. */
  haptics: boolean;
}
