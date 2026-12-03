/*
 * The packing overlay: left and right bag grids (4x3), the rack grid (4x2),
 * two worn slots on a rider silhouette, the essentials and optional shelf, the
 * toolbar, the strap pull and the advisory balance meter. Real buttons, a live
 * region, 44 px targets. Every drag has a tap path (tap the item, then a
 * highlighted square) and a keyboard path (arrows move the footprint, Enter
 * places, R turns, Delete unpacks). All placement checks go through pack-math,
 * which calls the same checkPlacement the reducer uses.
 */
import type { FeatureContext } from './api.ts';
import type { Placement } from '../state/types.ts';
import { footprint, itemById, rackLoaded } from '../state/inventory.ts';
import type { PackedMap } from '../state/inventory.ts';
import { createDom } from '../ui/dom.ts';
import {
  anchorForPointer,
  balance,
  cellFromPoint,
  clampCursor,
  footprintCells,
  highlightCells,
  missingEssentials,
  placementForTap,
  reasonKey,
  startCursor,
  stepCursor,
  validate,
  zoneOrder,
} from './pack-math.ts';
import type { Dir } from './pack-math.ts';

export type PackEvent =
  | { kind: 'pack'; id: string; zone: string; moved: boolean }
  | { kind: 'unpack'; id: string }
  | { kind: 'wear'; id: string }
  | { kind: 'unwear'; id: string }
  | { kind: 'auto'; returned: string[] }
  | { kind: 'secure' }
  | { kind: 'undo' }
  | { kind: 'reject'; reason: string }
  | { kind: 'rotate' }
  | { kind: 'select'; id: string | null };

export interface PackHooks {
  close(): void;
  changed(e: PackEvent): void;
  /** Strap pull progress for the 3D strap, 0..1. */
  strap(v: number): void;
  view(mode: 'bench' | 'bags'): void;
}

export interface PackOverlay {
  el: HTMLElement;
  render(): void;
  select(id: string | null): void;
  selected(): string | null;
  rotate(): void;
  undo(): void;
  pop(text: string): void;
  dispose(): void;
}

interface Sel {
  id: string;
  rotation: 0 | 90;
  cursor: Placement | null;
  cursorOn: boolean;
}

type Undo =
  | { kind: 'pack'; id: string; prev: Placement | null }
  | { kind: 'unpack'; id: string; prev: Placement }
  | { kind: 'wear'; id: string }
  | { kind: 'unwear'; id: string }
  | { kind: 'auto'; packed: PackedMap; worn: string[] }
  | { kind: 'secure'; id: string; prev: Placement };

const SLOTS = ['helmet', 'gloves'] as const;
const DRAG_SLOP = 6;

const icon = (id: string) => `/garage/ui/icons/${id}.webp`;

export function createPackOverlay(
  ctx: FeatureContext,
  root: HTMLElement,
  hooks: PackHooks,
): PackOverlay {
  const { t, config: cfg, store, gsap } = ctx;
  const abort = new AbortController();
  const sig = abort.signal;
  const { h, button } = createDom(sig);
  const items = cfg.inventory.items;
  const zones = zoneOrder(cfg);
  const nameOf = (id: string) => t(`items.${id}`);
  const reduced = () => ctx.reducedMotion();
  const state = () => store.getState();
  const def = (id: string) => itemById(cfg, id)!;

  let sel: Sel | null = null;
  const undo: Undo[] = [];
  let drag: {
    id: string;
    from: 'chip' | 'placed';
    ghost: HTMLElement | null;
    el: HTMLElement;
    pid: number;
    x0: number;
    y0: number;
    live: boolean;
    originRect: DOMRect;
    slot: string | null;
  } | null = null;
  let announcedComplete = state().completed.includes('pack');

  /* ---------- structure ---------- */
  const noticeEl = h('p', {
    class: 'pk-notice',
    attrs: { 'data-pack': 'notice', role: 'status', 'aria-live': 'polite' },
  });
  const say = (text: string, tone: 'ok' | 'neutral' = 'ok') => {
    noticeEl.textContent = text;
    noticeEl.dataset.tone = tone;
  };

  const gridEls = new Map<string, HTMLElement>();
  const layerEls = new Map<string, HTMLElement>();
  const cellEls = new Map<string, HTMLButtonElement[]>();
  const zoneEls = new Map<string, HTMLElement>();
  const zoneCount = new Map<string, HTMLElement>();
  const zoneTitle = (z: string) =>
    t(z === 'left' ? 'pack.leftBag' : z === 'right' ? 'pack.rightBag' : 'pack.rack');

  const buildZone = (z: string): HTMLElement => {
    const dims = cfg.inventory.zones[z]!;
    const cells: HTMLButtonElement[] = [];
    const layer = h('div', { class: 'pk-layer' });
    const grid = h('div', {
      class: 'pk-grid',
      attrs: {
        role: 'group',
        'aria-label': t('pack.gridLabel', {
          zone: zoneTitle(z),
          w: String(dims.width),
          h: String(dims.height),
        }),
        'data-grid': z,
      },
    });
    grid.style.setProperty('--pk-cols', String(dims.width));
    grid.style.setProperty('--pk-rows', String(dims.height));
    for (let y = 0; y < dims.height; y++)
      for (let x = 0; x < dims.width; x++) {
        const c = h('button', {
          class: 'pk-cell',
          type: 'button',
          attrs: { tabindex: '-1', 'data-zone': z, 'data-x': String(x), 'data-y': String(y) },
          on: {
            click: () => tapCell(z, { x, y }),
            pointerenter: (e) => {
              if ((e as PointerEvent).pointerType === 'mouse') hoverCell(z, { x, y });
            },
          },
        });
        cells.push(c);
        grid.append(c);
      }
    grid.append(layer);
    cellEls.set(z, cells);
    gridEls.set(z, grid);
    layerEls.set(z, layer);
    const count = h('em', { text: '' });
    zoneCount.set(z, count);
    const wrap = h('div', { class: 'pk-zone', attrs: { 'data-zone': z } }, h('h3', {}, zoneTitle(z), count), grid);
    zoneEls.set(z, wrap);
    return wrap;
  };
  const bagZones = zones.filter((z) => cfg.inventory.zoneInfo[z]?.type === 'bag');
  const rackZones = zones.filter((z) => cfg.inventory.zoneInfo[z]?.type === 'rack');
  const bagsRow = h('div', { class: 'pk-bags' }, ...bagZones.map(buildZone));

  // Strap pull.
  const strapHandle = h('button', {
    class: 'pk-strap-handle',
    type: 'button',
    text: t('pack.strapPull').split(' ')[0] ?? '',
    attrs: { 'data-pack': 'strap', 'aria-label': t('pack.secure') },
  });
  const strapTrack = h('div', { class: 'pk-strap-track' }, h('span', { class: 'pk-strap-line' }), strapHandle);
  const strapText = h('p', { class: 'pk-strap-text', text: '' });
  const strapWrap = h('div', { class: 'pk-strap' }, strapTrack, strapText);
  

  // Worn slots on the rider.
  const slotEls = new Map<string, HTMLButtonElement>();
  for (const id of SLOTS) {
    const b = h('button', {
      class: 'pk-slot',
      type: 'button',
      attrs: { 'data-slot': id },
      on: { click: () => toggleWorn(id) },
    });
    slotEls.set(id, b);
  }
  const rider = h(
    'div',
    { class: 'pk-rider', attrs: { role: 'group', 'aria-label': t('pack.rider') } },
    (() => {
      const wrap = document.createElement('div');
      wrap.innerHTML =
        '<svg viewBox="0 0 104 108" aria-hidden="true" focusable="false"><g fill="currentColor"><circle cx="52" cy="24" r="17"/><path d="M26 108V62c0-12 10-20 26-20s26 8 26 20v46z"/><rect x="74" y="58" width="12" height="36" rx="6" transform="rotate(-18 80 58)"/><rect x="18" y="58" width="12" height="36" rx="6" transform="rotate(18 24 58)"/></g></svg>';
      return wrap.firstElementChild as SVGElement;
    })() as unknown as Node,
    ...slotEls.values(),
  );
  const rackRow = h('div', { class: 'pk-rackrow' }, ...rackZones.map(buildZone), strapWrap, rider);

  // Balance.
  const balMark = h('i');
  const balText = h('span', { attrs: { 'data-pack': 'balance' } });
  const bal = h(
    'div',
    { class: 'pk-bal' },
    h('h3', { class: 'pk-sr', text: t('pack.balance') }),
    h('div', { class: 'pk-bal-bar', attrs: { 'aria-hidden': 'true' } }, balMark),
    balText,
  );

  // Chips (essentials and optional).
  const essChips = h('div', { class: 'pk-chips', attrs: { 'data-pack': 'essentials' } });
  const optChips = h('div', { class: 'pk-chips', attrs: { 'data-pack': 'optional' } });
  const essCount = h('em', { text: '' });
  const secEss = h('div', { class: 'pk-sec' }, h('h3', {}, t('pack.essentials'), essCount), essChips);
  const secOpt = h('div', { class: 'pk-sec' }, h('h3', {}, t('pack.optional')), optChips);

  // Toolbar.
  const btnRotate = button(t('pack.rotate'), () => rotate(), { attrs: { 'data-pack': 'rotate', 'aria-keyshortcuts': 'R' } });
  const btnUndo = button(t('pack.undo'), () => undoLast(), { attrs: { 'data-pack': 'undo', 'aria-keyshortcuts': 'Control+Z' } });
  const btnUnpack = button(t('pack.unpack'), () => unpackSel(), { attrs: { 'data-pack': 'unpack', 'aria-keyshortcuts': 'Delete' } });
  const btnAuto = button(t('pack.autoFitShort'), () => autoFit(), { attrs: { 'data-pack': 'auto', 'aria-label': t('pack.autoFit') } });
  const btnSecure = button(t('pack.secureShort'), () => secure(), { class: 'cth-btn--primary', attrs: { 'data-pack': 'secure', 'aria-label': t('pack.secure') } });
  const btnView = button(t('pack.viewBags'), () => toggleView(), { attrs: { 'data-pack': 'view', 'aria-pressed': 'false' } });
  const bar = h(
    'div',
    { class: 'pk-bar', attrs: { role: 'toolbar', 'aria-label': t('pack.title') } },
    btnRotate,
    btnUndo,
    btnUnpack,
    btnAuto,
    btnSecure,
    btnView,
  );

  const countEl = h('span', { class: 'pk-count', attrs: { 'data-pack': 'count' } });
  const back = button(t('pack.back'), () => hooks.close(), { attrs: { 'data-pack': 'back' } });
  // The board opens as a small card (count, the selected item's line, Auto-fit and Secure); the toggle shows the whole board.
  const more = button(t('ui.more'), () => setMini(!isMini()), {
    class: 'cth-focus-more',
    attrs: { 'data-pack': 'more', 'aria-expanded': 'false', title: t('ui.more.hint') },
  });
  const left = h('div', { class: 'pk-left' }, bagsRow, rackRow);
  const right = h('div', { class: 'pk-right' }, secEss, secOpt, bar, bal, noticeEl);
  const scroll = h('div', { class: 'pk-scroll' }, h('div', { class: 'pk-cols' }, left, right));
  const el = h(
    'section',
    {
      class: 'pk',
      attrs: { 'data-pack': 'overlay', 'aria-label': t('pack.title') },
    },
    h('header', { class: 'pk-head' }, h('h2', { class: 'pk-title', text: t('pack.title') }), countEl, more, back),
    scroll,
  );
  root.append(el);
  const isMini = () => el.classList.contains('pk--mini');
  function setMini(on: boolean) {
    el.classList.toggle('pk--mini', on);
    more.setAttribute('aria-expanded', String(!on));
    more.title = t(on ? 'ui.more.hint' : 'ui.less.hint');
    more.textContent = t(on ? 'ui.more' : 'ui.less');
    // A control that went out of sight cannot keep focus: the toggle takes it.
    const a = document.activeElement;
    if (on && a instanceof HTMLElement && el.contains(a) && a.getClientRects().length === 0)
      more.focus({ preventScroll: true });
  }
  setMini(true);
  more.focus({ preventScroll: true });
  // Back to the small card on the next action in the view, and on Escape before Escape leaves.
  document.addEventListener(
    'pointerdown',
    (e) => {
      const tg = e.target;
      if (isMini() || !(tg instanceof Element) || !root.contains(tg)) return;
      if (tg.closest('.pk, .cth-top, .cth-modals, .pk-drag')) return;
      setMini(true);
    },
    { signal: sig, capture: true },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || isMini() || root.querySelector('.cth-modals > *')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) setMini(true);
    },
    { signal: sig, capture: true },
  );

  /* ---------- helpers ---------- */
  const installed = () => state().installed;
  const packedNow = (): PackedMap => state().packed as PackedMap;
  const placementOf = (id: string): Placement | null => {
    const p = packedNow()[id];
    return p ?? null;
  };
  const isWorn = (id: string) => state().worn.includes(id);
  const dispatch = (ev: Parameters<typeof store.dispatch>[0]) => {
    const r = store.dispatch(ev);
    if (!r.ok) {
      const msg = t(r.reason.messageKey);
      say(msg, 'neutral');
      ctx.ui.announce(msg);
      hooks.changed({ kind: 'reject', reason: r.reason.messageKey });
      return null;
    }
    return r;
  };
  const push = (u: Undo) => {
    undo.push(u);
    if (undo.length > 40) undo.shift();
  };
  const cellPx = () => {
    const l = layerEls.get(zones[0]!);
    const d = cfg.inventory.zones[zones[0]!]!;
    const r = l?.getBoundingClientRect();
    return r && r.width > 0 ? r.width / d.width : 48;
  };

  /* ---------- selection ---------- */
  function select(id: string | null) {
    if (!id) {
      sel = null;
      hooks.changed({ kind: 'select', id: null });
      renderAll();
      return;
    }
    const d = def(id);
    const placed = placementOf(id);
    let cursor: Placement | null = null;
    if (d.allowedZoneType !== 'worn') {
      cursor = placed ?? startCursor(cfg, packedNow(), installed(), d);
    }
    sel = { id, rotation: placed?.rotation ?? 0, cursor, cursorOn: false };
    if (cursor) cursor = clampCursor(cfg, d, { ...cursor, rotation: sel.rotation });
    sel.cursor = cursor;
    const touch = root.closest('.cth')?.classList.contains('cth--touch') ?? false;
    const msg = t(d.allowedZoneType === 'worn' ? (touch ? 'pack.selectedWornTouch' : 'pack.selectedWorn') : touch ? 'pack.selectedHintTouch' : 'pack.selectedHint', { name: nameOf(id) });
    say(msg);
    ctx.ui.announce(msg);
    hooks.changed({ kind: 'select', id });
    renderAll();
  }

  function setCursor(p: Placement | null, on = true) {
    if (!sel) return;
    sel.cursor = p;
    sel.cursorOn = on && !!p;
  }

  /* ---------- actions ---------- */
  function place(p: Placement) {
    if (!sel) {
      say(t('pack.nothingSelected'), 'neutral');
      return false;
    }
    const d = def(sel.id);
    const chk = validate(cfg, packedNow(), installed(), d, p);
    if (!chk.ok) {
      const msg = t(reasonKey(chk.reason));
      say(msg, 'neutral');
      ctx.ui.announce(msg);
      hooks.changed({ kind: 'reject', reason: chk.reason });
      shakeZone(p.zone);
      return false;
    }
    const prev = placementOf(sel.id);
    const id = sel.id;
    const r = dispatch({ type: 'PACK', item: id, zone: p.zone, x: p.x, y: p.y, rotation: p.rotation });
    if (!r) return false;
    push({ kind: 'pack', id, prev });
    const msg = t(prev ? 'pack.moved' : 'pack.placed', { name: nameOf(id) });
    say(msg);
    ctx.ui.announce(msg);
    settleIds.add(id);
    sel = prev
      ? { id, rotation: p.rotation, cursor: p, cursorOn: false }
      : null;
    hooks.changed({ kind: 'pack', id, zone: p.zone, moved: !!prev });
    renderAll();
    checkComplete();
    return true;
  }

  function unpack(id: string) {
    if (isWorn(id)) return takeOff(id);
    const prev = placementOf(id);
    if (!prev) {
      say(t('reject.not_packed'), 'neutral');
      return;
    }
    const r = dispatch({ type: 'UNPACK', item: id });
    if (!r) return;
    push({ kind: 'unpack', id, prev });
    const msg = t('pack.unpacked', { name: nameOf(id) });
    say(msg);
    ctx.ui.announce(msg);
    if (sel?.id === id) sel = null;
    hooks.changed({ kind: 'unpack', id });
    renderAll();
  }
  function unpackSel() {
    if (!sel) {
      say(t('pack.nothingSelected'), 'neutral');
      return;
    }
    unpack(sel.id);
  }

  function wear(id: string) {
    const r = dispatch({ type: 'WEAR', item: id });
    if (!r) return;
    push({ kind: 'wear', id });
    const msg = t('pack.wore', { name: nameOf(id) });
    say(msg);
    ctx.ui.announce(msg);
    sel = null;
    settleIds.add(id);
    hooks.changed({ kind: 'wear', id });
    renderAll();
    checkComplete();
  }
  function takeOff(id: string) {
    const r = dispatch({ type: 'UNWEAR', item: id });
    if (!r) return;
    push({ kind: 'unwear', id });
    const msg = t('pack.tookOff', { name: nameOf(id) });
    say(msg);
    ctx.ui.announce(msg);
    if (sel?.id === id) sel = null;
    hooks.changed({ kind: 'unwear', id });
    renderAll();
  }
  function toggleWorn(id: string) {
    if (isWorn(id)) takeOff(id);
    else wear(id);
  }

  function autoFit() {
    const before = { packed: { ...packedNow() }, worn: [...state().worn] };
    const r = dispatch({ type: 'AUTO_PACK' });
    if (!r) return;
    const returned = (r.ok && 'returned' in r ? r.returned : undefined) ?? [];
    const after = state();
    const changed =
      JSON.stringify(before.packed) !== JSON.stringify(after.packed) ||
      before.worn.length !== after.worn.length;
    if (!changed) {
      say(t('pack.autoNoChange'));
      return;
    }
    push({ kind: 'auto', packed: before.packed, worn: before.worn });
    for (const id of Object.keys(after.packed)) settleIds.add(id);
    let msg = t('pack.autoDone');
    if (returned.length > 0) {
      msg += ` ${t('pack.autoReturned', { items: returned.map(nameOf).join(', ') })}`;
    }
    say(msg);
    ctx.ui.announce(msg);
    sel = null;
    hooks.changed({ kind: 'auto', returned });
    renderAll();
    checkComplete();
  }

  function secure() {
    const s = state();
    if (s.rackSecured) return;
    if (!rackLoaded(cfg, packedNow())) {
      const msg = t('pack.strapNeedBedroll');
      say(msg, 'neutral');
      ctx.ui.announce(msg);
      return;
    }
    const bedroll = items.find((i) => i.allowedZoneType === 'rack' && i.required);
    const prev = bedroll ? placementOf(bedroll.id) : null;
    const r = dispatch({ type: 'SECURE_RACK' });
    if (!r) {
      resetStrap();
      return;
    }
    if (bedroll && prev) push({ kind: 'secure', id: bedroll.id, prev });
    const msg = t('pack.strapDone');
    say(msg);
    ctx.ui.announce(msg);
    pop(t('pack.strapPop'));
    hooks.changed({ kind: 'secure' });
    renderAll();
    checkComplete();
  }

  function undoLast() {
    const u = undo.pop();
    if (!u) {
      say(t('pack.nothingToUndo'), 'neutral');
      return;
    }
    const send = (ev: Parameters<typeof store.dispatch>[0]) => store.dispatch(ev);
    if (u.kind === 'pack') {
      if (u.prev) send({ type: 'PACK', item: u.id, zone: u.prev.zone, x: u.prev.x, y: u.prev.y, rotation: u.prev.rotation });
      else send({ type: 'UNPACK', item: u.id });
    } else if (u.kind === 'unpack') {
      send({ type: 'PACK', item: u.id, zone: u.prev.zone, x: u.prev.x, y: u.prev.y, rotation: u.prev.rotation });
    } else if (u.kind === 'wear') send({ type: 'UNWEAR', item: u.id });
    else if (u.kind === 'unwear') send({ type: 'WEAR', item: u.id });
    else if (u.kind === 'secure') {
      send({ type: 'UNPACK', item: u.id });
      send({ type: 'PACK', item: u.id, zone: u.prev.zone, x: u.prev.x, y: u.prev.y, rotation: u.prev.rotation });
    } else {
      // Restore a whole layout: clear what differs first, then put the old ones back.
      const cur = packedNow();
      for (const id of Object.keys(cur)) {
        const o = u.packed[id];
        const c = cur[id]!;
        if (!o || o.zone !== c.zone || o.x !== c.x || o.y !== c.y || o.rotation !== c.rotation)
          send({ type: 'UNPACK', item: id });
      }
      for (const id of state().worn) if (!u.worn.includes(id)) send({ type: 'UNWEAR', item: id });
      for (const id of Object.keys(u.packed)) {
        if (packedNow()[id]) continue;
        const o = u.packed[id]!;
        send({ type: 'PACK', item: id, zone: o.zone, x: o.x, y: o.y, rotation: o.rotation });
      }
      for (const id of u.worn) if (!state().worn.includes(id)) send({ type: 'WEAR', item: id });
    }
    sel = null;
    say(t('pack.undone'));
    ctx.ui.announce(t('pack.undone'));
    hooks.changed({ kind: 'undo' });
    renderAll();
  }

  function rotate() {
    if (!sel) {
      say(t('pack.nothingSelected'), 'neutral');
      return;
    }
    const d = def(sel.id);
    if (d.allowedZoneType === 'worn' || !d.rotatable) {
      const msg = t('reject.pack.rotation');
      say(msg, 'neutral');
      ctx.ui.announce(msg);
      return;
    }
    sel.rotation = sel.rotation === 0 ? 90 : 0;
    const base = sel.cursor ?? startCursor(cfg, packedNow(), installed(), d);
    sel.cursor = clampCursor(cfg, d, { ...base, rotation: sel.rotation });
    sel.cursorOn = true;
    hooks.changed({ kind: 'rotate' });
    if (drag?.live) {
      sizeGhost();
      renderCells();
      return;
    }
    // A packed item turns in place when the turned footprint is free there.
    const placed = placementOf(sel.id);
    if (placed) {
      const next: Placement = { zone: placed.zone, x: placed.x, y: placed.y, rotation: sel.rotation };
      const alt = clampCursor(cfg, d, next);
      if (validate(cfg, packedNow(), installed(), d, next).ok) {
        place(next);
        return;
      }
      sel.cursor = alt;
    }
    const msg = `${nameOf(sel.id)}: ${sel.rotation} / 90`;
    ctx.ui.announce(msg);
    renderAll();
  }

  function tapCell(zone: string, cell: { x: number; y: number }) {
    if (drag?.live) return;
    if (!sel) {
      say(t('pack.nothingSelected'), 'neutral');
      return;
    }
    const d = def(sel.id);
    if (d.allowedZoneType === 'worn') {
      say(t('reject.pack.worn'), 'neutral');
      return;
    }
    const p = placementForTap(cfg, packedNow(), installed(), d, sel.rotation, zone, cell);
    if (p) {
      place(p);
      return;
    }
    const anchor = anchorForPointer(d, sel.rotation, cell);
    place({ zone, x: anchor.x, y: anchor.y, rotation: sel.rotation });
  }

  function hoverCell(zone: string, cell: { x: number; y: number }) {
    if (!sel || drag?.live) return;
    const d = def(sel.id);
    if (d.allowedZoneType === 'worn') return;
    const a = anchorForPointer(d, sel.rotation, cell);
    sel.cursor = { zone, x: a.x, y: a.y, rotation: sel.rotation };
    sel.cursorOn = true;
    renderCells();
  }

  /* ---------- 3D view toggle and comic pop ---------- */
  let viewBags = false;
  function toggleView() {
    viewBags = !viewBags;
    btnView.textContent = t(viewBags ? 'pack.viewBench' : 'pack.viewBags');
    btnView.setAttribute('aria-pressed', String(viewBags));
    hooks.view(viewBags ? 'bags' : 'bench');
  }

  function pop(text: string) {
    const p = h('div', { class: 'pk-pop', text, attrs: { 'aria-hidden': 'true' } });
    root.append(p);
    if (reduced()) {
      gsap.delayedCall(0.9, () => p.remove());
      return;
    }
    gsap.fromTo(
      p,
      { xPercent: -50, yPercent: -50, scale: 0.3, rotate: -10, opacity: 0 },
      {
        scale: 1.15,
        rotate: -5,
        opacity: 1,
        duration: 0.22,
        ease: 'back.out(2.2)',
        onComplete: () => {
          gsap.to(p, { yPercent: -90, opacity: 0, duration: 0.5, delay: 0.5, ease: 'power1.in', onComplete: () => p.remove() });
        },
      },
    );
  }

  function checkComplete() {
    const done = state().completed.includes('pack');
    if (done && !announcedComplete) {
      const msg = t('pack.complete');
      say(msg);
      ctx.ui.announce(msg);
    }
    announcedComplete = done;
  }

  function shakeZone(z: string) {
    const g = gridEls.get(z);
    if (!g || reduced()) return;
    g.classList.remove('pk-shake');
    void g.offsetWidth;
    g.classList.add('pk-shake');
  }

  /* ---------- strap pull ---------- */
  let strapDrag: { pid: number; y0: number; h0: number } | null = null;
  const strapSpan = () => Math.max(1, strapTrack.clientHeight - 4 - 48);
  const setStrapPos = (p: number) => {
    strapHandle.style.top = `${4 + p * strapSpan()}px`;
    hooks.strap(p);
  };
  function resetStrap() {
    if (reduced()) {
      setStrapPos(0);
      return;
    }
    const o = { v: parseFloat(strapHandle.style.top || '4') > 4 ? (parseFloat(strapHandle.style.top) - 4) / strapSpan() : 0 };
    gsap.to(o, { v: 0, duration: 0.2, ease: 'power2.out', onUpdate: () => setStrapPos(o.v) });
  }
  const strapReady = () => rackLoaded(cfg, packedNow()) && !state().rackSecured;
  strapHandle.addEventListener(
    'pointerdown',
    (e) => {
      if (!strapReady() || e.button !== 0) return;
      try {
        strapHandle.setPointerCapture(e.pointerId);
      } catch {
        /* capture is best effort */
      }
      strapDrag = { pid: e.pointerId, y0: e.clientY, h0: parseFloat(strapHandle.style.top || '4') - 4 };
      e.preventDefault();
    },
    { signal: sig },
  );
  strapHandle.addEventListener(
    'pointermove',
    (e) => {
      if (!strapDrag || e.pointerId !== strapDrag.pid) return;
      const p = Math.min(1, Math.max(0, (strapDrag.h0 + e.clientY - strapDrag.y0) / strapSpan()));
      setStrapPos(p);
    },
    { signal: sig },
  );
  const strapUp = (e: PointerEvent) => {
    if (!strapDrag || e.pointerId !== strapDrag.pid) return;
    strapDrag = null;
    const p = (parseFloat(strapHandle.style.top || '4') - 4) / strapSpan();
    if (p >= 0.85) secure();
    else resetStrap();
  };
  strapHandle.addEventListener('pointerup', strapUp, { signal: sig });
  strapHandle.addEventListener('pointercancel', () => {
    strapDrag = null;
    resetStrap();
  }, { signal: sig });
  strapHandle.addEventListener(
    'click',
    (e) => {
      // Keyboard (detail 0) or a plain tap: the equal, one step path.
      if (e.detail > 0 && strapReady()) {
        const p = (parseFloat(strapHandle.style.top || '4') - 4) / strapSpan();
        if (p > 0.05) return;
      }
      if (e.detail === 0) secure();
    },
    { signal: sig },
  );
  strapHandle.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        secure();
      }
    },
    { signal: sig },
  );

  /* ---------- drag ---------- */
  function sizeGhost() {
    if (!drag || !sel || !drag.ghost) return;
    const d = def(drag.id);
    const f = footprint(d, sel.rotation);
    const px = cellPx();
    drag.ghost.style.width = `${f.w * px}px`;
    drag.ghost.style.height = `${f.h * px}px`;
  }

  function slotUnder(px: number, py: number): string | null {
    for (const [id, b] of slotEls) {
      const r = b.getBoundingClientRect();
      if (px >= r.left - 6 && px <= r.right + 6 && py >= r.top - 6 && py <= r.bottom + 6) return id;
    }
    return null;
  }

  function dragTo(px: number, py: number) {
    if (!drag || !sel || !drag.ghost) return;
    const d = def(drag.id);
    const gw = parseFloat(drag.ghost.style.width) || 48;
    const gh = parseFloat(drag.ghost.style.height) || 48;
    drag.ghost.style.transform = `translate(${px - gw / 2}px, ${py - gh / 2}px)`;
    drag.slot = slotUnder(px, py);
    if (d.allowedZoneType === 'worn') {
      renderCells();
      return;
    }
    let found = false;
    for (const z of zones) {
      const dims = cfg.inventory.zones[z]!;
      const layer = layerEls.get(z)!;
      const cell = cellFromPoint(layer.getBoundingClientRect(), dims.width, dims.height, px, py);
      if (!cell) continue;
      const a = anchorForPointer(d, sel.rotation, cell);
      sel.cursor = { zone: z, x: a.x, y: a.y, rotation: sel.rotation };
      sel.cursorOn = true;
      found = true;
      break;
    }
    if (!found) sel.cursorOn = false;
    renderCells();
  }

  function beginDrag(x: number, y: number) {
    if (!drag || !sel) return;
    drag.live = true;
    const d = def(drag.id);
    const ghost = h('div', { class: 'pk-drag', attrs: { 'aria-hidden': 'true' } }, h('img', { attrs: { src: icon(d.id), alt: '', draggable: 'false' } }));
    el.append(ghost);
    drag.ghost = ghost;
    sizeGhost();
    drag.el.style.opacity = '0.35';
    dragTo(x, y);
  }

  function endDrag(cancelled: boolean) {
    const dr = drag;
    drag = null;
    if (!dr) return;
    dr.el.style.opacity = '';
    if (!dr.live || !dr.ghost) return;
    suppressClick = true;
    window.setTimeout(() => (suppressClick = false), 0);
    const ghost = dr.ghost;
    const d = def(dr.id);
    if (!cancelled && sel) {
      if (d.allowedZoneType === 'worn') {
        if (dr.slot === d.id && !isWorn(d.id)) {
          ghost.remove();
          wear(d.id);
          return;
        }
      } else if (sel.cursorOn && sel.cursor) {
        if (place(sel.cursor)) {
          ghost.remove();
          return;
        }
      } else if (dr.from === 'placed') {
        // Dropped outside every grid: the item stays where it was.
        say(t('reject.pack.zone'), 'neutral');
      }
    }
    // Back to where it came from in 180 ms.
    const gw = parseFloat(ghost.style.width) || 48;
    const gh = parseFloat(ghost.style.height) || 48;
    if (reduced()) ghost.remove();
    else {
      ghost.style.transition = 'transform 180ms ease-out, opacity 180ms';
      ghost.style.transform = `translate(${dr.originRect.left + dr.originRect.width / 2 - gw / 2}px, ${dr.originRect.top + dr.originRect.height / 2 - gh / 2}px)`;
      ghost.style.opacity = '0.2';
      gsap.delayedCall(0.2, () => ghost.remove());
    }
    if (sel) sel.cursorOn = false;
    renderAll();
  }

  let suppressClick = false;

  function wireDraggable(node: HTMLElement, id: string, from: 'chip' | 'placed') {
    node.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || drag) return;
        try {
          node.setPointerCapture(e.pointerId);
        } catch {
          /* best effort */
        }
        drag = {
          id,
          from,
          ghost: null,
          el: node,
          pid: e.pointerId,
          x0: e.clientX,
          y0: e.clientY,
          live: false,
          originRect: node.getBoundingClientRect(),
          slot: null,
        };
      },
      { signal: sig },
    );
    node.addEventListener(
      'pointermove',
      (e) => {
        if (!drag || drag.pid !== e.pointerId || drag.el !== node) return;
        if (!drag.live) {
          if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_SLOP) return;
          // Start: make this the selection without rebuilding the dragged node.
          const d = def(id);
          const placed = placementOf(id);
          sel = {
            id,
            rotation: placed?.rotation ?? 0,
            cursor: d.allowedZoneType === 'worn' ? null : (placed ?? startCursor(cfg, packedNow(), installed(), d)),
            cursorOn: false,
          };
          hooks.changed({ kind: 'select', id });
          beginDrag(e.clientX, e.clientY);
          return;
        }
        dragTo(e.clientX, e.clientY);
      },
      { signal: sig },
    );
    const up = (e: PointerEvent, cancelled: boolean) => {
      if (!drag || drag.pid !== e.pointerId || drag.el !== node) return;
      if (!drag.live) {
        drag = null;
        // A tap: select (or deselect when it already is).
        if (cancelled) return;
        suppressClick = true;
        window.setTimeout(() => (suppressClick = false), 0);
        if (sel?.id === id) select(null);
        else select(id);
        return;
      }
      endDrag(cancelled);
    };
    node.addEventListener('pointerup', (e) => up(e, false), { signal: sig });
    node.addEventListener('pointercancel', (e) => up(e, true), { signal: sig });
    node.addEventListener(
      'click',
      (e) => {
        if (suppressClick) return;
        // Keyboard activation (detail 0): Enter on a selected item places it.
        if (e.detail === 0) {
          if (sel?.id === id) {
            commitSelected();
          } else select(id);
        }
      },
      { signal: sig },
    );
  }

  function commitSelected() {
    if (!sel) return;
    const d = def(sel.id);
    if (d.allowedZoneType === 'worn') {
      toggleWorn(sel.id);
      return;
    }
    if (!sel.cursor) return;
    place(sel.cursor);
  }

  /* ---------- keyboard ---------- */
  el.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        if ((e.key === 'z' || e.key === 'Z') && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          undoLast();
        }
        return;
      }
      const dirs: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      const dir = dirs[e.key];
      if (dir && sel && e.target !== strapHandle) {
        const d = def(sel.id);
        if (d.allowedZoneType === 'worn') return;
        e.preventDefault();
        e.stopPropagation();
        const base = sel.cursor ?? startCursor(cfg, packedNow(), installed(), d);
        sel.cursor = stepCursor(cfg, d, { ...base, rotation: sel.rotation }, dir);
        sel.cursorOn = true;
        renderCells();
        const chk = validate(cfg, packedNow(), installed(), d, sel.cursor);
        ctx.ui.announce(
          `${zoneTitle(sel.cursor.zone)}, ${sel.cursor.x + 1}, ${sel.cursor.y + 1}. ${chk.ok ? t('pack.cellFree') : t(reasonKey(chk.reason))}`,
        );
        return;
      }
      if (e.key === 'Enter' && sel && e.target !== strapHandle) {
        const tgt = e.target as HTMLElement;
        if (tgt.matches('[data-pack="back"], [data-pack="undo"], [data-pack="auto"], [data-pack="secure"], [data-pack="view"], [data-pack="unpack"], [data-pack="rotate"], [data-slot]')) return;
        e.preventDefault();
        e.stopPropagation();
        commitSelected();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        e.preventDefault();
        e.stopPropagation();
        unpackSel();
      }
    },
    { signal: sig },
  );

  /* ---------- render ---------- */
  const settleIds = new Set<string>();

  function previewPlacement(): { p: Placement; ok: boolean; reason: string | null } | null {
    if (!sel || !sel.cursor || !sel.cursorOn) return null;
    const d = def(sel.id);
    if (d.allowedZoneType === 'worn') return null;
    const chk = validate(cfg, packedNow(), installed(), d, sel.cursor);
    return { p: sel.cursor, ok: chk.ok, reason: chk.ok ? null : chk.reason };
  }

  function renderCells() {
    const open = sel && def(sel.id).allowedZoneType !== 'worn'
      ? highlightCells(cfg, packedNow(), installed(), def(sel.id), sel.rotation)
      : null;
    const pv = previewPlacement();
    const pvCells = pv && sel ? footprintCells(def(sel.id), pv.p) : [];
    for (const z of zones) {
      const dims = cfg.inventory.zones[z]!;
      const set = open?.get(z);
      const cells = cellEls.get(z)!;
      const placedHere = Object.keys(packedNow()).filter((id) => packedNow()[id]!.zone === z);
      cells.forEach((c, i) => {
        const x = i % dims.width;
        const y = Math.floor(i / dims.width);
        const inPv = pv && pv.p.zone === z && pvCells.some((q) => q.x === x && q.y === y);
        c.classList.toggle('is-open', !!set?.has(y * dims.width + x) && !inPv);
        c.classList.toggle('is-ok', !!inPv && !!pv?.ok);
        c.classList.toggle('is-bad', !!inPv && !pv?.ok);
        c.classList.toggle('is-cursor', !!(pv && pv.p.zone === z && pv.p.x === x && pv.p.y === y));
        const taken = placedHere.some((id) => {
          const p = packedNow()[id]!;
          const f = footprint(def(id), p.rotation);
          return x >= p.x && x < p.x + f.w && y >= p.y && y < p.y + f.h;
        });
        c.setAttribute(
          'aria-label',
          t('pack.cellLabel', {
            zone: zoneTitle(z),
            x: String(x + 1),
            y: String(y + 1),
            state: t(taken ? 'pack.cellTaken' : 'pack.cellFree'),
          }),
        );
      });
    }
    for (const [id, b] of slotEls) {
      const d = sel ? def(sel.id) : null;
      const over = !!drag?.live && drag.slot === id;
      const match = !!d && d.id === id && !isWorn(id);
      b.classList.toggle('is-ok', over && match);
      b.classList.toggle('is-bad', over && !match);
      b.classList.toggle('is-open', !over && match);
    }
  }

  function renderAll() {
    const s = state();
    const cfgZ = cfg.inventory;
    const focusedId = (document.activeElement as HTMLElement | null)?.dataset?.item ?? null;
    // Zones: lock state, counts, placed items.
    for (const z of zones) {
      const info = cfgZ.zoneInfo[z]!;
      const locked = !s.installed.includes(info.requires);
      zoneEls.get(z)!.classList.toggle('is-locked', locked);
      const dims = cfgZ.zones[z]!;
      let used = 0;
      const layer = layerEls.get(z)!;
      layer.replaceChildren();
      for (const id of Object.keys(s.packed)) {
        const p = s.packed[id]!;
        if (p.zone !== z) continue;
        const d = def(id);
        const f = footprint(d, p.rotation);
        used += f.w * f.h;
        const b = h(
          'button',
          {
            class: `pk-placed${sel?.id === id ? ' is-selected' : ''}`,
            type: 'button',
            attrs: {
              'data-item': id,
              'data-essential': String(d.required),
              'aria-label': `${t('pack.itemLabel', { name: nameOf(id), w: String(f.w), h: String(f.h) })}, ${t('pack.itemPacked')}`,
              'aria-pressed': String(sel?.id === id),
            },
          },
          h('img', { attrs: { src: icon(id), alt: '', draggable: 'false' } }),
        );
        b.style.left = `${(p.x / dims.width) * 100}%`;
        b.style.top = `${(p.y / dims.height) * 100}%`;
        b.style.width = `${(f.w / dims.width) * 100}%`;
        b.style.height = `${(f.h / dims.height) * 100}%`;
        if (settleIds.has(id) && !reduced()) b.classList.add('is-settle');
        wireDraggable(b, id, 'placed');
        layer.append(b);
      }
      zoneCount.get(z)!.textContent = `${used}/${dims.width * dims.height}`;
    }
    // Chips.
    const buildChips = (host: HTMLElement, list: typeof items) => {
      host.replaceChildren();
      for (const d of list) {
        const done = d.allowedZoneType === 'worn' ? s.worn.includes(d.id) : d.id in s.packed;
        const f = footprint(d, 0);
        const b = h(
          'button',
          {
            class: `pk-chip${sel?.id === d.id ? ' is-selected' : ''}${done ? ' is-done' : ''}`,
            type: 'button',
            attrs: {
              'data-item': d.id,
              'data-kind': d.required ? 'essential' : 'optional',
              'data-done': String(done),
              'aria-label': `${t('pack.itemLabel', { name: nameOf(d.id), w: String(f.w), h: String(f.h) })}, ${t(done ? 'pack.itemPacked' : 'pack.itemOnBench')}${d.required ? '' : `, ${t('pack.optionalTag')}`}`,
              'aria-pressed': String(sel?.id === d.id),
            },
          },
          h('img', { attrs: { src: icon(d.id), alt: '', draggable: 'false' } }),
          h('span', { class: 'pk-tick', text: '✓', attrs: { 'aria-hidden': 'true' } }),
          h('span', { class: 'pk-nm', text: nameOf(d.id), attrs: { 'aria-hidden': 'true' } }),
        );
        wireDraggable(b, d.id, 'chip');
        host.append(b);
      }
    };
    buildChips(essChips, items.filter((i) => i.required));
    buildChips(optChips, items.filter((i) => !i.required));
    const missing = missingEssentials(cfg, s.packed as PackedMap, s.worn);
    const total = items.filter((i) => i.required).length;
    essCount.textContent = `${total - missing.length}/${total}`;
    countEl.textContent = missing.length === 0 ? t('pack.essentialsDone') : t('pack.essentialsLeft', { n: String(missing.length) });
    // Worn slots.
    for (const [id, b] of slotEls) {
      const on = s.worn.includes(id);
      b.classList.toggle('is-on', on);
      b.replaceChildren(h('img', { attrs: { src: icon(id), alt: '', draggable: 'false' } }));
      (b.firstElementChild as HTMLElement).style.opacity = on ? '1' : '0.3';
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', `${nameOf(id)}: ${t(on ? 'pack.worn' : 'pack.notWorn')}. ${t(on ? 'pack.takeOff' : 'pack.wear')}`);
    }
    // Balance.
    const bl = balance(cfg, s.packed as PackedMap);
    balMark.style.left = `${50 + bl.tilt * 45}%`;
    balText.textContent = `${t(bl.label === 'left' ? 'pack.balanceLeft' : bl.label === 'right' ? 'pack.balanceRight' : 'pack.balanceEven')}. ${t('pack.balanceNote')}`;
    // Strap and toolbar.
    const ready = strapReady();
    strapWrap.classList.toggle('is-ready', ready);
    strapWrap.classList.toggle('is-done', s.rackSecured);
    strapHandle.setAttribute('aria-disabled', String(!ready));
    strapText.textContent = s.rackSecured ? t('pack.secured') : ready ? t('pack.strapHint') : t('pack.strapNeedBedroll');
    if (s.rackSecured) strapHandle.style.top = '';
    else if (!strapDrag) strapHandle.style.top = '4px';
    const setDis = (b: HTMLButtonElement, off: boolean) => {
      b.setAttribute('aria-disabled', String(off));
      b.disabled = false;
    };
    setDis(btnUndo, undo.length === 0);
    setDis(btnSecure, !ready);
    btnSecure.textContent = s.rackSecured ? t('pack.secured') : t('pack.secureShort');
    setDis(btnRotate, !sel || !!(sel && !def(sel.id).rotatable));
    setDis(btnUnpack, !sel || !(sel.id in s.packed || s.worn.includes(sel.id)));
    renderCells();
    // Settle: clear the flags after the paint.
    settleIds.clear();
    // Restore focus lost by the rebuild.
    if (focusedId && !el.contains(document.activeElement)) {
      el.querySelector<HTMLElement>(`[data-item="${focusedId}"]`)?.focus({ preventScroll: true });
    }
  }

  // Disabled toolbar buttons keep focus but do nothing.
  for (const b of [btnUndo, btnSecure, btnRotate, btnUnpack]) {
    b.addEventListener(
      'click',
      (e) => {
        if (b.getAttribute('aria-disabled') === 'true') {
          e.stopImmediatePropagation();
          if (b === btnUndo) say(t('pack.nothingToUndo'), 'neutral');
          else if (b === btnSecure) say(t('pack.strapNeedBedroll'), 'neutral');
          else say(t('pack.nothingSelected'), 'neutral');
        }
      },
      { signal: sig, capture: true },
    );
  }

  renderAll();

  return {
    el,
    render: renderAll,
    select,
    selected: () => sel?.id ?? null,
    rotate,
    undo: undoLast,
    pop,
    dispose() {
      abort.abort();
      el.remove();
      for (const p of root.querySelectorAll('.pk-pop')) p.remove();
    },
  };
}
