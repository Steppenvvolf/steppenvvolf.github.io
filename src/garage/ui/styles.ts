/*
 * All game CSS, scoped under the .cth root class and injected into the mount
 * (removed on dispose). Colours and fonts read the host tokens when they exist
 * and fall back to the same values, so the runtime also works standalone.
 */
import { OIL_CSS } from '../features/oil-css.ts';
import { PACK_CSS } from '../features/pack-css.ts';
import { SVC_CSS } from '../features/svc-css.ts';
import { DE_CSS } from '../features/de-css.ts';
import { DP_CSS } from '../features/depart-css.ts';
import { S2_CSS } from '../features/s2-css.ts';

export const GARAGE_CSS = /* css */ `
.cth {
  --c-ink: var(--ink, #131211);
  --c-ink-2: var(--ink-2, #1d1b19);
  --c-cream: var(--cream, #f0e7d5);
  --c-body: var(--body, #cfc5b4);
  --c-muted: var(--muted, #a39a8b);
  --c-red: var(--red, #b83525);
  --c-red-deep: var(--red-deep, #8f2619);
  --c-gold: var(--gold, #f2ca46);
  --c-panel: rgb(19 18 17 / 0.9);
  --f-display: var(--font-display, 'Anton', Impact, 'Arial Narrow', sans-serif);
  --f-body: var(--font-body, 'Inter Variable', system-ui, sans-serif);
  --cth-scale: 1;
  --safe-t: env(safe-area-inset-top, 0px);
  --safe-r: env(safe-area-inset-right, 0px);
  --safe-b: env(safe-area-inset-bottom, 0px);
  --safe-l: env(safe-area-inset-left, 0px);
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: #0b0a09;
  color: var(--c-cream);
  font-family: var(--f-body);
  font-size: calc(16px * var(--cth-scale));
  line-height: 1.45;
  text-align: left;
  -webkit-text-size-adjust: 100%;
  user-select: none;
  -webkit-user-select: none;
  cursor: default;
}
.cth *, .cth *::before, .cth *::after { box-sizing: border-box; }
.cth p, .cth h2, .cth h3, .cth ul, .cth ol, .cth li { margin: 0; padding: 0; }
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
.cth-canvas:focus-visible { outline: 3px solid var(--c-gold); outline-offset: -3px; }

.cth-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ---------- buttons ---------- */
.cth-btn {
  appearance: none;
  min-height: 44px;
  min-width: 44px;
  padding: 0.5em 1em;
  border: 2px solid var(--c-cream);
  border-radius: 6px;
  background: var(--c-ink);
  color: var(--c-cream);
  font: inherit;
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  touch-action: manipulation;
}
.cth-btn:hover { background: var(--c-ink-2); border-color: var(--c-gold); }
.cth-btn:focus-visible, .cth input:focus-visible, .cth select:focus-visible, .cth-modal:focus-visible {
  outline: 3px solid var(--c-gold);
  outline-offset: 2px;
}
.cth-btn--primary { background: var(--c-red); border-color: var(--c-cream); }
.cth-btn--primary:hover { background: var(--c-red-deep); }
.cth-btn--quiet { border-color: transparent; background: transparent; text-decoration: underline; text-underline-offset: 3px; }
.cth-btn[disabled] { opacity: 0.55; cursor: default; }
.cth-btn[aria-pressed='true'] { border-color: var(--c-gold); }

/* ---------- HUD ---------- */
.cth-hud { position: absolute; inset: 0; pointer-events: none; }
.cth-hud > * { pointer-events: auto; }
.cth-top {
  position: absolute;
  top: 0; left: 0; right: 0;
  display: flex;
  align-items: center;
  gap: 0.5em;
  padding: calc(8px + var(--safe-t)) calc(12px + var(--safe-r)) 8px calc(12px + var(--safe-l));
  background: linear-gradient(rgb(11 10 9 / 0.85), rgb(11 10 9 / 0));
  pointer-events: none;
}
.cth-top > * { pointer-events: auto; }
.cth-title {
  font-family: var(--f-display);
  font-size: 1.4em;
  font-weight: 400;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  line-height: 1;
  margin-right: auto !important;
  text-shadow: 2px 2px 0 var(--c-red);
  pointer-events: none;
}
.cth-top .cth-btn { padding: 0.4em 0.8em; }
.cth-reticle {
  position: absolute;
  left: 50%; top: 50%;
  width: 8px; height: 8px;
  margin: -4px 0 0 -4px;
  border-radius: 50%;
  background: var(--c-cream);
  box-shadow: 0 0 0 2px rgb(11 10 9 / 0.7);
  pointer-events: none !important;
}
.cth-prompt {
  position: absolute;
  left: 50%; top: calc(50% + 22px);
  transform: translateX(-50%);
  max-width: min(90%, 30em);
  border-color: var(--c-gold);
  background: var(--c-panel);
}
.cth-caption {
  position: absolute;
  left: 50%; top: 22%;
  transform: translateX(-50%);
  max-width: min(90%, 28em);
  padding: 0.5em 1em;
  background: var(--c-panel);
  border-left: 4px solid var(--c-red);
  font-size: 1.2em;
  font-weight: 600;
  text-align: center;
  pointer-events: none !important;
  transition: opacity 400ms;
}
.cth-caption.is-out { opacity: 0; }
.cth-bottom {
  position: absolute;
  left: 50%; bottom: calc(12px + var(--safe-b));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 0.6em;
  width: max-content;
  max-width: min(calc(100% - 24px), 46em);
  padding: 0.4em 0.5em 0.4em 1em;
  background: var(--c-panel);
  border: 2px solid rgb(240 231 213 / 0.35);
  border-radius: 8px;
}
.cth-objective { font-weight: 600; }
.cth-objective small { display: block; font-size: 0.875em; font-weight: 400; color: var(--c-body); }
.cth-toasts {
  position: absolute;
  left: 50%; top: calc(64px + var(--safe-t));
  transform: translateX(-50%);
  display: grid;
  gap: 6px;
  justify-items: center;
  width: min(92%, 32em);
  pointer-events: none !important;
}
.cth-toast {
  padding: 0.45em 0.9em;
  background: var(--c-panel);
  border: 2px solid var(--c-gold);
  border-radius: 6px;
  text-align: center;
}
.cth-saved {
  position: absolute;
  right: calc(12px + var(--safe-r)); top: calc(62px + var(--safe-t));
  padding: 0.2em 0.6em;
  font-size: 0.875em;
  color: var(--c-body);
  background: var(--c-panel);
  border-radius: 4px;
  opacity: 0;
  transition: opacity 300ms;
  pointer-events: none !important;
}
.cth-saved.is-on { opacity: 1; }
.cth-fade {
  position: absolute; inset: 0;
  background: #0b0a09;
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
  border: 2px solid rgb(240 231 213 / 0.6);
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
.cth--touch .cth-bottom { bottom: calc(8px + var(--safe-b)); max-width: calc(100% - 300px - var(--safe-l) - var(--safe-r)); }
.cth--touch .cth-canvas { cursor: default; }

/* ---------- focus panel ---------- */
.cth-focus {
  position: absolute;
  left: 0; right: 0; bottom: 0;
  padding: 10px calc(14px + var(--safe-r)) calc(12px + var(--safe-b)) calc(14px + var(--safe-l));
  background: var(--c-panel);
  border-top: 3px solid var(--c-red);
  display: grid;
  gap: 8px;
}
.cth-focus-head { display: flex; align-items: center; gap: 0.6em; }
.cth-focus-title {
  font-family: var(--f-display);
  font-size: 1.3em;
  font-weight: 400;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  margin-right: auto !important;
}
.cth-focus-text { max-width: 60em; user-select: text; -webkit-user-select: text; }
.cth-focus-quote { font-size: 1.15em; font-weight: 600; }
.cth-focus-steps { display: flex; flex-wrap: wrap; gap: 8px; }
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
  padding: calc(12px + var(--safe-t)) calc(12px + var(--safe-r)) calc(12px + var(--safe-b)) calc(12px + var(--safe-l));
  background: rgb(11 10 9 / 0.78);
  pointer-events: auto;
  overflow: auto;
}
.cth-modal--clear { background: rgb(11 10 9 / 0.35); }
.cth-card {
  width: min(100%, 34em);
  max-height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 1.1em 1.25em;
  background: var(--c-ink);
  border: 3px solid var(--c-cream);
  border-radius: 10px;
  box-shadow: 6px 6px 0 var(--c-red);
  display: grid;
  gap: 0.8em;
}
.cth-card--wide { width: min(100%, 44em); }
.cth-card h2 {
  font-family: var(--f-display);
  font-size: 1.9em;
  font-weight: 400;
  line-height: 1.05;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}
.cth-card h3 { font-size: 1em; font-weight: 700; color: var(--c-gold); text-transform: uppercase; letter-spacing: 0.06em; }
.cth-card p { color: var(--c-body); }
.cth-card .cth-strong { color: var(--c-cream); font-weight: 600; }
.cth-note { font-size: 0.875em; color: var(--c-muted) !important; }
.cth-row { display: flex; flex-wrap: wrap; gap: 0.6em; }
.cth-stack { display: grid; gap: 0.5em; }
.cth-stack .cth-btn { width: 100%; text-align: left; }
.cth-head { display: flex; align-items: center; gap: 0.6em; }
.cth-head h2 { margin-right: auto !important; }

.cth-stations { display: grid; gap: 0.5em; grid-template-columns: repeat(auto-fill, minmax(13em, 1fr)); }
.cth-stations li { display: grid; gap: 0.35em; align-content: start; }
.cth-stations .cth-btn { width: 100%; text-align: left; }
.cth-stations .cth-btn--sub { font-weight: 400; border-style: dashed; padding-left: 1.4em; }

.cth-check { display: grid; gap: 0.35em; }
.cth-check li {
  display: grid;
  grid-template-columns: 1.6em 1fr auto;
  align-items: baseline;
  gap: 0.4em;
  padding: 0.35em 0.5em;
  border: 1px solid rgb(240 231 213 / 0.25);
  border-radius: 6px;
  color: var(--c-cream);
}
.cth-check li[data-status='locked'] { color: var(--c-muted); }
.cth-check li[data-status='done'] { border-color: var(--c-gold); }
.cth-check .cth-mark { font-weight: 700; }
.cth-check .cth-state { font-size: 0.875em; color: var(--c-body); }

.cth-field { display: grid; gap: 0.25em; }
.cth-field--inline { grid-template-columns: auto 1fr; align-items: center; gap: 0.7em; min-height: 44px; }
.cth-field label { color: var(--c-cream); }
.cth input[type='range'] { width: 100%; min-height: 44px; accent-color: var(--c-red); }
.cth input[type='checkbox'] { width: 24px; height: 24px; accent-color: var(--c-red); }
.cth select {
  min-height: 44px;
  padding: 0.3em 0.6em;
  font: inherit;
  color: var(--c-cream);
  background: var(--c-ink-2);
  border: 2px solid var(--c-cream);
  border-radius: 6px;
}
.cth fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: 0.6em; min-width: 0; }
.cth legend { padding: 0; margin-bottom: 0.3em; font-weight: 700; color: var(--c-gold); text-transform: uppercase; letter-spacing: 0.06em; }

/* ---------- end card ---------- */
.cth-end {
  position: absolute; inset: 0;
  width: auto; max-width: none; max-height: none;
  margin: 0; padding: 0;
  display: block;
  overflow: hidden;
  background: #0b0a09;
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
  display: grid; gap: 0.6em;
}
.cth-end-route {
  font-family: var(--f-display);
  font-size: 1.25em;
  letter-spacing: 0.04em;
  color: var(--c-gold);
}
.cth-end-tasks { display: flex; flex-wrap: wrap; gap: 0.3em 0.4em; }
.cth-end-tasks li {
  padding: 0.1em 0.55em;
  font-size: 0.8em;
  color: var(--c-cream);
  background: rgb(19 18 17 / 0.72);
  border: 1px solid rgb(240 231 213 / 0.4);
  border-radius: 3px;
}
.cth-end-tasks li::before { content: '\\2713\\00a0'; color: var(--c-gold); }
.cth-end-actions { justify-content: flex-start; }
@media (max-width: 700px) {
  .cth-end-title { max-width: 86%; }
  .cth-end-info { width: calc(100% - 8vw); }
}
@media (max-height: 460px) {
  .cth-end-title { font-size: clamp(1.6rem, 6vw, 3rem); top: calc(4vh + var(--safe-t)); }
  .cth-end-info { gap: 0.35em; bottom: calc(3vh + var(--safe-b)); }
  .cth-end-route { font-size: 1em; }
  .cth-end-tasks li { font-size: 0.68em; padding: 0 0.4em; }
}

/* ---------- loading and failure ---------- */
.cth-progress { width: 100%; height: 12px; accent-color: var(--c-red); }
.cth-muted { color: var(--c-muted); font-size: 0.875em; text-align: center; }
.cth-status { position: absolute; inset: 0; display: grid; place-items: center; padding: 16px; background: #0b0a09; }

/* ---------- wash mode ---------- */
.cth-wash { position: absolute; inset: 0; pointer-events: none; overflow: hidden; --wash-pb: 0px; --wash-pr: 0px; }
.cth-wash-hand {
  position: absolute;
  right: calc(var(--wash-pr) - 36px);
  bottom: calc(var(--wash-pb) - 44px);
  width: clamp(210px, 32vw, 400px);
  transform-origin: 85% 100%;
  will-change: transform;
}
.cth-wash-hand img { display: block; width: 100%; height: auto; pointer-events: none; filter: drop-shadow(0 6px 10px rgb(0 0 0 / 0.55)); }
.cth-wash-ring {
  position: absolute; left: 0; top: 0;
  width: 46px; height: 46px; margin: -23px 0 0 -23px;
  border: 3px solid var(--c-cream);
  border-radius: 50%;
  color: var(--c-cream);
  box-shadow: 0 0 0 2px rgb(11 10 9 / 0.6);
  transition: border-color 120ms, background-color 120ms, color 120ms;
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
  font-family: var(--f-display);
  font-size: 1.25em;
  text-transform: uppercase;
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
.cth-wash-zones { display: grid; grid-template-columns: repeat(auto-fit, minmax(15em, 1fr)); gap: 4px 14px; }
.cth-wash-zones li { display: flex; align-items: center; gap: 0.5em; }
.cth-wash-clean { flex: 1 1 auto; text-align: left; padding: 0.3em 0.7em; }
.cth-wash-pct { min-width: 3.2em; text-align: right; font-variant-numeric: tabular-nums; color: var(--c-body); }
.cth-wash-tick { width: 1.1em; color: transparent; font-weight: 700; }
.cth-wash-zones li[data-state='active'] .cth-wash-pct { color: var(--c-cream); }
.cth-wash-zones li[data-state='done'] .cth-wash-pct, .cth-wash-zones li[data-state='done'] .cth-wash-tick { color: var(--c-gold); }
@media (max-height: 450px) and (orientation: landscape) {
  .cth-wash-zones { grid-template-columns: 1fr; gap: 2px; }
  .cth-wash-clean { padding: 0.15em 0.5em; font-size: 0.9em; }
  .cth-wash-spray { width: 96px; height: 96px; }
  .cth-wash-hand { width: clamp(150px, 24vw, 240px); }
}

/* ---------- reduced motion ---------- */
.cth--rm *, .cth--rm *::before, .cth--rm *::after { transition: none !important; animation: none !important; }

@media (max-height: 460px) {
  .cth-title { font-size: 1.1em; }
  .cth-card { padding: 0.8em 1em; gap: 0.6em; }
  .cth-card h2 { font-size: 1.5em; }
  .cth-stick { width: 104px; height: 104px; }
  .cth-interact { width: 80px; height: 80px; }
}
/* Short landscape screens: the focus panel becomes a slim right column so the centre of the view stays clear. */
@media (max-height: 450px) and (orientation: landscape) {
  .cth-focus {
    left: auto; top: calc(60px + var(--safe-t)); bottom: 0; right: 0;
    width: min(38vw, 340px);
    padding: 8px calc(12px + var(--safe-r)) calc(10px + var(--safe-b)) 12px;
    border-top: 0;
    border-left: 3px solid var(--c-red);
    align-content: start;
    overflow-y: auto;
    overscroll-behavior: contain;
    gap: 6px;
  }
  .cth-focus-title { font-size: 1.1em; }
  .cth-focus-steps { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 4px; }
  .cth-focus-steps > * { flex: 0 0 auto; }
}
@media (max-width: 700px) {
  .cth-title { display: none; }
  .cth-top { justify-content: flex-end; }
}
${OIL_CSS}
${S2_CSS}
${SVC_CSS}
${DE_CSS}
${DP_CSS}
${PACK_CSS}
`;
