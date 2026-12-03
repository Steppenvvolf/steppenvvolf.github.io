/* Styles of the ball corner: the hint line while a ball is in hand and the touch Throw button. Scoped under .cth. */
export const BALLS_CSS = /* css */ `
/* ---------- balls ---------- */
.cth-ball-hint {
  position: absolute; left: 50%; bottom: calc(104px + var(--safe-b));
  transform: translateX(-50%);
  max-width: calc(100% - 2 * var(--sp-3)); padding: var(--sp-1) var(--sp-3);
  background: var(--c-panel); color: var(--c-cream);
  border: 2px solid var(--c-line-strong); border-radius: var(--r-ctl);
  font-size: var(--t-small); line-height: 1.3; text-align: center;
  pointer-events: none;
}
.cth-ball-hint[hidden], .cth-ball-throw[hidden] { display: none; }
.cth-ball-throw {
  position: absolute; right: calc(18px + var(--safe-r)); bottom: calc(124px + var(--safe-b));
  width: 72px; height: 72px; border-radius: 50%; padding: 0;
}
.cth:not(.cth--touch) .cth-ball-throw { display: none; }
.cth[data-mode='focus'] .cth-ball-hint,
.cth[data-mode='focus'] .cth-ball-throw,
.cth[data-mode='menu'] .cth-ball-hint,
.cth[data-mode='menu'] .cth-ball-throw { display: none; }
@media (orientation: portrait) {
  .cth--touch .cth-ball-hint { bottom: calc(224px + var(--safe-b)); }
}
@media (max-height: 450px) {
  .cth-ball-hint { bottom: calc(72px + var(--safe-b)); }
  .cth-ball-throw { width: 60px; height: 60px; bottom: calc(118px + var(--safe-b)); }
}
`;
