/*
 * Equip: six touring parts hang on a rack above the packing bench. The player
 * picks one (a tap in the list, or a drag to the bike), the camera works on
 * the right side, a glowing outline marks the socket, the part snaps in (150
 * ms, a small overshoot) and one or two symbolic fasteners are secured with
 * the task-kit turn. INSTALL is committed only when the last fastener is done;
 * the real accessory nodes of bike.glb are shown by state alone (game.ts), the
 * rack copies are derived from `installed`, so a reload is always right.
 * The wrong side or a missing support is turned down neutrally and the part
 * goes back. Every move has a pointer path, a tap or keyboard path and an
 * assisted path that play the same animation.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import type { GestureSink } from '../input/router.ts';
import type { RunState } from '../state/types.ts';
import { lockReason } from '../state/selectors.ts';
import { approach, clamp, nearestSnap, snapRadiusPx } from './oil-math.ts';
import {
  EQUIP_PARTS,
  PART_DEFS,
  checkAttach,
  installedCount,
  mountsFor,
  nextAvailable,
  remaining,
} from './equip-model.ts';
import type { AttachCheck, PartId } from './equip-model.ts';
import { createEquipUi } from './equip-ui.ts';
import type { EquipUi } from './equip-ui.ts';
import { createSession } from './task-kit/session.ts';
import { createView } from './task-kit/view.ts';
import { createHints } from './task-kit/hints.ts';
import { createTurner, turnCfg } from './task-kit/turn.ts';
import { MOTION, dampFactor } from './task-kit/motion.ts';
import { createHeldFollow } from './held-follow.ts';
import type { TurnDef } from './task-kit/turn.ts';
import { createFlights, createTray } from './task-kit/tray.ts';
import type { Drag } from './task-kit/tray.ts';

const SESSION_ID = 'equip';
const ZOOM = 1.18;
const FASTENER_TURN = 1.1 * Math.PI;
type FastG = 'f0' | 'f1';
const TURNS: Record<FastG, TurnDef> = {
  f0: { cfg: turnCfg(1, FASTENER_TURN), ticks: 7, hand: true },
  f1: { cfg: turnCfg(1, FASTENER_TURN), ticks: 7, hand: true },
};

type V3 = [number, number, number];
type ViewName = 'front' | 'left' | 'right' | 'rear';
/** Camera poses relative to the bike: eye offset, look-at offset. */
const VIEWS: Record<ViewName, [V3, V3]> = {
  front: [
    [0.6, 0.85, -1.7],
    [0, 0.5, -0.35],
  ],
  left: [
    [-1.25, 0.9, 1.85],
    [-0.05, 0.6, 0.85],
  ],
  right: [
    [1.25, 0.9, 1.85],
    [0.05, 0.6, 0.85],
  ],
  rear: [
    [0, 1.05, 2.45],
    [0, 0.7, 0.9],
  ],
};

/** Where each copy hangs on the wall rack (x is the wall side, z runs along the bench). */
const RACK_X = 4.9;
/** Front face of the steel rails: a hung part rests with its back plane just in front of it (review E6). */
const RACK_FACE_X = 4.893;
const SLOTS: Record<PartId, { y: number; z: number; fit: number }> = {
  crash_bar: { y: 1.6, z: 1.2, fit: 0.66 },
  rear_rack: { y: 1.58, z: 2.0, fit: 0.46 },
  support_left: { y: 1.2, z: 0.98, fit: 0.36 },
  support_right: { y: 1.2, z: 1.38, fit: 0.36 },
  bag_left: { y: 1.2, z: 1.82, fit: 0.36 },
  bag_right: { y: 1.2, z: 2.24, fit: 0.36 },
};

type Phase = 'idle' | 'held' | 'seat' | 'fasten';

interface Prop {
  part: PartId;
  root: THREE.Group;
  meshes: THREE.Mesh[];
  seatPos: THREE.Vector3;
  seatQuat: THREE.Quaternion;
  seatScale: THREE.Vector3;
  size: THREE.Vector3;
  rackPos: THREE.Vector3;
  rackQuat: THREE.Quaternion;
  rackScale: number;
  /** Size on the rack (wall normal, up, along the wall), after the hang rotation and the fit scale. */
  hang: { depth: number; height: number; width: number };
}

export const equipFeature: Feature = (ctx) => {
  const { t, store, config, gsap, audio, bike, camera, picker, scene, kit } =
    ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  const focusEl = rootEl?.querySelector<HTMLElement>('.cth-focus') ?? null;
  if (!rootEl || !canvas || !focusEl) return;
  const root: HTMLElement = rootEl;
  const reduced = () => ctx.reducedMotion();
  const disposer = ctx.disposer;
  const partName = (p: PartId) => t(`equip.part.${p}`);

  /* ---------- props: copies of the accessory nodes ---------- */
  const ghostMat = disposer.track(
    new THREE.MeshBasicMaterial({
      color: 0xf2ca46,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const Y = new THREE.Vector3(0, 1, 0);
  const X = new THREE.Vector3(1, 0, 0);
  const Z = new THREE.Vector3(0, 0, 1);
  /**
   * How a part hangs flat on the wall rack (review E6). The side that faces out when the part is on the bike
   * (left, right, front, or the top of the rack) turns to face the room (-x, the wall is at +x). Of the four
   * turns that do it, the one that keeps the part's own up closest to world up wins. Then the thinnest side of
   * the part lies against the wall and nothing points into it.
   */
  const hangQuat = (def: (typeof PART_DEFS)[PartId]): THREE.Quaternion => {
    const q = new THREE.Quaternion();
    if (def.side === 'right') q.setFromAxisAngle(Y, Math.PI);
    else if (def.side === 'front') q.setFromAxisAngle(Y, Math.PI / 2);
    else if (def.side === 'rear') q.setFromAxisAngle(Z, Math.PI / 2);
    let best = q;
    let bestUp = -2;
    for (let k = 0; k < 4; k++) {
      const c = new THREE.Quaternion()
        .setFromAxisAngle(X, (k * Math.PI) / 2)
        .multiply(q);
      const up = Y.clone().applyQuaternion(c).y;
      if (up > bestUp + 1e-6) {
        bestUp = up;
        best = c;
      }
    }
    return best;
  };
  /** Extents of a node along the axes of `quat` (its seated orientation), in world units. */
  const orientedExtent = (
    node: THREE.Object3D,
    quat: THREE.Quaternion,
  ): THREE.Vector3 => {
    const inv = quat.clone().invert();
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    node.updateWorldMatrix(true, true);
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.isOutline) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        box.expandByPoint(v.applyQuaternion(inv));
      }
    });
    return box.getSize(new THREE.Vector3());
  };
  bike.root.updateMatrixWorld(true);
  const bikeBase = bike.root.position.clone();

  const FALLBACK_SIZE: Record<string, V3> = {
    crash_bar: [0.62, 0.34, 0.1],
    support: [0.04, 0.22, 0.5],
    bag: [0.16, 0.3, 0.5],
    rack: [0.4, 0.06, 0.4],
  };

  const props = new Map<PartId, Prop>();
  const ghosts = new Map<PartId, THREE.Group>();

  const buildPart = (part: PartId): boolean => {
    const def = PART_DEFS[part];
    const socket = bike.find(def.socket);
    if (!socket) return false;
    const real = bike.find(def.node);
    const build = (ghost: boolean) => {
      let shape: THREE.Object3D;
      let box: THREE.Box3;
      if (real) {
        box = new THREE.Box3().setFromObject(real);
        shape = real.clone(true);
        shape.visible = true;
      } else {
        // No accessory node in this bike (the proxy): a plain block stands in for it.
        const [w, h, d] = FALLBACK_SIZE[def.kind] as V3;
        const c = socket.getWorldPosition(new THREE.Vector3());
        box = new THREE.Box3().setFromCenterAndSize(
          c,
          new THREE.Vector3(w, h, d),
        );
        const m = new THREE.Mesh(
          disposer.track(new THREE.BoxGeometry(w, h, d)),
          kit.toon(0x3a2a22),
        );
        socket.updateWorldMatrix(true, false);
        m.position.copy(socket.worldToLocal(c.clone()));
        shape = m;
      }
      const centre = box.getCenter(new THREE.Vector3());
      const pivotLocal = socket.worldToLocal(centre.clone());
      const centerer = new THREE.Group();
      centerer.position.copy(pivotLocal).negate();
      centerer.add(shape);
      const group = new THREE.Group();
      group.name = ghost ? `equip_ghost_${part}` : `equip_${part}`;
      group.add(centerer);
      const meshes: THREE.Mesh[] = [];
      const drop: THREE.Object3D[] = [];
      shape.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (m.userData.isOutline) {
          if (ghost) drop.push(m);
          return;
        }
        if (ghost) {
          m.material = ghostMat;
          m.renderOrder = 5;
          m.raycast = () => {};
        } else meshes.push(m);
        m.castShadow = false;
      });
      for (const o of drop) o.removeFromParent();
      return {
        group,
        meshes,
        centre,
        size: box.getSize(new THREE.Vector3()),
      };
    };
    const solid = build(false);
    const ghost = build(true);
    socket.updateWorldMatrix(true, false);
    const seatQuat = socket.getWorldQuaternion(new THREE.Quaternion());
    const seatScale = socket.getWorldScale(new THREE.Vector3());
    const seatPos = solid.centre.clone();
    const slot = SLOTS[part];
    const longest = Math.max(solid.size.x, solid.size.y, solid.size.z, 1e-3);
    const fit = clamp(slot.fit / longest, 0.15, 1.4);
    // Hang pose: thinnest side to the wall, outer side to the room. Extents along the part's own axes.
    const hq = hangQuat(def);
    const rackQuat = hq.clone().multiply(seatQuat);
    const own = real ? orientedExtent(real, seatQuat) : solid.size.clone();
    const axes = [X, Y, Z].map((a) => a.clone().applyQuaternion(rackQuat));
    const spread = (axis: 'x' | 'y' | 'z') =>
      [own.x, own.y, own.z].reduce(
        (sum, e, i) => sum + e * Math.abs((axes[i] as THREE.Vector3)[axis]),
        0,
      ) * fit;
    const hang = { depth: spread('x'), height: spread('y'), width: spread('z') };
    const prop: Prop = {
      hang,
      part,
      root: solid.group,
      meshes: solid.meshes,
      seatPos,
      seatQuat,
      seatScale,
      size: solid.size,
      rackPos: new THREE.Vector3(RACK_FACE_X - hang.depth / 2, slot.y, slot.z),
      rackQuat,
      rackScale: fit * seatScale.x,
    };
    props.set(part, prop);
    ghost.group.position.copy(seatPos);
    ghost.group.quaternion.copy(seatQuat);
    ghost.group.scale.copy(seatScale);
    ghost.group.visible = false;
    ghosts.set(part, ghost.group);
    scene.add(prop.root, ghost.group);
    disposer.add(() => {
      prop.root.removeFromParent();
      ghost.group.removeFromParent();
    });
    return true;
  };
  for (const p of EQUIP_PARTS) buildPart(p);
  if (props.size === 0) return;

  const toRack = (p: Prop) => {
    gsap.killTweensOf(p.root.position);
    gsap.killTweensOf(p.root.scale);
    p.root.position.copy(p.rackPos);
    p.root.quaternion.copy(p.rackQuat);
    p.root.scale.setScalar(p.rackScale);
  };
  for (const p of props.values()) toRack(p);

  /* ---------- the rack on the wall ---------- */
  // Unlit on purpose: the room is baked, a lit material would sit black next to it.
  const wood = kit.flat(0x6a4a30);
  const steel = kit.flat(0x2c2f33);
  const board = new THREE.Mesh(
    disposer.track(new THREE.BoxGeometry(0.05, 0.92, 1.86)),
    wood,
  );
  board.name = 'equip_rack_board';
  board.position.set(4.965, 1.38, 1.62);
  board.castShadow = false;
  const rail = (y: number) => {
    const m = new THREE.Mesh(
      disposer.track(new THREE.BoxGeometry(0.05, 0.035, 1.9)),
      steel,
    );
    m.position.set(4.92, y, 1.62);
    m.castShadow = false;
    m.raycast = () => {};
    return m;
  };
  const rails = [rail(0.96), rail(1.38), rail(1.8)];
  scene.add(board, ...rails);
  disposer.add(() => {
    board.removeFromParent();
    for (const r of rails) r.removeFromParent();
  });
  // Pegs under each part: the part leans on the rails and rests on two short steel pegs, so nothing hangs in
  // thin air and nothing cuts into the board (review E6).
  const pegGeo = disposer.track(new THREE.CylinderGeometry(0.006, 0.006, 1, 8));
  const knobGeo = disposer.track(new THREE.SphereGeometry(0.009, 8, 6));
  const pegs: THREE.Mesh[] = [];
  for (const p of props.values()) {
    const bottom = p.rackPos.y - p.hang.height / 2;
    const reach = Math.max(0.05, 4.94 - (RACK_FACE_X - p.hang.depth * 0.7));
    const zs =
      p.hang.width > 0.2
        ? [p.rackPos.z - p.hang.width * 0.28, p.rackPos.z + p.hang.width * 0.28]
        : [p.rackPos.z];
    for (const z of zs) {
      const peg = new THREE.Mesh(pegGeo, steel);
      peg.rotation.z = Math.PI / 2;
      peg.scale.set(1, reach, 1);
      peg.position.set(4.94 - reach / 2, bottom - 0.0065, z);
      const knob = new THREE.Mesh(knobGeo, steel);
      knob.position.set(4.94 - reach, bottom - 0.0095, z);
      for (const m of [peg, knob]) {
        m.castShadow = false;
        m.raycast = () => {};
        pegs.push(m);
      }
    }
  }
  scene.add(...pegs);
  disposer.add(() => {
    for (const m of pegs) m.removeFromParent();
  });
  const boardHull = kit.addHighlight(board);
  let aimed = false;
  let beacon = false;
  const paintHull = () => {
    boardHull.visible = aimed || beacon;
  };

  /* ---------- state helpers ---------- */
  const installed = (): readonly string[] => store.getState().installed;
  const dryDone = () => store.getState().dry.complete;
  const unlockReason = (): string | null =>
    lockReason(store.getState(), config, 'crash_bar');
  const propOf = (p: PartId): Prop => props.get(p) as Prop;

  /** Rack copies follow `installed`; the one in hand stays out of the rack. */
  const syncRack = () => {
    const inst = installed();
    for (const p of props.values()) {
      if (inst.includes(p.part)) {
        p.root.visible = false;
        continue;
      }
      if (live && selected === p.part) continue;
      if (!animating()) {
        toRack(p);
        p.root.visible = true;
      }
    }
  };

  /* ---------- session state ---------- */
  let live = false;
  let ui: EquipUi | null = null;
  let selected: PartId | null = null;
  let phase: Phase = 'idle';
  let fastIndex = 0;
  let chain = false;
  /** A mount tapped while the picked part is still flying in: it is played when the flight ends. */
  let pendingMount: PartId | null = null;
  let handWanted = false;
  let handDeg = 0;
  let viewName: ViewName | null = null;
  let toastAt = -99;
  let now = 0;
  const anchors = new Map<ViewName, THREE.Object3D>();

  const session = createSession(gsap, reduced);
  const cam = createView(ctx, canvas, focusEl, ZOOM);
  const tl = (kind: 'kill' | 'finish' = 'kill') => session.tl(kind);
  const animating = () =>
    session.busy > 0 || turner.active() || tray.drag() !== null;

  const impact = (obj: THREE.Object3D, base: number, amp: number) => {
    if (reduced()) return;
    const line = tl();
    line.to(obj.scale, {
      x: base * (1 + amp * 0.5),
      y: base * (1 - amp),
      z: base * (1 + amp * 0.5),
      duration: 0.05,
      ease: 'power2.out',
    });
    line.to(obj.scale, {
      x: base,
      y: base,
      z: base,
      duration: 0.24,
      ease: 'elastic.out(1, 0.4)',
    });
  };

  /* ---------- geometry helpers ---------- */
  const rectOf = () => cam.rect();
  const toClient = (w: THREE.Vector3) => cam.toClient(w);
  const snapPx = (k = 1) => snapRadiusPx(rectOf().width, rectOf().height) * k;
  const grabRadius = () =>
    Math.max(64, 0.13 * Math.min(rectOf().width, rectOf().height));
  const flights = createFlights(session, cam, () => ui);

  const buildViews = () => {
    const b = bike.root.getWorldPosition(new THREE.Vector3());
    for (const name of Object.keys(VIEWS) as ViewName[]) {
      const [eye, look] = VIEWS[name];
      anchors.set(
        name,
        cam.anchor(
          `cam_equip_${name}`,
          b,
          new THREE.Vector3(...eye),
          b.clone().add(new THREE.Vector3(...look)),
        ),
      );
    }
  };
  const moveView = (v: ViewName) => {
    const a = anchors.get(v);
    if (!a || viewName === v) return;
    viewName = v;
    ctx.focus.moveCamera(a);
  };

  /** Symbolic fastener points on a seated part (world space). */
  const fastenerWorld = (part: PartId, i: number): THREE.Vector3 => {
    const p = propOf(part);
    const c = p.seatPos.clone();
    const s = p.size;
    const sign = i === 0 ? -1 : 1;
    switch (PART_DEFS[part].kind) {
      case 'crash_bar':
      case 'rack':
        return c.add(new THREE.Vector3(sign * s.x * 0.36, 0, 0));
      case 'support':
        return c.add(new THREE.Vector3(0, 0, sign * s.z * 0.3));
      default:
        return c.add(new THREE.Vector3(0, s.y * 0.3, 0));
    }
  };

  /* ---------- derived panel ---------- */
  const fastCount = () => (selected ? PART_DEFS[selected].fasteners : 0);
  const currentG = (): FastG | null =>
    phase === 'fasten' ? (`f${fastIndex}` as FastG) : null;
  const lockedSet = (): Set<PartId> => {
    const inst = installed();
    const out = new Set<PartId>();
    for (const p of remaining(inst)) {
      const need = PART_DEFS[p].needs;
      if (need && !inst.includes(need)) out.add(p);
    }
    return out;
  };

  const howText = (): string => {
    if (phase === 'held' && selected)
      return t('equip.place', { part: partName(selected) });
    if (phase === 'fasten' && selected)
      return t('equip.fasten', {
        part: partName(selected),
        n: fastIndex + 1,
        total: fastCount(),
      });
    return remaining(installed()).length === 0
      ? t('equip.allDone')
      : t('equip.pick');
  };

  const pulseHint = (sec: number) => {
    hints.pulse(sec);
    ui?.marker.hint(true);
    ui?.mounts.hint(true);
    refresh();
  };
  const hints = createHints(config.hintSeconds, {
    glow: () => pulseHint(6),
    words: () => {
      ctx.ui.caption(howText(), 6000);
      pulseHint(6);
    },
    offer: () => ctx.ui.toast(t('equip.idleAssist')),
    expire: () => {
      ui?.marker.hint(false);
      ui?.mounts.hint(false);
      refresh();
    },
  });

  const mainButtons = () => {
    const inst = installed();
    if (remaining(inst).length === 0) return [];
    let label: string;
    if (phase === 'fasten') label = t('equip.secure');
    else if (phase === 'held' && selected)
      label = t('equip.fitPart', { part: partName(selected) });
    else {
      const nx = nextAvailable(inst);
      label = nx
        ? t('equip.fitPart', { part: partName(nx) })
        : t('equip.fitNext');
    }
    const out = [
      {
        id: 'do',
        label,
        primary: true,
        soft: session.busy > 0,
        onSelect: doNext,
      },
    ];
    if (ctx.settings().hints)
      out.push({
        id: 'hint',
        label: t('ui.hint'),
        primary: false,
        soft: false,
        onSelect: askHint,
      });
    return out;
  };

  const refresh = () => {
    if (!live || !ui) return;
    const inst = installed();
    ctx.panel.update({
      title: t('equip.title'),
      instruction: howText(),
      steps: mainButtons(),
    });
    ui.render({
      parts: remaining(inst),
      selected,
      held: tray.held(),
      locked: lockedSet(),
      next: selected ?? nextAvailable(inst),
      hint: hints.active(),
      fitted: installedCount(inst),
      total: EQUIP_PARTS.length,
      fastener:
        phase === 'fasten' && selected
          ? { n: fastIndex + 1, total: fastCount() }
          : null,
    });
    armMarker();
    root.dataset.equipPhase = phase;
    root.dataset.equipSelected = selected ?? '';
    root.dataset.equipFitted = String(installedCount(inst));
  };

  const askHint = () => {
    const part = selected ?? nextAvailable(installed());
    if (!part) return;
    const level = Math.min(2, store.getState().hintLevel[part] ?? 0);
    const msg =
      `${t(`hints.${part}.${level}`)} ${level > 0 ? t('equip.idleAssist') : ''}`.trim();
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    store.dispatch({
      type: 'HINT_SHOWN',
      objective: part,
      level: Math.min(3, level + 1),
    });
    pulseHint(5);
  };

  const nudge = (msg: string) => {
    ui?.marker.nudge();
    if (now - toastAt > 3) {
      toastAt = now;
      ctx.ui.toast(msg);
    }
  };

  const neutral = (msg: string) => {
    audio.play('tick');
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
  };

  const popAt = (w: THREE.Vector3, text: string) => {
    if (!ui) return;
    cam.beginFrame([ui.fx]);
    const p = toClient(w);
    cam.endFrame();
    ui.pop(text, p.x, p.y);
  };

  /* ---------- marker and hand ---------- */
  const showHand = (on: boolean) => {
    handWanted = on;
    ui?.hand.show(on);
  };
  const armMarker = () => {
    const g = currentG();
    if (!ui) return;
    if (!g || !selected) {
      ui.marker.hide();
      showHand(false);
      return;
    }
    ui.marker.show(1);
    ui.marker.progress(turner.prog[g] ?? 0);
    camera.updateMatrixWorld(true);
    cam.beginFrame([ui.fx]);
    const fr = cam.rectOf(ui.fx);
    const p = toClient(fastenerWorld(selected, fastIndex));
    ui.marker.move(p.x - fr.left, p.y - fr.top);
    cam.endFrame();
  };

  /* ---------- turning the fasteners ---------- */
  const turner = createTurner<FastG>({
    defs: TURNS,
    session,
    current: currentG,
    apply: () => undefined,
    complete: (g) => afterFastener(g),
    tick: () => audio.playFx('ratchet'),
    progressUi: (p) => ui?.marker.progress(p),
    showHand: (on) => showHand(on),
    equipped: () => false,
  });

  const afterFastener = (g: FastG) => {
    if (g !== currentG() || !selected) return;
    hints.touch();
    showHand(false);
    const p = propOf(selected);
    impact(p.root, p.seatScale.x, 0.03);
    fastIndex++;
    turner.reset();
    if (fastIndex < fastCount()) {
      refresh();
      if (chain) queueAuto();
      return;
    }
    finishPart();
  };

  const queueAuto = () => {
    const line = tl();
    line.call(autoStage, [], reduced() ? 0 : 0.14);
    session.run(line);
  };
  /** The next move of the part in hand, played by itself. */
  const autoStage = () => {
    if (!live || session.busy > 0 || !selected) return;
    if (phase === 'held') attempt(selected, selected);
    else if (phase === 'fasten') {
      const g = currentG();
      if (g) turner.auto(g);
    }
  };

  /* ---------- choosing a part ---------- */
  const hoverSpot = (part: PartId): THREE.Vector3 => {
    const p = propOf(part);
    const right = cam.camRight(new THREE.Vector3());
    const eye = anchors.get(PART_DEFS[part].view)?.position;
    const toward = eye
      ? eye.clone().sub(p.seatPos).normalize().multiplyScalar(0.3)
      : new THREE.Vector3();
    return p.seatPos
      .clone()
      .addScaledVector(right, -0.26)
      .add(new THREE.Vector3(0, 0.2, 0))
      .add(toward);
  };

  /** Put whatever is in hand back out of the way (no animation). */
  const dropHeld = () => {
    if (!selected) return;
    const p = propOf(selected);
    toRack(p);
    p.root.visible = !installed().includes(selected);
  };

  const showGhost = (part: PartId | null) => {
    for (const [p, g] of ghosts) g.visible = p === part;
  };

  const select = (
    part: PartId,
    how: 'tap' | 'drag',
    ptr?: { x: number; y: number },
  ) => {
    if (!live || !ui) return;
    if (installed().includes(part)) {
      neutral(t('equip.duplicate'));
      return;
    }
    if (selected && selected !== part) dropHeld();
    selected = part;
    phase = 'held';
    fastIndex = 0;
    turner.reset();
    hints.touch();
    const p = propOf(part);
    p.root.visible = true;
    gsap.killTweensOf(p.root.position);
    gsap.killTweensOf(p.root.scale);
    p.root.quaternion.copy(p.seatQuat);
    showGhost(part);
    ui.mounts.show(mountsFor(part), part);
    moveView(PART_DEFS[part].view);
    audio.play('tick');
    ui.chipPulse(part);
    ctx.ui.announce(t('equip.held', { part: partName(part) }));
    if (how === 'drag' && ptr) {
      p.root.scale.copy(p.seatScale);
      p.root.position.copy(cam.pointerWorld(ptr.x, ptr.y, p.seatPos));
      refresh();
      return;
    }
    // From the chip to a spot near the socket: the picked copy grows to full size on the way.
    cam.beginFrame([ui.fx]);
    cam.applyOffset();
    camera.updateMatrixWorld(true);
    const from = flights.trayPoint(p.seatPos, part);
    cam.endFrame();
    p.root.position.copy(from);
    p.root.scale.copy(p.seatScale).multiplyScalar(0.3);
    const spot = hoverSpot(part);
    session.hold();
    const line = tl();
    line.to(p.root.position, {
      x: spot.x,
      y: spot.y,
      z: spot.z,
      duration: 0.28,
      ease: 'power2.out',
    });
    line.to(
      p.root.scale,
      {
        x: p.seatScale.x,
        y: p.seatScale.y,
        z: p.seatScale.z,
        duration: 0.28,
        ease: 'back.out(1.6)',
      },
      0,
    );
    line.eventCallback('onComplete', () => {
      session.release();
      if (live && selected === part && phase === 'held') {
        refresh();
        const m = pendingMount;
        pendingMount = null;
        if (m) {
          chain = false;
          attempt(part, m);
        } else if (chain) queueAuto();
      }
      pendingMount = null;
    });
    session.run(line);
    refresh();
  };

  const deselect = () => {
    pendingMount = null;
    selected = null;
    phase = 'idle';
    fastIndex = 0;
    chain = false;
    turner.reset();
    showGhost(null);
    ui?.mounts.hide();
    ui?.marker.hide();
    showHand(false);
    refresh();
  };

  /** A part goes back to the tray in 180 ms and the selection is cleared. */
  const sendBack = (part: PartId) => {
    const p = propOf(part);
    session.hold();
    flights.backToTray(p.root, part, () => {
      session.release();
      toRack(p);
      p.root.visible = !installed().includes(part);
      if (selected === part) deselect();
      if (live) refresh();
    });
  };

  /* ---------- attaching ---------- */
  const rejectText = (chk: Extract<AttachCheck, { ok: false }>): string => {
    switch (chk.reason) {
      case 'wrong_side':
        return t(chk.need ? 'equip.wrongSide' : 'equip.wrongPlace');
      case 'needs_support':
        return t(`lock.${chk.need}`);
      case 'duplicate':
        return t('equip.duplicate');
      default:
        return t(unlockReason() ?? 'reject.locked');
    }
  };

  const attempt = (part: PartId, target: PartId) => {
    if (!live || session.busy > 0 || phase !== 'held') return;
    hints.touch();
    const chk = checkAttach(installed(), part, target, dryDone());
    if (!chk.ok) {
      neutral(rejectText(chk));
      if (chk.reason === 'wrong_side' || chk.reason === 'needs_support')
        pulseHint(2.6);
      chain = false;
      sendBack(part);
      return;
    }
    seat(part);
  };

  const seat = (part: PartId) => {
    const p = propOf(part);
    phase = 'seat';
    session.hold();
    ui?.mounts.hide();
    gsap.killTweensOf(p.root.position);
    gsap.killTweensOf(p.root.scale);
    const q0 = p.root.quaternion.clone();
    const k = { v: 0 };
    const line = tl();
    line.to(
      p.root.position,
      {
        x: p.seatPos.x,
        y: p.seatPos.y,
        z: p.seatPos.z,
        // The shared snap (task-kit/motion.ts): was 0.15 s back.out(2.6), about 3 m/s and 10 cm overshoot.
        duration: reduced() ? 0.01 : MOTION.snapS,
        ease: MOTION.snapEase,
      },
      0,
    );
    line.to(
      p.root.scale,
      {
        x: p.seatScale.x,
        y: p.seatScale.y,
        z: p.seatScale.z,
        duration: reduced() ? 0.01 : MOTION.snapS,
        ease: 'power2.out',
      },
      0,
    );
    line.to(
      k,
      {
        v: 1,
        duration: reduced() ? 0.01 : MOTION.snapS,
        ease: 'power2.out',
        onUpdate: () => p.root.quaternion.slerpQuaternions(q0, p.seatQuat, k.v),
      },
      0,
    );
    line.eventCallback('onComplete', () => {
      session.release();
      if (!live || selected !== part) return;
      // Contact: the clunk and the squash land with the end of the snap.
      audio.playFx('clunk', { gain: 0.6 });
      impact(p.root, p.seatScale.x, 0.05);
      popAt(p.seatPos, t('equip.popSeat'));
      showGhost(null);
      phase = 'fasten';
      fastIndex = 0;
      turner.reset();
      refresh();
      if (chain) queueAuto();
    });
    session.run(line);
    refresh();
  };

  const finishPart = () => {
    const part = selected;
    if (!part) return;
    const p = propOf(part);
    const seatAt = p.seatPos.clone();
    session.hold();
    const r = ctx.dispatch({ type: 'INSTALL', part });
    if (!r.ok) {
      session.release();
      phase = 'held';
      chain = false;
      sendBack(part);
      return;
    }
    // The real accessory node is shown by state (game.ts); the copy leaves at once, so the swap is invisible.
    p.root.visible = false;
    toRack(p);
    audio.play('confirm');
    audio.playFx('clunk', { gain: 0.35, pitch: 1.4 });
    const msg = t(`equip.done.${part}`);
    ctx.ui.announce(msg);
    ctx.ui.toast(msg);
    if (ui) {
      cam.beginFrame([ui.fx]);
      const c = toClient(seatAt);
      cam.endFrame();
      ui.check(c.x, c.y);
      ui.pop(t('equip.popDone'), c.x, c.y);
    }
    shake();
    selected = null;
    phase = 'idle';
    fastIndex = 0;
    chain = false;
    turner.reset();
    showGhost(null);
    ui?.mounts.hide();
    ui?.marker.hide();
    showHand(false);
    hints.touch();
    const line = tl();
    line.call(
      () => {
        session.release();
        if (!live) return;
        const next = nextAvailable(installed());
        if (next) moveView(PART_DEFS[next].view);
        refresh();
        if (remaining(installed()).length === 0)
          ctx.ui.caption(t('equip.allDone'), 5000);
      },
      [],
      reduced() ? 0 : 0.34,
    );
    session.run(line);
    refresh();
  };

  /** A small shake of the bike when a part goes on. It ends at rest, whatever happens. */
  const shake = () => {
    if (reduced()) return;
    const b = bike.root.position;
    gsap.killTweensOf(b);
    b.copy(bikeBase);
    const line = tl('finish');
    line.to(b, {
      x: bikeBase.x + 0.006,
      y: bikeBase.y - 0.004,
      duration: 0.035,
      repeat: 5,
      yoyo: true,
      ease: 'sine.inOut',
    });
    line.set(b, { x: bikeBase.x, y: bikeBase.y, z: bikeBase.z });
  };
  disposer.add(() => {
    gsap.killTweensOf(bike.root.position);
    bike.root.position.copy(bikeBase);
  });

  /* ---------- buttons and taps ---------- */
  const doNext = () => {
    if (!live || session.busy > 0) return;
    chain = !ctx.settings().assisted;
    hints.touch();
    if (phase === 'fasten') {
      const g = currentG();
      if (g) turner.auto(g);
    } else if (phase === 'held' && selected) {
      attempt(selected, selected);
    } else if (phase === 'idle') {
      const nx = nextAvailable(installed());
      if (nx) select(nx, 'tap');
    }
  };

  const chipTap = (part: PartId) => {
    if (!live || session.busy > 0) return;
    if (phase === 'fasten') {
      neutral(t('equip.fastenFirst'));
      return;
    }
    chain = false;
    if (phase === 'held' && selected === part) {
      attempt(part, part);
      return;
    }
    select(part, 'tap');
  };

  const mountClick = (target: PartId) => {
    if (!live) return;
    if (session.busy > 0) {
      // The picked part is still flying to its spot (0.28 s): keep the tap for the end of the flight.
      if (phase === 'held' && selected) pendingMount = target;
      return;
    }
    if (phase === 'fasten') {
      neutral(t('equip.fastenFirst'));
      return;
    }
    if (phase !== 'held' || !selected) {
      neutral(t('equip.pickFirst'));
      return;
    }
    chain = false;
    attempt(selected, target);
  };

  /* ---------- drags ---------- */
  type EDrag = Drag<PartId>;
  const tray = createTray<PartId>(session, {
    canStart: () => live && phase !== 'fasten' && phase !== 'seat',
    begin: (d) => beginTrayDrag(d),
    move: (d, x, y) => moveHeld(d, x, y),
    drop: (d, x, y) => dropAt(d, x, y),
    tap: (part) => chipTap(part),
    giveBack: (d) => giveBack(d),
    changed: () => refresh(),
  });

  const beginTrayDrag = (d: EDrag): boolean => {
    if (installed().includes(d.part)) return false;
    chain = false;
    select(d.part, 'drag', { x: d.x0, y: d.y0 });
    const p = propOf(d.part);
    d.obj = p.root;
    d.ref = p.seatPos.clone();
    tray.setHeld(d.part);
    refresh();
    return true;
  };

  const heldFollow = createHeldFollow();
  const moveHeld = (d: EDrag, x: number, y: number) => {
    const o = d.obj;
    if (!o) return;
    const w = cam.pointerWorld(x, y, d.ref);
    w.add(d.offset);
    heldFollow(o.position, w);
  };

  const giveBack = (d: EDrag) => {
    if (d.obj) sendBack(d.part);
  };

  /** The mount ring under a client position, among the rings shown for the part. */
  const mountAt = (part: PartId, x: number, y: number): PartId | null => {
    const list = mountsFor(part);
    cam.beginFrame(ui ? [ui.fx] : []);
    const at = list.map((m) => {
      const c = toClient(propOf(m).seatPos);
      return { at: { x: c.x, y: c.y }, radius: snapPx(1.25) };
    });
    cam.endFrame();
    const i = nearestSnap({ x, y }, at);
    return i < 0 ? null : (list[i] as PartId);
  };

  const dropAt = (d: EDrag, x: number, y: number) => {
    const target = mountAt(d.part, x, y);
    if (target === null) {
      // Released over nothing: the part goes back, quietly.
      sendBack(d.part);
      return;
    }
    attempt(d.part, target);
  };

  /* ---------- canvas gestures ---------- */
  const sink: GestureSink = {
    down(x, y, pointerId) {
      if (!live || session.busy > 0 || tray.drag() || turner.active()) return;
      hints.touch();
      const assisted = ctx.settings().assisted;
      if (phase === 'fasten' && selected) {
        const g = currentG();
        if (!g) return;
        cam.beginFrame(ui ? [ui.fx] : []);
        const p = toClient(fastenerWorld(selected, fastIndex));
        cam.endFrame();
        const reach = grabRadius() * (assisted ? 1.3 : 1);
        if (Math.hypot(x - p.x, y - p.y) > reach) {
          nudge(t(assisted ? 'equip.nudgeAssist' : 'equip.nudgeTurn'));
          return;
        }
        if (assisted) turner.auto(g);
        else turner.grab(g, pointerId, x, y, p.x, p.y);
        return;
      }
      if (phase === 'held' && selected) {
        const part = selected;
        if (assisted) {
          const hit = mountAt(part, x, y);
          if (hit) attempt(part, hit);
          else nudge(t('equip.nudgeAssist'));
          return;
        }
        // Pick the hovering part up again to drag it.
        const o = propOf(part).root;
        cam.beginFrame(ui ? [ui.fx] : []);
        const c = toClient(o.position);
        cam.endFrame();
        if (Math.hypot(x - c.x, y - c.y) <= grabRadius() * 1.5) {
          const d: EDrag = {
            kind: 'scene',
            part,
            obj: o,
            pointer: pointerId,
            offset: new THREE.Vector3(),
            ref: propOf(part).seatPos.clone(),
            ac: null,
            moved: true,
            x0: x,
            y0: y,
            origin: o.position.clone(),
          };
          gsap.killTweensOf(o.position);
          d.offset.copy(o.position).sub(cam.pointerWorld(x, y, d.ref));
          tray.adopt(d);
          return;
        }
        // A tap on a ring while a part is held fits it (or turns it down).
        const hit = mountAt(part, x, y);
        if (hit) {
          attempt(part, hit);
          return;
        }
        nudge(t('equip.nudgeDrag'));
        return;
      }
      nudge(t('equip.pick'));
    },
    move(x, y, _dx, _dy, pointerId) {
      void _dx;
      void _dy;
      if (
        turner.gestureOf() !== null &&
        turner.pointerOf() === pointerId &&
        selected
      ) {
        cam.beginFrame(ui ? [ui.fx] : []);
        const p = toClient(fastenerWorld(selected, fastIndex));
        cam.endFrame();
        turner.move(pointerId, x, y, p.x, p.y);
        return;
      }
      const d = tray.drag();
      if (d && d.pointer === pointerId && d.kind === 'scene') moveHeld(d, x, y);
    },
    up(x, y, pointerId) {
      const d = tray.drag();
      if (turner.active() && turner.pointerOf() === pointerId) {
        turner.release(pointerId);
      } else if (d && d.pointer === pointerId && d.kind === 'scene') {
        tray.release();
        dropAt(d, x, y);
      }
    },
    cancel() {
      turner.release();
      const d = tray.drag();
      if (d && d.kind === 'scene') {
        tray.release();
        sendBack(d.part);
      }
    },
  };

  /* ---------- flags for tests ---------- */
  let flagKey = '';
  const paintFlags = () => {
    const inst = installed();
    const rack = EQUIP_PARTS.filter(
      (p) => props.get(p)?.root.visible && !inst.includes(p),
    ).join(',');
    const busy = session.busy > 0 || turner.active() ? '1' : '0';
    const key = `${rack}|${busy}|${fastIndex}`;
    if (key === flagKey) return;
    flagKey = key;
    root.dataset.equipRack = rack;
    root.dataset.equipBusy = busy;
    root.dataset.equipFast = `${fastIndex}`;
  };

  /* ---------- frame ---------- */
  const ndcTmp = new THREE.Vector3();
  let markAt = -1;
  let markKey = '';
  const markRack = () => {
    if (live) return;
    ndcTmp.set(RACK_X, 1.38, 1.62).project(camera);
    const key =
      ndcTmp.z > 1
        ? ''
        : `${(ndcTmp.x * 0.5 + 0.5).toFixed(3)},${(-ndcTmp.y * 0.5 + 0.5).toFixed(3)}`;
    if (key === markKey) return;
    markKey = key;
    if (key) root.dataset.equipRackAt = key;
    else delete root.dataset.equipRackAt;
  };

  const off = ctx.onFrame((dt, time) => {
    now = time;
    paintFlags();
    if (time - markAt > 0.25) {
      markAt = time;
      markRack();
    }
    if (!live || !ui) return;
    camera.updateMatrixWorld(true);
    cam.beginFrame([ui.fx]);
    cam.applyOffset();
    session.prune();
    hints.tick(dt, !animating() && remaining(installed()).length > 0);
    const fr = cam.rectOf(ui.fx);
    // Mount rings follow their sockets through the moving camera.
    if (selected && phase === 'held') {
      for (const m of mountsFor(selected)) {
        const c = toClient(propOf(m).seatPos);
        ui.mounts.place(m, c.x - fr.left, c.y - fr.top, c.behind);
      }
      ghostMat.opacity = reduced() ? 0.55 : 0.45 + 0.15 * Math.sin(time * 5);
      // The part in hand drifts back to its waiting spot and bobs a little.
      if (!reduced() && session.busy === 0 && !tray.drag()) {
        const p = propOf(selected);
        // 0.12 per 60 Hz frame, now the same at any frame rate.
        p.root.position.lerp(hoverSpot(selected), dampFactor(7.7, dt));
        p.root.position.y += Math.sin(time * 2.4) * 0.0012;
      }
    }
    const g = currentG();
    if (g && selected) {
      const p = toClient(fastenerWorld(selected, fastIndex));
      ui.marker.move(p.x - fr.left, p.y - fr.top);
      if (handWanted) {
        const want = turner.strokeDeg(g, turner.prog[g] ?? 0);
        handDeg = approach(handDeg, want, dt, 24);
        ui.hand.move(p.x - fr.left, p.y - fr.top, handDeg);
      }
    }
    cam.endFrame();
  });
  disposer.add(off);

  /* ---------- focus session ---------- */
  const startSession = () => {
    session.start();
    live = true;
    selected = null;
    phase = 'idle';
    fastIndex = 0;
    chain = false;
    handWanted = false;
    handDeg = 0;
    hints.reset();
    turner.reset();
    cam.clear();
    ui = createEquipUi(ctx, root, session.signal() as AbortSignal, {
      chipDown: (part, e) => tray.chipDown(part, e),
      chipClick: (p) => chipTap(p),
      mountClick,
    });
    showGhost(null);
    refresh();
  };

  const endSession = () => {
    if (!live) return;
    live = false;
    turner.release();
    session.end();
    for (const p of props.values()) {
      toRack(p);
      p.root.visible = !installed().includes(p.part);
    }
    showGhost(null);
    pendingMount = null;
    selected = null;
    phase = 'idle';
    fastIndex = 0;
    chain = false;
    viewName = null;
    ui?.destroy();
    ui = null;
    cam.clear();
    gsap.killTweensOf(bike.root.position);
    bike.root.position.copy(bikeBase);
    delete root.dataset.equipPhase;
    delete root.dataset.equipSelected;
    delete root.dataset.equipFitted;
    syncRack();
  };
  disposer.add(() => {
    if (live) {
      live = false;
      session.end();
      cam.clear();
    }
    ui?.destroy();
    ui = null;
    delete root.dataset.equipRack;
    delete root.dataset.equipBusy;
    delete root.dataset.equipFast;
    delete root.dataset.equipRackAt;
  });

  const open = () => {
    const why = unlockReason();
    if (why) {
      const msg = t(why);
      ctx.ui.toast(msg);
      ctx.ui.announce(msg);
      return;
    }
    const nx = nextAvailable(installed());
    if (!nx) {
      ctx.ui.toast(t('equip.allDone'));
      return;
    }
    buildViews();
    viewName = PART_DEFS[nx].view;
    ctx.focus.begin({
      id: SESSION_ID,
      cam: anchors.get(viewName) as THREE.Object3D,
      panel: {
        title: t('equip.title'),
        instruction: t('equip.pick'),
        steps: [],
        help: t('equip.help'),
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink,
      onRotate() {
        if (phase === 'fasten' && session.busy === 0) {
          const g = currentG();
          if (g) turner.auto(g);
        }
      },
      onLeave: endSession,
    });
    if (ctx.focus.current() === SESSION_ID) startSession();
  };

  /* ---------- picker ---------- */
  const pickMat = disposer.track(
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  const pickMesh = new THREE.Mesh(
    disposer.track(new THREE.BoxGeometry(0.4, 1.0, 1.9)),
    pickMat,
  );
  pickMesh.name = 'equip_rack_pick';
  pickMesh.position.set(4.8, 1.4, 1.62);
  scene.add(pickMesh);
  disposer.add(() => pickMesh.removeFromParent());
  const rackMeshes: THREE.Mesh[] = [pickMesh, board];
  for (const p of props.values()) rackMeshes.push(...p.meshes);
  picker.add({
    id: SESSION_ID,
    meshes: rackMeshes,
    // The aim point sits low on purpose: from the packing bench the view looks down at the bench.
    center: new THREE.Vector3(4.8, 1.05, 1.62),
    enabled: () =>
      store.getState().entered && remaining(installed()).length > 0,
    label: () => t('equip.poi'),
    setHighlight(on) {
      aimed = on;
      paintHull();
    },
    onInteract: open,
  });
  disposer.add(() => picker.remove(SESSION_ID));

  /* ---------- state ---------- */
  ctx.onState((s: RunState, e) => {
    beacon = s.dry.complete && remaining(s.installed).length > 0 && !live;
    paintHull();
    if (e?.type === 'RESET') {
      session.killAll();
      selected = null;
      phase = 'idle';
    }
    syncRack();
    if (live && (e === null || e.type === 'RESET' || e.type === 'INSTALL'))
      refresh();
  });
};
