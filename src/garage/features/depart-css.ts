/* Styles of the walk-around card and the departure: chip, notebook page, comic pops, speed lines, flare, ink wipe, skip. Scoped under .cth. */
export const DP_CSS = /* css */ `
.dp-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.dp-layer > * { pointer-events: none; }

/* ---------- walk-around chip (explore mode) ---------- */
.dp-chip {
  position: absolute; right: calc(12px + var(--safe-r)); top: calc(64px + var(--safe-t));
  pointer-events: auto;
  display: flex; align-items: center; gap: 0.5em;
  font: inherit; font-weight: 700; color: #1d1b19; cursor: pointer;
  background: var(--c-gold); border: 3px solid #131211; border-radius: 3px;
  padding: 0.45em 0.8em; min-height: 44px;
  box-shadow: 4px 4px 0 #131211;
  transform: rotate(-1.5deg);
}
.dp-chip:hover { background: #ffd95e; }
.dp-chip:focus-visible { outline: 3px solid var(--c-cream); outline-offset: 3px; }
.dp-chip small { font-weight: 600; font-size: 0.8em; opacity: 0.8; }
.dp-chip[hidden] { display: none; }
.cth[data-mode='focus'] .dp-chip, .cth[data-mode='menu'] .dp-chip { display: none; }

/* ---------- walk-around card: a page of the notebook ---------- */
.dp-card {
  position: absolute; right: calc(16px + var(--safe-r)); top: calc(60px + var(--safe-t));
  width: min(24em, calc(100% - 32px)); max-height: calc(100% - 190px - var(--safe-t) - var(--safe-b));
  overflow: auto; pointer-events: auto;
  color: #23201c; background: #f0e7d5;
  background-image:
    linear-gradient(90deg, transparent 2.05em, rgb(184 53 37 / 0.55) 2.05em, rgb(184 53 37 / 0.55) 2.17em, transparent 2.17em),
    repeating-linear-gradient(180deg, transparent 0, transparent calc(2em - 2px), rgb(60 90 130 / 0.2) calc(2em - 2px), rgb(60 90 130 / 0.2) 2em);
  border: 3px solid #131211; border-radius: 2px;
  box-shadow: 6px 7px 0 rgb(11 10 9 / 0.75);
  padding: 0.7em 0.9em 0.8em 2.7em;
  transform: rotate(0.6deg); transform-origin: 100% 0;
  user-select: text; -webkit-user-select: text;
}
.dp-card h3 {
  font-family: var(--f-display); font-weight: 400; font-size: 1.55em; line-height: 1.26;
  letter-spacing: 0.03em; text-transform: uppercase; color: #131211; margin: 0;
}
.dp-card-intro { line-height: 2em; font-size: 0.95em; color: #3a352e; margin: 0; }
.dp-card-intro[data-state='missing'] { color: #8f2619; font-weight: 700; }
.dp-rows { display: grid; }
.dp-row { display: grid; grid-template-columns: 1.5em 1fr auto; align-items: start; column-gap: 0.35em; min-height: 2em; line-height: 2em; }
.dp-mark { font-weight: 900; font-size: 1.1em; text-align: center; display: inline-block; }
.dp-row[data-ok='true'] .dp-mark { color: #2f6b34; }
.dp-row[data-ok='false'] .dp-mark { color: #b83525; }
.dp-row-name { font-weight: 600; }
.dp-row[data-ok='true'] .dp-row-name { color: #3a352e; }
.dp-row-count { font-size: 0.85em; color: #5b5448; padding-right: 0.2em; }
.dp-row-missing { grid-column: 2 / -1; font-size: 0.9em; line-height: 2.22em; color: #8f2619; font-weight: 600; }
.dp-go {
  grid-column: 2 / -1; justify-self: start;
  font: inherit; font-size: 0.9em; font-weight: 700; line-height: 1.2; cursor: pointer;
  min-height: 36px; padding: 0.3em 0.7em; margin: 0.15em 0 0.45em;
  color: #f0e7d5; background: #131211; border: 2px solid #131211; border-radius: 3px;
}
.dp-go:hover { background: #b83525; border-color: #b83525; }
.dp-go:focus-visible { outline: 3px solid #b83525; outline-offset: 2px; }
.dp-stamp {
  position: absolute; right: 0.6em; bottom: 0.7em;
  font-family: var(--f-display); font-size: 2.1em; letter-spacing: 0.08em; line-height: 1;
  color: #2f6b34; border: 4px solid #2f6b34; border-radius: 6px; padding: 0.08em 0.3em 0.02em;
  transform: rotate(-11deg); opacity: 0.88; mix-blend-mode: multiply; pointer-events: none;
}
.dp-stamp[hidden] { display: none; }

/* ---------- comic pops ---------- */
.dp-pop {
  position: absolute; left: 50%; top: 34%;
  font-family: var(--f-display); font-size: clamp(2.4rem, 9vw, 6.5rem); line-height: 1; letter-spacing: 0.02em;
  color: var(--c-gold); white-space: nowrap;
  -webkit-text-stroke: 3px #131211; paint-order: stroke fill;
  text-shadow: 5px 6px 0 #131211, 9px 11px 0 var(--c-red);
  will-change: transform, opacity;
}
.dp-pop--small { font-size: clamp(1.5rem, 4.5vw, 3rem); -webkit-text-stroke-width: 2px; text-shadow: 3px 4px 0 #131211; }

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
.cth[data-depart='seat'] .cth-focus-title { text-shadow: 2px 2px 0 #131211; }

/* Short landscape: the focus panel is a column on the right. The page sits inside it, the action stays in reach. */
.cth-focus .dp-card {
  position: relative; right: auto; top: auto; width: auto; max-height: none; overflow: visible;
  font-size: 0.82em; padding: 0.4em 0.6em 0.5em 2.5em; box-shadow: 3px 4px 0 rgb(11 10 9 / 0.75);
}
.cth-focus .dp-stamp { font-size: 1.7em; }
.cth-focus:has(.dp-card) .cth-focus-steps { position: sticky; bottom: 0; z-index: 2; background: var(--c-panel); padding: 4px 0 8px; overflow: visible; min-height: 56px; }
.cth-focus:has(.dp-card) .cth-focus-steps:empty { display: none; }
.cth-focus:has(.dp-card) .cth-focus-text { font-size: 0.875em; line-height: 1.3; }
@media (max-height: 450px) and (orientation: landscape) {
  .dp-chip { top: calc(54px + var(--safe-t)); padding: 0.3em 0.7em; }
  /* In the saddle the column would hide the right hand and half the door: back to a strip along the bottom. */
  .cth[data-depart='seat'] .cth-focus {
    left: 0; right: 0; top: auto; bottom: 0; width: auto; border-left: 0; overflow: visible;
    display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px;
    padding: 20px calc(12px + var(--safe-r)) calc(8px + var(--safe-b)) calc(12px + var(--safe-l));
  }
  .cth[data-depart='seat'] .cth-focus-head { flex: 0 0 auto; }
  .cth[data-depart='seat'] .cth-focus-head [data-focus='help'] { display: none; }
  .cth[data-depart='seat'] .cth-focus-text { flex: 1 1 10em; font-size: 0.9em; text-shadow: 1px 1px 0 #131211; }
  .cth[data-depart='seat'] .cth-focus-steps { flex: 0 0 auto; padding-bottom: 0; }
  .dp-pop { font-size: clamp(2rem, 11vh, 4rem); }
}
`;
