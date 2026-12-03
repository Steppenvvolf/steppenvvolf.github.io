/* Styles of the bottle card and list, and of the service log page. Scoped under .cth, prefixes bt- and lg-. */
export const BOTTLES_CSS = /* css */ `
.bt-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(6.6em, 1fr)); gap: var(--sp-2); }
.bt-chip { width: 100%; height: 100%; text-align: left; padding: var(--sp-2) var(--sp-3); }
.bt-chip[aria-current='true'] { border-color: var(--c-gold); background: var(--c-gold-tint); }
.cth-focus-custom:has(.bt-list) { max-height: 38vh; overflow-y: auto; overscroll-behavior: contain; }

.bt-card { width: min(100%, 40em); }
.bt-body { display: grid; grid-template-columns: minmax(7em, 11em) 1fr; gap: 1em; align-items: start; }
.bt-art { background: var(--c-ink-3); border: 2px solid var(--c-line); border-radius: var(--r-ctl); padding: var(--sp-2); align-self: start; }
.bt-art-img { display: block; width: 100%; height: auto; border-radius: var(--r-ctl); }
.bt-text { display: grid; gap: 0.6em; min-width: 0; }
.bt-facts { display: grid; gap: 0.35em; margin: 0; }
.bt-facts div { display: grid; grid-template-columns: 4.5em 1fr; gap: var(--sp-2); }
.bt-facts dt { color: var(--c-gold); font-weight: 700; font-size: var(--t-label); text-transform: uppercase; letter-spacing: 0.06em; padding-top: 0.15em; }
.bt-facts dd { margin: 0; color: var(--c-cream); }
.bt-about { user-select: text; -webkit-user-select: text; }
.bt-take { border-left: 4px solid var(--c-red); padding-left: var(--sp-3); display: grid; gap: var(--sp-1); }
.bt-take p { color: var(--c-cream) !important; font-weight: 600; font-style: italic; }
.bt-nav .cth-btn { flex: 1 1 8em; }
@media (max-width: 560px) {
  .bt-body { grid-template-columns: 1fr; }
  .bt-art { max-width: 9em; }
}
@media (max-height: 450px) and (orientation: landscape) {
  .bt-card { width: min(100%, 46em); gap: var(--sp-2); }
  .bt-body { grid-template-columns: 8em 1fr; gap: 0.7em; }
  .bt-text { gap: var(--sp-2); }
  .cth-focus-custom:has(.bt-list) { max-height: none; }
  .bt-list { grid-template-columns: 1fr 1fr; }
}

/* The service log: a ruled paper page. One line pitch (--lg-pitch) for the rules and the text, so rows sit on the lines. */
.lg-page {
  --lg-pitch: calc(var(--t-body) * 1.5);
  width: min(100%, 36em);
  background-color: var(--c-paper);
  background-image:
    linear-gradient(90deg, transparent 2.6em, rgb(184 53 37 / 0.55) 2.6em, rgb(184 53 37 / 0.55) calc(2.6em + 2px), transparent calc(2.6em + 2px)),
    repeating-linear-gradient(180deg, transparent 0, transparent calc(var(--lg-pitch) - 1px), rgb(60 90 130 / 0.18) calc(var(--lg-pitch) - 1px), rgb(60 90 130 / 0.18) var(--lg-pitch));
  background-position: 0 0, 0 var(--sp-4);
  color: var(--c-paper-ink);
  border-color: var(--c-paper-ink);
  border-radius: var(--r-paper);
  padding-left: 3.4em;
  box-shadow: var(--sh-card);
  line-height: var(--lg-pitch);
}
.lg-page h2 { color: var(--c-paper-red); line-height: calc(var(--lg-pitch) * 1.5); }
.lg-page p, .lg-page .lg-ins { color: var(--c-paper-soft); }
.lg-page h3 { color: var(--c-paper-red); border-bottom: 2px solid var(--c-paper-red); line-height: var(--lg-pitch); }
.lg-lead { font-size: var(--t-body); font-weight: 600; }
.lg-body { display: grid; gap: var(--lg-pitch); }
.lg-sec { display: grid; gap: 0; }
.lg-rows { display: grid; gap: 0; }
.lg-rows li { display: grid; grid-template-columns: 2.2em 1fr; gap: var(--sp-2); align-items: start; }
.lg-box {
  position: relative; display: inline-block; width: 1.1em; height: 1.1em; margin-top: calc((var(--lg-pitch) - 1.1em) / 2);
  border: 2px solid var(--c-paper-red); border-radius: var(--r-ctl);
}
.lg-rows li[data-status='done'] .lg-box { background: var(--c-paper-red); }
.lg-rows li[data-status='done'] .lg-box::after { content: ''; position: absolute; left: 0.28em; top: 0.1em; width: 0.35em; height: 0.6em; border-right: 2px solid var(--c-paper); border-bottom: 2px solid var(--c-paper); transform: rotate(40deg); }
.lg-rows li[data-status='active'] .lg-box::after { content: ''; position: absolute; left: 0.2em; right: 0.2em; top: calc(50% - 1px); height: 2px; background: var(--c-paper-red); }
.lg-txt { display: grid; }
.lg-txt strong { color: var(--c-paper-ink); }
.lg-ins { font-size: var(--t-small); }
.lg-rows li[data-status='done'] .lg-txt strong { text-decoration: line-through; text-decoration-color: var(--c-paper-red); }
@media (max-width: 430px) {
  .lg-page { padding-left: 2.8em; background-image:
    linear-gradient(90deg, transparent 2.1em, rgb(184 53 37 / 0.55) 2.1em, rgb(184 53 37 / 0.55) calc(2.1em + 2px), transparent calc(2.1em + 2px)),
    repeating-linear-gradient(180deg, transparent 0, transparent calc(var(--lg-pitch) - 1px), rgb(60 90 130 / 0.18) calc(var(--lg-pitch) - 1px), rgb(60 90 130 / 0.18) var(--lg-pitch)); }
}
`;
