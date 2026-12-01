/* Styles of the packing overlay, the flask and route choosers and the comic pop. Scoped under .cth, class prefix pk-. */
export const PACK_CSS = /* css */ `
.cth[data-pack-open] .cth-focus { display: none; }
.pk {
  --pk-cell: 48px;
  position: absolute;
  right: calc(10px + var(--safe-r)); top: calc(56px + var(--safe-t)); bottom: calc(10px + var(--safe-b));
  width: min(610px, 56vw);
  display: grid; grid-template-rows: auto minmax(0, 1fr);
  gap: 8px;
  padding: 10px 12px;
  background: var(--c-panel);
  border: 2px solid rgb(240 231 213 / 0.35);
  border-top: 3px solid var(--c-red);
  border-radius: 8px;
  color: var(--c-cream);
  overflow: hidden;
  z-index: 3;
  -webkit-user-select: none; user-select: none;
}
.pk-head { display: flex; align-items: center; gap: 10px; }
.pk-title { margin: 0 auto 0 0; font-family: var(--f-display); font-weight: 400; font-size: 1.3em; letter-spacing: 0.03em; text-transform: uppercase; }
.pk-count { font-size: 0.8125em; color: var(--c-muted); font-variant-numeric: tabular-nums; }
.pk-scroll { overflow-y: auto; overscroll-behavior: contain; display: grid; gap: 10px; align-content: start; padding-right: 2px; }
.pk-cols { display: grid; gap: 10px; }
.pk-left, .pk-right { display: grid; gap: 8px; align-content: start; min-width: 0; }
.pk-bags { display: flex; gap: 10px; flex-wrap: wrap; }
.pk-zone { display: grid; gap: 3px; }
.pk-zone h3, .pk-sec h3 { margin: 0; font-size: 0.75em; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--c-muted); display: flex; gap: 8px; align-items: baseline; }
.pk-zone h3 em { font-style: normal; color: var(--c-gold); font-variant-numeric: tabular-nums; }
.pk-grid {
  position: relative;
  display: grid;
  width: calc(var(--pk-cols) * var(--pk-cell)); height: calc(var(--pk-rows) * var(--pk-cell));
  grid-template-columns: repeat(var(--pk-cols), var(--pk-cell));
  grid-template-rows: repeat(var(--pk-rows), var(--pk-cell));
  border: 3px solid #5a4030; border-radius: 10px;
  background: #2a2019;
  box-shadow: inset 0 0 0 2px #151210;
  box-sizing: content-box;
}
.pk-zone[data-zone='rack'] .pk-grid { border-color: #4b4a45; background: #232322; }
.pk-zone.is-locked .pk-grid { opacity: 0.45; }
.pk-cell {
  appearance: none; margin: 0; padding: 0; border: 1px dashed rgb(240 231 213 / 0.18);
  background: transparent; color: inherit; cursor: pointer; min-width: 0; min-height: 0;
  position: relative;
}
.pk-cell:focus-visible { outline: 3px solid var(--c-gold); outline-offset: -3px; }
.pk-cell.is-open { background: rgb(242 202 70 / 0.16); border-color: rgb(242 202 70 / 0.5); }
.pk-cell.is-ok { background: rgb(86 196 98 / 0.5); border: 1px solid #56c462; }
.pk-cell.is-bad { background: rgb(183 183 183 / 0.4); border: 1px solid #b7b7b7; }
.pk-cell.is-cursor::after { content: ''; position: absolute; inset: 2px; border: 2px solid var(--c-gold); border-radius: 4px; pointer-events: none; }
.pk-layer { position: absolute; inset: 0; pointer-events: none; }
.pk-placed {
  position: absolute; pointer-events: auto; touch-action: none; cursor: grab;
  appearance: none; margin: 0; padding: 2px; box-sizing: border-box;
  background: linear-gradient(160deg, #4b3a2e, #33281f);
  border: 2px solid #8a6d4f; border-radius: 8px;
  display: grid; place-items: center; color: var(--c-cream);
  transform-origin: 50% 100%;
}
.pk-placed { overflow: hidden; min-width: 0; min-height: 0; }
.pk-placed img { position: absolute; inset: 3px; width: calc(100% - 6px); height: calc(100% - 6px); object-fit: contain; pointer-events: none; display: block; }
.pk-placed[data-essential='true'] { border-color: #c9a35a; }
.pk-placed.is-selected { border-color: var(--c-gold); box-shadow: 0 0 0 3px rgb(242 202 70 / 0.45); }
.pk-placed:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 1px; }
.pk-placed.is-settle { animation: pk-settle 360ms cubic-bezier(.3,1.5,.5,1); }
@keyframes pk-settle { 0% { transform: scale(1.18, 0.7); } 55% { transform: scale(0.94, 1.1); } 100% { transform: scale(1); } }
.pk-shake { animation: pk-shake 260ms; }
@keyframes pk-shake { 20% { transform: translateX(-4px); } 50% { transform: translateX(4px); } 80% { transform: translateX(-2px); } }
.pk-sec { display: grid; gap: 4px; }
.pk-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.pk-chip {
  appearance: none; position: relative; margin: 0; padding: 2px;
  width: 56px; height: 56px; box-sizing: border-box;
  background: #2b241f; border: 2px solid #6b5846; border-radius: 8px;
  color: var(--c-cream); cursor: grab; touch-action: none; font: inherit;
}
.pk-chip img { width: 100%; height: 100%; object-fit: contain; display: block; pointer-events: none; }
.pk-chip[data-kind='optional'] { border-style: dashed; border-color: #4f4a42; background: #221e1b; }
.pk-chip.is-selected { border-color: var(--c-gold); box-shadow: 0 0 0 3px rgb(242 202 70 / 0.45); border-style: solid; }
.pk-chip.is-done img { opacity: 0.35; filter: grayscale(0.5); }
.pk-chip .pk-tick { position: absolute; right: -4px; top: -6px; width: 20px; height: 20px; border-radius: 50%; background: var(--c-gold); color: #151210; font-weight: 800; font-size: 14px; line-height: 20px; text-align: center; display: none; }
.pk-chip.is-done .pk-tick { display: block; }
.pk-chip:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.pk-chip .pk-nm { position: absolute; left: 0; right: 0; bottom: -1px; font-size: 10.5px; line-height: 1.15; text-align: center; background: rgb(19 18 17 / 0.85); border-radius: 0 0 6px 6px; padding: 1px 1px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pk-bar { display: flex; gap: 6px; flex-wrap: wrap; }
.pk-bar .cth-btn { min-height: 44px; padding: 0.35em 0.7em; font-size: 0.875em; }
.pk-bar .cth-btn[aria-disabled='true'], .pk-bar .cth-btn:disabled { opacity: 0.45; cursor: default; }
.pk-notice { margin: 0; min-height: 2.6em; font-size: 0.875em; line-height: 1.3; color: var(--c-cream); border-left: 3px solid var(--c-gold); padding: 2px 8px; }
.pk-notice[data-tone='neutral'] { border-color: #b7b7b7; color: var(--c-body); }
.pk-rackrow { display: flex; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
.pk-strap-text { max-width: 120px; }
.pk-rider { position: relative; width: 104px; height: 108px; flex: none; }
.pk-rider svg { position: absolute; inset: 0; width: 100%; height: 100%; color: #55483c; }
.pk-slot {
  appearance: none; position: absolute; width: 48px; height: 48px; margin: 0; padding: 2px; box-sizing: border-box;
  background: rgb(19 18 17 / 0.7); border: 2px dashed var(--c-muted); border-radius: 50%;
  color: var(--c-muted); cursor: pointer; touch-action: none; font: inherit; font-size: 9px;
  display: grid; place-items: center;
}
.pk-slot[data-slot='helmet'] { left: 28px; top: 0; }
.pk-slot[data-slot='gloves'] { left: 56px; top: 56px; }
.pk-slot img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.pk-slot.is-on { border-style: solid; border-color: var(--c-gold); background: #33281f; }
.pk-slot.is-ok { border-color: #56c462; background: rgb(86 196 98 / 0.4); border-style: solid; }
.pk-slot.is-bad { border-color: #b7b7b7; }
.pk-slot.is-open { border-color: var(--c-gold); }
.pk-slot:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.pk-slot-labels { display: grid; gap: 4px; font-size: 0.8125em; color: var(--c-body); }
.pk-slot-labels b { color: var(--c-cream); }
.pk-bal { display: grid; gap: 3px; font-size: 0.8125em; color: var(--c-body); }
.pk-bal-bar { position: relative; height: 10px; border-radius: 5px; background: #2b241f; border: 1px solid #5a4a3a; }
.pk-bal-bar i { position: absolute; top: -3px; width: 6px; height: 16px; margin-left: -3px; border-radius: 3px; background: var(--c-gold); left: 50%; transition: left 240ms; }
.pk-bal-bar::before { content: ''; position: absolute; left: 50%; top: 1px; bottom: 1px; width: 1px; background: rgb(240 231 213 / 0.35); }
.pk-strap { display: grid; grid-template-columns: auto 1fr; gap: 8px; align-items: center; min-width: 0; }
.pk-strap-track { position: relative; width: 52px; height: 92px; border-radius: 10px; background: #1d1a17; border: 2px solid #4b4a45; touch-action: none; }
.pk-strap-line { position: absolute; left: 50%; top: 4px; bottom: 4px; width: 10px; margin-left: -5px; border-radius: 5px; background: #3a342e; }
.pk-strap-handle {
  appearance: none; position: absolute; left: 50%; top: 4px; width: 44px; height: 44px; margin: 0 0 0 -22px; padding: 0;
  border-radius: 8px; border: 2px solid var(--c-cream); background: #7d7e7b; color: #151210; font: inherit; font-weight: 800; font-size: 11px; cursor: grab; touch-action: none;
  box-shadow: 0 3px 0 #3a3b3a;
}
.pk-strap:not(.is-ready):not(.is-done) .pk-strap-handle { opacity: 0.5; cursor: default; }
.pk-strap-handle:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.pk-strap.is-ready .pk-strap-handle { background: var(--c-gold); }
.pk-strap.is-done .pk-strap-handle { background: #56c462; top: calc(100% - 48px); }
.pk-strap p { margin: 0; font-size: 0.8125em; color: var(--c-body); }
.pk-drag { position: fixed; left: 0; top: 0; z-index: 9; pointer-events: none; opacity: 0.95; }
.pk-drag img { width: 100%; height: 100%; object-fit: contain; display: block; filter: drop-shadow(0 6px 6px rgb(0 0 0 / 0.5)); }
.pk-pop {
  position: absolute; left: 50%; top: 40%; z-index: 7; pointer-events: none;
  font-family: var(--f-display); font-size: clamp(2rem, 6vmin, 3.4rem); letter-spacing: 0.04em; text-transform: uppercase;
  color: var(--c-gold); -webkit-text-stroke: 2px var(--c-ink); paint-order: stroke fill; text-shadow: 3px 3px 0 var(--c-red);
  white-space: nowrap; will-change: transform, opacity;
}
.pk-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* flask and route choosers: a slim bottom panel over the 3D view */
.pk-pick {
  position: absolute; left: 50%; bottom: calc(10px + var(--safe-b)); transform: translateX(-50%);
  width: min(720px, calc(100% - 20px)); z-index: 3;
  display: grid; gap: 8px; padding: 10px 12px;
  background: var(--c-panel); border: 2px solid rgb(240 231 213 / 0.35); border-top: 3px solid var(--c-red); border-radius: 8px; color: var(--c-cream);
}
.pk-pick h2 { margin: 0 auto 0 0; font-family: var(--f-display); font-weight: 400; font-size: 1.2em; letter-spacing: 0.03em; text-transform: uppercase; }
.pk-pick p { margin: 0; font-size: 0.9em; color: var(--c-body); }
.pk-pick .pk-note { color: var(--c-gold); font-weight: 700; }
.pk-opts { display: flex; flex-wrap: wrap; gap: 6px; }
.pk-opt { min-height: 44px; min-width: 44px; padding: 0.3em 0.8em; }
.pk-opt[aria-pressed='true'] { border-color: var(--c-gold); background: #3a2f1c; box-shadow: 0 0 0 2px rgb(242 202 70 / 0.35); }
.pk-opt .pk-dot { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; border: 1px solid var(--c-cream); }
.pk-route { display: grid; gap: 2px; text-align: left; align-items: start; }
.pk-route b { font-size: 1em; }
.pk-route span { font-size: 0.8125em; font-weight: 400; color: var(--c-body); }

@media (max-height: 450px) and (orientation: landscape) {
  .pk {
    --pk-cell: 44px;
    left: calc(8px + var(--safe-l)); right: calc(8px + var(--safe-r)); width: auto;
    top: calc(54px + var(--safe-t)); bottom: calc(4px + var(--safe-b));
    padding: 4px 10px 6px; gap: 2px; border-radius: 6px;
  }
  .pk-title { font-size: 1.05em; }
  .pk-head .cth-btn { min-height: 44px; padding: 0.15em 0.8em; }
  .pk-cols { grid-template-columns: auto minmax(0, 1fr); gap: 12px; }
  .pk-scroll { gap: 4px; }
  .pk-bags { flex-wrap: nowrap; gap: 8px; }
  .pk-rackrow { flex-wrap: nowrap; gap: 8px; }
  .pk-left, .pk-right { gap: 3px; }
  .pk-chip { width: 44px; height: 44px; }
  .pk-chip .pk-nm { display: none; }
  .pk-chips { gap: 2px; }
  .pk-sec { gap: 2px; }
  .pk-bar { gap: 4px; flex-wrap: nowrap; }
  .pk-bar .cth-btn { padding: 0.3em 0.55em; font-size: 0.8125em; }
  .pk-notice { min-height: 2.3em; font-size: 0.8125em; }
  .pk-rider { width: 100px; height: 92px; }
  .pk-slot[data-slot='helmet'] { left: 26px; }
  .pk-slot[data-slot='gloves'] { top: 44px; left: 52px; }
  .pk-strap-track { height: 88px; }
  .pk-strap-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .pk-strap { grid-template-columns: auto; }
  .pk--peek .pk-scroll { display: none; }
  .pk--peek { bottom: auto; }
  .pk-pick { padding: 6px 10px; gap: 4px; bottom: calc(6px + var(--safe-b)); }
  .pk-pick p { font-size: 0.8125em; }
}
`;
