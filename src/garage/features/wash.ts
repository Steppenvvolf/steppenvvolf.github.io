/*
 * Wash: take the spray gun from the wall hook, aim around the bike and hold to
 * spray the dirt off six zones. The dirt is an overlay mesh per zone whose
 * mask is painted live; the saved truth is a 32x32 bitset per zone that is
 * sent in small batches. Reloading rebuilds the mask from that bitset.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import type { GestureSink } from '../input/router.ts';
import type { SprayVoice } from '../audio/audio.ts';
import type { RunState } from '../state/types.ts';
import type { WashZoneId } from '../world/anchors.ts';
import { PAL } from '../world/palette.ts';
import {
  bitCount,
  decodeBits,
  emptyBytes,
  encodeBase64,
  fullBytes,
  popcount,
} from '../state/bitset.ts';
import { lockReason } from '../state/selectors.ts';
import {
  brushCells,
  brushRadiusUv,
  classifySurface,
  createBatcher,
  createDepthMap,
  createSampler,
  createThrottle,
  foldUnreachable,
  orMask,
  rasterDepth,
  rasterizeCells,
  reachWithOcclusion,
  setCells,
  reachProgress,
  uncoveredCells,
  washNeed,
  worldPerUv,
  WASH_BRUSH_M,
  WASH_EASE,
} from './wash-math.ts';
import type { CellRaster, EyeView, Surface, SurfaceTags } from './wash-math.ts';
import {
  MASK_SIZE,
  createDirtZone,
  createJet,
  createParticlePool,
  createPuddle,
} from './wash-vfx.ts';
import type { DirtZone } from './wash-vfx.ts';
import { createWashLayer, createZoneList } from './wash-ui.ts';
import { createView } from './task-kit/view.ts';
import { FRAMING_VERT, vertFromHor } from '../core/camera-math.ts';
import type { WashLayer, ZoneList } from './wash-ui.ts';
import { glbPart, hasGlb } from './task-glb.ts';

const OBJECTIVE = 'wash';
const SESSION_ID = 'wash';
const SIDES = ['front', 'right', 'rear', 'left'] as const;
type Side = (typeof SIDES)[number];
/** Radius of the spray patch on the surface, metres. */
const BRUSH_M = WASH_BRUSH_M;
const MAX_RANGE = 6;
const BATCH_SEC = 0.25;
const NUDGE_PER_SEC = 0.5;
/** How heavy the dirt is per zone: the chrome trim stays light so the metal shows through. */
const DIRT_WEIGHT: Record<string, number> = {
  front_fender: 1,
  rear_fender: 1,
  tank: 0.8,
  left_body: 1,
  right_body: 1,
  exterior_trim: 0.6,
};
const OCCLUDER_W = 288;

interface Killable {
  kill(): unknown;
}

interface ZoneRt {
  id: string;
  mesh: THREE.Mesh;
  dirt: DirtZone;
  /** Logic grid: every cell the player has cleaned, local and monotonic. */
  grid: Uint8Array;
  reach: Uint8Array;
  /** Cells each wash camera alone can see, in side order (front, right, rear, left). */
  reachBySide: number[];
  /** Coarse (logic grid) raster of the zone surface, read once. */
  raster: CellRaster | null;
  /** Cached progress, recomputed only when the grid changed. */
  pct: number;
  pctDirty: boolean;
  /** Sprayed enough by hand: the zone is finished for the player (W05). */
  ready: boolean;
  /**
   * Share of the cells a camera can see that must be clean for the zone to pass the state threshold, once
   * the hidden ones (and the free ones) are counted clean. At that point the hidden cells fold in.
   */
  need: number;
  /** 1 = no triangle touches the cell: clean from the start, sent with the first batch. */
  base: Uint8Array;
  coveredCount: number;
  baseCount: number;
  reachCount: number;
  shownClean: boolean;
  reveal: { v: number };
  tween: Killable | null;
}

interface ZoneGeometry {
  world: Float32Array;
  uvs: Float32Array;
  idx: Uint32Array | null;
}

/** World space positions, UVs and indices of a mesh, read through the accessors (GLB data is quantized). */
function readGeometry(
  mesh: THREE.Mesh,
  tmp: THREE.Vector3,
): ZoneGeometry | null {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (!pos || !uv) return null;
  mesh.updateWorldMatrix(true, false);
  const world = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    tmp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    world[i * 3] = tmp.x;
    world[i * 3 + 1] = tmp.y;
    world[i * 3 + 2] = tmp.z;
  }
  const uvs = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    uvs[i * 2] = uv.getX(i);
    uvs[i * 2 + 1] = uv.getY(i);
  }
  let idx: Uint32Array | null = null;
  if (geo.index) {
    idx = new Uint32Array(geo.index.count);
    for (let i = 0; i < idx.length; i++) idx[i] = geo.index.getX(i);
  }
  return { world, uvs, idx };
}

interface Probe {
  surface: Surface;
  hit: boolean;
  object: THREE.Object3D | null;
  uvU: number;
  uvV: number;
  hasUv: boolean;
}

export const washFeature: Feature = (ctx) => {
  const { t, room, bike, picker, panel, scene, camera, config } = ctx;
  const hook = room.find('wash_hose_hook');
  if (!hook) return;
  const rootEl = panel.custom.closest<HTMLElement>('.cth');
  if (!rootEl) return;
  const root: HTMLElement = rootEl;
  const cfgW = config.wash;
  const res = cfgW.gridResolution;
  const totalCells = bitCount(res);
  const zones = [...cfgW.zones];
  const rts = new Map<string, ZoneRt>();
  const disposer = ctx.disposer;

  /* ---------- dirt overlays, one per zone ---------- */
  const initTmp = new THREE.Vector3();
  bike.root.updateMatrixWorld(true);
  zones.forEach((z, i) => {
    const mesh = bike.washZone(z as WashZoneId);
    if (!mesh) return;
    // The surface is rasterised once: finely for the look of the dirt, on the logic grid for the rules.
    const g = readGeometry(mesh, initTmp);
    const fine = g ? rasterizeCells(MASK_SIZE, g.uvs, g.world, g.idx) : null;
    const coarse = g ? rasterizeCells(res, g.uvs, g.world, g.idx) : null;
    rts.set(z, {
      id: z,
      mesh,
      dirt: createDirtZone(z, mesh, 11 + i * 17, disposer, {
        weight: DIRT_WEIGHT[z] ?? 1,
        raster: fine,
      }),
      raster: coarse,
      reachBySide: [0, 0, 0, 0],
      pct: 0,
      pctDirty: true,
      ready: false,
      need: 1,
      grid: emptyBytes(res),
      reach: new Uint8Array(totalCells).fill(1),
      base: new Uint8Array(totalCells),
      coveredCount: totalCells,
      baseCount: 0,
      reachCount: totalCells,
      shownClean: false,
      reveal: { v: 0 },
      tween: null,
    });
  });
  if (rts.size === 0) return;
  for (const rt of rts.values()) {
    if (!rt.raster) continue;
    rt.base = uncoveredCells(rt.raster);
    rt.baseCount = rt.base.reduce((a, b) => a + b, 0);
    rt.coveredCount = totalCells - rt.baseCount;
    rt.reachCount = rt.coveredCount;
    rt.need = neededShare(rt);
  }

  /* ---------- spray VFX objects (allocated once) ---------- */
  const jet = createJet(scene, disposer);
  const puddle = createPuddle(scene, disposer);
  const mist = createParticlePool(scene, disposer, 220, {
    additive: false,
    color: 0xe4f1f9,
    star: false,
  });
  const sparkles = createParticlePool(scene, disposer, 28, {
    additive: true,
    color: 0xfff1b8,
    star: true,
  });
  const canvasEl = root.querySelector<HTMLCanvasElement>('canvas.cth-canvas');
  // The same view offset the other tasks use: the bike is shifted into the strip the panel leaves free
  // (a portrait panel covers more than half of the view).
  const panelForView = root.querySelector<HTMLElement>('.cth-focus');
  const cam = canvasEl && panelForView ? createView(ctx, canvasEl, panelForView, 1) : null;
  let viewKey = '';
  let widenView = false;

  /* ---------- the gun on the hook ---------- */
  const gun = new THREE.Group();
  gun.name = 'wash_gun';
  const hookMeshes: THREE.Mesh[] = [];
  hook.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.isOutline) hookMeshes.push(m);
  });
  const amber = ctx.kit.toon(PAL.amber);
  const coal = ctx.kit.toon(PAL.coal);
  const gunPart = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rotZ = 0,
  ) => {
    disposer.track(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.rotation.z = rotZ;
    m.castShadow = true;
    ctx.kit.addInk(m);
    gun.add(m);
    return m;
  };
  const gunMeshes: THREE.Mesh[] = [
    gunPart(new THREE.BoxGeometry(0.17, 0.07, 0.05), amber, [-0.04, -0.07, 0]),
    gunPart(
      new THREE.CylinderGeometry(0.011, 0.011, 0.25, 8),
      coal,
      [-0.2, -0.055, 0],
      Math.PI / 2,
    ),
    gunPart(
      new THREE.BoxGeometry(0.04, 0.13, 0.045),
      coal,
      [0.0, -0.15, 0],
      0.2,
    ),
  ];
  // The GLB gun replaces the three coded blocks (lance along -X, grip down, origin at the hook).
  const gunGlb = hasGlb('t_wash_gun') ? glbPart(ctx, 't_wash_gun', gun, { ink: true, name: 'wash_gun_body' }) : null;
  if (gunGlb) {
    for (const m of gunMeshes) m.removeFromParent();
    gunMeshes.length = 0;
    gunMeshes.push(...gunGlb.meshes);
  }
  gun.position.set(-0.03, 0, 0);
  hook.add(gun);
  const pickMeshes = [...hookMeshes, ...gunMeshes];
  const hulls = pickMeshes.map((m) => ctx.kit.addHighlight(m));
  const hookCenter = hook.getWorldPosition(new THREE.Vector3());
  hookCenter.y -= 0.1;

  /* ---------- state ---------- */
  let active = false;
  let cosmetic = false;
  let ending = false;
  let side = 1;
  let simTime = 0;
  let lastWall = 0;
  let sessionAbort: AbortController | null = null;
  let layer: WashLayer | null = null;
  let zoneList: ZoneList | null = null;
  let voice: SprayVoice | null = null;
  let voiceSurface: 'air' | 'dirt' | 'metal' | '' = '';
  let voiceRetry = 0;
  let ptrSpray = false;
  let keySpray = false;
  let btnSpray = false;
  let btnPointer = -1;
  let touchAim = false;
  let lastPointerType = 'mouse';
  const arrows = new Set<string>();
  let wasSpraying = false;
  let hasSweep = false;
  let sweepX = 0;
  let sweepY = 0;
  let jetK = 0;
  let dripLeft = 0;
  let dripAcc = 0;
  let emitAcc = 0;
  let puddleAmt = 0;
  let wetK = 1;
  let lastRun: string | null = null;
  let wasComplete = false;
  let progressClock = 0;
  let pendingAnnounce: string | null = null;
  const tweens: Killable[] = [];
  /** Spray voices of zone reveals: stopped when the session ends, whatever the timers did. */
  const revealVoices = new Set<SprayVoice>();

  const aim = { x: 0, y: 0 };
  /** Smoothed arm pose that follows the ring; HAND_DAMP is the rate per second (about 0.1 s settle). */
  const HAND_DAMP = 12;
  const handAim = { x: 0, y: 0, rot: 0 };
  let handInit = false;
  /**
   * Spray recoil, frame-rate independent: a new random kick is drawn on a fixed 30 Hz clock and the
   * hand eases onto it (and onto the pressed-in offset) with exp(-dt * rate), so 60 and 120 Hz look the same.
   */
  const RECOIL_HZ = 30;
  const RECOIL_RATE = 40;
  const recoil = {
    x: 0,
    y: 0,
    rot: 0,
    press: 0,
    tx: 0,
    ty: 0,
    trot: 0,
    clock: 0,
  };
  const batcher = createBatcher(BATCH_SEC);
  const sampler = createSampler(cfgW.sampleHz);
  const clothThrottle = createThrottle(3.5);
  const announceThrottle = createThrottle(1.2);
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitPoint = new THREE.Vector3();
  const hitNormal = new THREE.Vector3();
  const jetEnd = new THREE.Vector3();
  const jetTip = new THREE.Vector3();
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const box = new THREE.Box3();
  let targets: THREE.Object3D[] = [];
  const chain: SurfaceTags[] = [];
  const probe: Probe = {
    surface: { kind: 'none' },
    hit: false,
    object: null,
    uvU: 0,
    uvV: 0,
    hasUv: false,
  };
  let lastHit: THREE.Intersection | null = null;

  const reduced = () => ctx.reducedMotion();
  const particlesOn = () => !reduced();
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  const sideName = (s: number) => t(`wash.sides.${SIDES[s] as Side}`);
  const zoneName = (z: string) => t(`wash.zones.${z}`);
  const complete = (s: RunState) => s.completed.includes(OBJECTIVE);

  const say = (text: string) => {
    if (announceThrottle.ready(simTime)) ctx.ui.announce(text);
    else pendingAnnounce = text;
  };

  /* ---------- reading and writing state ---------- */
  const stateBytes = (s: RunState, zone: string): Uint8Array =>
    decodeBits(s.wash[zone] as string, res) ?? emptyBytes(res);

  const isFull = (bytes: Uint8Array) => popcount(bytes) >= totalCells;

  function neededShare(rt: ZoneRt) {
    return washNeed(
      totalCells,
      rt.baseCount,
      rt.coveredCount,
      rt.reachCount,
      cfgW.threshold,
      WASH_EASE,
    );
  }

  function recomputePct(rt: ZoneRt) {
    rt.pctDirty = false;
    // Only cells a camera can really see count: hidden and free cells fold in or start clean.
    const { clean, reachable } = reachProgress(
      rt.grid,
      rt.reach,
      rt.base,
      totalCells,
    );
    rt.ready = clean >= Math.ceil(reachable * rt.need - 1e-9);
    rt.pct = Math.min(
      99,
      Math.floor((clean / Math.max(1, reachable * rt.need)) * 100),
    );
  }

  const zonePercent = (rt: ZoneRt) => {
    if (rt.shownClean) return { pct: 100, done: true };
    if (rt.pctDirty) recomputePct(rt);
    return { pct: rt.pct, done: false };
  };

  /** Cheap: reads cached per zone values, never scans a grid unless one changed. */
  const overallAmount = () => {
    let sum = 0;
    for (const rt of rts.values()) sum += zonePercent(rt).pct / 100;
    return sum / rts.size;
  };

  function flushZones(list: readonly string[]) {
    for (const z of list) {
      const rt = rts.get(z);
      if (!rt || rt.shownClean) continue;
      ctx.dispatch({
        type: 'WASH_SAMPLE',
        zone: z,
        bits: encodeBase64(orMask(rt.grid, rt.base)),
      });
    }
  }
  const flushAll = () => flushZones(batcher.flush());

  function applyWet(s: RunState) {
    wetK = s.dry.complete
      ? 0
      : s.dry.activated
        ? 1 - s.dry.elapsed / Math.max(1, config.dry.activeSeconds)
        : 1;
    for (const rt of rts.values()) {
      rt.dirt.setWet(wetK);
      syncOverlay(rt);
    }
  }

  /** A clean, dry zone draws nothing: its overlay is hidden (it still shows the wet sheen while wet). */
  function syncOverlay(rt: ZoneRt) {
    rt.dirt.setShown(!(rt.shownClean && !rt.tween && wetK <= 0.001));
  }

  /* ---------- reveal of a whole zone (tap path, normalizing, load) ---------- */
  function finishReveal(rt: ZoneRt) {
    rt.tween = null;
    rt.reveal.v = 0;
    rt.dirt.setReveal(0);
    rt.grid = fullBytes(res);
    rt.dirt.rebuild(rt.grid, res);
    rt.dirt.commit();
    rt.pctDirty = true;
    syncOverlay(rt);
  }

  function revealZone(rt: ZoneRt, animate: boolean) {
    rt.shownClean = true;
    rt.dirt.setShown(true);
    rt.tween?.kill();
    if (!animate || reduced()) {
      finishReveal(rt);
      return;
    }
    rt.grid = fullBytes(res);
    rt.reveal.v = 0;
    rt.tween = ctx.gsap.to(rt.reveal, {
      v: 1,
      duration: 0.8,
      ease: 'power2.inOut',
      onUpdate: () => rt.dirt.setReveal(rt.reveal.v),
      onComplete: () => finishReveal(rt),
    });
    tweens.push(rt.tween);
    // A short burst of mist and hiss over the zone so the wipe reads as water.
    if (active && particlesOn()) {
      box.setFromObject(rt.mesh);
      box.getCenter(tmpA);
      box.getSize(tmpB);
      const n = ctx.tier() === 'low' ? 10 : 26;
      for (let i = 0; i < n; i++) {
        tmpC.set(
          tmpA.x + rand(-0.5, 0.5) * tmpB.x,
          tmpA.y + rand(-0.3, 0.5) * tmpB.y,
          tmpA.z + rand(-0.5, 0.5) * tmpB.z,
        );
        mist.emit(
          'mist',
          tmpC,
          rand(-0.3, 0.3),
          rand(0.2, 0.8),
          rand(-0.3, 0.3),
          rand(0.5, 0.9),
          rand(0.1, 0.17),
        );
      }
    }
    if (active) {
      const v = ctx.audio.startSpray();
      if (v) {
        v.setSurface('dirt');
        revealVoices.add(v);
        tweens.push(
          ctx.gsap.delayedCall(0.6, () => {
            v.stop();
            revealVoices.delete(v);
          }),
        );
      }
    }
  }

  /* ---------- syncing from the store ---------- */
  function zoneDone(rt: ZoneRt) {
    const name = zoneName(rt.id);
    say(t('wash.zoneClean', { name }));
    if (active && !ending) {
      ctx.audio.play('confirm');
      ctx.ui.caption(t('wash.zoneClean', { name }), 1600);
    }
  }

  function onState(s: RunState) {
    const runChanged = s.runId !== lastRun;
    lastRun = s.runId;
    if (runChanged) {
      batcher.reset();
      for (const rt of rts.values()) {
        rt.tween?.kill();
        rt.tween = null;
        const b = stateBytes(s, rt.id);
        rt.grid = b.slice();
        rt.shownClean = isFull(b);
        rt.reveal.v = 0;
        rt.dirt.setReveal(0);
        rt.dirt.rebuild(b, res);
        rt.dirt.commit();
        rt.pctDirty = true;
      }
      wasComplete = complete(s);
      puddleAmt = overallAmount();
    } else {
      for (const rt of rts.values()) {
        const b = stateBytes(s, rt.id);
        if (isFull(b) && !rt.shownClean) {
          revealZone(rt, active);
          zoneDone(rt);
        }
      }
    }
    applyWet(s);
    if (complete(s) && !wasComplete) {
      wasComplete = true;
      if (active) completionBeat();
      else say(t('wash.allClean'));
    }
    if (!complete(s)) wasComplete = false;
  }

  /* ---------- aim, probe, spray ---------- */
  // The canvas rectangle changes only on resize: re-read twice a second, not on every probe.
  let rectCache: DOMRect | null = null;
  let rectAt = -1;
  const canvasRect = () => {
    if (!rectCache || simTime - rectAt > 0.5) {
      rectCache = canvasEl
        ? canvasEl.getBoundingClientRect()
        : root.getBoundingClientRect();
      rectAt = simTime;
    }
    return rectCache;
  };

  function setAimClient(x: number, y: number) {
    aim.x = x;
    aim.y = y;
    clampAim();
  }
  function clampAim() {
    if (!layer) return;
    const r = layer.visibleRect();
    aim.x = Math.min(r.right, Math.max(r.left, aim.x));
    aim.y = Math.min(r.bottom, Math.max(r.top, aim.y));
  }
  function centreAim() {
    if (!layer) return;
    const r = layer.visibleRect();
    aim.x = (r.left + r.right) / 2;
    aim.y = r.top + (r.bottom - r.top) * 0.46;
  }

  function surfaceOf(o: THREE.Object3D | null): Surface {
    chain.length = 0;
    let cur: THREE.Object3D | null = o;
    while (cur) {
      chain.push(cur.userData as SurfaceTags);
      cur = cur.parent;
    }
    return classifySurface(chain, zones);
  }

  function faceMetric(h: THREE.Intersection) {
    const mesh = h.object as THREE.Mesh;
    const f = h.face;
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('uv');
    if (!f || !pos || !uv) return null;
    mesh.updateWorldMatrix(true, false);
    const mw = mesh.matrixWorld;
    const v = (i: number): [number, number, number] => {
      tmpA.fromBufferAttribute(pos, i).applyMatrix4(mw);
      return [tmpA.x, tmpA.y, tmpA.z];
    };
    return worldPerUv(
      v(f.a),
      v(f.b),
      v(f.c),
      [uv.getX(f.a), uv.getY(f.a)],
      [uv.getX(f.b), uv.getY(f.b)],
      [uv.getX(f.c), uv.getY(f.c)],
    );
  }

  /** One ray from the aim through the scene. The first solid hit decides everything. */
  function doProbe() {
    camera.updateMatrixWorld();
    const r = canvasRect();
    if (r.width === 0 || r.height === 0) return;
    ndc.set(
      ((aim.x - r.left) / r.width) * 2 - 1,
      -(((aim.y - r.top) / r.height) * 2 - 1),
    );
    raycaster.setFromCamera(ndc, camera);
    raycaster.far = MAX_RANGE;
    const hits = raycaster.intersectObjects(targets, false);
    let first: THREE.Intersection | null = null;
    for (const h of hits) {
      if (h.object.userData.isOverlay || h.object.userData.isOutline) continue;
      first = h;
      break;
    }
    lastHit = first;
    if (!first) {
      probe.hit = false;
      probe.surface = { kind: 'none' };
      probe.object = null;
      probe.hasUv = false;
      raycaster.ray.at(3.4, jetEnd);
      return;
    }
    probe.hit = true;
    probe.object = first.object;
    probe.surface = surfaceOf(first.object);
    hitPoint.copy(first.point);
    if (first.face) {
      hitNormal
        .copy(first.face.normal)
        .transformDirection(first.object.matrixWorld);
      if (hitNormal.dot(raycaster.ray.direction) > 0) hitNormal.negate();
    } else hitNormal.set(0, 1, 0);
    probe.hasUv = !!first.uv;
    if (first.uv) {
      probe.uvU = first.uv.x;
      probe.uvV = first.uv.y;
    }
    jetEnd.copy(hitPoint);
  }

  /** Clean what the probe found. Returns true when a zone was touched. */
  function applyProbe() {
    const s = probe.surface;
    if (s.kind === 'protected') {
      if (clothThrottle.ready(simTime)) {
        ctx.ui.caption(t('wash.useCloth'), 1800);
        ctx.ui.announce(t('wash.useCloth'));
      }
      return;
    }
    if (s.kind !== 'zone' || !probe.hasUv || !lastHit) return;
    const rt = rts.get(s.zone);
    if (!rt) return;
    // Water keeps looking wet even after the zone is clean, but nothing changes.
    if (rt.shownClean || cosmetic) return;
    const { ru, rv } = brushRadiusUv(BRUSH_M, faceMetric(lastHit), res);
    rt.dirt.paint(probe.uvU, probe.uvV, ru, rv);
    const cells = brushCells(res, probe.uvU, probe.uvV, ru, rv);
    let added = setCells(rt.grid, cells);
    const folded = foldUnreachable(rt.grid, rt.reach, res, rt.need);
    if (folded !== rt.grid) {
      added += popcount(folded) - popcount(rt.grid);
      rt.grid = folded;
    }
    if (added > 0) {
      batcher.mark(rt.id);
      rt.pctDirty = true;
      recomputePct(rt);
      // Sprayed enough: the water finishes the rest, so the tap is a skip, never the normal way (W05).
      if (rt.ready) cleanZone(rt.id);
    }
  }

  function voiceSurfaceNow(): 'air' | 'dirt' | 'metal' {
    if (!probe.hit) return 'air';
    const s = probe.surface;
    if (s.kind === 'zone') {
      const rt = rts.get(s.zone);
      return rt && !rt.shownClean ? 'dirt' : 'metal';
    }
    return 'metal';
  }

  function emitSpray(dt: number) {
    if (!particlesOn() || !probe.hit) return;
    const cap = ctx.tier() === 'low' ? 60 : mist.capacity;
    if (mist.alive() >= cap) return;
    emitAcc += dt * (ctx.tier() === 'low' ? 45 : 120);
    while (emitAcc >= 1) {
      emitAcc -= 1;
      tmpC.copy(hitPoint).addScaledVector(hitNormal, 0.015);
      tmpC.x += rand(-0.04, 0.04);
      tmpC.y += rand(-0.04, 0.04);
      tmpC.z += rand(-0.04, 0.04);
      const k = rand(0.5, 1.3);
      mist.emit(
        'mist',
        tmpC,
        hitNormal.x * k + rand(-0.5, 0.5),
        hitNormal.y * k + rand(-0.2, 0.7),
        hitNormal.z * k + rand(-0.5, 0.5),
        rand(0.45, 0.9),
        rand(0.09, 0.16),
      );
      if (Math.random() < 0.4) {
        const d = rand(1.2, 2.4);
        mist.emit(
          'drop',
          tmpC,
          hitNormal.x * d + rand(-0.9, 0.9),
          hitNormal.y * d + rand(0.2, 1.4),
          hitNormal.z * d + rand(-0.9, 0.9),
          rand(0.5, 0.95),
          rand(0.016, 0.026),
        );
      }
    }
    dripLeft = 1.4;
  }

  function emitDrips(dt: number) {
    if (!particlesOn() || dripLeft <= 0) return;
    dripLeft -= dt;
    dripAcc += dt;
    if (dripAcc < 0.16) return;
    dripAcc = 0;
    tmpC.copy(jetEnd);
    tmpC.x += rand(-0.1, 0.1);
    tmpC.y += rand(-0.12, 0.02);
    mist.emit('drip', tmpC, 0, 0, 0, rand(0.45, 0.8), rand(0.018, 0.03));
  }

  /* ---------- spray start and stop ---------- */
  const spraying = () =>
    active && !ending && (ptrSpray || keySpray || btnSpray);

  function stopAllSpray() {
    ptrSpray = false;
    keySpray = false;
    btnSpray = false;
    btnPointer = -1;
    touchAim = false;
    arrows.clear();
  }

  /* ---------- zone taps and assist ---------- */
  function cleanZone(zone: string) {
    const rt = rts.get(zone);
    if (!rt || rt.shownClean || ending) return;
    // Everything sprayed so far (every zone) goes out first, then this zone is cleaned whole.
    flushAll();
    ctx.dispatch({ type: 'CLEAN_ZONE', zone });
  }

  function assistTap() {
    doProbe();
    const s = probe.surface;
    if (s.kind === 'zone') cleanZone(s.zone);
    else if (s.kind === 'protected') {
      ctx.ui.caption(t('wash.useCloth'), 1800);
      ctx.ui.announce(t('wash.useCloth'));
    }
  }

  /* ---------- the clean bike catches the light ---------- */
  const shine = { k: 0 };
  let shineMats: { mat: THREE.MeshStandardMaterial; base: number }[] | null =
    null;
  function setShine(k: number) {
    if (!shineMats) {
      shineMats = [];
      const seen = new Set<THREE.Material>();
      bike.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.userData.isOutline || m.userData.isOverlay) return;
        for (const mat of Array.isArray(m.material)
          ? m.material
          : [m.material]) {
          const std = mat as THREE.MeshStandardMaterial;
          if (!std.isMeshStandardMaterial || seen.has(mat)) continue;
          seen.add(mat);
          shineMats!.push({ mat: std, base: std.envMapIntensity });
        }
      });
    }
    shine.k = k;
    for (const e of shineMats) e.mat.envMapIntensity = e.base * (1 + 1.8 * k);
  }
  /** A short flash of reflection over the paint and chrome: the payoff of a finished wash. */
  function shinePulse() {
    if (reduced()) return;
    const tl = ctx.gsap.timeline({
      onComplete: () => setShine(0),
    });
    tl.to(shine, {
      k: 1,
      duration: 0.28,
      ease: 'power2.out',
      onUpdate: () => setShine(shine.k),
    }).to(shine, {
      k: 0,
      duration: 0.9,
      ease: 'sine.inOut',
      onUpdate: () => setShine(shine.k),
    });
    shineTl = tl;
  }
  let shineTl: Killable | null = null;

  /* ---------- completion beat ---------- */
  function completionBeat() {
    ending = true;
    stopAllSpray();
    layer?.setSprayEnabled(false);
    zoneList?.setActionsEnabled(false);
    ctx.audio.play('confirm');
    tweens.push(ctx.gsap.delayedCall(0.16, () => ctx.audio.play('tick')));
    tweens.push(ctx.gsap.delayedCall(0.3, () => ctx.audio.play('confirm')));
    const pop = layer?.pop(t('wash.pop'));
    if (pop) {
      if (reduced()) {
        tweens.push(
          ctx.gsap.to(pop, { opacity: 0, duration: 0.3, delay: 1.2 }),
        );
      } else {
        ctx.gsap.set(pop, { opacity: 0, scale: 0.3, rotation: -10 });
        tweens.push(
          ctx.gsap.to(pop, {
            opacity: 1,
            scale: 1.12,
            rotation: -3,
            duration: 0.26,
            ease: 'back.out(2.4)',
          }),
          ctx.gsap.to(pop, {
            scale: 1,
            duration: 0.18,
            delay: 0.26,
            ease: 'sine.out',
          }),
          ctx.gsap.to(pop, {
            opacity: 0,
            y: -26,
            duration: 0.35,
            delay: 1.2,
            ease: 'sine.in',
          }),
        );
      }
    }
    shinePulse();
    if (particlesOn()) {
      const trim = rts.get('exterior_trim')?.mesh ?? [...rts.values()][0]?.mesh;
      const spots: THREE.Object3D[] = [];
      if (trim) spots.push(trim);
      for (const name of ['wheel_front', 'wheel_rear']) {
        const o = bike.find(name);
        if (o) spots.push(o);
      }
      for (let burst = 0; burst < 3; burst++) {
        tweens.push(
          ctx.gsap.delayedCall(0.15 + burst * 0.22, () => {
            for (const o of spots) {
              box.setFromObject(o);
              if (box.isEmpty()) continue;
              box.getCenter(tmpA);
              box.getSize(tmpB);
              const per = ctx.tier() === 'high' ? 4 : 2;
              for (let i = 0; i < per; i++) {
                tmpC.set(
                  tmpA.x + rand(-0.5, 0.5) * tmpB.x,
                  tmpA.y + rand(-0.2, 0.5) * tmpB.y,
                  tmpA.z + rand(-0.5, 0.5) * tmpB.z,
                );
                sparkles.emit(
                  'spark',
                  tmpC,
                  rand(-0.15, 0.15),
                  rand(0.1, 0.45),
                  rand(-0.15, 0.15),
                  rand(0.7, 1.1),
                  rand(0.07, 0.13),
                );
              }
            }
          }),
        );
      }
    }
    ctx.ui.announce(t('wash.allClean'));
    tweens.push(
      ctx.gsap.delayedCall(reduced() ? 0.9 : 1.8, () => {
        if (ctx.focus.current() === SESSION_ID) ctx.focus.leave();
      }),
    );
  }

  /* ---------- camera sides ---------- */
  function setSide(next: number, silent = false) {
    side = (next + SIDES.length) % SIDES.length;
    const anchor = bike.find(`cam_wash_${SIDES[side] as Side}`);
    if (anchor) ctx.focus.moveCamera(anchor);
    updatePanelText();
    if (layer) {
      layer.relayout();
      computeReach();
    }
    paintMiniLine();
    if (!silent) ctx.ui.announce(t('wash.sideNow', { side: sideName(side) }));
  }

  function steps() {
    return [
      // The small card keeps the two side buttons as icons; hanging up the gun is Back there.
      { id: 'prev', label: t('wash.prev'), mini: true, icon: '\u2039', onSelect: () => setSide(side - 1) },
      { id: 'next', label: t('wash.next'), mini: true, icon: '\u203a', onSelect: () => setSide(side + 1) },
      { id: 'done', label: t('wash.hangUp'), onSelect: leaveSession },
    ];
  }

  function updatePanelText() {
    // Changing side is not a finished step: the panel stays as the player left it.
    panel.update(
      {
        instruction: t(
          cosmetic ? 'wash.instructionAgain' : 'wash.instruction',
          { side: sideName(side) },
        ),
      },
      { keepOpen: true },
    );
  }

  /** The one line of the small card: how clean the bike is and what comes next. */
  let miniText = '';
  function miniLine() {
    // The dirtiest zone the current side can reach; failing that, the dirtiest one anywhere (W05).
    let next = '';
    let bestKey = Infinity;
    for (const rt of rts.values()) {
      const zp = zonePercent(rt);
      if (zp.done) continue;
      const here = (rt.reachBySide[side] ?? 0) > 0;
      const key = (here ? 0 : 1000) + zp.pct;
      if (key < bestKey) {
        bestKey = key;
        next = zoneName(rt.id);
      }
    }
    return next
      ? t('wash.miniLine', {
          pct: Math.round(overallAmount() * 100),
          zone: next,
        })
      : t('wash.miniDone');
  }
  function paintMiniLine() {
    const line = miniLine();
    if (line === miniText) return;
    miniText = line;
    panel.update({ summary: line });
  }

  function leaveSession() {
    flushAll();
    ctx.focus.leave();
  }

  /* ---------- begin ---------- */
  /*
   * What can really be sprayed: a small CPU depth buffer is drawn from each of
   * the four wash cameras (every visible bike mesh, double sided), and a cell
   * counts when some camera sees it, nothing nearer in the way, inside the area
   * the aim can reach. The buffers depend on which accessories are fitted and
   * on the aspect, so they are cached by that; the per cell test is cheap.
   */
  let occluders: { key: string; views: EyeView[] } | null = null;
  let reachKey = '';
  const probeCam = new THREE.PerspectiveCamera();

  function buildOccluders(key: string): EyeView[] {
    const views: EyeView[] = [];
    const aspect = Math.max(0.5, camera.aspect);
    const w = OCCLUDER_W;
    const h = Math.max(96, Math.round(w / aspect));
    for (const sd of SIDES) {
      const a = bike.find(`cam_wash_${sd}`);
      if (!a) continue;
      a.getWorldPosition(probeCam.position);
      const tg = a.userData.target as number[] | undefined;
      if (tg)
        probeCam.lookAt(
          tmpA.set(tg[0] as number, tg[1] as number, tg[2] as number),
        );
      else a.getWorldQuaternion(probeCam.quaternion);
      probeCam.fov = camera.fov;
      probeCam.aspect = aspect;
      // The same view window as the real camera (the task offset), so reach matches what the player sees.
      const vw = camera.view;
      if (vw && vw.enabled)
        probeCam.setViewOffset(vw.fullWidth, vw.fullHeight, vw.offsetX, vw.offsetY, vw.width, vw.height);
      else probeCam.clearViewOffset();
      probeCam.near = 0.05;
      probeCam.far = 40;
      probeCam.updateProjectionMatrix();
      probeCam.updateMatrixWorld(true);
      const vp = new THREE.Matrix4()
        .multiplyMatrices(
          probeCam.projectionMatrix,
          probeCam.matrixWorldInverse,
        )
        .elements.slice();
      views.push({
        vp,
        map: createDepthMap(w, h),
        eye: [probeCam.position.x, probeCam.position.y, probeCam.position.z],
      });
    }
    const visibleUp = (o: THREE.Object3D) => {
      for (let n: THREE.Object3D | null = o; n; n = n.parent)
        if (!n.visible) return false;
      return true;
    };
    bike.root.updateMatrixWorld(true);
    bike.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.isOutline || m.userData.isOverlay) return;
      if (!visibleUp(m)) return;
      const g = readGeometry(m, tmpA);
      if (!g) return;
      for (const v of views) rasterDepth(v.map, v.vp, g.world, g.idx);
    });
    occluders = { key, views };
    return views;
  }

  function computeReach() {
    const accessories = (bike.root.userData.accessories ?? []) as {
      node: THREE.Object3D;
    }[];
    const key = `${accessories.map((x) => (x.node.visible ? 1 : 0)).join('')}|${camera.aspect.toFixed(2)}|${camera.fov}|${camera.view?.enabled ? `${camera.view.fullWidth}|${camera.view.offsetX}|${camera.view.offsetY}` : ''}`;
    const views =
      occluders && occluders.key === key
        ? occluders.views
        : buildOccluders(key);
    // The aimable area of the screen as normalised device coordinates.
    const r = canvasRect();
    const v = layer ? layer.visibleRect() : null;
    const ndcRect: [number, number, number, number] =
      v && r.width > 0 && r.height > 0
        ? [
            ((v.left - r.left) / r.width) * 2 - 1,
            ((v.right - r.left) / r.width) * 2 - 1,
            -(((v.bottom - r.top) / r.height) * 2 - 1),
            -(((v.top - r.top) / r.height) * 2 - 1),
          ]
        : [-1, 1, -1, 1];
    const rectKey = `${key}|${ndcRect.map((n) => n.toFixed(2)).join(',')}`;
    if (rectKey === reachKey) return;
    reachKey = rectKey;
    for (const rt of rts.values()) {
      if (!rt.raster) continue;
      const out = reachWithOcclusion(rt.raster, views, ndcRect);
      rt.reach = out.reach;
      rt.reachBySide = out.bySide;
      rt.reachCount = out.reach.reduce((a, b) => a + b, 0);
      rt.need = neededShare(rt);
      rt.pctDirty = true;
    }
  }

  const isControl = (t: EventTarget | null) =>
    t instanceof HTMLElement &&
    !!t.closest('button, input, select, textarea, a[href], [role="button"]');

  function modalOpen() {
    const m = root.querySelector('.cth-modals');
    return !!m && m.childElementCount > 0;
  }

  function begin() {
    const s = ctx.store.getState();
    const why = lockReason(s, config, OBJECTIVE);
    if (why) {
      const msg = t(why);
      ctx.ui.toast(msg);
      ctx.ui.announce(msg);
      return;
    }
    if (s.dry.activated) {
      ctx.ui.toast(t('wash.alreadyDry'));
      return;
    }
    const startCam = bike.find(`cam_wash_${SIDES[1]}`);
    if (!startCam) return;
    cosmetic = complete(s);
    ending = false;
    side = 1;
    sessionAbort = new AbortController();
    const signal = sessionAbort.signal;
    ctx.focus.begin({
      id: SESSION_ID,
      cam: startCam,
      panel: {
        title: t('wash.title'),
        instruction: t(
          cosmetic ? 'wash.instructionAgain' : 'wash.instruction',
          {
            side: sideName(side),
          },
        ),
        steps: steps(),
        summary: miniLine(),
        help: t('wash.help'),
        onBack: leaveSession,
      },
      gestures: sink,
      onLeave,
    });
    if (ctx.focus.current() !== SESSION_ID) {
      sessionAbort.abort();
      sessionAbort = null;
      return;
    }
    active = true;
    widenView = true;
    // Space sprays, so the view (not the first panel button) holds the keyboard focus. Tab reaches the panel.
    canvasEl?.focus({ preventScroll: true });
    lastWall = performance.now();
    targets = [...bike.solids, ...room.statics];
    gun.visible = false;
    // A new session starts the hand at its pose, not easing in from the last session.
    handInit = false;
    layer = createWashLayer({
      root: root,
      panelEl: root.querySelector<HTMLElement>('.cth-focus'),
      signal,
      sprayLabel: t('wash.spray'),
      onSprayDown(id) {
        if (ending) return;
        if (ctx.settings().assisted) {
          assistTap();
          return;
        }
        btnPointer = id;
        btnSpray = true;
      },
      onSprayUp(id) {
        if (id === btnPointer) {
          btnSpray = false;
          btnPointer = -1;
        }
      },
    });
    zoneList = createZoneList({
      host: panel.custom,
      zones: [...rts.keys()],
      name: zoneName,
      cleanLabel: (name) => t('wash.clean', { name }),
      doneLabel: (name) => t('wash.zoneClean', { name }),
      signal,
      onClean: cleanZone,
    });
    for (const rt of rts.values()) {
      const li = zoneList.el.querySelector<HTMLElement>(
        `li[data-zone="${rt.id}"]`,
      );
      if (!li) continue;
      li.dataset.covered = String(rt.coveredCount);
      li.dataset.free = String(rt.baseCount);
    }
    computeReach();
    for (const rt of rts.values()) {
      const li = zoneList.el.querySelector<HTMLElement>(
        `li[data-zone="${rt.id}"]`,
      );
      if (!li) continue;
      li.dataset.reach = String(rt.reachCount);
      li.dataset.reachSides = rt.reachBySide.join('/');
    }
    centreAim();
    layer.setRing(aim.x, aim.y);
    refreshZoneList();
    // The panel grows and shrinks (small card, full panel): the aimable area and what can be reached follow it.
    const panelNode = root.querySelector<HTMLElement>('.cth-focus');
    if (panelNode && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        layer?.relayout();
        computeReach();
      });
      ro.observe(panelNode);
      signal.addEventListener('abort', () => ro.disconnect(), { once: true });
    }
    bindInput(signal);
    ctx.ui.announce(t('wash.started', { side: sideName(side) }));
  }

  function bindInput(signal: AbortSignal) {
    // Which device pressed last: the router passes only coordinates to the sink.
    root.addEventListener(
      'pointerdown',
      (e) => {
        lastPointerType = e.pointerType;
      },
      { signal, capture: true },
    );
    const cv = canvasEl;
    if (cv) {
      cv.addEventListener(
        'pointermove',
        (e) => {
          if (e.pointerType === 'mouse' && !ending)
            setAimClient(e.clientX, e.clientY);
        },
        { signal },
      );
    }
    window.addEventListener(
      'keydown',
      (e) => {
        if (!active || ending || modalOpen()) return;
        if (e.code === 'Space') {
          // Space belongs to a focused button or field: it presses it instead of spraying.
          if (isControl(e.target)) return;
          e.preventDefault();
          if (e.repeat) return;
          if (ctx.settings().assisted) assistTap();
          else keySpray = true;
        } else if (e.code === 'Comma' || e.code === 'BracketLeft')
          setSide(side - 1);
        else if (e.code === 'Period' || e.code === 'BracketRight')
          setSide(side + 1);
        else if (
          e.code === 'ArrowUp' ||
          e.code === 'ArrowDown' ||
          e.code === 'ArrowLeft' ||
          e.code === 'ArrowRight'
        ) {
          e.preventDefault();
          arrows.add(e.code);
        }
      },
      { signal },
    );
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.code === 'Space') {
          if (!keySpray && isControl(e.target)) return;
          e.preventDefault();
          keySpray = false;
        } else arrows.delete(e.code);
      },
      { signal },
    );
    const drop = () => {
      flushAll();
      keySpray = false;
      btnSpray = false;
      ptrSpray = false;
      arrows.clear();
    };
    window.addEventListener('blur', drop, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') drop();
      },
      { signal },
    );
  }

  /* ---------- pointer gestures from the canvas ---------- */
  const sink: GestureSink = {
    down(x, y) {
      if (!active || ending) return;
      if (lastPointerType === 'touch') {
        touchAim = true;
        return;
      }
      setAimClient(x, y);
      if (ctx.settings().assisted) assistTap();
      else ptrSpray = true;
    },
    move(x, y, dx, dy) {
      if (!active || ending) return;
      if (lastPointerType === 'touch') {
        if (touchAim) {
          aim.x += dx;
          aim.y += dy;
          clampAim();
        }
      } else setAimClient(x, y);
    },
    up() {
      ptrSpray = false;
      touchAim = false;
    },
    cancel() {
      ptrSpray = false;
      touchAim = false;
    },
  };

  /* ---------- leave ---------- */
  function stopRevealVoices() {
    for (const v of revealVoices) v.stop();
    revealVoices.clear();
  }

  function onLeave() {
    if (!active) return;
    active = false;
    stopAllSpray();
    wasSpraying = false;
    if (batcher.pending() > 0) flushAll();
    // A zone reveal in flight is a state that is already true (the zone is clean): finish it, never freeze it half way.
    for (const rt of rts.values()) {
      const tw = rt.tween as
        (Killable & { progress?: (v: number) => unknown }) | null;
      if (tw?.progress) tw.progress(1);
      else if (tw) finishReveal(rt);
    }
    for (const tw of tweens) tw.kill();
    tweens.length = 0;
    stopRevealVoices();
    voice?.stop();
    voice = null;
    voiceSurface = '';
    jetK = 0;
    jet.update(jetTip, jetEnd, 0, 0);
    mist.clear();
    sparkles.clear();
    cam?.clear();
    viewKey = '';
    sessionAbort?.abort();
    sessionAbort = null;
    zoneList?.destroy();
    zoneList = null;
    layer?.destroy();
    layer = null;
    ending = false;
    // Hang the gun back up with a small settle.
    gun.visible = true;
    ctx.gsap.killTweensOf(gun.rotation);
    if (reduced()) gun.rotation.z = 0;
    else {
      gun.rotation.z = 0.5;
      ctx.gsap.to(gun.rotation, {
        z: 0,
        duration: 0.7,
        ease: 'elastic.out(1, 0.35)',
      });
    }
    ctx.audio.play('tick');
  }

  function refreshZoneList() {
    if (!zoneList) return;
    for (const [z, row] of zoneList.rows) {
      const rt = rts.get(z);
      if (!rt) continue;
      const { pct, done } = zonePercent(rt);
      row.setProgress(pct, done);
    }
    paintMiniLine();
  }

  /* ---------- frame ---------- */
  function frame(dt: number) {
    simTime += dt;
    if (pendingAnnounce && announceThrottle.ready(simTime)) {
      ctx.ui.announce(pendingAnnounce);
      pendingAnnounce = null;
    }
    // Portrait: the authored 68 degree vertical view is only about 35 degrees wide, too narrow for the side
    // of a bike, so while the wash owns the view it widens to about 62 degrees across. It eases with the
    // focus blend, also on the way out.
    if (widenView) {
      const k = ctx.focus.blend();
      ctx.fov.boost(
        camera.aspect < 1
          ? Math.max(0, vertFromHor(62, camera.aspect) - FRAMING_VERT) * k
          : 0,
      );
      if (k <= 0 && !active) {
        widenView = false;
        ctx.fov.boost(0);
      }
    }
    const lay = layer;
    const wall = performance.now();
    if (active && wall - lastWall > 1500) {
      // The loop stood still (pause, hidden tab): nothing may stay held.
      stopAllSpray();
    }
    lastWall = wall;

    // Water on the floor follows how much has been washed, and dries away later.
    const target = overallAmount();
    puddleAmt += (target - puddleAmt) * Math.min(1, dt * 1.6);
    puddle.setAmount(puddleAmt * Math.max(0, wetK));
    puddle.update(simTime);

    if (!active || !lay) {
      mist.update(dt);
      sparkles.update(dt);
      return;
    }

    // Shift the view clear of the panel; once it has settled, the reach maps are rebuilt for the final view.
    // Only in portrait, where the panel covers more than half of the view; the landscape framing (panel at the
    // bottom or side) is what the spray maths and its specs were tuned on.
    if (cam && camera.aspect < 1) {
      cam.beginFrame();
      cam.applyOffset();
      cam.endFrame();
      if (ctx.focus.blend() >= 0.999) {
        const v = camera.view;
        const k = `${camera.fov.toFixed(3)}|${v && v.enabled ? `${v.fullWidth}|${v.offsetX}|${v.offsetY}` : ''}`;
        if (k !== viewKey) {
          viewKey = k;
          computeReach();
        }
      }
    }

    // Keyboard nudge.
    if (arrows.size > 0 && !ending) {
      const r = lay.visibleRect();
      const speed =
        NUDGE_PER_SEC * Math.min(r.right - r.left, r.bottom - r.top);
      let dx = 0;
      let dy = 0;
      if (arrows.has('ArrowLeft')) dx -= 1;
      if (arrows.has('ArrowRight')) dx += 1;
      if (arrows.has('ArrowUp')) dy -= 1;
      if (arrows.has('ArrowDown')) dy += 1;
      aim.x += dx * speed * dt;
      aim.y += dy * speed * dt;
      clampAim();
    }

    const on = spraying();
    if (on !== wasSpraying) {
      wasSpraying = on;
      if (!on) {
        flushAll();
        voice?.stop();
        voice = null;
        voiceSurface = '';
      }
      emitAcc = 0;
    }

    // Fixed rate ray. Also runs while not spraying so the ring can warn about delicate parts.
    if (sampler.step(dt)) {
      if (on && hasSweep) {
        // A fast swipe on a slow frame must not leave gaps: walk the path in a few steps.
        const dx = aim.x - sweepX;
        const dy = aim.y - sweepY;
        const n = Math.min(5, Math.floor(Math.hypot(dx, dy) / 36));
        const ax = aim.x;
        const ay = aim.y;
        for (let k = 1; k <= n; k++) {
          aim.x = sweepX + (dx * k) / (n + 1);
          aim.y = sweepY + (dy * k) / (n + 1);
          doProbe();
          applyProbe();
        }
        aim.x = ax;
        aim.y = ay;
      }
      doProbe();
      if (on) {
        applyProbe();
        sweepX = aim.x;
        sweepY = aim.y;
        hasSweep = true;
        for (const rt of rts.values()) rt.dirt.commit();
      } else hasSweep = false;
    }
    lay.setRing(aim.x, aim.y);
    lay.setRingState(
      probe.surface.kind === 'protected' ? 'blocked' : on ? 'spray' : 'idle',
    );

    if (on) {
      const z = batcher.tick(dt);
      if (z.length) flushZones(z);
      voiceRetry -= dt;
      if (!voice && voiceRetry <= 0) {
        voice = ctx.audio.startSpray();
        voiceRetry = 0.5;
      }
      if (voice) {
        const sf = voiceSurfaceNow();
        if (sf !== voiceSurface) {
          voiceSurface = sf;
          voice.setSurface(sf);
        }
        voice.setLevel(probe.surface.kind === 'protected' ? 0.6 : 1);
      }
      emitSpray(dt);
    }
    emitDrips(dt);

    // Hand: follows the aim ring (damped, weighty), plus gentle sway and recoil on top.
    // Reduced motion keeps the follow (it is functional) but snaps and drops sway and recoil.
    const want = lay.aimPose(aim.x, aim.y);
    const rm = reduced();
    const k = rm || !handInit ? 1 : 1 - Math.exp(-dt * HAND_DAMP);
    handInit = true;
    handAim.x += (want.x - handAim.x) * k;
    handAim.y += (want.y - handAim.y) * k;
    handAim.rot += (want.rot - handAim.rot) * k;
    if (rm) lay.setHand(handAim.x, handAim.y, handAim.rot, 1);
    else {
      const sx = Math.sin(simTime * 1.3) * 3;
      const sy = Math.sin(simTime * 1.9) * 2.4;
      const rot = Math.sin(simTime * 1.1) * 0.5;
      recoil.clock += dt;
      while (recoil.clock >= 1 / RECOIL_HZ) {
        recoil.clock -= 1 / RECOIL_HZ;
        recoil.tx = on ? rand(-1.8, 1.8) : 0;
        recoil.ty = on ? rand(-1.4, 1.4) : 0;
        recoil.trot = on ? rand(-0.35, 0.35) : 0;
      }
      const rk = 1 - Math.exp(-dt * RECOIL_RATE);
      recoil.x += (recoil.tx - recoil.x) * rk;
      recoil.y += (recoil.ty - recoil.y) * rk;
      recoil.rot += (recoil.trot - recoil.rot) * rk;
      recoil.press += ((on ? 1 : 0) - recoil.press) * rk;
      lay.setHand(
        handAim.x + sx + recoil.x,
        handAim.y + sy + recoil.y + 1.5 * recoil.press,
        handAim.rot + rot + recoil.rot,
        1 + 0.012 * recoil.press,
      );
    }

    // Jet from the lance tip to the hit point.
    jetK += ((on ? 1 : 0) - jetK) * Math.min(1, dt / (on ? 0.06 : 0.12));
    if (jetK > 0.02) {
      const tip = lay.tip();
      const r = canvasRect();
      tmpA
        .set(
          ((tip.x - r.left) / r.width) * 2 - 1,
          -(((tip.y - r.top) / r.height) * 2 - 1),
          0.5,
        )
        .unproject(camera);
      jetTip
        .copy(tmpA)
        .sub(camera.position)
        .normalize()
        .multiplyScalar(0.55)
        .add(camera.position);
      jet.update(jetTip, jetEnd, jetK, reduced() ? 0 : -simTime * 2.6);
    } else jet.update(jetTip, jetEnd, 0, 0);

    // Particles: update with the right pixel scale.
    if (canvasEl) {
      const px =
        canvasEl.height /
        (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      mist.setScale(px);
      sparkles.setScale(px);
    }
    mist.update(dt);
    sparkles.update(dt);

    progressClock += dt;
    if (progressClock > 0.12) {
      progressClock = 0;
      refreshZoneList();
    }
  }

  /* ---------- the hook ---------- */
  picker.add({
    id: 'wash_hose',
    meshes: pickMeshes,
    center: hookCenter,
    label: () => t(complete(ctx.store.getState()) ? 'wash.again' : 'wash.take'),
    setHighlight(on) {
      for (const h of hulls) h.visible = on;
    },
    onInteract: begin,
  });

  disposer.add(() => {
    sessionAbort?.abort();
    for (const tw of tweens) tw.kill();
    shineTl?.kill();
    if (shineMats) setShine(0);
    for (const rt of rts.values()) rt.tween?.kill();
    stopRevealVoices();
    voice?.stop();
    layer?.destroy();
    zoneList?.destroy();
    active = false;
    gun.removeFromParent();
    for (const rt of rts.values()) rt.dirt.overlay.removeFromParent();
    for (const m of [jet.mesh, puddle.mesh, mist.points, sparkles.points])
      m.removeFromParent();
  });

  ctx.onFrame((dt) => frame(dt));
  ctx.onState((s) => onState(s));
};
