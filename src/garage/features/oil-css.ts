/* Styles of the oil task: tool tray, gauge, step row, target marker, hand sprite, comic pops. Scoped under .cth. */
export const OIL_CSS = /* css */ `
/* ---------- notebook: steps of a task in progress ---------- */
.cth-check .cth-sub { grid-column: 1 / -1; display: grid; gap: 0.25em; padding-left: 1.2em; }
.cth-check .cth-sub li { padding: 0.15em 0.4em; font-size: 0.9375em; }

/* ---------- oil task ---------- */
.oil-fx { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 1; }
.oil-fx[hidden] { display: none; }
.oil-target {
  position: absolute; left: 0; top: 0;
  width: 76px; height: 76px; margin: -38px 0 0 -38px;
  will-change: transform;
  opacity: 0; transition: opacity 150ms;
}
.oil-target.is-on { opacity: 1; }
.oil-target svg { width: 100%; height: 100%; overflow: visible; }
.oil-target .oil-ring { fill: none; stroke: var(--c-gold); stroke-width: 3; stroke-dasharray: 5 6; opacity: 0.9; }
.oil-target .oil-arc { fill: none; stroke: var(--c-gold); stroke-width: 6; stroke-linecap: round; opacity: 0; }
.oil-target.is-turn .oil-arc { opacity: 1; }
.oil-target .oil-arrow { color: var(--c-gold); }
.oil-target .oil-head { fill: var(--c-gold); }
.oil-target:not(.is-turn) .oil-arrow { display: none; }
.oil-target.is-hint .oil-ring { stroke-width: 5; stroke-dasharray: none; }
.oil-target.is-nudge { animation: oil-nudge 420ms ease-out; }
@keyframes oil-nudge { 0% { transform: var(--oil-t) scale(1); } 40% { transform: var(--oil-t) scale(1.3); } 100% { transform: var(--oil-t) scale(1); } }
.oil-hand {
  position: absolute; left: 0; top: 0;
  transform-origin: 0 0;
  opacity: 0; transition: opacity 150ms;
  will-change: transform;
  filter: drop-shadow(0 6px 8px rgb(0 0 0 / 0.45));
}
.oil-hand.is-on { opacity: 1; }
.oil-hand img { display: block; width: 100%; height: auto; user-select: none; -webkit-user-drag: none; }
.oil-pop {
  position: absolute; left: 0; top: 0;
  font-family: var(--f-display);
  font-size: clamp(1.7rem, 4.4vmin, 2.8rem);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--c-gold);
  -webkit-text-stroke: 2px var(--c-ink);
  paint-order: stroke fill;
  text-shadow: 3px 3px 0 var(--c-red);
  white-space: nowrap;
  will-change: transform, opacity;
}

.oil-board { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; }
.oil-gauge { display: grid; gap: 3px; min-width: 170px; flex: 0 1 210px; }
.oil-gauge-label { display: flex; justify-content: space-between; gap: 8px; font-size: 0.8125em; color: var(--c-body); white-space: nowrap; }
.oil-gauge-bar {
  position: relative; height: 16px;
  border: 2px solid var(--c-cream); border-radius: 4px;
  background: #0d0c0b; overflow: hidden;
}
.oil-gauge-band { position: absolute; top: 0; bottom: 0; background: rgb(242 202 70 / 0.28); border-left: 2px solid var(--c-gold); border-right: 2px solid var(--c-gold); }
.oil-gauge-fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: linear-gradient(#c8832a, #7a4a12); }
.oil-gauge.is-full .oil-gauge-bar { border-color: var(--c-gold); }
.oil-steps { display: flex; gap: 5px; align-items: center; }
.oil-steps li { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--c-muted); }
.oil-steps li[data-state='done'] { background: var(--c-gold); border-color: var(--c-gold); }
.oil-steps li[data-state='current'] { border-color: var(--c-cream); background: var(--c-red); transform: scale(1.25); }
.oil-tray { display: flex; flex-wrap: wrap; gap: 6px; align-items: stretch; }
.oil-chip {
  appearance: none; display: grid; justify-items: center; align-content: center; gap: 1px;
  width: 64px; min-height: 58px; padding: 3px 2px;
  border: 2px solid rgb(240 231 213 / 0.55); border-radius: 6px;
  background: var(--c-ink-2); color: var(--c-cream);
  font: inherit; font-size: 0.75em; line-height: 1.1; font-weight: 600; text-align: center;
  cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none;
}
.oil-chip svg { width: 32px; height: 32px; fill: currentColor; pointer-events: none; }
.oil-chip:hover { border-color: var(--c-gold); }
.oil-chip:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.oil-chip.is-next { border-color: var(--c-gold); box-shadow: 0 0 0 3px rgb(242 202 70 / 0.35); }
.oil-chip.is-held { opacity: 0.35; }
.oil-chip.is-old { color: #a38b6d; }
.oil-chip[hidden] { display: none; }
.oil-chip.is-pop { animation: oil-chip-in 260ms ease-out; }
@keyframes oil-chip-in { 0% { transform: scale(0.5); } 60% { transform: scale(1.12); } 100% { transform: scale(1); } }
.oil-match {
  display: flex; align-items: center; gap: 8px; max-width: 100%; min-width: 0; overflow-wrap: anywhere;
  padding: 4px 8px; border: 2px dashed var(--c-gold); border-radius: 6px;
  font-size: 0.8125em; color: var(--c-cream);
}
.oil-match svg { width: 36px; height: 36px; fill: var(--c-gold); }
.cth-btn[aria-disabled='true'] { opacity: 0.55; cursor: default; }
.oil-hold { min-width: 8em; touch-action: none; }
.oil-hold.is-down { background: var(--c-red-deep); border-color: var(--c-gold); }
.cth--rm .oil-chip.is-pop, .cth--rm .oil-target.is-nudge { animation: none; }
@media (max-height: 450px) and (orientation: landscape) {
  .oil-chip { width: 48px; min-height: 48px; font-size: 0.6875em; }
  .oil-chip svg { width: 22px; height: 22px; }
  .oil-board { gap: 4px 8px; }
  .oil-gauge { flex: 1 1 130px; min-width: 120px; }
  .oil-steps li { width: 9px; height: 9px; border-width: 1.5px; }
  .oil-tray { gap: 4px; }
  .oil-match svg { width: 24px; height: 24px; }
  .oil-match { padding: 2px 6px; }
  /* Thumb reach: the hold button floats at the bottom left of the view, away from the panel. */
  .oil-hold { position: fixed; left: calc(16px + var(--safe-l)); bottom: calc(16px + var(--safe-b)); min-width: 9em; min-height: 56px; z-index: 5; background: var(--c-ink); }
  /* The panel scrolls in this layout: keep the main button in view at the bottom. */
  .cth-focus:has(.oil-board) .cth-focus-steps { position: sticky; bottom: 0; z-index: 2; background: var(--c-panel); padding: 4px 0 8px; }
  .cth-focus:has(.oil-board) .cth-focus-text { font-size: 0.875em; line-height: 1.3; }
}
`;
