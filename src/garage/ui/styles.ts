/*
 * All game CSS, scoped under the .cth root class and injected into the mount
 * (removed on dispose). Colours and fonts read the host tokens when they exist
 * and fall back to the same values, so the runtime also works standalone.
 */
import { OIL_CSS } from '../features/oil-css.ts';
import { BALLS_CSS } from '../features/balls-css.ts';
import { PACK_CSS } from '../features/pack-css.ts';
import { BOTTLES_CSS } from '../features/bottles-css.ts';
import { SVC_CSS } from '../features/svc-css.ts';
import { DE_CSS } from '../features/de-css.ts';
import { DP_CSS } from '../features/depart-css.ts';
import { S2_CSS } from '../features/s2-css.ts';
import { FB_CSS } from '../feedback/feedback-css.ts';

export const GARAGE_CSS = /* css */ `
.cth {
  /* ---- colour tokens (host tokens first, same values as fallback) ---- */
  --c-ink: var(--ink, #131211);
  --c-ink-2: var(--ink-2, #1d1b19);
  --c-ink-3: var(--ink-3, #0b0a09);
  --c-cream: var(--cream, #f0e7d5);
  --c-body: var(--body, #cfc5b4);
  --c-muted: var(--muted, #a39a8b);
  --c-red: var(--red, #b83525);
  --c-red-deep: var(--red-deep, #8f2619);
  --c-red-text: var(--red-text, #ee5a44);
  --c-gold: var(--gold, #f2ca46);
  --c-panel: rgb(19 18 17 / 0.9);
  --c-paper: var(--paper, #f0e7d5);
  --c-paper-2: var(--paper-2, #e6d9bf);
  --c-paper-ink: #23201c;
  --c-paper-soft: #4a433b;
  --c-paper-red: #8f2619;
  --c-ok-ink: #7fd470;
  --c-ok-paper: #2f6b34;
  --c-line: rgb(240 231 213 / 0.35);
  --c-line-strong: rgb(240 231 213 / 0.55);
  --c-gold-tint: rgb(242 202 70 / 0.16);
  --c-gold-glow: rgb(242 202 70 / 0.35);
  /* ---- type scale: one size per role. Host sizes times the Text size setting, so the setting still scales everything. ---- */
  --f-display: var(--font-display, 'Anton', Impact, 'Arial Narrow', sans-serif);
  --f-body: var(--font-body, 'Inter Variable', system-ui, sans-serif);
  --cth-scale: 1;
  --t-meta: calc(0.75rem * var(--cth-scale));
  --t-label: calc(var(--fs-13, 0.8125rem) * var(--cth-scale));
  --t-small: calc(var(--fs-15, 0.9375rem) * var(--cth-scale));
  --t-body: calc(var(--fs-17, 1.0625rem) * var(--cth-scale));
  --t-lead: calc(var(--fs-21, 1.3125rem) * var(--cth-scale));
  --t-h3: calc(var(--fs-28, 1.75rem) * var(--cth-scale));
  --t-h2: calc(var(--fs-40, 2.5rem) * var(--cth-scale));
  --t-display: calc(var(--fs-104, 6.5rem) * var(--cth-scale));
  /* ---- spacing: the host scale, 4 8 12 16 24 40 ---- */
  --sp-1: var(--s-1, 0.25rem);
  --sp-2: var(--s-2, 0.5rem);
  --sp-3: var(--s-3, 0.75rem);
  --sp-4: var(--s-4, 1rem);
  --sp-5: var(--s-5, 1.5rem);
  --sp-6: var(--s-6, 2.5rem);
  /* ---- radii, shadows, motion ---- */
  --r-paper: 2px;
  --r-ctl: 4px;
  --r-panel: 8px;
  --sh-ctl: 3px 3px 0 var(--c-ink-3);
  --sh-card: 6px 6px 0 var(--c-red);
  --m-fast: 120ms;
  --m-base: 200ms;
  --m-slow: 360ms;
  --ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);
  --ease-in: cubic-bezier(0.4, 0, 1, 1);
  --safe-t: env(safe-area-inset-top, 0px);
  --safe-r: env(safe-area-inset-right, 0px);
  --safe-b: env(safe-area-inset-bottom, 0px);
  --safe-l: env(safe-area-inset-left, 0px);
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--c-ink-3);
  color: var(--c-cream);
  font-family: var(--f-body);
  font-size: var(--t-body);
  line-height: 1.45;
  text-align: left;
  -webkit-text-size-adjust: 100%;
  user-select: none;
  -webkit-user-select: none;
  cursor: default;
}
.cth *, .cth *::before, .cth *::after { box-sizing: border-box; }
/* :where() keeps the reset at zero specificity, so a single class rule can set its own padding and margin. */
:where(.cth) :where(p, h2, h3, ul, ol, li) { margin: 0; padding: 0; }
.cth ul, .cth ol { list-style: none; }
.cth [hidden] { display: none !important; }

.cth-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  touch-action: none;
  outline: none;
  cursor: grab;
}
.cth-canvas.is-over { cursor: pointer; }
.cth-canvas:active, .cth-canvas.is-dragging { cursor: grabbing; }
/* The canvas ring is for keyboard users only: it shows after Tab (class set by the UI), never after a mouse click or a touch. */
.cth--kb .cth-canvas:focus-visible { outline: 3px solid var(--c-gold); outline-offset: -3px; }

.cth-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ---------- buttons: one class, five variants ---------- */
.cth-btn {
  appearance: none;
  min-height: 44px;
  min-width: 44px;
  padding: var(--sp-2) var(--sp-4);
  border: 2px solid var(--c-cream);
  border-radius: var(--r-ctl);
  background: var(--c-ink);
  color: var(--c-cream);
  font: 600 var(--t-body) / 1.2 var(--f-body);
  box-shadow: var(--sh-ctl);
  cursor: pointer;
  touch-action: manipulation;
  transition: transform var(--m-fast) var(--ease-out), box-shadow var(--m-fast) var(--ease-out);
}
@media (pointer: coarse) { .cth-btn { min-height: 48px; } }
/* Hover only where a pointer can hover: a small lift, never a colour change (a colour change reads as "selected"). */
@media (hover: hover) {
  .cth-btn:hover:not(:disabled):not([aria-disabled='true']) { transform: translate(-1px, -1px); box-shadow: 4px 4px 0 var(--c-ink-3); }
}
.cth-btn:active:not(:disabled):not([aria-disabled='true']) { transform: translate(3px, 3px); box-shadow: 0 0 0 var(--c-ink-3); transition-duration: 60ms; }
.cth-btn:focus-visible, .cth input:focus-visible, .cth select:focus-visible, .cth-modal:focus-visible {
  outline: 3px solid var(--c-gold);
  outline-offset: 2px;
}
.cth-btn--primary {
  border-width: 3px;
  background: var(--c-red);
  font: 400 var(--t-lead) / 1.2 var(--f-display);
  letter-spacing: 0.03em;
  text-transform: uppercase;
  box-shadow: 4px 4px 0 var(--c-ink-3);
}
.cth-btn--quiet { border-color: transparent; background: transparent; box-shadow: none; text-decoration: underline; text-underline-offset: 3px; }
@media (hover: hover) {
  .cth-btn--quiet:hover:not(:disabled) { box-shadow: none; }
}
.cth-btn--quiet:active:not(:disabled) { box-shadow: none; }
.cth-btn--tile {
  display: grid; justify-items: center; align-content: center; gap: var(--sp-1);
  min-width: 64px; min-height: 64px; padding: var(--sp-1) var(--sp-2);
  border-color: var(--c-line-strong);
  background: var(--c-ink-2);
  font: 600 var(--t-label) / 1.2 var(--f-body);
  text-align: center;
  overflow-wrap: anywhere;
}
.cth-btn--paper {
  border-color: var(--c-ink);
  border-radius: var(--r-paper);
  background: var(--c-ink);
  color: var(--c-paper);
  box-shadow: 3px 3px 0 var(--c-ink);
}
.cth-btn--paper.cth-btn--primary { background: var(--c-red); }
/* Selected: gold frame, gold tint and a check, so it never depends on colour alone. */
.cth-btn[aria-pressed='true'] { border-color: var(--c-gold); background: var(--c-gold-tint); }
.cth-btn[aria-pressed='true']::before { content: '\\2713\\00a0'; color: var(--c-gold); }
/* Disabled: muted text and frame, no shadow, no whole element fade. */
.cth-btn:disabled, .cth-btn[aria-disabled='true'] {
  color: var(--c-muted); border-color: var(--c-muted); box-shadow: none; cursor: default;
}
.cth-btn--primary:disabled, .cth-btn--primary[aria-disabled='true'] { background: var(--c-ink-2); }
.cth-btn--quiet:disabled { border-color: transparent; }
.cth-btn--tile.is-held { border-style: dashed; border-color: var(--c-gold); }
.cth-btn--tile.is-held::after { content: var(--held-label, 'In hand'); color: var(--c-gold); font-size: var(--t-meta); font-weight: 700; }

/* ---------- HUD ---------- */
.cth-hud { position: absolute; inset: 0; pointer-events: none; }
.cth-hud > * { pointer-events: auto; }
.cth-top {
  position: absolute;
  top: 0; left: 0; right: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: calc(var(--sp-2) + var(--safe-t)) calc(var(--sp-3) + var(--safe-r)) var(--sp-2) calc(var(--sp-3) + var(--safe-l));
  background: linear-gradient(rgb(11 10 9 / 0.85), rgb(11 10 9 / 0));
  pointer-events: none;
}
.cth-top > * { pointer-events: auto; }
.cth-title {
  font-family: var(--f-display);
  font-size: var(--t-h3);
  font-weight: 400;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  line-height: 1.1;
  margin-right: auto !important;
  /* The ink outline keeps the title readable over the light parts of the scene (the red offset alone measured 1.14:1). */
  text-shadow: 2px 2px 0 var(--c-red);
  -webkit-text-stroke: 1px var(--c-ink);
  paint-order: stroke fill;
  pointer-events: none;
}
.cth-top .cth-btn { padding: var(--sp-1) var(--sp-3); }
.cth-reticle {
  position: absolute;
  left: 50%; top: 50%;
  width: 11px; height: 11px;
  margin: -5.5px 0 0 -5.5px;
  border-radius: 50%;
  background: var(--c-cream);
  box-shadow: 0 0 0 2px rgb(11 10 9 / 0.7);
  pointer-events: none !important;
  transition: transform var(--m-fast) var(--ease-out), background-color var(--m-fast);
}
/* Aiming at something you can use. */
.cth-reticle.is-target { transform: scale(1.6); background: var(--c-gold); }
/* The mouse cursor is the aim: one aim point only. */
.cth-reticle.is-hidden { display: none; }
.cth-prompt {
  position: absolute;
  /* 48 px under the bottom of the target's projected bounds (--aim-x/--aim-y are set on this element by the UI). */
  left: clamp(9em, var(--aim-x, 50%), calc(100% - 9em));
  top: min(calc(var(--aim-y, 50%) + 48px), calc(100% - 150px));
  transform: translateX(-50%);
  max-width: min(90%, 30em);
  border-color: var(--c-gold);
  background: var(--c-panel);
}
/* The prompt is centred with a transform, so its lift and press keep the centring (and outrank the generic button rules). */
@media (hover: hover) {
  .cth .cth-prompt.cth-btn:hover:not(:disabled):not([aria-disabled='true']) { transform: translate(calc(-50% - 1px), -1px); }
}
.cth .cth-prompt.cth-btn:active:not(:disabled):not([aria-disabled='true']) { transform: translate(calc(-50% + 3px), 3px); }
.cth-caption {
  position: absolute;
  left: 50%; top: 22%;
  transform: translateX(-50%);
  max-width: min(90%, 28em);
  padding: var(--sp-2) var(--sp-4);
  background: var(--c-panel);
  border-left: 4px solid var(--c-red);
  font-size: var(--t-lead);
  line-height: 1.35;
  font-weight: 600;
  text-align: center;
  pointer-events: none !important;
  transition: opacity var(--m-base) var(--ease-out);
}
.cth-caption.is-out { opacity: 0; transition-timing-function: var(--ease-in); }
.cth-bottom {
  position: absolute;
  left: 50%; bottom: calc(var(--sp-3) + var(--safe-b));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: max-content;
  max-width: min(calc(100% - 24px), 46em);
  padding: var(--sp-2) var(--sp-2) var(--sp-2) var(--sp-4);
  background: var(--c-panel);
  border: 2px solid var(--c-line);
  border-radius: var(--r-panel);
}
.cth-objective { font-weight: 600; }
.cth-objective small { display: block; font-size: var(--t-small); font-weight: 400; color: var(--c-body); }
.cth-toasts {
  position: absolute;
  left: 50%; top: calc(64px + var(--safe-t));
  transform: translateX(-50%);
  display: grid;
  gap: var(--sp-2);
  justify-items: center;
  width: min(92%, 32em);
  pointer-events: none !important;
}
.cth-toast {
  padding: var(--sp-2) var(--sp-4);
  background: var(--c-panel);
  border: 2px solid var(--c-gold);
  border-radius: var(--r-ctl);
  text-align: center;
}
.cth-saved {
  position: absolute;
  right: calc(var(--sp-3) + var(--safe-r)); top: calc(62px + var(--safe-t));
  padding: var(--sp-1) var(--sp-3);
  font-size: var(--t-small);
  color: var(--c-body);
  background: var(--c-panel);
  border-radius: var(--r-ctl);
  opacity: 0;
  transition: opacity var(--m-base) var(--ease-out);
  pointer-events: none !important;
}
.cth-saved.is-on { opacity: 1; }
.cth-fade {
  position: absolute; inset: 0;
  background: var(--c-ink-3);
  opacity: 0;
  pointer-events: none !important;
  transition: opacity 140ms linear;
}
.cth-fade.is-on { opacity: 1; }
/* A cut that already happened: start covered, then fade back out. */
.cth-fade.is-cut { transition: none; opacity: 1; }

/* ---------- touch controls ---------- */
.cth-stick {
  position: absolute;
  left: calc(18px + var(--safe-l)); bottom: calc(18px + var(--safe-b));
  width: 116px; height: 116px;
  border-radius: 50%;
  border: 2px solid var(--c-line-strong);
  background: rgb(19 18 17 / 0.45);
  touch-action: none;
}
.cth-stick-knob {
  position: absolute;
  left: 50%; top: 50%;
  width: 48px; height: 48px;
  margin: -24px 0 0 -24px;
  border-radius: 50%;
  background: var(--c-cream);
  opacity: 0.85;
  pointer-events: none;
}
.cth-stick.is-held { border-color: var(--c-gold); }
.cth-interact {
  position: absolute;
  right: calc(18px + var(--safe-r)); bottom: calc(18px + var(--safe-b));
  width: 92px; height: 92px;
  border-radius: 50%;
  padding: 0;
}
.cth:not(.cth--touch) .cth-stick, .cth:not(.cth--touch) .cth-interact { display: none; }
.cth--touch .cth-bottom { bottom: calc(var(--sp-2) + var(--safe-b)); max-width: calc(100% - 300px - var(--safe-l) - var(--safe-r)); }
/* Portrait phones: no room beside the thumb controls, so the objective box sits above them at full width. */
@media (orientation: portrait) {
  .cth--touch .cth-bottom {
    left: calc(var(--sp-3) + var(--safe-l)); right: calc(var(--sp-3) + var(--safe-r));
    bottom: calc(150px + var(--safe-b));
    transform: none;
    width: auto;
    max-width: none;
  }
}
.cth--touch .cth-canvas { cursor: default; }

/* ---------- focus panel ---------- */
/* A strip along the bottom edge: the task views measure it (wider than 80 percent of the view means "bottom bar", narrower means "side column"), so it keeps the full width and only its content is limited. */
.cth-focus {
  position: absolute;
  left: 0; right: 0; bottom: 0;
  padding: var(--sp-3) calc(var(--sp-4) + var(--safe-r)) calc(var(--sp-3) + var(--safe-b)) calc(var(--sp-4) + var(--safe-l));
  background: var(--c-panel);
  border-top: 3px solid var(--c-red);
  display: grid;
  gap: var(--sp-2);
}
.cth-focus > * { max-width: 46rem; min-width: 0; }
.cth-focus::before {
  content: ''; position: absolute; left: 0; top: 0; width: 48px; height: 48px; pointer-events: none;
  background: radial-gradient(circle, rgb(240 231 213 / 0.16) 1.4px, transparent 1.8px) 0 0 / 6px 6px;
  -webkit-mask-image: linear-gradient(135deg, #000, transparent 70%); mask-image: linear-gradient(135deg, #000, transparent 70%);
}
.cth-focus-head { display: flex; align-items: center; gap: var(--sp-3); }
.cth-focus-title {
  font-family: var(--f-display);
  font-size: var(--t-h3);
  line-height: 1.1;
  font-weight: 400;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  margin-right: var(--sp-2);
}
.cth-focus-text { max-width: min(65ch, 46rem); user-select: text; -webkit-user-select: text; }
.cth-focus-quote { font-size: var(--t-lead); line-height: 1.35; font-weight: 600; }
.cth-focus-steps { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.cth-focus-steps:empty { display: none; }
.cth-focus-custom:empty { display: none; }
.cth[data-mode='focus'] .cth-bottom,
.cth[data-mode='focus'] .cth-reticle,
.cth[data-mode='focus'] .cth-prompt,
.cth[data-mode='focus'] .cth-stick,
.cth[data-mode='focus'] .cth-interact,
.cth[data-mode='focus'] [data-hud='stations'] { display: none; }
.cth[data-mode='menu'] .cth-hud { visibility: hidden; }

/* ---------- modals ---------- */
.cth-modals { position: absolute; inset: 0; pointer-events: none; }
.cth-modals:empty { display: none; }
.cth-modal {
  position: absolute; inset: 0;
  display: grid;
  place-items: center;
  padding: calc(var(--sp-3) + var(--safe-t)) calc(var(--sp-3) + var(--safe-r)) calc(var(--sp-3) + var(--safe-b)) calc(var(--sp-3) + var(--safe-l));
  background: rgb(11 10 9 / 0.78);
  pointer-events: auto;
  overflow: auto;
}
.cth-modal--clear { background: rgb(11 10 9 / 0.35); }
.cth-card {
  position: relative;
  width: min(100%, 34em);
  max-height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--sp-4);
  background: var(--c-ink);
  border: 3px solid var(--c-cream);
  border-radius: var(--r-panel);
  box-shadow: var(--sh-card);
  display: grid;
  gap: var(--sp-3);
}
/* A little halftone in the top left corner of the dark cards: the comic texture the art direction asks for. */
.cth-card:not(.lg-page)::before {
  content: ''; position: absolute; left: 0; top: 0; width: 48px; height: 48px; pointer-events: none;
  background: radial-gradient(circle, rgb(240 231 213 / 0.16) 1.4px, transparent 1.8px) 0 0 / 6px 6px;
  -webkit-mask-image: linear-gradient(135deg, #000, transparent 70%); mask-image: linear-gradient(135deg, #000, transparent 70%);
}
.cth-card--wide { width: min(100%, 44em); }
.cth-card h2 {
  font-family: var(--f-display);
  font-size: var(--t-h2);
  font-weight: 400;
  line-height: 1.05;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}
.cth-card h3 { font-size: var(--t-label); font-weight: 700; color: var(--c-gold); text-transform: uppercase; letter-spacing: 0.06em; }
.cth-card p { color: var(--c-body); max-width: 65ch; }
.cth-card .cth-strong { color: var(--c-cream); font-weight: 600; }
.cth-note { font-size: var(--t-small); color: var(--c-body) !important; }
.cth-row { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.cth-stack { display: grid; gap: var(--sp-2); }
.cth-stack .cth-btn { width: 100%; text-align: left; }
.cth-head { display: flex; align-items: center; gap: var(--sp-3); }
.cth-head h2 { margin-right: auto !important; }

/* Stations: one column on phones, two above. Sub-entries are solid and indented, with a lead mark. */
.cth-stations { display: grid; gap: var(--sp-2); grid-template-columns: 1fr; }
@media (min-width: 700px) { .cth-stations { grid-template-columns: repeat(2, 1fr); } }
.cth-stations li { display: grid; gap: var(--sp-2); align-content: start; }
.cth-stations .cth-btn { width: 100%; text-align: left; }
.cth-stations .cth-btn--sub { width: calc(100% - var(--sp-4)); margin-left: var(--sp-4); font-weight: 400; border-width: 1px; border-color: var(--c-line-strong); box-shadow: none; }
.cth-stations .cth-btn--sub::before { content: '\\203a\\00a0'; color: var(--c-gold); font-weight: 700; }

.cth-check { display: grid; gap: var(--sp-2); }
.cth-check li {
  display: grid;
  grid-template-columns: 1.6em 1fr auto;
  align-items: baseline;
  gap: var(--sp-2);
  padding: var(--sp-2);
  border: 1px solid var(--c-line);
  border-radius: var(--r-ctl);
  color: var(--c-cream);
}
.cth-check li[data-status='locked'] { color: var(--c-muted); }
.cth-check li[data-status='done'] { border-color: var(--c-gold); }
.cth-check .cth-mark { font-weight: 700; }
.cth-check .cth-state { font-size: var(--t-label); color: var(--c-body); }

.cth-field { display: grid; gap: var(--sp-1); }
.cth-field--inline { grid-template-columns: auto 1fr; align-items: center; gap: var(--sp-3); min-height: 44px; }
.cth-field label { color: var(--c-cream); }
.cth-field-value { margin-left: var(--sp-3); color: var(--c-gold); font-variant-numeric: tabular-nums; }
.cth input[type='range'] { width: 100%; min-height: 44px; accent-color: var(--c-red); }
.cth input[type='checkbox'] { width: 24px; height: 24px; accent-color: var(--c-red); }
.cth select {
  min-height: 44px;
  padding: var(--sp-1) var(--sp-3);
  font: inherit;
  color: var(--c-cream);
  background: var(--c-ink-2);
  border: 2px solid var(--c-cream);
  border-radius: var(--r-ctl);
}
.cth fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: var(--sp-3); min-width: 0; }
.cth legend { padding: 0; margin-bottom: var(--sp-1); font-size: var(--t-label); font-weight: 700; color: var(--c-gold); text-transform: uppercase; letter-spacing: 0.06em; }

/* ---------- end card ---------- */
.cth-end {
  position: absolute; inset: 0;
  width: auto; max-width: none; max-height: none;
  margin: 0; padding: 0;
  display: block;
  overflow: hidden;
  background: var(--c-ink-3);
  border: 0; border-radius: 0;
}
.cth-end-art {
  position: absolute; inset: 0;
  width: 100%; height: 100%;
  object-fit: cover; object-position: 62% 50%;
  pointer-events: none;
}
.cth-end-shade {
  position: absolute; inset: 0;
  background:
    linear-gradient(to bottom, rgb(11 10 9 / 0.55) 0%, rgb(11 10 9 / 0) 36%),
    linear-gradient(to top, rgb(11 10 9 / 0.85) 0%, rgb(11 10 9 / 0.55) 30%, rgb(11 10 9 / 0) 58%);
  pointer-events: none;
}
.cth-end-title {
  position: absolute;
  left: calc(4vw + var(--safe-l)); top: calc(5vh + var(--safe-t));
  max-width: 58%;
  margin: 0;
  font-family: var(--f-display);
  font-weight: 400;
  font-size: clamp(2rem, 7.2vw, 6.4rem);
  line-height: 0.98;
  letter-spacing: 0.01em;
  /* Light fill with a dark outline: readable on the dark card before the art arrives and on the art after. */
  color: var(--c-cream);
  text-shadow: 3px 3px 0 var(--c-red), 5px 5px 0 rgb(23 17 13 / 0.55);
  -webkit-text-stroke: 2px #17110d;
  paint-order: stroke fill;
  text-wrap: balance;
}
.cth-end-word { display: inline-block; white-space: nowrap; }
.cth-end-letter { display: inline-block; will-change: transform; }
.cth-end-info {
  position: absolute;
  left: calc(4vw + var(--safe-l)); bottom: calc(4vh + var(--safe-b));
  width: min(560px, 54%);
  display: grid; gap: var(--sp-3);
}
.cth-end-route {
  font-family: var(--f-display);
  font-size: var(--t-lead);
  letter-spacing: 0.04em;
  color: var(--c-gold);
  /* A dark chip: gold on the orange sky alone measured 2.7:1, on the chip it is above 9:1. */
  justify-self: start;
  padding: var(--sp-2) var(--sp-4);
  background: rgb(19 18 17 / 0.88);
  border-radius: var(--r-ctl);
}
.cth-end-tasks { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-2); }
.cth-end-tasks li {
  padding: var(--sp-1) var(--sp-2);
  font-size: var(--t-label);
  line-height: 1.2;
  color: var(--c-cream);
  background: rgb(19 18 17 / 0.72);
  border: 1px solid var(--c-line-strong);
  border-radius: var(--r-ctl);
}
.cth-end-tasks li::before { content: '\\2713\\00a0'; color: var(--c-gold); }
.cth-end-actions { justify-content: flex-start; }
@media (max-width: 700px) {
  .cth-end-title { max-width: 86%; }
  .cth-end-info { width: calc(100% - 8vw); }
}
@media (max-height: 460px) {
  .cth-end-title { font-size: clamp(1.6rem, 6vw, 3rem); top: calc(4vh + var(--safe-t)); }
  .cth-end-info { gap: var(--sp-2); bottom: calc(3vh + var(--safe-b)); }
  .cth-end-route { padding: var(--sp-1) var(--sp-3); }
  .cth-end-tasks li { padding: 0 var(--sp-2); }
}

/* ---------- loading and failure ---------- */
.cth-progress { width: 100%; height: 12px; accent-color: var(--c-red); }
.cth-muted { color: var(--c-muted); font-size: var(--t-small); text-align: center; }
.cth-status { position: absolute; inset: 0; display: grid; place-items: center; padding: var(--sp-4); background: var(--c-ink-3); }

/* ---------- wash mode ---------- */
.cth-wash { position: absolute; inset: 0; pointer-events: none; overflow: hidden; --wash-pb: 0px; --wash-pr: 0px; }
.cth-wash-hand {
  position: absolute; left: 0; top: 0;
  /* width, left and top (sleeve exit on the visible bottom-right corner) and transform-origin come from wash-ui.ts and wash-hand-math.ts */
  will-change: transform;
}
.cth-wash-hand img { display: block; width: 100%; height: auto; aspect-ratio: 1000 / 873; pointer-events: none; filter: drop-shadow(0 6px 10px rgb(0 0 0 / 0.55)); }
.cth-wash-ring {
  position: absolute; left: 0; top: 0;
  width: 46px; height: 46px; margin: -23px 0 0 -23px;
  border: 3px solid var(--c-cream);
  border-radius: 50%;
  color: var(--c-cream);
  box-shadow: 0 0 0 2px rgb(11 10 9 / 0.6);
  transition: border-color var(--m-fast), background-color var(--m-fast), color var(--m-fast);
  pointer-events: none;
}
.cth-wash-ring::after { content: ''; position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%; background: currentColor; }
.cth-wash-ring[data-state='spray'] { border-color: #cfe8f5; color: #cfe8f5; background: rgb(190 225 245 / 0.22); }
.cth-wash-ring[data-state='blocked'] { border-color: #f2a33a; color: #f2a33a; background: rgb(242 163 58 / 0.25); }
.cth-wash-spray {
  position: absolute;
  left: calc(14px + var(--safe-l));
  bottom: calc(var(--wash-pb) + 14px + var(--safe-b));
  width: 112px; height: 112px;
  border-radius: 50%;
  display: none;
  place-items: center;
  letter-spacing: 0.05em;
  pointer-events: auto;
  touch-action: none;
  -webkit-touch-callout: none;
}
.cth--touch .cth-wash-spray { display: grid; }
.cth-wash-spray.is-held { background: var(--c-red-deep); border-color: var(--c-gold); transform: scale(0.96); }
.cth-wash-pop {
  position: absolute; left: 0; right: 0; top: 24%;
  text-align: center;
  font-family: var(--f-display);
  font-size: clamp(2.6rem, 9vw, 5.5rem);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--c-cream);
  text-shadow: 3px 3px 0 var(--c-red), -2px -2px 0 var(--c-ink);
  pointer-events: none;
  white-space: nowrap;
}
.cth-wash-check { color: var(--c-gold); margin-left: 0.2em; }
.cth-wash-zones { display: grid; grid-template-columns: repeat(auto-fit, minmax(15em, 1fr)); gap: var(--sp-2) var(--sp-4); }
.cth-wash-zones li { display: flex; align-items: center; gap: var(--sp-2); }
.cth-wash-clean { flex: 1 1 auto; text-align: left; padding: var(--sp-1) var(--sp-3); font-size: var(--t-small); }
.cth-wash-pct { min-width: 3.2em; text-align: right; font-variant-numeric: tabular-nums; font-size: var(--t-small); color: var(--c-body); }
.cth-wash-tick { width: 1.1em; color: transparent; font-weight: 700; }
.cth-wash-zones li[data-state='active'] .cth-wash-pct { color: var(--c-cream); }
.cth-wash-zones li[data-state='done'] .cth-wash-pct, .cth-wash-zones li[data-state='done'] .cth-wash-tick { color: var(--c-gold); }
@media (max-height: 450px) and (orientation: landscape) {
  .cth-wash-zones { grid-template-columns: 1fr; gap: var(--sp-1); }
  .cth-wash-spray { width: 96px; height: 96px; }
}

/* ---------- reduced motion ---------- */
.cth--rm *, .cth--rm *::before, .cth--rm *::after { transition: none !important; animation: none !important; }

/* ---------- compact layouts ---------- */
@media (max-height: 460px) {
  /* Only the two heading levels step down one level; labels never drop below --t-label. */
  .cth {
    --t-h2: calc(var(--fs-28, 1.75rem) * var(--cth-scale));
    --t-h3: calc(var(--fs-21, 1.3125rem) * var(--cth-scale));
  }
  .cth-card { padding: var(--sp-3); gap: var(--sp-2); }
  .cth-stick { width: 104px; height: 104px; }
  .cth-interact { width: 80px; height: 80px; }
  .cth-btn--tile { min-width: 56px; min-height: 56px; }
}
/* Short landscape screens: the focus panel becomes a slim right column so the centre of the view stays clear.
   The column scrolls; the row of step buttons wraps and stays pinned at the bottom, so the main action is always in reach. */
@media (max-height: 450px) and (orientation: landscape) {
  .cth-focus {
    left: auto; top: calc(60px + var(--safe-t)); bottom: 0; right: 0;
    width: min(38vw, 340px);
    padding: var(--sp-2) calc(var(--sp-3) + var(--safe-r)) 0 var(--sp-3);
    border-top: 0;
    border-left: 3px solid var(--c-red);
    align-content: start;
    overflow-y: auto;
    overscroll-behavior: contain;
    gap: var(--sp-2);
  }
  .cth-focus > * { max-width: none; }
  .cth-focus-text { font-size: var(--t-small); line-height: 1.3; }
  /* The caption lives in the free part of the view too, so it never runs under the column. */
  .cth[data-mode='focus'] .cth-caption {
    left: calc((100% - min(38vw, 340px)) / 2);
    max-width: calc(100% - min(38vw, 340px) - 24px - var(--safe-l));
  }
  /* Below the toasts and the drying panel. */
  .cth-caption { top: 36%; }
  /* Toasts stay in the free part of the view, left of the side panel (the same rect the prompt lives in). */
  .cth[data-mode='focus'] .cth-toasts {
    left: calc((100% - min(38vw, 340px)) / 2);
    width: calc(100% - min(38vw, 340px) - 24px - var(--safe-l));
  }
  .cth[data-mode='focus'] .cth-saved { right: calc(min(38vw, 340px) + var(--sp-3) + var(--safe-r)); }
  .cth-focus-steps {
    position: sticky; bottom: 0; z-index: 2;
    background: var(--c-ink);
    padding: var(--sp-2) 0 calc(var(--sp-2) + var(--safe-b));
    border-top: 1px solid var(--c-line);
  }
}
@media (max-width: 700px) {
  .cth-title { display: none; }
  .cth-top { justify-content: flex-end; }
  /* Narrow screens: the toasts start below the Saved chip, so the two never overlap. */
  .cth-toasts { top: calc(100px + var(--safe-t)); }
}
@media (max-width: 430px) {
  .cth-top { gap: var(--sp-1); padding-left: calc(var(--sp-2) + var(--safe-l)); padding-right: calc(var(--sp-2) + var(--safe-r)); }
  .cth-top .cth-btn { padding: var(--sp-1) var(--sp-2); font-size: var(--t-small); white-space: nowrap; }
}
/* ---------- compact task card (UX03) ----------
   Every task panel opens as a small card: Back, title, More / Less, the step as one line, a compact progress line,
   the main action and an icon hotbar. The toggle, Help or Hint show the rest. The expanded panel is the layout above. */
.cth-focus-head { flex-wrap: wrap; }
.cth-focus-title { flex: 0 1 auto; min-width: 0; }
.cth-focus-more { display: inline-flex; align-items: center; gap: var(--sp-2); padding: var(--sp-1) var(--sp-3); font-size: var(--t-small); white-space: nowrap; }
.cth-focus-more[hidden] { display: none; }
.cth-focus-more::after {
  content: ''; width: 7px; height: 7px; flex: none;
  border-right: 2px solid currentColor; border-bottom: 2px solid currentColor;
  transform: translateY(-2px) rotate(45deg);
}
.cth-focus-more[aria-expanded='true']::after { transform: translateY(2px) rotate(-135deg); }
.cth-focus-line, .cth-focus-prog { display: none; margin: 0; min-width: 0; }
.cth-step-icon { display: none; }

.cth-focus.cth-focus--mini {
  left: calc(var(--sp-3) + var(--safe-l)); right: auto; top: auto;
  bottom: calc(var(--sp-3) + var(--safe-b));
  width: min(380px, calc(100% - 2 * var(--sp-3) - var(--safe-l) - var(--safe-r)));
  padding: var(--sp-1) var(--sp-2) var(--sp-2);
  gap: var(--sp-1);
  border: 2px solid var(--c-line);
  border-top: 3px solid var(--c-red);
  border-radius: var(--r-panel);
  overflow: visible;
}
.cth-focus--mini > * { max-width: none; }
.cth-focus--mini .cth-btn { min-height: 44px; }
.cth-focus--mini .cth-focus-head { flex-wrap: nowrap; gap: var(--sp-2); }
.cth-focus--mini .cth-focus-title {
  flex: 1 1 auto; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: var(--t-lead);
}
.cth-focus--mini .cth-focus-head .cth-btn { padding: var(--sp-1) var(--sp-3); font-size: var(--t-small); }
.cth-focus--mini [data-focus='help'] { display: none; }
/* The full instruction stays in the page for screen readers; the card shows one line. */
.cth-focus--mini .cth-focus-text {
  position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
}
.cth-focus--mini .cth-focus-line {
  display: block; font-size: var(--t-small); line-height: 1.3; color: var(--c-cream);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.cth-focus--mini .cth-focus-prog { display: block; font-size: var(--t-label); line-height: 1.2; color: var(--c-body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cth-focus--mini .cth-focus-prog[hidden] { display: none; }
/* Expanded-only parts: lists, chips, long text and extra readouts. */
.cth-focus--mini .cth-wash-zones, .cth-focus--mini .s2-card, .cth-focus--mini .s2-acts, .cth-focus--mini .s2-count,
.cth-focus--mini .s2-status, .cth-focus--mini .s2-dial, .cth-focus--mini .s2-top, .cth-focus--mini .svc-compare,
.cth-focus--mini .svc-cyls, .cth-focus--mini .oil-match, .cth-focus--mini .eq-fast, .cth-focus--mini .oil-gauge-label { display: none; }
.cth-focus--mini .oil-board, .cth-focus--mini .svc-board, .cth-focus--mini .s2-board, .cth-focus--mini .eq-board {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1) var(--sp-3);
}
.cth-focus--mini .s2-work, .cth-focus--mini .s2-trayhost { display: contents; }
.cth-focus--mini .svc-rows { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-3); }
.cth-focus--mini .oil-gauge { flex: 1 1 110px; min-width: 90px; }
.cth-focus--mini .oil-gauge-bar { height: 10px; border-width: 2px; }
.cth-focus--mini .eq-count { flex: 1 1 100%; font-size: var(--t-label); line-height: 1.2; }
/* The tool hotbar: icon-only 44 px slots in one row, the name is the aria-label and the title. */
.cth-focus--mini .oil-tray, .cth-focus--mini .svc-tray, .cth-focus--mini .s2-tray { flex: 1 1 100%; gap: var(--sp-1); }
.cth-focus--mini .cth-btn--tile {
  width: 44px; min-width: 44px; height: 44px; min-height: 44px; padding: 0; gap: 0;
  box-shadow: none;
}
.cth-focus--mini .cth-btn--tile > span { display: none; }
.cth-focus--mini .cth-btn--tile svg { width: 26px; height: 26px; }
.cth-focus--mini .cth-btn--tile.is-held::after { content: none; }
.cth-focus--mini .cth-btn--tile.is-held { border-style: dashed; border-color: var(--c-gold); background: var(--c-gold-tint); }
.cth-focus--mini .oil-hold, .cth-focus--mini .s2-hold { min-width: 8em; }
/* Steps: the main action and Hint stay, the rest waits in the expanded panel. */
.cth-focus--mini .cth-focus-steps {
  position: static; flex-wrap: nowrap; gap: var(--sp-2); padding: 0; border: 0; background: none;
}
.cth-focus--mini .cth-focus-steps > :not(.cth-step--mini) { display: none; }
.cth-focus--mini .cth-focus-steps .cth-btn { padding: var(--sp-1) var(--sp-3); font-size: var(--t-small); }
.cth-focus--mini .cth-focus-steps .cth-btn--primary {
  flex: 1 1 auto; min-width: 0; font-size: var(--t-body);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.cth-focus--mini .cth-focus-steps .cth-btn:has(.cth-step-icon) { width: 44px; padding: 0; }
.cth-focus--mini .cth-step-full { display: none; }
.cth-focus--mini .cth-step-icon { display: inline; font-size: var(--t-lead); line-height: 1; }
/* Short landscape screens: a small card at the foot of the right edge (the view keeps the rest). */
@media (max-height: 450px) and (orientation: landscape) {
  .cth-focus.cth-focus--mini {
    left: auto; right: 0; top: auto; bottom: 0;
    width: min(34vw, 380px);
    padding: var(--sp-1) calc(var(--sp-1) + var(--safe-r)) calc(var(--sp-1) + var(--safe-b)) var(--sp-1);
    border: 0; border-top: 3px solid var(--c-red); border-left: 3px solid var(--c-red);
    border-radius: var(--r-panel) 0 0 0;
    overflow: visible;
  }
  .cth-focus--mini .cth-btn--tile { min-width: 44px; min-height: 44px; }
  .cth-focus--mini .oil-tray, .cth-focus--mini .svc-tray, .cth-focus--mini .s2-tray { gap: 1px; }
  .cth-focus--mini .cth-focus-head .cth-btn { padding: 2px var(--sp-2); }
  .cth-focus--mini .cth-focus-title { font-size: var(--t-body); }
}
/* Portrait phones: a bottom sheet. */
@media (orientation: portrait) {
  .cth-focus.cth-focus--mini {
    left: 0; right: 0; width: auto; bottom: 0;
    padding: var(--sp-2) calc(var(--sp-3) + var(--safe-r)) calc(var(--sp-2) + var(--safe-b)) calc(var(--sp-3) + var(--safe-l));
    border: 0; border-top: 3px solid var(--c-red);
    border-radius: var(--r-panel) var(--r-panel) 0 0;
  }
}
${OIL_CSS}
${BALLS_CSS}
${S2_CSS}
${SVC_CSS}
${DE_CSS}
${DP_CSS}
${PACK_CSS}
${BOTTLES_CSS}
${FB_CSS}
`;
