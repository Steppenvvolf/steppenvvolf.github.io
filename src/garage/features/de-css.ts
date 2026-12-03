/* Styles of the dry and equip features: drying HUD, cloth pads, rack chips, mount rings. Scoped under .cth. */
export const DE_CSS = /* css */ `
/* ---------- drying HUD ---------- */
.de-dry {
  position: absolute; left: calc(12px + var(--safe-l)); top: calc(54px + var(--safe-t));
  z-index: 2; width: min(15.5em, calc(100% - 24px));
  display: grid; gap: var(--sp-2); padding: var(--sp-2) var(--sp-3);
  background: var(--c-panel); border: 2px solid var(--c-cream); border-left: 5px solid var(--c-red);
  border-radius: var(--r-panel); color: var(--c-cream); font-size: var(--t-small); line-height: 1.2;
}
.de-dry[hidden] { display: none; }
.cth[data-mode='menu'] .de-dry { display: none; }
.de-dry-row { display: flex; justify-content: space-between; gap: var(--sp-3); align-items: baseline; }
.de-dry-title { font-family: var(--f-display); letter-spacing: 0.04em; text-transform: uppercase; font-size: var(--t-lead); }
.de-dry-time { font-variant-numeric: tabular-nums; color: var(--c-gold); white-space: nowrap; }
.de-dry-bar { height: 10px; border: 2px solid var(--c-cream); border-radius: var(--r-ctl); background: var(--c-ink-3); overflow: hidden; }
.de-dry-fill { display: block; height: 100%; width: 100%; background: linear-gradient(90deg, #8a1f12, #e0502a 60%, #f2ca46); transform: scaleX(0); transform-origin: 0 50%; transition: transform var(--m-base) linear; }
.de-dry[data-state='done'] .de-dry-bar { border-color: var(--c-gold); }
.de-dry-actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.de-dry-actions .cth-btn { padding: var(--sp-1) var(--sp-3); font-size: var(--t-small); }
.de-dry-actions [hidden] { display: none; }
.cth[data-mode='focus'] .de-dry { top: calc(62px + var(--safe-t)); }

/* ---------- cloth wipe ---------- */
.de-fx { z-index: 1; }
.de-pad {
  position: absolute; left: 0; top: 0; border-radius: 50%;
  display: grid; place-items: center; will-change: transform;
}
.de-pad[hidden] { display: none; }
.de-pad-ring {
  position: absolute; inset: 0; border-radius: 50%;
  border: 4px dashed var(--c-gold);
  background: conic-gradient(rgb(242 202 70 / 0.55) calc(var(--de-p, 0) * 360deg), rgb(242 202 70 / 0.12) 0);
  animation: de-pad-pulse 1.1s ease-in-out infinite;
}
.de-pad-check { position: relative; font-size: 2.2rem; color: var(--c-gold); opacity: 0; -webkit-text-stroke: 2px var(--c-ink); paint-order: stroke fill; }
.de-pad.is-done .de-pad-ring { border-style: solid; animation: none; background: rgb(242 202 70 / 0.25); }
.de-pad.is-done .de-pad-check { opacity: 1; }
@keyframes de-pad-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.08); } }
.de-cloth {
  position: absolute; left: 0; top: 0; width: 150px; margin: -52px 0 0 -75px;
  opacity: 0; transition: opacity var(--m-fast); will-change: transform;
  filter: drop-shadow(0 6px 8px rgb(0 0 0 / 0.45));
}
.de-cloth.is-on { opacity: 1; }
.de-cloth svg { display: block; width: 100%; height: auto; }
.cth--rm .de-pad-ring { animation: none; }
@media (max-height: 450px) and (orientation: landscape) {
  .de-dry { top: calc(62px + var(--safe-t)); padding: var(--sp-1) var(--sp-2); width: min(13em, 36vw); }
  .de-cloth { width: 110px; margin: -38px 0 0 -55px; }
}
/* ---------- equip ---------- */
.eq-board { display: grid; gap: 6px; }
.eq-count { margin: 0; font-size: var(--t-label); color: var(--c-body); }
.eq-fast { margin: 0; font-size: var(--t-label); color: var(--c-gold); }
.eq-fast[hidden] { display: none; }
.eq-chip[data-side='left'] { border-left: 6px solid var(--c-gold); }
.eq-chip[data-side='right'] { border-right: 6px solid var(--c-gold); }
.eq-chip.is-selected { border-color: var(--c-gold); box-shadow: 0 0 0 3px var(--c-gold-glow); }
.eq-chip.is-locked { color: var(--c-body); border-style: dashed; }
.eq-fx { pointer-events: none; }
/* The overlay holds focusable buttons: a browser may scroll a hidden-overflow box to show a focused child, and every ring and marker would slide. clip cannot be scrolled. */
.eq-fx, .de-fx { overflow: clip; }
.eq-mount {
  position: absolute; left: 0; top: 0; width: 64px; height: 64px; margin: -32px 0 0 -32px;
  display: grid; place-items: center; border-radius: 50%; padding: 0;
  border: 4px dashed var(--c-cream); background: rgb(19 18 17 / 0.45); color: var(--c-cream);
  font-family: var(--f-display); font-size: var(--t-label); letter-spacing: 0.06em;
  pointer-events: auto; cursor: pointer; will-change: transform; touch-action: manipulation;
}
.eq-mount[hidden] { display: none; }
.eq-mount.is-correct { border-color: var(--c-gold); color: var(--c-gold); box-shadow: 0 0 0 4px rgb(242 202 70 / 0.28); }
.eq-mount.is-hint { animation: eq-mount-pulse 0.9s ease-in-out infinite; }
.eq-mount:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 3px; }
.eq-mount-side { pointer-events: none; text-shadow: 0 0 4px var(--c-ink), 0 0 2px var(--c-ink); }
@keyframes eq-mount-pulse { 0%, 100% { scale: 1; } 50% { scale: 1.18; } }
.eq-check { position: absolute; width: 74px; height: 74px; margin: -37px 0 0 -37px; pointer-events: none; }
.eq-check svg { width: 100%; height: 100%; display: block; }
.cth--rm .eq-mount.is-hint { animation: none; }
@media (max-height: 450px) and (orientation: landscape) {
  .eq-mount { width: 52px; height: 52px; margin: -26px 0 0 -26px; }
  .eq-board { gap: 3px; }
}
`;
