/* Styles of the air cleaner and spark plug tasks: tray, step dots, side by side card, cylinder buttons, markers, hand sprite, pops. Scoped under .cth. */
export const SVC_CSS = /* css */ `
.svc-fx { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.svc-fx[hidden] { display: none; }
.svc-target {
  position: absolute; left: 0; top: 0;
  width: 76px; height: 76px; margin: -38px 0 0 -38px;
  will-change: transform;
  opacity: 0; transition: opacity var(--m-fast);
}
.svc-target.is-on { opacity: 1; }
.svc-target svg { width: 100%; height: 100%; overflow: visible; }
.svc-target .svc-ring { fill: none; stroke: var(--c-gold); stroke-width: 3; stroke-dasharray: 5 6; opacity: 0.9; }
.svc-target .svc-arc { fill: none; stroke: var(--c-gold); stroke-width: 6; stroke-linecap: round; opacity: 0; }
.svc-target.is-turn .svc-arc { opacity: 1; }
.svc-target .svc-arrow { color: var(--c-gold); }
.svc-target .svc-head { fill: var(--c-gold); }
.svc-target:not(.is-turn) .svc-arrow { display: none; }
.svc-target.is-hint .svc-ring { stroke-width: 5; stroke-dasharray: none; }
.svc-target.is-nudge { animation: svc-nudge var(--m-slow) var(--ease-out); }
@keyframes svc-nudge { 0% { transform: var(--svc-t) scale(1); } 40% { transform: var(--svc-t) scale(1.3); } 100% { transform: var(--svc-t) scale(1); } }
.svc-hand {
  position: absolute; left: 0; top: 0;
  transform-origin: 0 0;
  opacity: 0; transition: opacity var(--m-fast);
  will-change: transform;
  filter: drop-shadow(0 6px 8px rgb(0 0 0 / 0.45));
}
.svc-hand.is-on { opacity: 1; }
.svc-hand img { display: block; width: 100%; height: auto; user-select: none; -webkit-user-drag: none; }
.svc-pop {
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
.svc-board { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-4); }
.svc-rows { display: grid; gap: var(--sp-1); }
.svc-steps { display: flex; gap: 5px; align-items: center; }
.svc-steps li { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--c-muted); }
.svc-steps li[data-state='done'] { background: var(--c-gold); border-color: var(--c-gold); }
.svc-steps li[data-state='current'] { border-color: var(--c-cream); background: var(--c-red); transform: scale(1.25); }
.svc-cyls { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
/* Cylinder buttons are .cth-btn buttons. */
.svc-cyl { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-1) var(--sp-3); font-size: var(--t-label); }
.svc-cyl b { font-weight: 700; color: var(--c-body); }
.svc-cyl.is-active { border-color: var(--c-gold); box-shadow: 0 0 0 3px var(--c-gold-glow); }
.svc-cyl.is-done b { color: var(--c-gold); }
.svc-tray { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: stretch; }
/* Tool tiles are .cth-btn--tile buttons; this is only what is specific to dragging them. */
.svc-chip { min-width: 68px; cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; }
.svc-chip svg { width: 36px; height: 36px; fill: currentColor; pointer-events: none; transition: transform var(--m-base) var(--ease-out); }
.svc-chip.is-next { border-color: var(--c-gold); box-shadow: 0 0 0 3px var(--c-gold-glow); }
.svc-chip.is-worn { color: var(--c-body); }
.svc-chip[hidden] { display: none; }
.svc-chip.is-pop { animation: svc-chip-in var(--m-base) var(--ease-out); }
@keyframes svc-chip-in { 0% { transform: scale(0.5); } 60% { transform: scale(1.12); } 100% { transform: scale(1); } }
.svc-compare {
  display: flex; align-items: center; gap: var(--sp-3); max-width: 100%; min-width: 0;
  padding: var(--sp-1) var(--sp-2); border: 2px dashed var(--c-gold); border-radius: var(--r-ctl);
  font-size: var(--t-label); color: var(--c-cream);
}
.svc-compare[hidden] { display: none; }
.svc-compare figure { margin: 0; display: grid; justify-items: center; gap: 2px; }
.svc-compare svg { width: 54px; height: 54px; fill: currentColor; }
.svc-compare p { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.svc-chip.is-flip svg { transform: rotate(180deg); }
.svc-compare .is-old svg { color: var(--c-body); }
.svc-compare .is-new svg { color: var(--c-cream); }
.cth--rm .svc-chip svg { transition: none; }
.cth--rm .svc-chip.is-pop, .cth--rm .svc-target.is-nudge { animation: none; }
@media (max-height: 450px) and (orientation: landscape) {
  .svc-chip { min-width: 56px; }
  .svc-chip svg { width: 24px; height: 24px; }
  .svc-board { gap: var(--sp-1) var(--sp-2); }
  .svc-steps li { width: 9px; height: 9px; border-width: 1.5px; }
  .svc-tray { gap: var(--sp-1); }
  .svc-cyl { padding: var(--sp-1) var(--sp-2); }
  .svc-compare svg { width: 28px; height: 28px; }
  .svc-compare figcaption { display: none; }
  .svc-compare { padding: 2px var(--sp-2); gap: var(--sp-2); line-height: 1.2; }
  .svc-cyls { gap: var(--sp-1); }
  /* The counts on the cylinder buttons say the same as the dots: save the row in this tight layout. */
  .svc-cyls:not([hidden]) ~ .svc-rows { display: none; }
}
`;
