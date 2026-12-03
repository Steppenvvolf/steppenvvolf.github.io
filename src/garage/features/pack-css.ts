/* Styles of the packing overlay, the flask and route choosers and the comic pop. Scoped under .cth, class prefix pk-. */
export const PACK_CSS = /* css */ `
.cth[data-pack-open] .cth-focus { display: none; }
.pk {
  --pk-cell: 48px;
  --pk-wood: #5a4030;
  --pk-wood-deep: #2a2019;
  --pk-steel: #4b4a45;
  position: absolute;
  right: calc(10px + var(--safe-r)); top: calc(56px + var(--safe-t)); bottom: calc(10px + var(--safe-b));
  width: min(610px, 56vw);
  display: grid; grid-template-rows: auto minmax(0, 1fr);
  gap: var(--sp-2);
  padding: var(--sp-3);
  background: var(--c-panel);
  border: 2px solid var(--c-line);
  border-top: 3px solid var(--c-red);
  border-radius: var(--r-panel);
  color: var(--c-cream);
  overflow: hidden;
  z-index: 3;
  -webkit-user-select: none; user-select: none;
}
.pk-head { display: flex; align-items: center; gap: var(--sp-3); }
.pk-title { margin: 0 auto 0 0; font-family: var(--f-display); font-weight: 400; font-size: var(--t-h3); line-height: 1.1; letter-spacing: 0.03em; text-transform: uppercase; }
.pk-count { font-size: var(--t-meta); color: var(--c-muted); font-variant-numeric: tabular-nums; }
.pk-scroll { overflow-y: auto; overscroll-behavior: contain; display: grid; gap: var(--sp-3); align-content: start; padding-right: 2px; }
.pk-cols { display: grid; gap: var(--sp-3); }
.pk-left, .pk-right { display: grid; gap: var(--sp-2); align-content: start; min-width: 0; }
.pk-bags { display: flex; gap: var(--sp-3); flex-wrap: wrap; }
.pk-zone { display: grid; gap: var(--sp-1); }
.pk-zone h3, .pk-sec h3 { margin: 0; font-size: var(--t-label); font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--c-muted); display: flex; gap: var(--sp-2); align-items: baseline; }
.pk-zone h3 em { font-style: normal; color: var(--c-gold); font-variant-numeric: tabular-nums; }
.pk-grid {
  position: relative;
  display: grid;
  width: calc(var(--pk-cols) * var(--pk-cell)); height: calc(var(--pk-rows) * var(--pk-cell));
  grid-template-columns: repeat(var(--pk-cols), var(--pk-cell));
  grid-template-rows: repeat(var(--pk-rows), var(--pk-cell));
  border: 3px solid var(--pk-wood); border-radius: var(--r-panel);
  background: var(--pk-wood-deep);
  box-shadow: inset 0 0 0 2px var(--c-ink);
  box-sizing: content-box;
}
.pk-zone[data-zone='rack'] .pk-grid { border-color: var(--pk-steel); background: var(--c-ink-2); }
.pk-zone.is-locked .pk-grid { border-style: dashed; }
.pk-zone.is-locked h3 { color: var(--c-muted); }
.pk-cell {
  appearance: none; margin: 0; padding: 0; border: 1px dashed rgb(240 231 213 / 0.18);
  background: transparent; color: inherit; cursor: pointer; min-width: 0; min-height: 0;
  position: relative;
}
.pk-cell:focus-visible { outline: 3px solid var(--c-gold); outline-offset: -3px; }
.pk-cell.is-open { background: var(--c-gold-tint); border-color: rgb(242 202 70 / 0.5); }
.pk-cell.is-ok { background: rgb(127 212 112 / 0.45); border: 1px solid var(--c-ok-ink); }
.pk-cell.is-bad { background: rgb(163 154 139 / 0.4); border: 1px solid var(--c-muted); }
.pk-cell.is-cursor::after { content: ''; position: absolute; inset: 2px; border: 2px solid var(--c-gold); border-radius: var(--r-ctl); pointer-events: none; }
.pk-layer { position: absolute; inset: 0; pointer-events: none; }
.pk-placed {
  position: absolute; pointer-events: auto; touch-action: none; cursor: grab;
  appearance: none; margin: 0; padding: 2px; box-sizing: border-box;
  background: linear-gradient(160deg, #4b3a2e, #33281f);
  border: 2px solid #8a6d4f; border-radius: var(--r-panel);
  display: grid; place-items: center; color: var(--c-cream);
  transform-origin: 50% 100%;
}
.pk-placed { overflow: hidden; min-width: 0; min-height: 0; }
.pk-placed img { position: absolute; inset: 3px; width: calc(100% - 6px); height: calc(100% - 6px); object-fit: contain; pointer-events: none; display: block; }
.pk-placed[data-essential='true'] { border-color: #c9a35a; }
.pk-placed.is-selected { border-color: var(--c-gold); box-shadow: 0 0 0 3px var(--c-gold-glow); }
.pk-placed:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 1px; }
.pk-placed.is-settle { animation: pk-settle var(--m-slow) var(--ease-out); }
@keyframes pk-settle { 0% { transform: scale(1.18, 0.7); } 55% { transform: scale(0.94, 1.1); } 100% { transform: scale(1); } }
.pk-shake { animation: pk-shake var(--m-base); }
@keyframes pk-shake { 20% { transform: translateX(-4px); } 50% { transform: translateX(4px); } 80% { transform: translateX(-2px); } }
.pk-sec { display: grid; gap: var(--sp-1); }
.pk-chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
/* Shelf item: a tile with its name under it (13 px, two lines). */
.pk-chip {
  appearance: none; position: relative; margin: 0; padding: var(--sp-1) 2px;
  width: 72px; box-sizing: border-box;
  display: grid; grid-template-rows: 48px auto; justify-items: center; gap: 2px;
  background: var(--c-ink-2); border: 2px solid var(--c-line-strong); border-radius: var(--r-ctl);
  color: var(--c-cream); cursor: grab; touch-action: none; font: inherit;
}
.pk-chip img { width: 100%; height: 100%; object-fit: contain; display: block; pointer-events: none; }
.pk-chip[data-kind='optional'] { border-style: dashed; }
.pk-chip.is-selected { border-color: var(--c-gold); background: var(--c-gold-tint); box-shadow: 0 0 0 3px var(--c-gold-glow); border-style: solid; }
.pk-chip.is-done img { opacity: 0.55; }
.pk-chip .pk-tick { position: absolute; right: -4px; top: -6px; width: 20px; height: 20px; border-radius: 50%; background: var(--c-gold); color: var(--c-ink); font-weight: 700; font-size: var(--t-label); line-height: 20px; text-align: center; display: none; }
.pk-chip.is-done .pk-tick { display: block; }
.pk-chip:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.pk-chip .pk-nm { font-size: var(--t-label); font-weight: 600; line-height: 1.2; text-align: center; overflow: hidden; overflow-wrap: break-word; max-width: 100%; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.pk-bar { display: flex; gap: var(--sp-2); flex-wrap: wrap; }
.pk-bar .cth-btn { padding: var(--sp-1) var(--sp-3); font-size: var(--t-small); }
.pk-bar .cth-btn--primary { font-size: var(--t-body); }
.pk-notice { margin: 0; min-height: 2.6em; font-size: var(--t-small); line-height: 1.3; color: var(--c-cream); border-left: 3px solid var(--c-gold); padding: var(--sp-1) var(--sp-2); }
.pk-notice[data-tone='neutral'] { border-color: var(--c-muted); color: var(--c-body); }
.pk-rackrow { display: flex; gap: var(--sp-3); align-items: flex-start; flex-wrap: wrap; }
.pk-strap-text { max-width: 120px; }
.pk-rider { position: relative; width: 104px; height: 108px; flex: none; }
.pk-rider svg { position: absolute; inset: 0; width: 100%; height: 100%; color: var(--pk-wood); }
.pk-slot {
  appearance: none; position: absolute; width: 48px; height: 48px; margin: 0; padding: 2px; box-sizing: border-box;
  background: rgb(19 18 17 / 0.7); border: 2px dashed var(--c-muted); border-radius: 50%;
  color: var(--c-muted); cursor: pointer; touch-action: none; font: inherit; font-size: var(--t-meta);
  display: grid; place-items: center;
}
.pk-slot[data-slot='helmet'] { left: 28px; top: 0; }
.pk-slot[data-slot='gloves'] { left: 56px; top: 56px; }
.pk-slot img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.pk-slot.is-on { border-style: solid; border-color: var(--c-gold); background: #33281f; }
.pk-slot.is-ok { border-color: var(--c-ok-ink); background: rgb(127 212 112 / 0.35); border-style: solid; }
.pk-slot.is-bad { border-color: var(--c-muted); }
.pk-slot.is-open { border-color: var(--c-gold); }
.pk-slot:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.pk-slot-labels { display: grid; gap: var(--sp-1); font-size: var(--t-label); color: var(--c-body); }
.pk-slot-labels b { color: var(--c-cream); }
.pk-bal { display: grid; gap: var(--sp-1); font-size: var(--t-label); color: var(--c-body); }
.pk-bal-bar { position: relative; height: 10px; border-radius: 5px; background: var(--c-ink-2); border: 1px solid var(--pk-wood); }
.pk-bal-bar i { position: absolute; top: -3px; width: 6px; height: 16px; margin-left: -3px; border-radius: 3px; background: var(--c-gold); left: 50%; transition: left var(--m-base) var(--ease-out); }
.pk-bal-bar::before { content: ''; position: absolute; left: 50%; top: 1px; bottom: 1px; width: 1px; background: var(--c-line); }
.pk-strap { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-2); align-items: center; min-width: 0; }
.pk-strap-track { position: relative; width: 52px; height: 92px; border-radius: var(--r-panel); background: var(--c-ink-2); border: 2px solid var(--pk-steel); touch-action: none; }
.pk-strap-line { position: absolute; left: 50%; top: 4px; bottom: 4px; width: 10px; margin-left: -5px; border-radius: 5px; background: var(--c-ink); }
.pk-strap-handle {
  appearance: none; position: absolute; left: 50%; top: 4px; width: 44px; height: 44px; margin: 0 0 0 -22px; padding: 0;
  border-radius: var(--r-ctl); border: 2px solid var(--c-cream); background: var(--c-muted); color: var(--c-ink); font: inherit; font-weight: 700; font-size: var(--t-label); cursor: grab; touch-action: none;
  box-shadow: var(--sh-ctl);
}
.pk-strap:not(.is-ready):not(.is-done) .pk-strap-handle { color: var(--c-ink); cursor: default; }
.pk-strap-handle:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.pk-strap.is-ready .pk-strap-handle { background: var(--c-gold); }
.pk-strap.is-done .pk-strap-handle { background: var(--c-ok-ink); top: calc(100% - 48px); }
.pk-strap p { margin: 0; font-size: var(--t-label); color: var(--c-body); }
.pk-drag { position: fixed; left: 0; top: 0; z-index: 9; pointer-events: none; opacity: 0.95; }
.pk-drag img { width: 100%; height: 100%; object-fit: contain; display: block; filter: drop-shadow(0 6px 6px rgb(0 0 0 / 0.5)); }
.pk-pop {
  position: absolute; left: 50%; top: 40%; z-index: 7; pointer-events: none;
  font-family: var(--f-display); font-size: clamp(2rem, 6vmin, 3.4rem); letter-spacing: 0.04em; text-transform: uppercase;
  color: var(--c-gold); -webkit-text-stroke: 2px var(--c-ink); paint-order: stroke fill; text-shadow: 3px 3px 0 var(--c-red);
  white-space: nowrap; will-change: transform, opacity;
}
.pk-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* Compact card (UX03): the board opens small, the toggle shows all of it. */
.pk-head .cth-focus-more { margin: 0; }
.pk.pk--mini {
  left: calc(var(--sp-3) + var(--safe-l)); right: auto; top: auto; bottom: calc(var(--sp-3) + var(--safe-b));
  width: min(380px, calc(100% - 2 * var(--sp-3) - var(--safe-l) - var(--safe-r)));
  grid-template-rows: auto auto; grid-template-columns: minmax(0, 1fr); gap: var(--sp-1); padding: var(--sp-1) var(--sp-2) var(--sp-2);
}
.pk--mini .pk-scroll, .pk--mini .pk-cols, .pk--mini .pk-right, .pk--mini .pk-bar, .pk--mini .pk-notice, .pk--mini .pk-head { min-width: 0; }
.pk--mini .pk-head { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-2); align-items: center; }
.pk--mini .pk-head .cth-btn { flex: none; }
.pk--mini .pk-title { flex: 1 1 0; }
.pk--mini .pk-count { order: 3; flex: 1 1 100%; }
.pk--mini .pk-title { font-size: var(--t-lead); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.pk--mini .pk-count { white-space: nowrap; font-size: var(--t-label); }
.pk--mini .pk-head .cth-btn { padding: var(--sp-1) var(--sp-3); font-size: var(--t-small); }
.pk--mini .pk-scroll { overflow: visible; gap: var(--sp-1); }
.pk--mini .pk-cols, .pk--mini .pk-right { display: grid; gap: var(--sp-1); }
.pk--mini .pk-left, .pk--mini .pk-sec, .pk--mini .pk-bal { display: none; }
.pk--mini .pk-notice { order: 0; min-height: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pk--mini .pk-bar { order: 1; flex-wrap: nowrap; }
.pk--mini .pk-bar .cth-btn:not([data-pack='auto']):not([data-pack='secure']) { display: none; }
.pk--mini .pk-bar [data-pack='secure'] { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (orientation: portrait) {
  .pk.pk--mini {
    left: 0; right: 0; width: auto; bottom: 0; top: auto; border-width: 0; border-top: 3px solid var(--c-red);
    border-radius: var(--r-panel) var(--r-panel) 0 0;
    padding: var(--sp-2) calc(var(--sp-3) + var(--safe-r)) calc(var(--sp-2) + var(--safe-b)) calc(var(--sp-3) + var(--safe-l));
  }
  .pk--mini .pk-head { display: flex; }
  .pk--mini .pk-head .cth-btn { grid-column: auto; grid-row: auto; }
  .pk--mini .pk-title, .pk--mini .pk-count { grid-column: auto; grid-row: auto; }
}
@media (max-height: 450px) and (orientation: landscape) {
  .pk.pk--mini {
    left: auto; right: 0; top: auto; bottom: 0; width: min(34vw, 380px); border-width: 0;
    border-top: 3px solid var(--c-red); border-left: 3px solid var(--c-red); border-radius: var(--r-panel) 0 0 0;
    padding: var(--sp-1) calc(var(--sp-2) + var(--safe-r)) calc(var(--sp-1) + var(--safe-b)) var(--sp-2);
  }
  .pk--mini .pk-notice { min-height: 0; font-size: var(--t-label); }
  .pk--mini .pk-bar .cth-btn { padding: 2px var(--sp-2); min-height: 44px; }
}

/* flask and route choosers: a slim bottom panel over the 3D view */
.pk-pick {
  position: absolute; left: 50%; bottom: calc(10px + var(--safe-b)); transform: translateX(-50%);
  width: min(720px, calc(100% - 20px)); z-index: 3;
  display: grid; gap: var(--sp-2); padding: var(--sp-3);
  background: var(--c-panel); border: 2px solid var(--c-line); border-top: 3px solid var(--c-red); border-radius: var(--r-panel); color: var(--c-cream);
}
.pk-pick h2 { margin: 0 auto 0 0; font-family: var(--f-display); font-weight: 400; font-size: var(--t-h3); line-height: 1.1; letter-spacing: 0.03em; text-transform: uppercase; }
.pk-pick p { margin: 0; font-size: var(--t-small); color: var(--c-body); }
.pk-pick .pk-note { color: var(--c-gold); font-weight: 700; }
.pk-opts { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.pk-opt { min-height: 44px; min-width: 44px; padding: var(--sp-1) var(--sp-3); }
.pk-opt .pk-dot { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: var(--sp-2); vertical-align: -1px; border: 1px solid var(--c-cream); }
.pk-route { display: grid; gap: 2px; text-align: left; align-items: start; }
.pk-route b { font-size: var(--t-body); }
.pk-route span { font-size: var(--t-label); font-weight: 400; color: var(--c-body); }

/* Portrait phones: the overlay takes the full width. Bags first, the shelf right under them, the rest after. */
@media (orientation: portrait) {
  .pk {
    --pk-cell: clamp(30px, calc((100vw - 96px) / 8), 44px);
    left: calc(8px + var(--safe-l)); right: calc(8px + var(--safe-r)); width: auto;
    top: calc(56px + var(--safe-t));
    padding: var(--sp-2) var(--sp-3);
  }
  .pk-cols { display: flex; flex-direction: column; gap: var(--sp-3); }
  .pk-left, .pk-right { display: contents; }
  .pk-bags { order: 1; flex-wrap: nowrap; gap: var(--sp-2); }
  .pk-notice { order: 2; }
  .pk-sec { order: 3; }
  .pk-rackrow { order: 4; }
  .pk-bar { order: 5; }
  .pk-bal { order: 6; }
  /* Title on one line, the count under it, Back beside both. */
  .pk-head { display: grid; grid-template-columns: 1fr auto; column-gap: var(--sp-3); align-items: center; }
  .pk-title { grid-column: 1; font-size: var(--t-lead); margin: 0; }
  .pk-count { grid-column: 1; grid-row: 2; white-space: nowrap; }
  .pk-head .cth-btn { grid-column: 2; grid-row: 1 / span 2; }
  .pk-chip { padding: var(--sp-1) 1px; }
  .pk-opts { gap: var(--sp-2); }
}

@media (max-height: 450px) and (orientation: landscape) {
  .pk {
    --pk-cell: 44px;
    left: calc(8px + var(--safe-l)); right: calc(8px + var(--safe-r)); width: auto;
    top: calc(62px + var(--safe-t)); bottom: calc(4px + var(--safe-b));
    padding: var(--sp-1) var(--sp-3) var(--sp-2); gap: 2px; border-radius: var(--r-ctl);
  }
  .pk-cols { grid-template-columns: auto minmax(0, 1fr); gap: var(--sp-3); }
  .pk-scroll { gap: var(--sp-1); }
  .pk-bags { flex-wrap: nowrap; gap: var(--sp-2); }
  .pk-rackrow { flex-wrap: nowrap; gap: var(--sp-2); }
  .pk-left, .pk-right { gap: var(--sp-1); }
  /* No room for names under the tiles here: the notice line says which item is selected. */
  .pk-chip { width: 44px; height: 44px; min-height: 44px; padding: 2px; grid-template-rows: 1fr; }
  .pk-chip .pk-nm { display: none; }
  .pk-chips { gap: 2px; }
  .pk-sec { gap: 2px; }
  .pk-bar { gap: var(--sp-1); }
  .pk-bar .cth-btn { padding: 2px var(--sp-2); font-size: var(--t-label); }
  .pk-bar .cth-btn--primary { font-size: var(--t-small); }
  .pk-notice { min-height: 2.3em; font-size: var(--t-label); }
  .pk-rider { width: 100px; height: 92px; }
  .pk-slot[data-slot='helmet'] { left: 26px; }
  .pk-slot[data-slot='gloves'] { top: 44px; left: 52px; }
  .pk-strap-track { height: 88px; }
  .pk-strap-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .pk-strap { grid-template-columns: auto; }
  .pk--peek .pk-scroll { display: none; }
  .pk--peek { bottom: auto; }
  .pk-pick { padding: var(--sp-2) var(--sp-3); gap: var(--sp-1); bottom: calc(6px + var(--safe-b)); }
}
`;
