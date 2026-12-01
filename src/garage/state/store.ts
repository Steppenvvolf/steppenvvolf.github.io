import type {
  DispatchResult,
  GameConfig,
  GameEvent,
  LoadNotice,
  RunState,
  StorageLike,
  Store,
  StoreOptions,
} from './types.ts';
import { initialState, reduce } from './reducer.ts';
import { createPersistence } from './save.ts';

function makeIdFn(now: () => number): () => string {
  let counter = 0;
  return () => {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    counter += 1;
    return `run-${Math.floor(now()).toString(36)}-${counter.toString(36)}`;
  };
}

export function createStore(
  config: GameConfig,
  storage: StorageLike | null = null,
  opts: StoreOptions = {},
): Store {
  const brandId = opts.brandId ?? config.brandId;
  const now = opts.now ?? (() => Date.now());
  const debounceMs = opts.debounceMs ?? 300;
  const maxWaitMs = Math.max(debounceMs * 6, 1500);
  const newId = opts.newId ?? makeIdFn(now);

  const persistence = createPersistence(storage, brandId, config);
  const loaded = persistence.load();
  const notice: LoadNotice = loaded.notice;
  let state: RunState = loaded.state ?? initialState(config, newId());

  const listeners = new Set<(s: RunState, e: GameEvent) => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let dirtySince = 0;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const writeNow = () => {
    clearTimer();
    if (!dirty) return;
    dirty = false;
    const written = persistence.write(state);
    opts.onSave?.(written);
  };

  const markDirty = () => {
    const t = now();
    if (!dirty) {
      dirty = true;
      dirtySince = t;
    }
    if (t - dirtySince >= maxWaitMs) {
      writeNow();
      return;
    }
    clearTimer();
    timer = setTimeout(writeNow, debounceMs);
  };

  const dispatch = (input: GameEvent): DispatchResult => {
    let e = input;
    if (e && typeof e === 'object' && e.type === 'RESET' && !e.runId)
      e = { type: 'RESET', runId: newId() };
    const result = reduce(state, e, config);
    if (!result.ok || result.state === state) return result;
    state = result.state;
    if (e.type === 'RESET') {
      clearTimer();
      dirty = false;
      const written = persistence.writeFresh(state);
      opts.onSave?.(written);
    } else {
      markDirty();
    }
    for (const fn of Array.from(listeners)) {
      try {
        fn(state, e);
      } catch (err) {
        // Never let a listener break the store, but do not hide the bug either.
        queueMicrotask(() => {
          throw err;
        });
      }
    }
    return result;
  };

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    flush: writeNow,
    storageMode: () => persistence.mode(),
    loadNotice: () => notice,
    hasSavedRun: () => state.entered,
    newRun() {
      dispatch({ type: 'RESET', runId: newId() });
    },
  };
}
