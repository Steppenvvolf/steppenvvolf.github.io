/*
 * Styles of the feedback layer (feedback.ts). Every element is placed with the CSS `translate`
 * property and animated through WAAPI on scale / opacity / translate, so nothing here fights the
 * inline transforms of the task markers. The cursor states come from feedback-math cursorFor.
 */
const TURN_CURSOR =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'%3E%3Cpath d='M21 9.5A8.5 8.5 0 1 0 22.5 15' fill='none' stroke='%23131211' stroke-width='5' stroke-linecap='round'/%3E%3Cpath d='M21 9.5A8.5 8.5 0 1 0 22.5 15' fill='none' stroke='%23f0e7d5' stroke-width='2.5' stroke-linecap='round'/%3E%3Cpath d='M23.5 3.5 22 11l-7-2.5z' fill='%23f0e7d5' stroke='%23131211' stroke-width='1.2' stroke-linejoin='round'/%3E%3C/svg%3E\") 14 14";

export const FB_CSS = /* css */ `
/* ---------- feedback: cursor states (one meaning each, the same everywhere) ---------- */
.cth-canvas[data-cursor="default"] { cursor: default; }
.cth-canvas[data-cursor="pointer"] { cursor: pointer; }
.cth-canvas[data-cursor="grab"] { cursor: grab; }
.cth-canvas[data-cursor="grab"]:active,
.cth-canvas[data-cursor="grabbing"] { cursor: grabbing; }
.cth-canvas[data-cursor="turn"] { cursor: ${TURN_CURSOR}, grabbing; }
.cth-canvas[data-cursor="blocked"] { cursor: not-allowed; }
/* While a part or a turn is held the cursor keeps its state over the panel and the tray too. */
.cth[data-fb-hold="grabbing"], .cth[data-fb-hold="grabbing"] * { cursor: grabbing !important; }
.cth[data-fb-hold="turn"], .cth[data-fb-hold="turn"] * { cursor: ${TURN_CURSOR}, grabbing !important; }
.cth[data-fb-hold="blocked"], .cth[data-fb-hold="blocked"] * { cursor: not-allowed !important; }

/* ---------- feedback: the layer and its pooled elements ---------- */
.cth-hud > .fb-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.fb-layer > * { position: absolute; left: 0; top: 0; pointer-events: none; will-change: translate, opacity; }
.fb-ring {
  width: 44px; height: 44px; margin: -22px 0 0 -22px;
  border: 2px solid var(--c-gold); border-radius: 50%;
  box-shadow: 0 0 0 1px rgb(19 18 17 / 0.45);
  opacity: 0;
}
.fb-ring.is-big { width: 72px; height: 72px; margin: -36px 0 0 -36px; border-width: 3px; }
.fb-glint {
  width: 26px; height: 26px; margin: -13px 0 0 -13px;
  background: var(--c-cream);
  clip-path: polygon(50% 0, 60% 40%, 100% 50%, 60% 60%, 50% 100%, 40% 60%, 0 50%, 40% 40%);
  filter: drop-shadow(0 0 4px var(--c-gold));
  opacity: 0;
}
.fb-dot { margin: -4px 0 0 -4px; border-radius: 50%; opacity: 0; }
.fb-dot--dust { background: rgb(214 202 180 / 0.55); filter: blur(1px); }
.fb-dot--drip { background: rgb(58 40 14 / 0.9); border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%; }
.fb-tip {
  margin: 0; padding: var(--sp-1) var(--sp-2);
  max-width: 16rem;
  background: var(--c-panel); color: var(--c-cream);
  border: 1px solid var(--c-line); border-radius: var(--r-ctl);
  font: 600 var(--t-label) / 1.25 var(--f-body);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  opacity: 0; transition: opacity 120ms ease-out;
}
.fb-tip.is-on { opacity: 1; }
.fb-turn { width: 40px; height: 40px; margin: -20px 0 0 -20px; opacity: 0; transition: opacity 140ms ease-out; }
.fb-turn.is-on { opacity: 1; }
.fb-turn svg { width: 100%; height: 100%; overflow: visible; }
.fb-turn-track { fill: none; stroke: rgb(19 18 17 / 0.55); stroke-width: 6; }
.fb-turn-arc { fill: none; stroke: var(--c-gold); stroke-width: 4; stroke-linecap: round; }
.fb-shadow {
  width: 54px; height: 16px; margin: -8px 0 0 -27px;
  border-radius: 50%;
  background: radial-gradient(closest-side, rgb(0 0 0 / 0.4), transparent);
  opacity: 0; transition: opacity 120ms ease-out;
}
.fb-shadow.is-on { opacity: 1; }
.fb-shadow.is-near { background: radial-gradient(closest-side, var(--c-gold-glow), transparent); }

/* ---------- feedback: the task target (hover outline, slot glow) ---------- */
.fb-hot { filter: drop-shadow(0 0 3px var(--c-cream)) drop-shadow(0 0 6px var(--c-gold-glow)); }
.fb-near { filter: drop-shadow(0 0 6px var(--c-gold-glow)); }
.fb-over { filter: drop-shadow(0 0 4px var(--c-cream)) drop-shadow(0 0 10px var(--c-gold)); scale: 1.1; }

/* ---------- feedback: the notebook count ticks up ---------- */
@keyframes fb-tick { 0% { scale: 1; } 35% { scale: 1.12; } 100% { scale: 1; } }
.cth-btn.fb-tick { animation: fb-tick 360ms ease-out; box-shadow: 0 0 0 2px var(--c-gold); }
`;
