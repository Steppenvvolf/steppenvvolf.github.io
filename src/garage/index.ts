/*
 * Public entry of the garage runtime.
 *
 *   const handle = await mountGarage({ mount, assetBaseUrl, brand, onExit });
 *   handle.pause(); handle.resume(); handle.dispose();
 *
 * This file is small on purpose and imports no 3D code. The engine and the
 * game arrive through a dynamic import after a WebGL check, so a host can
 * load this module cheaply and a device without WebGL never downloads the
 * engine at all.
 */
import { GARAGE_CSS } from './ui/styles.ts';
import { createTranslate } from './ui/strings.ts';
import { isRendererUnavailable } from './core/errors.ts';
import type { GarageHandle, GarageOptions } from './types.ts';

export type {
  BrandConfig,
  ExitReason,
  GarageHandle,
  GarageOptions,
  RunSummary,
} from './types.ts';

function webglAvailable(): boolean {
  try {
    // three r187 requires WebGL 2 and throws on WebGL 1, so probe only that.
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

const nextPaint = () =>
  new Promise<void>((resolve) => {
    // A timer, not requestAnimationFrame: a hidden tab would never resolve.
    setTimeout(resolve, 30);
  });

export async function mountGarage(opts: GarageOptions): Promise<GarageHandle> {
  const { mount, brand } = opts;
  const t = createTranslate(brand.text);
  const abort = new AbortController();
  const signal = abort.signal;

  const root = document.createElement('div');
  root.className = 'cth';
  root.dataset.state = 'loading';
  const style = document.createElement('style');
  style.textContent = GARAGE_CSS;
  const status = document.createElement('div');
  status.className = 'cth-status';
  root.append(style, status);
  mount.appendChild(root);

  let inner: GarageHandle | null = null;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abort.abort();
    inner?.dispose();
    inner = null;
    root.remove();
  };
  const exit = (reason: 'user' | 'error') => {
    dispose();
    opts.onExit(reason);
  };

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
    text?: string,
  ) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const btn = (label: string, fn: () => void, cls = '') => {
    const b = el('button', `cth-btn ${cls}`.trim(), label);
    b.type = 'button';
    b.addEventListener('click', fn, { signal });
    return b;
  };
  const card = (title: string, ...kids: HTMLElement[]) => {
    const c = el('div', 'cth-card');
    c.append(el('h2', '', title), ...kids);
    status.replaceChildren(c);
    return c;
  };
  const row = (...kids: HTMLElement[]) => {
    const r = el('div', 'cth-row');
    r.append(...kids);
    return r;
  };

  const showStatus = (key: string) => {
    const line = el('p', 'cth-strong', `${t(key)}...`);
    line.setAttribute('role', 'status');
    line.dataset.status = key;
    card(
      brand.title,
      line,
      row(btn(t('ui.exit'), () => exit('user'), 'cth-btn--quiet')),
    );
  };

  /** Loading card with a real progress bar (share of bytes received). */
  const showProgress = (key: string) => {
    const line = el('p', 'cth-strong', `${t(key)}...`);
    line.setAttribute('role', 'status');
    line.dataset.status = key;
    const bar = document.createElement('progress');
    bar.className = 'cth-progress';
    bar.max = 100;
    bar.value = 0;
    bar.setAttribute('aria-label', t(key));
    const pct = el('p', 'cth-muted', t('ui.loading.percent', { percent: 0 }));
    pct.setAttribute('aria-hidden', 'true');
    card(
      brand.title,
      line,
      bar,
      pct,
      row(btn(t('ui.exit'), () => exit('user'), 'cth-btn--quiet')),
    );
    return (fraction: number) => {
      const p = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
      bar.value = p;
      pct.textContent = t('ui.loading.percent', { percent: p });
      root.dataset.progress = String(p);
    };
  };

  const showUnsupported = () => {
    root.dataset.state = 'unsupported';
    const exitBtn = btn(t('ui.exit'), () => exit('user'), 'cth-btn--primary');
    const c = card(
      t('ui.nowebgl.title'),
      el('p', '', t('ui.nowebgl.body')),
      row(exitBtn),
    );
    c.setAttribute('role', 'alert');
    exitBtn.focus({ preventScroll: true });
  };

  const showFailure = () => {
    root.dataset.state = 'error';
    const retry = btn(t('ui.retry'), () => void load(), 'cth-btn--primary');
    const c = card(
      t('ui.loading.failed'),
      el('p', '', t('ui.loading.failedDetail')),
      row(
        retry,
        btn(t('ui.exit'), () => exit('error')),
      ),
    );
    c.setAttribute('role', 'alert');
    retry.focus({ preventScroll: true });
  };

  async function load(): Promise<void> {
    if (disposed) return;
    root.dataset.state = 'loading';
    showStatus('ui.loading.engine');
    try {
      const game = await import('./game.ts');
      if (disposed) return;
      const setProgress = showProgress('ui.loading.assets');
      const assets = await game.loadGameAssets(
        opts.assetBaseUrl,
        setProgress,
        signal,
        game.bikeTier(opts),
      );
      if (disposed) return;
      delete root.dataset.progress;
      showStatus('ui.loading.world');
      await nextPaint();
      if (disposed) return;
      status.hidden = true;
      inner = game.startGame(
        opts,
        {
          root,
          t,
          onDisposed: () => {
            inner = null;
            dispose();
          },
        },
        assets,
      );
      status.replaceChildren();
    } catch (err) {
      if (disposed) return;
      console.error('[garage] failed to start', err);
      inner?.dispose();
      inner = null;
      // A failed start may have left half a scene behind: keep only our own nodes.
      for (const child of Array.from(root.children)) {
        if (child !== style && child !== status) child.remove();
      }
      status.hidden = false;
      // A modal that was open when the start failed made everything else inert, this card included.
      status.removeAttribute('inert');
      // A renderer the browser refused is not a connection problem: Retry would not help.
      if (isRendererUnavailable(err)) showUnsupported();
      else showFailure();
    }
  }

  if (!webglAvailable()) showUnsupported();
  else await load();

  return {
    pause: () => inner?.pause(),
    resume: () => inner?.resume(),
    dispose,
  };
}
