/* Styles of the walk-around card and the departure: chip, notebook page, comic pops, speed lines, flare, ink wipe, skip. Scoped under .cth. */
export const DP_CSS = /* css */ `
.dp-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.dp-layer > * { pointer-events: none; }

/* ---------- walk-around chip (explore mode): a sticker ---------- */
.dp-chip {
  position: absolute; right: calc(var(--sp-3) + var(--safe-r)); top: calc(64px + var(--safe-t));
  pointer-events: auto;
  display: flex; align-items: center; gap: var(--sp-2);
  font: 700 var(--t-body) / 1.2 var(--f-body); color: var(--c-ink-2); cursor: pointer;
  background: var(--c-gold); border: 3px solid var(--c-ink); border-radius: var(--r-ctl);
  padding: var(--sp-2) var(--sp-3); min-height: 44px;
  box-shadow: 4px 4px 0 var(--c-ink);
  transform: rotate(-1.5deg);
  transition: transform var(--m-fast) var(--ease-out), box-shadow var(--m-fast) var(--ease-out);
}
@media (hover: hover) {
  .dp-chip:hover { transform: rotate(-1.5deg) translate(-1px, -1px); box-shadow: 5px 5px 0 var(--c-ink); }
}
.dp-chip:active { transform: rotate(-1.5deg) translate(3px, 3px); box-shadow: 0 0 0 var(--c-ink); transition-duration: 60ms; }
.dp-chip:focus-visible { outline: 3px solid var(--c-cream); outline-offset: 3px; }
.dp-chip small { font-weight: 600; font-size: var(--t-label); }
.dp-chip[hidden] { display: none; }
.cth[data-mode='focus'] .dp-chip, .cth[data-mode='menu'] .dp-chip { display: none; }

/* ---------- walk-around card: a page of the notebook ---------- */
/* One line pitch for the ruled paper and the rows, so the text sits on the lines. */
.dp-card {
  --dp-fs: var(--t-body);
  --dp-pitch: calc(var(--dp-fs) * 2);
  position: absolute; right: calc(var(--sp-4) + var(--safe-r)); top: calc(60px + var(--safe-t));
  width: min(24em, calc(100% - 32px));
  /* The focus panel reports its live height (--cth-focus-h): the page stops above it, and scrolls when it must. */
  max-height: calc(100% - 60px - var(--safe-t) - var(--cth-focus-h, 190px) - var(--sp-3));
  overflow: auto; pointer-events: auto;
  font-size: var(--dp-fs);
  color: var(--c-paper-ink); background: var(--c-paper);
  background-image:
    linear-gradient(90deg, transparent 2.05em, rgb(184 53 37 / 0.55) 2.05em, rgb(184 53 37 / 0.55) 2.17em, transparent 2.17em),
    repeating-linear-gradient(180deg, transparent 0, transparent calc(var(--dp-pitch) - 2px), rgb(60 90 130 / 0.2) calc(var(--dp-pitch) - 2px), rgb(60 90 130 / 0.2) var(--dp-pitch));
  background-position: 0 0, 0 var(--sp-3);
  border: 3px solid var(--c-ink); border-radius: var(--r-paper);
  box-shadow: 6px 7px 0 rgb(11 10 9 / 0.75);
  padding: var(--sp-3) var(--sp-4) var(--sp-3) 2.7em;
  transform: rotate(0.6deg); transform-origin: 100% 0;
  user-select: text; -webkit-user-select: text;
}
.dp-card h3 {
  font-family: var(--f-display); font-weight: 400; font-size: var(--t-h3); line-height: var(--dp-pitch);
  letter-spacing: 0.03em; text-transform: uppercase; color: var(--c-ink); margin: 0;
}
.dp-card-intro { line-height: var(--dp-pitch); font-size: var(--t-small); color: var(--c-paper-soft); margin: 0; }
.dp-card-intro[data-state='missing'] { color: var(--c-paper-red); font-weight: 700; }
.dp-rows { display: grid; }
.dp-row { display: grid; grid-template-columns: 1.5em 1fr auto; align-items: start; column-gap: var(--sp-2); min-height: var(--dp-pitch); line-height: var(--dp-pitch); }
.dp-mark { font-weight: 700; font-size: var(--t-body); text-align: center; display: inline-block; }
.dp-row[data-ok='true'] .dp-mark { color: var(--c-ok-paper); }
.dp-row[data-ok='false'] .dp-mark { color: var(--c-paper-red); }
.dp-row-name { font-weight: 600; }
.dp-row[data-ok='true'] .dp-row-name { color: var(--c-paper-soft); }
.dp-row-count { font-size: var(--t-label); color: var(--c-paper-soft); padding-right: var(--sp-1); }
.dp-row-missing { grid-column: 2 / -1; font-size: var(--t-small); line-height: var(--dp-pitch); color: var(--c-paper-red); font-weight: 600; }
/* The Go button is a .cth-btn--paper button: two whole lines tall, so the next row stays on its ruled line. */
.dp-go {
  grid-column: 2 / -1; justify-self: start;
  margin: calc((var(--dp-pitch) * 2 - 44px) / 2) 0;
  font-size: var(--t-small);
}
.dp-stamp {
  position: absolute; right: 0.6em; bottom: 0.7em;
  font-family: var(--f-display); font-size: var(--t-h2); letter-spacing: 0.08em; line-height: 1;
  color: var(--c-ok-paper); border: 4px solid var(--c-ok-paper); border-radius: var(--r-panel); padding: 0.08em 0.3em 0.02em;
  transform: rotate(-11deg); opacity: 0.88; mix-blend-mode: multiply; pointer-events: none;
}
.dp-stamp[hidden] { display: none; }

/* ---------- comic pops ---------- */
.dp-pop {
  position: absolute; left: 50%; top: 34%;
  font-family: var(--f-display); font-size: clamp(2.4rem, 9vw, 6.5rem); line-height: 1; letter-spacing: 0.02em;
  color: var(--c-gold); white-space: nowrap;
  -webkit-text-stroke: 3px var(--c-ink); paint-order: stroke fill;
  text-shadow: 5px 6px 0 var(--c-ink), 9px 11px 0 var(--c-red);
  will-change: transform, opacity;
}
.dp-pop--small { font-size: clamp(1.5rem, 4.5vw, 3rem); -webkit-text-stroke-width: 2px; text-shadow: 3px 4px 0 var(--c-ink); }

/* ---------- the ride ---------- */
.dp-lines {
  position: absolute; left: 50%; top: 50%; width: 220vmax; height: 220vmax; margin: -110vmax 0 0 -110vmax;
  background: repeating-conic-gradient(from 0deg, rgb(255 244 214 / 0.9) 0deg 0.5deg, transparent 0.5deg 4.1deg, rgb(19 18 17 / 0.5) 4.1deg 4.4deg, transparent 4.4deg 9deg);
  -webkit-mask-image: radial-gradient(circle, transparent 0, transparent 13%, #000 31%);
  mask-image: radial-gradient(circle, transparent 0, transparent 13%, #000 31%);
  opacity: 0; will-change: transform, opacity;
}
.dp-flare {
  position: absolute; left: 0; top: 0; width: 100vmax; height: 100vmax; margin: -50vmax 0 0 -50vmax;
  background:
    radial-gradient(circle, rgb(255 252 240 / 1) 0, rgb(255 236 180 / 0.95) 7%, rgb(255 190 96 / 0.55) 22%, rgb(255 150 60 / 0.16) 44%, transparent 68%);
  mix-blend-mode: screen; opacity: 0; will-change: transform, opacity;
}
.dp-white { position: absolute; inset: 0; background: #fff3d6; opacity: 0; }
.dp-ink {
  position: absolute; inset: -2%; background: #0b0a09; opacity: 0;
  -webkit-clip-path: polygon(0 0, 0 0, 0 100%, 0 100%); clip-path: polygon(0 0, 0 0, 0 100%, 0 100%);
}
.dp-skip {
  position: absolute; right: calc(14px + var(--safe-r)); bottom: calc(14px + var(--safe-b));
  pointer-events: auto; z-index: 3;
}
.dp-skip[hidden] { display: none; }
.dp-vignette {
  position: absolute; inset: 0; opacity: 0;
  background: radial-gradient(ellipse at 50% 55%, transparent 46%, rgb(11 10 9 / 0.7) 100%);
}

/* While the cinematic plays the HUD steps aside: only the picture and Skip. */
.cth[data-depart='ride'] .cth-focus,
.cth[data-depart='ride'] .cth-top,
.cth[data-depart='ride'] .cth-toasts,
.cth[data-depart='ride'] .cth-caption { visibility: hidden; }

/* Seated: the panel shrinks to a strip so the bars and the door stay in view. */
.cth[data-depart='seat'] .cth-focus { background: linear-gradient(180deg, transparent, rgb(11 10 9 / 0.82) 38%); border-top: 0; padding-top: 22px; }
.cth[data-depart='seat'] .cth-focus-title { text-shadow: 2px 2px 0 var(--c-ink); }
/* The finale action is the hero of the screen. */
.cth[data-depart='seat'] .cth-focus .cth-btn--primary { min-height: 64px; padding: var(--sp-2) var(--sp-5); font-size: var(--t-h3); }

/* The page inside the column (short landscape): the action stays in reach (the step row is pinned by the focus panel rules). */
.cth-focus .dp-card {
  --dp-fs: var(--t-small);
  position: relative; right: auto; top: auto; width: auto; max-height: none; overflow: visible;
  padding: var(--sp-2) var(--sp-3) var(--sp-2) 2.5em; box-shadow: 3px 4px 0 rgb(11 10 9 / 0.75);
}
.cth-focus .dp-stamp { font-size: var(--t-h3); }
/* The page names the task: the panel title would only repeat it. */
.cth[data-depart='walk'] .cth-focus-title { display: none; }
@media (max-height: 450px) and (orientation: landscape) {
  .dp-chip { top: calc(62px + var(--safe-t)); padding: var(--sp-1) var(--sp-3); }
  /* In the saddle the column would hide the right hand and half the door: back to a strip along the bottom. */
  .cth[data-depart='seat'] .cth-focus {
    left: 0; right: 0; top: auto; bottom: 0; width: auto; border-left: 0; overflow: visible;
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1) var(--sp-3);
    padding: 20px calc(var(--sp-3) + var(--safe-r)) calc(var(--sp-2) + var(--safe-b)) calc(var(--sp-3) + var(--safe-l));
  }
  .cth[data-depart='seat'] .cth-focus-head { flex: 0 0 auto; }
  .cth[data-depart='seat'] .cth-focus-head [data-focus='help'] { display: none; }
  .cth[data-depart='seat'] .cth-focus-text { flex: 1 1 10em; text-shadow: 1px 1px 0 var(--c-ink); }
  .cth[data-depart='seat'] .cth-focus-steps { flex: 0 0 auto; position: static; padding: 0; border-top: 0; background: none; }
  .dp-pop { font-size: clamp(2rem, 11vh, 4rem); }
}
`;
