/*
 * Disposal registry. Everything the runtime allocates on the GPU or registers
 * with the browser goes through here, so dispose() is one call and a second
 * call is harmless.
 */

export interface Disposable {
  dispose(): void;
}

export class Disposer {
  private items = new Set<Disposable>();
  private callbacks: (() => void)[] = [];
  private done = false;

  /** Track a geometry, material, texture or render target. Returns it. */
  track<T extends Disposable>(item: T): T {
    if (this.done) {
      item.dispose();
      return item;
    }
    this.items.add(item);
    return item;
  }

  /** Register an arbitrary cleanup step. Steps run in reverse order. */
  add(fn: () => void): void {
    if (this.done) {
      fn();
      return;
    }
    this.callbacks.push(fn);
  }

  get count(): number {
    return this.items.size;
  }

  get disposed(): boolean {
    return this.done;
  }

  disposeAll(): void {
    if (this.done) return;
    this.done = true;
    for (let i = this.callbacks.length - 1; i >= 0; i--) {
      try {
        this.callbacks[i]();
      } catch {
        /* one failing cleanup must not block the rest */
      }
    }
    this.callbacks = [];
    for (const item of this.items) {
      try {
        item.dispose();
      } catch {
        /* same rule */
      }
    }
    this.items.clear();
  }
}
