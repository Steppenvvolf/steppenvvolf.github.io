/*
 * The gloved ratchet hand shared by every task that turns a fastener (oil, tools,
 * air cleaner, plugs): one sprite, one size (handWidthPx, the same as the spray hand).
 * The socket sits exactly on the fastener and the sleeve keeps leaving the bottom-right of
 * the visible view (solveRatchet). The hand and cuff are drawn as is; the forearm gets longer by
 * repeating a plain slice of the sleeve (mirrored copies drawn from a small canvas, so no seam and
 * no stretched rivet or zipper), and the end of the sleeve is moved out along the arm. If even the
 * longest forearm cannot hide the cut, the sleeve end fades out. The arm pose is damped; the wrist
 * twist of a turning stroke is added around the socket. The hand sits in a layer clipped to the
 * visible view (the focus panel is only about 90 percent opaque, so nothing may show through it),
 * inside the task's fx layer, which is under the HUD.
 */
import {
  RATCHET_ASPECT,
  RATCHET_BAND,
  RATCHET_SOCKET,
  featherMask,
  handWidthPx,
  ratchetAxis,
  ratchetLength,
  solveRatchet,
  tileLayout,
} from './hand-math.ts';
import type { ViewRect } from './hand-math.ts';

export const RATCHET_SRC = '/garage/ui/hand-ratchet.webp';

/** Wrist twist per degree of stroke angle (a stroke is at most 46 degrees: about 16 degrees of twist). */
const TWIST_SCALE = 0.35;
/** Rate per second at which the arm turn and length follow the solution (like the wash HAND_DAMP). */
const ARM_DAMP = 20;
/** Rate per second of the sleeve end fading in and out. */
const FEATHER_RATE = 10;

export interface RatchetHand {
  el: HTMLElement;
  show(on: boolean): void;
  /** Put the socket on (x, y) in fx-local pixels; `deg` is the stroke angle of a turn. */
  move(x: number, y: number, deg: number): void;
  isOn(): boolean;
  destroy(): void;
}

export interface RatchetHandOptions {
  /** The task's overlay layer; the hand is appended to it. */
  fx: HTMLElement;
  /** CSS class of the element (carries opacity, shadow, origin). */
  className: string;
  attrs?: Record<string, string>;
}

export function createRatchetHand(o: RatchetHandOptions): RatchetHand {
  const { fx } = o;
  // A layer clipped to the visible view holds the hand: the cut sleeve and the long arm never
  // show through the semi-opaque focus panel.
  const clip = document.createElement('div');
  clip.style.cssText =
    'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
  const el = document.createElement('div');
  el.className = o.className;
  for (const [k, v] of Object.entries(o.attrs ?? {})) el.setAttribute(k, v);
  const img = document.createElement('img');
  img.src = RATCHET_SRC;
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.style.aspectRatio = `1000 / ${1000 * RATCHET_ASPECT}`;
  // Three layers of the same sprite: hand and cuff (up to the slice), the repeated slice, and the
  // end of the sleeve moved along the arm.
  const strip = document.createElement('div');
  strip.style.cssText =
    'position:absolute;left:0;top:0;transform-origin:0 0;background-repeat:repeat-x;pointer-events:none;';
  const tail = img.cloneNode() as HTMLImageElement;
  tail.style.cssText =
    'position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0;';
  el.append(img, strip, tail);
  clip.append(el);
  fx.append(clip);

  let width = handWidthPx(600, 800);
  let feather = 0;
  let sliceFor = 0;

  /** Draw the slice and its mirror image into one canvas: the pattern the strip repeats. */
  const buildSlice = () => {
    if (!img.complete || img.naturalWidth === 0) return;
    const len = ratchetLength(width);
    const band = (RATCHET_BAND.to - RATCHET_BAND.from) * len;
    const H = 0.62 * width;
    const ss = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const u = ratchetAxis(width);
    const h = width * RATCHET_ASPECT;
    const sx = RATCHET_SOCKET.x * width;
    const sy = RATCHET_SOCKET.y * h;
    const qx = sx + u.x * RATCHET_BAND.from * len;
    const qy = sy + u.y * RATCHET_BAND.from * len;
    const cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.round(2 * band * ss));
    cv.height = Math.max(2, Math.round(H * ss));
    const g = cv.getContext('2d');
    if (!g) return;
    const draw = (mirror: boolean) => {
      g.save();
      g.scale(ss, ss);
      if (mirror) {
        g.translate(2 * band, 0);
        g.scale(-1, 1);
      }
      g.beginPath();
      g.rect(0, 0, band, H);
      g.clip();
      // Sprite px -> slice frame (x along the arm from the slice start, y across the arm).
      g.transform(
        u.x,
        -u.y,
        u.y,
        u.x,
        -(u.x * qx + u.y * qy),
        u.y * qx - u.x * qy + H / 2,
      );
      g.drawImage(img, 0, 0, width, h);
      g.restore();
    };
    draw(false);
    draw(true);
    strip.style.backgroundImage = `url(${cv.toDataURL('image/png')})`;
    strip.style.backgroundSize = `${(2 * band).toFixed(2)}px ${H.toFixed(2)}px`;
    strip.style.height = `${H.toFixed(2)}px`;
    sliceFor = width;
  };
  if (!img.complete) img.addEventListener('load', buildSlice, { once: true });

  /** Polygon covering one side of a line across the arm, in sprite px (`side` 1 = beyond, -1 = before). */
  const half = (s0: number, side: number) => {
    const u = ratchetAxis(width);
    const sx = RATCHET_SOCKET.x * width;
    const sy = RATCHET_SOCKET.y * width * RATCHET_ASPECT;
    const ox = sx + u.x * s0;
    const oy = sy + u.y * s0;
    const M = 4000;
    const px = -u.y;
    const py = u.x;
    return `polygon(${[
      [ox + px * M, oy + py * M],
      [ox - px * M, oy - py * M],
      [ox - px * M + side * u.x * M, oy - py * M + side * u.y * M],
      [ox + px * M + side * u.x * M, oy + py * M + side * u.y * M],
    ]
      .map(([x, y]) => `${x!.toFixed(1)}px ${y!.toFixed(1)}px`)
      .join(', ')})`;
  };

  // Visible view in fx-local pixels: the fx box minus the focus panel (bottom bar or side column).
  const view: ViewRect = { left: 0, top: 0, right: 800, bottom: 600 };
  const measure = () => {
    const r = fx.getBoundingClientRect();
    let right = r.width;
    let bottom = r.height;
    const panel = fx.parentElement?.querySelector<HTMLElement>('.cth-focus');
    if (panel && !panel.hidden) {
      const p = panel.getBoundingClientRect();
      if (p.width > 0 && p.height > 0) {
        // A card that starts past 40 percent of the view is a side column; one at the left or the bottom edge is a bottom bar.
        if (p.left - r.left > r.width * 0.4) right = Math.min(right, p.left - r.left);
        else bottom = Math.min(bottom, p.top - r.top);
      }
    }
    view.right = right;
    view.bottom = bottom;
    clip.style.clipPath = `inset(0px ${Math.max(0, r.width - right).toFixed(1)}px ${Math.max(0, r.height - bottom).toFixed(1)}px 0px)`;
    width = handWidthPx(r.height, r.width);
    el.style.width = `${width.toFixed(1)}px`;
    if (width !== sliceFor) buildSlice();
  };
  measure();
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(measure);
    ro.observe(fx);
    const panel = fx.parentElement?.querySelector('.cth-focus');
    if (panel) ro.observe(panel);
  }
  window.addEventListener('resize', measure);

  const now = { rot: 0, extra: 0 };
  let init = false;
  let last = 0;

  return {
    el,
    show(on) {
      el.classList.toggle('is-on', on);
      // The next appearance snaps to its pose instead of easing in from the last one.
      if (!on) init = false;
    },
    move(x, y, deg) {
      const solved = solveRatchet({ x, y }, view, width);
      const t = performance.now();
      const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
      last = t;
      const rm = fx.closest('.cth')?.classList.contains('cth--rm') ?? false;
      const k = init && !rm ? 1 - Math.exp(-dt * ARM_DAMP) : 1;
      init = true;
      now.rot += (solved.rot - now.rot) * k;
      now.extra += ((solved.extra ?? 0) - now.extra) * k;
      // The sleeve end fades in and out over a few frames (at once under reduced motion).
      const want = solved.feather === true ? 1 : 0;
      const kf = rm ? 1 : 1 - Math.exp(-dt * FEATHER_RATE);
      const nf = feather + (want - feather) * kf;
      if (nf !== feather) {
        feather = nf < 0.01 && want === 0 ? 0 : nf;
        tail.style.maskImage = feather > 0 ? featherMask(width, feather) : '';
      }
      // Layers (all in sprite px): the hand ends 2 px past the slice start, the strip repeats the
      // slice from there, the sleeve end resumes from the phase where the strip stops.
      const len = ratchetLength(width);
      const u = ratchetAxis(width);
      const sx = RATCHET_SOCKET.x * width;
      const sy = RATCHET_SOCKET.y * width * RATCHET_ASPECT;
      const a0 = RATCHET_BAND.from * len;
      const lay = tileLayout(width, now.extra);
      const deg0 = (Math.atan2(u.y, u.x) * 180) / Math.PI;
      img.style.clipPath = half(a0 + 2, -1);
      strip.style.width = `${(lay.strip + 1).toFixed(2)}px`;
      strip.style.transform = `translate(${(sx + u.x * a0).toFixed(2)}px, ${(sy + u.y * a0).toFixed(2)}px) rotate(${deg0.toFixed(3)}deg) translate(0px, ${(-0.31 * width).toFixed(2)}px)`;
      tail.style.clipPath = half(a0 + lay.resume - 1, 1);
      tail.style.transform = `translate(${(u.x * now.extra).toFixed(2)}px, ${(u.y * now.extra).toFixed(2)}px)`;
      const px = RATCHET_SOCKET.x * width;
      const py = RATCHET_SOCKET.y * width * RATCHET_ASPECT;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(now.rot + deg * TWIST_SCALE).toFixed(2)}deg) translate(${(-px).toFixed(1)}px, ${(-py).toFixed(1)}px)`;
    },
    isOn: () => el.classList.contains('is-on'),
    destroy() {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      clip.remove();
    },
  };
}
