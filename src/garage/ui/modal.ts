/*
 * Modal stack. An open modal makes everything else inside the game root
 * inert, traps Tab, handles Escape and gives focus back to whatever had it.
 */
import { focusables } from './dom.ts';

export interface ModalHandle {
  el: HTMLElement;
  close(): void;
  isOpen(): boolean;
}

export interface ModalOptions {
  /** Called once, whatever closed the modal. */
  onClose?(): void;
  /** Escape closes the modal. Default true. */
  dismissable?: boolean;
  /** Escape pressed on a non dismissable modal. */
  onEscape?(): void;
  initialFocus?: HTMLElement | null;
}

export interface ModalStack {
  open(el: HTMLElement, opts?: ModalOptions): ModalHandle;
  isOpen(): boolean;
  closeAll(): void;
}

export function createModalStack(
  root: HTMLElement,
  layer: HTMLElement,
  signal: AbortSignal,
): ModalStack {
  const stack: {
    el: HTMLElement;
    opts: ModalOptions;
    restore: HTMLElement | null;
    open: boolean;
  }[] = [];

  const syncInert = () => {
    const top = stack[stack.length - 1]?.el ?? null;
    for (const child of Array.from(root.children) as HTMLElement[]) {
      if (child === layer) continue;
      child.toggleAttribute('inert', top !== null);
    }
    for (const child of Array.from(layer.children) as HTMLElement[]) {
      child.toggleAttribute('inert', top !== null && child !== top);
    }
  };

  const close = (entry: (typeof stack)[number]) => {
    if (!entry.open) return;
    entry.open = false;
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    entry.el.remove();
    syncInert();
    const target = entry.restore;
    if (target && target.isConnected && !target.closest('[inert]'))
      target.focus({ preventScroll: true });
    entry.opts.onClose?.();
  };

  layer.addEventListener(
    'keydown',
    (e) => {
      const top = stack[stack.length - 1];
      if (!top) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        // Holding Escape must not walk back through every open layer.
        if (e.repeat) return;
        if (top.opts.dismissable === false) top.opts.onEscape?.();
        else close(top);
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables(top.el);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const activeEl = document.activeElement;
      // The dialog container itself (tabindex -1, focused by a click on its text) is outside the ring.
      const outside = activeEl === top.el || !top.el.contains(activeEl);
      if (e.shiftKey && (activeEl === first || outside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (activeEl === last || outside)) {
        e.preventDefault();
        first.focus();
      }
    },
    { signal },
  );

  return {
    open(el, opts = {}) {
      const active = document.activeElement;
      const entry = {
        el,
        opts,
        restore:
          active instanceof HTMLElement && root.contains(active)
            ? active
            : null,
        open: true,
      };
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
      stack.push(entry);
      layer.appendChild(el);
      syncInert();
      const target = opts.initialFocus ?? focusables(el)[0] ?? el;
      target.focus({ preventScroll: true });
      return { el, close: () => close(entry), isOpen: () => entry.open };
    },
    isOpen: () => stack.length > 0,
    closeAll() {
      for (const entry of [...stack].reverse()) close(entry);
    },
  };
}
