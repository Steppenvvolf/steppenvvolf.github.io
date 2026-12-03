/*
 * PACK: the packing bench, the saddlebags and rack on the bike, and the flask
 * on the memory shelf. The eighteen items rest on the bench as pick targets;
 * an item leaves the bench only after the state layer accepted its placement
 * and comes back on unpack (never lost). The overlay (pack-ui.ts) does the
 * planning; this file ties it to the 3D scene, the camera, sound and state.
 */
import * as THREE from 'three';
import type { Feature, FeatureContext } from './api.ts';
import { lockReason } from '../state/selectors.ts';
import { footprint, itemById } from '../state/inventory.ts';
import { createPackOverlay } from './pack-ui.ts';
import type { PackOverlay } from './pack-ui.ts';
import {
  BENCH_Y,
  BOTTLES,
  WATER_LIQUID,
  createBikeFill,
  createFlaskStation,
  createItemProps,
} from './pack-props.ts';
import type { FlaskStation, ItemProp } from './pack-props.ts';
import { createView } from './task-kit/view.ts';
import type { TaskView } from './task-kit/view.ts';
import type { GestureSink } from '../input/router.ts';

const TASK = 'pack';
const COMPACT = '(max-height: 450px) and (orientation: landscape)';

/** The bench top proxy: thin, so it never hides an item from the pick ray. */
const BENCH = { x: 4.475, y: 0.9, z: 1.65, w: 1.0, d: 1.85 };
/** Memory shelf board where the bottles stand (world). */
const SHELF = { x: 4.5, y: 1.08, z: 3.62 };

export const packFeature: Feature = (ctx) => {
  const { t, store, config, gsap, audio, camera, picker, scene } = ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  if (!rootEl || !canvas) return;
  const reduced = () => ctx.reducedMotion();
  const dimsOf = (id: string) => {
    const d = itemById(config, id);
    return d ? footprint(d, 0) : { w: 1, h: 1 };
  };

  const props = createItemProps(ctx, BENCH_Y);
  const fill = createBikeFill(ctx);
  const station = createFlaskStation(ctx, SHELF);
  const view0: { v: TaskView | null } = { v: null };

  /* ---------- camera anchors ---------- */
  const mkAnchor = (name: string, at: [number, number, number], look: [number, number, number]) => {
    const c = new THREE.PerspectiveCamera();
    c.position.set(...at);
    c.lookAt(new THREE.Vector3(...look));
    const o = new THREE.Object3D();
    o.name = name;
    o.position.copy(c.position);
    o.quaternion.copy(c.quaternion);
    scene.add(o);
    o.updateMatrixWorld(true);
    ctx.disposer.add(() => o.removeFromParent());
    return o;
  };
  const camBench = mkAnchor('cam_pack_bench', [2.75, 1.78, 1.65], [4.5, 0.92, 1.65]);
  const camBags = mkAnchor('cam_pack_bags', [-1.55, 1.25, 2.55], [0, 0.62, 0.95]);
  const camFlask = mkAnchor('cam_pack_flask', [3.35, 1.62, 3.62], [4.5, 1.2, 3.62]);

  /* ---------- state helpers ---------- */
  const unlockReason = () => lockReason(store.getState(), config, TASK);
  const isPlaced = (id: string) => {
    const s = store.getState();
    return id in s.packed || s.worn.includes(id);
  };

  /* ---------- bench props: show/hide with a settle ---------- */
  const shown = new Map<string, boolean>();
  const hideProp = (p: ItemProp, animate: boolean) => {
    gsap.killTweensOf(p.group.scale);
    if (!animate || reduced()) {
      p.group.visible = false;
      return;
    }
    // The hide sits on the last tween, not the timeline: showProp's killTweensOf then cancels it too
    // (a timeline onComplete still fired after its tweens were killed and hid a shown item).
    const tl = gsap.timeline();
    tl.to(p.group.scale, { x: 1.14, y: 0.72, z: 1.14, duration: 0.07, ease: 'power1.out' }).to(p.group.scale, {
      x: 0.01,
      y: 0.01,
      z: 0.01,
      duration: 0.16,
      ease: 'power2.in',
      onComplete: () => void (p.group.visible = false),
    });
  };
  const showProp = (p: ItemProp, animate: boolean) => {
    gsap.killTweensOf(p.group.scale);
    p.group.visible = true;
    if (!animate || reduced()) {
      p.group.scale.setScalar(1);
      return;
    }
    p.group.scale.setScalar(0.01);
    gsap.to(p.group.scale, { x: 1, y: 1, z: 1, duration: 0.55, ease: 'elastic.out(1, 0.4)' });
  };

  let lastPacked = new Set<string>();
  function sync(initial: boolean) {
    const s = store.getState();
    const nowPacked = new Set<string>([...Object.keys(s.packed), ...s.worn]);
    const pops: string[] = [];
    for (const p of props.list()) {
      const placed = nowPacked.has(p.id);
      const was = shown.get(p.id);
      if (was === undefined || initial) {
        p.group.visible = !placed;
        p.group.scale.setScalar(1);
      } else if (placed && was) hideProp(p, true);
      else if (!placed && !was) showProp(p, true);
      shown.set(p.id, !placed);
      if (placed && !lastPacked.has(p.id)) pops.push(p.id);
    }
    lastPacked = nowPacked;
    // Read only hook for tests and the notebook: which items rest on the bench right now.
    rootEl!.dataset.benchItems = props.list().filter((p) => !nowPacked.has(p.id)).map((p) => p.id).join(',');
    fill?.sync(s.packed, s.installed, s.rackSecured, Object.fromEntries(config.inventory.items.map((i) => [i.id, { w: i.width, h: i.height }])), initial ? [] : pops);
  }
  sync(true);
  ctx.onState((_s, e) => {
    sync(!e || e.type === 'RESET');
    if (e && e.type === 'RESET') overlay?.render();
  });

  /* ---------- pick targets on the bench ---------- */
  const tmpC = new THREE.Vector3();
  scene.updateMatrixWorld(true);
  const bench = new THREE.Mesh(
    ctx.disposer.track(new THREE.BoxGeometry(BENCH.w, 0.02, BENCH.d)),
    ctx.disposer.track(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })),
  );
  bench.position.set(BENCH.x, BENCH.y - 0.005, BENCH.z);
  bench.name = 'pack_bench_hit';
  props.root.add(bench);
  props.root.updateMatrixWorld(true);

  const locked = (): boolean => {
    const why = unlockReason();
    if (!why) return false;
    ctx.ui.caption(t(why));
    ctx.ui.announce(t(why));
    return true;
  };

  picker.add({
    id: 'pack_bench',
    meshes: [bench],
    center: new THREE.Vector3(BENCH.x, BENCH.y + 0.05, BENCH.z),
    label: () => t('ui.poi.look', { name: t('pack.poiBench') }),
    setHighlight: () => {},
    onInteract: () => open(null),
  });
  for (const p of props.list()) {
    picker.add({
      id: `pack_${p.id}`,
      meshes: [p.hit],
      center: p.center(new THREE.Vector3()),
      label: () => t('pack.poiItem', { name: t(`items.${p.id}`) }),
      enabled: () => !isPlaced(p.id),
      setHighlight: p.setHighlight,
      onInteract: () => open(p.id),
    });
  }

  /* ---------- the packing session ---------- */
  let overlay: PackOverlay | null = null;
  let session: 'pack' | 'flask' | null = null;
  let lit: string | null = null;
  const setLit = (id: string | null) => {
    if (lit && lit !== id) props.items.get(lit)?.setHighlight(false);
    lit = id;
    if (id) props.items.get(id)?.setHighlight(true);
  };

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pickItem = (x: number, y: number): string | null => {
    const r = canvas.getBoundingClientRect();
    if (r.width === 0) return null;
    ndc.set(((x - r.left) / r.width) * 2 - 1, -(((y - r.top) / r.height) * 2 - 1));
    ray.setFromCamera(ndc, camera);
    const hits = props.list().filter((p) => p.group.visible && !isPlaced(p.id)).map((p) => p.hit);
    const h = ray.intersectObjects(hits, false)[0];
    if (!h) return null;
    return h.object.name.replace('pack_hit_', '');
  };
  const sink = (onPick: (x: number, y: number) => void): GestureSink => {
    let d: { x: number; y: number; moved: boolean } | null = null;
    return {
      down(x, y) {
        d = { x, y, moved: false };
      },
      move(x, y) {
        if (d && Math.hypot(x - d.x, y - d.y) > 8) d.moved = true;
      },
      up(x, y) {
        const g = d;
        d = null;
        if (g && !g.moved) onPick(x, y);
      },
      cancel() {
        d = null;
      },
    };
  };

  function open(id: string | null) {
    if (locked()) return;
    if (session === 'pack' && overlay) {
      if (id) overlay.select(id);
      return;
    }
    session = 'pack';
    ctx.focus.begin({
      id: TASK,
      cam: camBench,
      panel: {
        title: t('pack.title'),
        instruction: t('pack.focusInstruction'),
        steps: [],
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink((x, y) => {
        const hit = pickItem(x, y);
        if (hit) overlay?.select(hit);
        else if (overlay?.selected()) overlay.select(null);
      }),
      onRotate: () => overlay?.rotate(),
      onLeave: closeSession,
    });
    rootEl!.dataset.packOpen = '';
    overlay = createPackOverlay(ctx, rootEl!, {
      close: () => ctx.focus.leave(),
      changed(e) {
        if (e.kind === 'select') {
          setLit(e.id);
        } else if (e.kind === 'pack' || e.kind === 'wear') {
          setLit(null);
          audio.playFx('rustle');
        } else if (e.kind === 'unpack' || e.kind === 'unwear') {
          audio.playFx('rustle', { pitch: 1.25, gain: 0.8 });
        } else if (e.kind === 'auto') {
          setLit(null);
          audio.playFx('rustle');
          audio.play('confirm');
        } else if (e.kind === 'secure') {
          audio.playFx('buckle');
          audio.playFx('clunk', { gain: 0.5, pitch: 1.4 });
        } else if (e.kind === 'undo') {
          audio.playFx('rustle', { pitch: 1.1, gain: 0.7 });
        } else if (e.kind === 'rotate') {
          audio.play('tick');
        } else if (e.kind === 'reject') {
          audio.playFx('slide', { gain: 0.5 });
        }
      },
      strap(v) {
        if (!store.getState().rackSecured) fill?.setStrap(v);
      },
      view(mode) {
        ctx.focus.moveCamera(mode === 'bags' ? camBags : camBench);
        overlay?.el.classList.toggle('pk--peek', mode === 'bags' && matchMedia(COMPACT).matches);
      },
    });
    const v = createView(ctx, canvas!, overlay.el, 1);
    view0.v = v;
    if (id) overlay.select(id);
    const first = overlay.el.querySelector<HTMLElement>(id ? `[data-item="${id}"]` : '.pk-chip');
    first?.focus({ preventScroll: true });
  }

  function closeSession() {
    const s = session;
    session = null;
    if (s !== 'pack') return;
    setLit(null);
    overlay?.dispose();
    overlay = null;
    delete rootEl!.dataset.packOpen;
    view0.v?.clear();
    view0.v = null;
    fill?.setStrap(store.getState().rackSecured ? 1 : 0);
  }

  ctx.onFrame(() => {
    const v = view0.v;
    if (!v || !overlay) return;
    v.beginFrame([overlay.el]);
    v.applyOffset();
    v.endFrame();
  });

  /* ---------- flask on the memory shelf ---------- */
  setupFlask({ ctx, station, camFlask, props, rootEl: rootEl!, canvas: canvas!, pickRay: { ray, ndc }, sink, locked, getSession: () => session, setSession: (s) => void (session = s) });

  ctx.disposer.add(() => {
    closeSession();
    gsap.killTweensOf(props.root);
    for (const p of props.list()) gsap.killTweensOf(p.group.scale);
    void tmpC;
  });
};

/* ---------------------------------------------------------------------- */

interface FlaskDeps {
  ctx: FeatureContext;
  station: FlaskStation;
  camFlask: THREE.Object3D;
  props: ReturnType<typeof createItemProps>;
  rootEl: HTMLElement;
  canvas: HTMLCanvasElement;
  pickRay: { ray: THREE.Raycaster; ndc: THREE.Vector2 };
  sink(onPick: (x: number, y: number) => void): GestureSink;
  locked(): boolean;
  getSession(): 'pack' | 'flask' | null;
  setSession(s: 'pack' | 'flask' | null): void;
}

type Choice = string | 'empty' | null;

function setupFlask(d: FlaskDeps) {
  const { ctx, station, camFlask, props, rootEl, canvas, pickRay } = d;
  const { t, gsap, audio, picker, camera, panel } = ctx;
  const reduced = () => ctx.reducedMotion();
  let choice: Choice = null;
  let busy = false;
  let host: HTMLElement | null = null;
  const bottleIds = [...BOTTLES.map((b) => b.id), 'water'];
  const liquidOf = (id: Choice): number | null => {
    if (!id || id === 'empty') return null;
    if (id === 'water') return WATER_LIQUID;
    return BOTTLES.find((b) => b.id === id)?.liquid ?? null;
  };
  const nameOf = (id: string) =>
    id === 'water' ? t('flask.water') : t(`bottles.${id}.name`);
  const benchFlask = props.items.get('flask');
  const applyLiquid = (id: Choice) => {
    const c = liquidOf(id);
    station.setLevel(c === null ? 0 : 1, c);
    benchFlask?.setLiquid?.(c);
  };

  for (const b of station.bottles.values()) {
    picker.add({
      id: `flask_bottle_${b.id}`,
      meshes: [b.hit],
      center: b.group.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.12, 0)),
      label: () => t('ui.poi.look', { name: t('flask.poi') }),
      setHighlight: b.setHighlight,
      onInteract: () => open(b.id),
    });
  }
  picker.add({
    id: 'flask_station',
    meshes: [station.flaskHit],
    center: station.flask.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0)),
    label: () => t('ui.poi.look', { name: t('flask.title') }),
    setHighlight: station.setFlaskHighlight,
    onInteract: () => open(null),
  });

  /* ---------- UI inside the focus panel ---------- */
  const optBtns = new Map<string, HTMLButtonElement>();
  const status = document.createElement('p');
  status.className = 'pk-note';
  status.setAttribute('role', 'status');
  const statusText = () =>
    choice === null || choice === 'empty'
      ? t('flask.currentEmpty')
      : t('flask.current', { name: nameOf(choice) });

  function renderOpts() {
    for (const [id, b] of optBtns) b.setAttribute('aria-pressed', String(choice === id));
    status.textContent = statusText();
  }

  function build() {
    host = panel.custom;
    host.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'pk-opts';
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', t('flask.title'));
    optBtns.clear();
    const mkBtn = (id: string, label: string, dot: number | null) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cth-btn pk-opt';
      b.dataset.flask = id;
      if (dot !== null) {
        const s = document.createElement('span');
        s.className = 'pk-dot';
        s.style.background = `#${dot.toString(16).padStart(6, '0')}`;
        s.setAttribute('aria-hidden', 'true');
        b.append(s);
      }
      b.append(document.createTextNode(label));
      b.addEventListener('click', () => choose(id));
      optBtns.set(id, b);
      wrap.append(b);
    };
    for (const id of bottleIds) mkBtn(id, nameOf(id), liquidOf(id));
    mkBtn('empty', t('flask.empty'), null);
    const packBtn = document.createElement('button');
    packBtn.type = 'button';
    packBtn.className = 'cth-btn pk-opt cth-btn--primary';
    packBtn.dataset.flask = 'pack';
    packBtn.textContent = t('flask.packFlask');
    packBtn.addEventListener('click', packFlask);
    wrap.append(packBtn);
    host.append(wrap, status);
    renderOpts();
  }

  function packFlask() {
    const s = ctx.store.getState();
    if ('flask' in s.packed) {
      ctx.ui.toast(t('flask.packedNote'));
      return;
    }
    const def = itemById(ctx.config, 'flask');
    if (!def) return;
    // First free spot, through the same reducer path as the bench overlay.
    for (const zone of Object.keys(ctx.config.inventory.zones)) {
      const z = ctx.config.inventory.zones[zone]!;
      for (let y = 0; y < z.height; y++)
        for (let x = 0; x < z.width; x++) {
          const r = ctx.store.dispatch({ type: 'PACK', item: 'flask', zone, x, y, rotation: 0 });
          if (r.ok) {
            audio.playFx('rustle');
            ctx.ui.announce(t('flask.packedNote'));
            ctx.ui.toast(t('flask.packedNote'));
            return;
          }
        }
    }
    ctx.ui.toast(t('reject.pack.bounds'));
  }

  /* ---------- choose and pour ---------- */
  const mouth = new THREE.Vector3();
  function choose(id: string) {
    if (busy) return;
    if (id === 'empty') {
      choice = 'empty';
      applyLiquid(null);
      renderOpts();
      const msg = t('flask.emptyChosen');
      ctx.ui.announce(msg);
      ctx.ui.toast(msg);
      audio.play('tick');
      return;
    }
    const b = station.bottles.get(id);
    if (!b) return;
    choice = id;
    renderOpts();
    const done = () => {
      busy = false;
      applyLiquid(id);
      const msg = id === 'water' ? t('flask.filledWater') : t('flask.filled', { name: nameOf(id) });
      ctx.ui.announce(msg);
      ctx.ui.toast(msg);
    };
    if (reduced()) {
      done();
      return;
    }
    busy = true;
    // The stand-in bottle appears over the real one on the shelf, pours, and goes back (water is always visible).
    b.group.visible = true;
    station.setLevel(0, null);
    benchFlask?.setLiquid?.(null);
    const color = liquidOf(id)!;
    station.streamMat.color.setHex(color);
    const fx = station.flask.position.x;
    const fz = station.flask.position.z;
    const home = b.home.clone();
    const mouthY = 0.19;
    const L = 0.26;
    const lvl = { v: 0, rz: 0, x: home.x, y: home.y, z: home.z };
    const writeStream = (on: boolean) => {
      station.stream.visible = on;
      if (!on) return;
      const tx = lvl.x - L * Math.sin(lvl.rz);
      const ty = lvl.y + L * Math.cos(lvl.rz);
      station.stream.position.set(tx, ty, lvl.z);
      station.stream.scale.set(1, Math.max(0.01, ty - mouthY - 0.02 * lvl.v), 1);
      void fz;
    };
    const apply = () => {
      b.group.position.set(lvl.x, lvl.y, lvl.z);
      b.group.rotation.z = lvl.rz;
    };
    const tx = fx + L * Math.sin(1.9);
    const ty = mouthY + 0.05 + (-L * Math.cos(1.9)) * -1;
    void ty;
    const poseY = mouthY + 0.05 - L * Math.cos(1.9);
    const tl = gsap.timeline({
      onComplete: () => {
        writeStream(false);
        if (id !== 'water') b.group.visible = false;
        done();
      },
    });
    tl.to(lvl, { y: home.y + 0.1, duration: 0.18, ease: 'power2.out', onUpdate: apply })
      .to(lvl, { x: tx, y: poseY, z: fz, rz: 1.9, duration: 0.34, ease: 'power2.inOut', onUpdate: apply })
      .call(() => {
        writeStream(true);
        audio.playFx('glug');
        showPop(t('flask.glug'));
      })
      .to(lvl, {
        v: 1,
        duration: 0.9,
        ease: 'none',
        onUpdate: () => {
          station.setLevel(lvl.v, color);
          writeStream(true);
        },
        onStart: () => {
          let n = 0;
          const tick = () => {
            if (n++ < 4) {
              audio.playFx('glug', { pitch: 0.9 + 0.1 * n, gain: 0.5 });
              gsap.delayedCall(0.2, tick);
            }
          };
          tick();
        },
      })
      .call(() => writeStream(false))
      .to(lvl, { rz: 0, duration: 0.26, ease: 'power2.inOut', onUpdate: apply })
      .to(lvl, { x: home.x, y: home.y + 0.1, z: home.z, duration: 0.3, ease: 'power2.inOut', onUpdate: apply }, '<')
      .to(lvl, { y: home.y, duration: 0.14, ease: 'bounce.out', onUpdate: apply });
    void mouth;
  }

  function showPop(text: string) {
    const p = document.createElement('div');
    p.className = 'pk-pop';
    p.textContent = text;
    p.setAttribute('aria-hidden', 'true');
    rootEl.append(p);
    gsap.fromTo(
      p,
      { xPercent: -50, yPercent: -50, scale: 0.3, rotate: 8, opacity: 0 },
      {
        scale: 1.1,
        rotate: 4,
        opacity: 1,
        duration: 0.2,
        ease: 'back.out(2)',
        onComplete: () => {
          gsap.to(p, { yPercent: -100, opacity: 0, duration: 0.45, delay: 0.45, onComplete: () => p.remove() });
        },
      },
    );
  }

  /* ---------- session ---------- */
  function open(highlight: string | null) {
    if (d.locked()) return;
    d.setSession('flask');
    ctx.focus.begin({
      id: 'flask',
      cam: camFlask,
      panel: {
        title: t('flask.title'),
        quote: t('flask.note'),
        instruction: t('flask.instruction'),
        steps: [],
        onBack: () => ctx.focus.leave(),
      },
      gestures: d.sink((x, y) => {
        const r = canvas.getBoundingClientRect();
        pickRay.ndc.set(((x - r.left) / r.width) * 2 - 1, -(((y - r.top) / r.height) * 2 - 1));
        pickRay.ray.setFromCamera(pickRay.ndc, camera);
        const hit = pickRay.ray.intersectObjects(station.list(), false)[0];
        if (!hit) return;
        const id = [...station.bottles.values()].find((b) => b.hit === hit.object)?.id;
        if (id) choose(id);
      }),
      onLeave() {
        d.setSession(null);
        host?.replaceChildren();
        host = null;
        optBtns.clear();
        busy = false;
        gsap.killTweensOf(station.stream);
        station.stream.visible = false;
        for (const b of station.bottles.values()) {
          gsap.killTweensOf(b.group.position);
          b.group.position.copy(b.home);
          b.group.rotation.z = 0;
          b.group.visible = b.id === 'water';
        }
      },
    });
    build();
    if (highlight) optBtns.get(highlight)?.focus({ preventScroll: true });
  }

  ctx.disposer.add(() => {
    for (const b of station.bottles.values()) gsap.killTweensOf(b.group.position);
    gsap.killTweensOf(station.stream);
  });
}
