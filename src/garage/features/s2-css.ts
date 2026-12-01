/* Styles of the final drive and safety tasks: overlay markers and pops, tool tray, step dots, level status, checklist card, action buttons, gauge dial, mirror glasses, key knob, pad card, horn waves. Scoped under .cth. */
export const S2_CSS = /* css */ `
.s2-fx { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 1; }
.s2-fx[hidden] { display: none; }
.s2-target {
  position: absolute; left: 0; top: 0;
  width: 76px; height: 76px; margin: -38px 0 0 -38px;
  will-change: transform; opacity: 0; transition: opacity 150ms;
}
.s2-target.is-on { opacity: 1; }
.s2-target svg { width: 100%; height: 100%; overflow: visible; }
.s2-target .s2-ring { fill: none; stroke: var(--c-gold); stroke-width: 3; stroke-dasharray: 5 6; opacity: 0.9; }
.s2-target .s2-arc { fill: none; stroke: var(--c-gold); stroke-width: 6; stroke-linecap: round; }
.s2-target .s2-tick { stroke: var(--c-gold); stroke-width: 6; stroke-linecap: round; stroke-linejoin: round; opacity: 0; }
.s2-target.is-hint .s2-ring { stroke-width: 5; stroke-dasharray: none; }
.s2-target.is-done .s2-ring { opacity: 0; }
.s2-target.is-done .s2-tick { opacity: 1; }
.s2-target.is-nudge { animation: s2-nudge 420ms ease-out; }
@keyframes s2-nudge { 0% { transform: var(--s2-t) scale(1); } 40% { transform: var(--s2-t) scale(1.3); } 100% { transform: var(--s2-t) scale(1); } }
.s2-pop {
  position: absolute; left: 0; top: 0;
  font-family: var(--f-display);
  font-size: clamp(1.7rem, 4.4vmin, 2.8rem);
  letter-spacing: 0.04em; text-transform: uppercase;
  color: var(--c-gold);
  -webkit-text-stroke: 2px var(--c-ink); paint-order: stroke fill;
  text-shadow: 3px 3px 0 var(--c-red);
  white-space: nowrap; will-change: transform, opacity;
}

/* board in the focus panel */
.s2-board { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
.s2-steps { display: flex; gap: 5px; align-items: center; }
.s2-steps li { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--c-muted); }
.s2-steps li[data-state='done'] { background: var(--c-gold); border-color: var(--c-gold); }
.s2-steps li[data-state='current'] { border-color: var(--c-cream); background: var(--c-red); transform: scale(1.25); }
.s2-status { margin: 0; font-size: 0.875em; color: var(--c-cream); padding: 2px 8px; border: 2px solid var(--c-muted); border-radius: 5px; }
.s2-status[data-level='low'], .s2-status[data-level='filling'] { border-color: #e0912c; }
.s2-status[data-level='band'] { border-color: #5fb356; }
.s2-tray { display: flex; flex-wrap: wrap; gap: 6px; align-items: stretch; }
.s2-tray[hidden] { display: none; }
.s2-chip {
  appearance: none; display: grid; justify-items: center; align-content: center; gap: 1px;
  width: 68px; min-height: 58px; padding: 3px 2px;
  border: 2px solid rgb(240 231 213 / 0.55); border-radius: 6px;
  background: var(--c-ink-2); color: var(--c-cream);
  font: inherit; font-size: 0.75em; line-height: 1.1; font-weight: 600; text-align: center;
  cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none;
}
.s2-chip svg { width: 32px; height: 32px; fill: currentColor; pointer-events: none; }
.s2-chip:hover { border-color: var(--c-gold); }
.s2-chip:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.s2-chip.is-next { border-color: var(--c-gold); box-shadow: 0 0 0 3px rgb(242 202 70 / 0.35); }
.s2-chip.is-held { opacity: 0.35; }
.s2-chip[hidden] { display: none; }
.s2-chip.is-pop { animation: s2-chip-in 260ms ease-out; }
@keyframes s2-chip-in { 0% { transform: scale(0.5); } 60% { transform: scale(1.12); } 100% { transform: scale(1); } }
.s2-hold { min-width: 8em; touch-action: none; }
.s2-hold[hidden] { display: none; }
.s2-hold.is-down { background: var(--c-red-deep); border-color: var(--c-gold); }

/* safety checklist card */
.s2-board-safety { display: grid; gap: 6px; }
.s2-top, .s2-work { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.s2-count { margin: 0; font-size: 0.8125em; color: var(--c-muted); white-space: nowrap; }
.s2-card { display: flex; flex-wrap: wrap; gap: 6px; }
.s2-check {
  appearance: none; display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 2px 6px;
  min-height: 44px; padding: 3px 8px 3px 4px; min-width: 7.2em;
  border: 2px solid rgb(240 231 213 / 0.45); border-radius: 6px;
  background: var(--c-ink-2); color: var(--c-cream);
  font: inherit; font-size: 0.8125em; font-weight: 600; text-align: left; cursor: pointer;
}
.s2-check:hover { border-color: var(--c-gold); }
.s2-check:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.s2-check[data-state='current'] { border-color: var(--c-gold); box-shadow: 0 0 0 3px rgb(242 202 70 / 0.3); }
.s2-check[data-state='done'] { border-color: #5fb356; color: #cfe8c9; cursor: default; }
.s2-tick-box {
  grid-row: span 2; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 5px;
  border: 2px solid var(--c-muted); color: var(--c-cream); fill: currentColor;
}
.s2-tick-box svg { width: 18px; height: 18px; fill: currentColor; }
.s2-check[data-state='done'] .s2-tick-box { background: #5fb356; border-color: #5fb356; color: #10200f; }
.s2-check[data-state='done'] .s2-tick-box svg { display: none; }
.s2-check[data-state='done'] .s2-tick-box::after { content: ''; width: 10px; height: 5px; border-left: 3px solid currentColor; border-bottom: 3px solid currentColor; transform: translateY(-1px) rotate(-45deg); }
.s2-pips { display: flex; gap: 3px; }
.s2-pips i { width: 7px; height: 7px; border-radius: 50%; border: 1.5px solid var(--c-muted); }
.s2-pips i[data-on='1'] { background: var(--c-gold); border-color: var(--c-gold); }
.s2-acts { display: flex; flex-wrap: wrap; gap: 6px; }
.s2-act {
  appearance: none; min-height: 44px; padding: 3px 12px; border-radius: 6px;
  border: 2px solid rgb(240 231 213 / 0.55); background: var(--c-ink-2); color: var(--c-cream);
  font: inherit; font-size: 0.8125em; font-weight: 600; cursor: pointer;
}
.s2-act[hidden] { display: none; }
.s2-act:hover { border-color: var(--c-gold); }
.s2-act:focus-visible { outline: 3px solid var(--c-gold); outline-offset: 2px; }
.s2-act[data-state='done'] { border-color: #5fb356; color: #cfe8c9; cursor: default; }
.s2-act[data-state='done']::after { content: ' \\2713'; }
.s2-trayhost { display: contents; }

/* tire gauge dial readout */
.s2-dial { display: flex; align-items: center; gap: 8px; }
.s2-dial[hidden] { display: none; }
.s2-dial svg { width: 74px; height: 56px; }
.s2-dial-track { fill: none; stroke: var(--c-muted); stroke-width: 7; stroke-linecap: round; }
.s2-dial-zone { fill: none; stroke: #5fb356; stroke-width: 7; }
.s2-dial-needle line { stroke: #e0412e; stroke-width: 3.4; stroke-linecap: round; }
.s2-dial-needle circle { fill: var(--c-cream); }
.s2-dial-needle { transform-origin: 0 0; }
.s2-dial-text { font-size: 0.8125em; color: var(--c-cream); }
.s2-dial.is-green .s2-dial-text { color: #9ee08f; }

/* overlay widgets on the scene */
.s2-mirror, .s2-knob, .s2-pad, .s2-horn {
  position: absolute; left: 0; top: 0; opacity: 0; transition: opacity 160ms; will-change: transform;
}
.s2-mirror.is-on, .s2-knob.is-on, .s2-pad.is-on, .s2-horn.is-on { opacity: 1; }
.s2-mirror { --s2-glass: 120px; width: var(--s2-glass); height: var(--s2-glass); }
.s2-glass {
  position: relative; width: 100%; height: 100%; border-radius: 50%; overflow: hidden;
  border: 5px solid #cfd6da; box-shadow: 0 0 0 3px var(--c-ink), 0 8px 18px rgb(0 0 0 / 0.5);
  background: radial-gradient(circle at 35% 30%, #5d7b8f, #1e3140 70%);
}
.s2-refl, .s2-guide { position: absolute; inset: 0; width: 100%; height: 100%; }
.s2-refl { will-change: transform; }
.s2-road { fill: none; stroke: #e8f0f4; stroke-width: 3; stroke-linecap: round; }
.s2-sun { fill: #ffe49a; }
.s2-guide path, .s2-guide circle { fill: none; stroke: var(--c-gold); stroke-width: 2.6; stroke-linecap: round; stroke-dasharray: 5 4; }
.s2-mirror.is-aligned .s2-glass { border-color: #7fd470; }
.s2-mirror.is-aligned .s2-guide path, .s2-mirror.is-aligned .s2-guide circle { stroke: #7fd470; stroke-dasharray: none; }
.s2-glint { position: absolute; top: -20%; bottom: -20%; left: -60%; width: 40%; background: linear-gradient(100deg, transparent, rgb(255 255 255 / 0.75), transparent); transform: translateX(0) rotate(12deg); opacity: 0; }
.s2-glint.is-go { animation: s2-glint 520ms ease-out; }
@keyframes s2-glint { 0% { opacity: 1; transform: translateX(0) rotate(12deg); } 100% { opacity: 0; transform: translateX(420%) rotate(12deg); } }
.s2-mirror-name { position: absolute; left: 50%; top: 100%; margin-top: 6px; transform: translateX(-50%); font-size: 0.75em; font-weight: 700; color: var(--c-cream); background: rgb(19 18 17 / 0.8); padding: 1px 8px; border-radius: 4px; white-space: nowrap; }
.s2-knob { width: 84px; height: 84px; }
.s2-knob-cap { position: absolute; left: 50%; top: 50%; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #d6d9dc, #6a7176); border: 3px solid var(--c-ink); display: grid; place-items: center; transition: transform 0ms; }
.s2-knob-cap i { width: 5px; height: 18px; margin-top: -14px; background: var(--c-ink); border-radius: 2px; }
.s2-knob-off, .s2-knob-acc { position: absolute; top: 0; font-size: 0.75em; font-weight: 800; color: var(--c-cream); background: rgb(19 18 17 / 0.8); padding: 0 5px; border-radius: 3px; }
.s2-knob-off { left: -6px; }
.s2-knob-acc { right: -6px; }
.s2-knob.is-acc .s2-knob-acc { color: var(--c-ink); background: var(--c-gold); }
.s2-pad { display: grid; gap: 3px; width: 150px; padding: 6px 8px; border-radius: 7px; background: rgb(19 18 17 / 0.88); border: 2px solid var(--c-cream); color: var(--c-cream); font-size: 0.75em; font-weight: 700; }
.s2-pad-bar { display: block; height: 10px; border: 2px solid var(--c-cream); border-radius: 3px; overflow: hidden; }
.s2-pad-bar i { display: block; height: 100%; background: linear-gradient(90deg, #c8832a, #5fb356); transform-origin: 0 50%; }
.s2-pad-ok { opacity: 0; color: #9ee08f; }
.s2-pad.is-ok { border-color: #7fd470; }
.s2-pad.is-ok .s2-pad-ok { opacity: 1; }
.s2-horn { width: 90px; height: 90px; }
.s2-horn i { position: absolute; inset: 0; border-radius: 50%; border: 4px solid var(--c-gold); opacity: 0; }
.s2-horn.is-go i { animation: s2-wave 560ms ease-out; }
.s2-horn.is-go i:nth-child(2) { animation-delay: 110ms; }
.s2-horn.is-go i:nth-child(3) { animation-delay: 220ms; }
@keyframes s2-wave { 0% { transform: scale(0.3); opacity: 0.9; } 100% { transform: scale(1.5); opacity: 0; } }
.cth--rm .s2-chip.is-pop, .cth--rm .s2-target.is-nudge, .cth--rm .s2-glint.is-go, .cth--rm .s2-horn.is-go i { animation: none; }
.s2-board-safety, .s2-board { min-width: 0; }
@media (max-height: 450px) and (orientation: landscape) {
  .s2-chip { width: 52px; min-height: 48px; font-size: 0.6875em; }
  .s2-chip svg { width: 22px; height: 22px; }
  .s2-board { gap: 4px 8px; }
  .s2-board-safety { gap: 4px; }
  .s2-steps li { width: 9px; height: 9px; border-width: 1.5px; }
  .s2-check { min-height: 38px; min-width: 6.4em; padding: 1px 6px 1px 3px; font-size: 0.75em; }
  .s2-tick-box { width: 22px; height: 22px; }
  .s2-tick-box svg { width: 14px; height: 14px; }
  .s2-act { min-height: 38px; padding: 1px 8px; font-size: 0.75em; }
  .s2-dial svg { width: 64px; height: 50px; }
  .s2-count { display: none; }
  .s2-hold { position: fixed; left: calc(16px + var(--safe-l)); bottom: calc(16px + var(--safe-b)); min-width: 9em; min-height: 56px; z-index: 5; background: var(--c-ink); }
  .cth-focus:has(.s2-board) .cth-focus-steps { position: sticky; bottom: 0; z-index: 2; background: var(--c-panel); padding: 4px 0 8px; }
  .cth-focus:has(.s2-board) .cth-focus-text { font-size: 0.875em; line-height: 1.3; }
}
`;
