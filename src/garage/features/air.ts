/*
 * Air cleaner: four committed steps (open the cover, take the old element out,
 * fit the clean one, close the cover). Two latch flips with a click, a cover
 * that swings on its hinge and rests in the tray, a dark old element next to a
 * clean new one, a new element that has a right way round (the wrong way shows
 * a ghost and is turned back neutrally), the cover pushed home, the latches
 * closed. Every gesture has a button path and an assisted path that play the
 * same animation. State is committed through ctx.dispatch only when a step is
 * really finished; the look of the bike is derived from the committed steps,
 * so a reload in the middle of the task is correct.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import { lockReason } from '../state/index.ts';
import type { RunState } from '../state/types.ts';
import {
  approach,
  clamp,
  inRect,
  nearestSnap,
  snapRadiusPx,
} from './oil-math.ts';
import {
  AIR_SPEC,
  AIR_STEPS,
  AIR_TASK,
  START_FLIP,
  airGestureAt,
  airStepRow,
  airTray,
  airVisual,
  classifyAirPart,
  latchesDone,
  nextAirStep,
  seatVerdict,
  toggleFlip,
} from './air-model.ts';
import type { AirGesture, AirPart, AirStep, Flip } from './air-model.ts';
import { merge } from './oil-models.ts';
import { buildElement, buildLatch, elementGhostGeometry } from './air-props.ts';
import { wire } from './oil-models.ts';
import type { LatchModel } from './air-props.ts';
import { captureWorld, createPropKit, swingAbout } from './svc-kit.ts';
import { createSvcUi, svg } from './svc-ui.ts';
import { feedback } from '../feedback/hub.ts';
import type { SvcUi } from './svc-ui.ts';
import { AIR_ICONS } from './svc-icons.ts';
import { createSession } from './task-kit/session.ts';
import { advance, mainButtonPlan } from './task-kit/steps.ts';
import { createView } from './task-kit/view.ts';
import { createHints } from './task-kit/hints.ts';
import { createFlights, createTray } from './task-kit/tray.ts';
import { MOTION, autoTurnSeconds, flightSeconds } from './task-kit/motion.ts';
import { createHeldFollow } from './held-follow.ts';
import { swapCoded } from './task-glb.ts';
import type { Drag } from './task-kit/tray.ts';

/** View zoom while working on the cover. */
const ZOOM = 1.35;
/** Camera offset from the housing (metres): in front of the right side, a little above. */
const VIEW_OFFSET = new THREE.Vector3(0.34, 0.1, -0.24);
const SCREW_TURN = Math.PI * 2;
/** How far the cover swings open on its hinge before it goes to the tray (radians). */
const OPEN_ANGLE = 1.2;
/** The new element hovers this far outside the housing before it goes in (metres). */
const HOVER = 0.06;
const HALF_PI = Math.PI / 2;
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);

/** Keys under `air.top` (content/garage.ts) that replace the side-cover wording on a top-access bike. */
const TOP_TEXT = new Set([
  'help',
  'gestureDo.latch',
  'gestureDo.pull_cover',
  'how.latch',
  'how.pull_cover',
  'how.lift_old',
  'how.place_new',
  'how.place_cover',
  'done.cover_open',
  'done.cover_closed',
  'nudgeLatch',
  'nudgePull',
  'partLong.cover',
  'allDone',
]);

export const airFeature: Feature = (ctx) => {
  const { t, store, config, gsap, audio, bike, camera, picker, scene } = ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  const canvas =
    rootEl?.querySelector<HTMLCanvasElement>('canvas.cth-canvas') ?? null;
  const focusEl = rootEl?.querySelector<HTMLElement>('.cth-focus') ?? null;
  // Remodel files reach the element from above: the console cover (with the air box lid) lifts off and the
  // element comes out upward. Older files: the side cover swings out and the element slides out along +X.
  const consoleNode = bike.find('cover_console');
  const top = !!consoleNode;
  const coverNode = consoleNode ?? bike.find('air_cover');
  const filterNode = bike.find('air_filter');
  const socketNode = bike.find('socket_air');
  if (
    !rootEl ||
    !canvas ||
    !focusEl ||
    !coverNode ||
    !filterNode ||
    !socketNode ||
    !bike.find('pivot_air_cover') ||
    !bike.find('cam_air')
  )
    return;

  const reduced = () => ctx.reducedMotion();
  /** Air strings; a top-access bike (console cover, screws, air box) has its own wording for a few. */
  const ta = (k: string, v?: Parameters<typeof t>[1]) =>
    t(top && TOP_TEXT.has(k) ? `air.top.${k}` : `air.${k}`, v);

  /* ---------- the bike's own parts ---------- */
  // The original element is replaced by the props below: it is never shown.
  const filterWasVisible = filterNode.visible;
  filterNode.visible = false;
  const coverRest = captureWorld(coverNode);
  const coverScale = coverNode.scale.clone();
  const coverLocalPos = coverNode.position.clone();
  const coverLocalQuat = coverNode.quaternion.clone();
  const coverWasVisible = coverNode.visible;
  /** World direction a service part comes off (`removal` extras, bike axes), or `fb`. */
  const removalOf = (n: THREE.Object3D | null, fb: THREE.Vector3) => {
    const r = n?.userData.removal as number[] | undefined;
    if (!r || r.length !== 3) return fb.clone();
    bike.root.updateWorldMatrix(true, false);
    return new THREE.Vector3(r[0], r[1], r[2]).transformDirection(bike.root.matrixWorld);
  };
  const UP_OR_OUT = top ? AXIS_Y : AXIS_X;
  const REMOVE = removalOf(coverNode, UP_OR_OUT);
  /** How far the console rises before it is carried to the tray (metres). */
  const LIFT_OFF = 0.1;
  // The console's two retainer screws (remodel files): their own nodes under the cover, unthreaded by the latch gestures.
  const screws = (top ? ['console_screw_l', 'console_screw_r'] : [])
    .map((n) => bike.find(n))
    .filter((n): n is THREE.Object3D => !!n && !!n.parent)
    .map((node) => {
      const pq = node.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      return {
        node,
        pos: node.position.clone(),
        quat: node.quaternion.clone(),
        dir: removalOf(node, UP_OR_OUT).applyQuaternion(pq).normalize(),
      };
    });
  /** The cover's own mesh: the node, or (packed files move it to a child) its first child mesh that is not a screw. */
  const coverMeshOf = (): THREE.Mesh | undefined => {
    if ((coverNode as THREE.Mesh).isMesh) return coverNode as THREE.Mesh;
    const skip = new Set<THREE.Object3D>(screws.map((sc) => sc.node));
    return (coverNode.children.find((c) => (c as THREE.Mesh).isMesh && !skip.has(c)) ??
      coverNode.getObjectByProperty('isMesh', true)) as THREE.Mesh | undefined;
  };
  ctx.disposer.add(() => {
    for (const sc of screws) {
      sc.node.position.copy(sc.pos);
      sc.node.quaternion.copy(sc.quat);
    }
  });
  ctx.disposer.add(() => {
    filterNode.visible = filterWasVisible;
    coverNode.position.copy(coverLocalPos);
    coverNode.quaternion.copy(coverLocalQuat);
    coverNode.scale.copy(coverScale);
    coverNode.visible = coverWasVisible;
  });

  /* ---------- anchors (world, metres) ---------- */
  const A = {
    c: new THREE.Vector3(),
    r: 0.09,
    rimX: 0,
    socket: new THREE.Vector3(),
    e: new THREE.Vector3(),
    er: 0.056,
    elen: 0.036,
    hinge: new THREE.Vector3(),
  };
  /** The way the element comes out; U and W span the cover's face (W along the bike). */
  const OUT = top ? AXIS_Y.clone() : AXIS_X.clone();
  const U = top ? new THREE.Vector3(0, 0, -1) : AXIS_Y.clone();
  const W = top ? AXIS_X.clone() : AXIS_Z.clone();
  /** The cover swings open about this axis through A.hinge (side: the top edge; top: the front edge, rear up). */
  const HINGE_AXIS = top ? new THREE.Vector3(-1, 0, 0) : AXIS_Z.clone();
  const box = new THREE.Box3().setFromObject(coverNode);
  const outMax = top ? box.max.y : box.max.x;
  const outMin = top ? box.min.y : box.min.x;
  {
    const size = box.getSize(new THREE.Vector3());
    box.getCenter(A.c);
    A.r = Math.max(0.05, Math.min(top ? size.x : size.y, size.z) / 2);
    A.rimX = box.min.x;
    socketNode.updateWorldMatrix(true, false);
    socketNode.getWorldPosition(A.socket);
    if (top) {
      // The element is the bike's own: its box gives the seat, the thickness and the footprint.
      const fb = new THREE.Box3().setFromObject(filterNode);
      const fs = fb.getSize(new THREE.Vector3());
      fb.getCenter(A.e);
      A.er = Math.max(0.02, fs.x / 2);
      A.elen = Math.max(0.01, fs.y);
      A.hinge.set(A.c.x, box.min.y, box.min.z);
    } else {
      A.er = Math.min(0.058, A.r * 0.64);
      A.elen = Math.min(0.036, Math.max(0.026, (box.max.x - A.socket.x) * 0.45));
      A.e.set(A.socket.x + A.elen / 2, A.c.y, A.c.z);
      A.hinge.set(A.c.x, A.c.y + A.r, A.c.z);
    }
  }
  const dims = { r: A.er, len: A.elen };
  /** The element GLBs are modelled at this size (metres); the seat on the bike decides the real one. */
  const ELEMENT_GLB = { r: 0.06, len: 0.034 } as const;

  /* ---------- props ---------- */
  const pk = createPropKit(ctx, 'air_props');
  const { mk } = pk;
  const alignQ = new THREE.Quaternion().setFromUnitVectors(AXIS_Y, OUT);

  /**
   * Top boxes: the element is the bike's own `air_filter` (a pleated panel), baked to world axes and centred on
   * its seat; clean and dirty differ by material only. The red arrow on the top face marks the right way round.
   */
  const filterMesh = ((filterNode as THREE.Mesh).isMesh
    ? filterNode
    : filterNode.getObjectByProperty('isMesh', true)) as THREE.Mesh | undefined;
  const panelSrc = top && filterMesh ? filterMesh : null;
  const panelGeo = (): THREE.BufferGeometry => {
    const src = (panelSrc as THREE.Mesh).geometry;
    const g = src.clone();
    // Quantised attributes cannot hold a moved copy: positions and normals go to floats first.
    for (const k of ['position', 'normal'] as const) {
      const a = src.getAttribute(k);
      if (!a) continue;
      const f = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) {
        f[i * 3] = a.getX(i);
        f[i * 3 + 1] = a.getY(i);
        f[i * 3 + 2] = a.getZ(i);
      }
      g.setAttribute(k, new THREE.BufferAttribute(f, 3));
    }
    (panelSrc as THREE.Mesh).updateWorldMatrix(true, false);
    g.applyMatrix4((panelSrc as THREE.Mesh).matrixWorld);
    return g.translate(-A.e.x, -A.e.y, -A.e.z);
  };
  const ARROW_AT = new THREE.Vector3(0, A.elen / 2 + 0.006, 0);
  if (panelSrc) {
    const b = new THREE.Box3().setFromObject(panelSrc);
    ARROW_AT.set(0, b.max.y - A.e.y + 0.006, (b.min.z - A.e.z) * 0.55);
  }
  /** Position-only copy, for ghost hulls built from mixed geometries. */
  const positionsOnly = (g: THREE.BufferGeometry) => {
    const o = new THREE.BufferGeometry();
    o.setAttribute('position', g.getAttribute('position').clone());
    if (g.index) o.setIndex(g.index.clone());
    g.dispose();
    return o;
  };
  const DIRT = new THREE.Color(0x6e5c48);

  interface ElementProp {
    root: THREE.Group;
    /** Turns the element over about the world Z axis. */
    flipper: THREE.Group;
  }
  const makeElement = (dirty: boolean, name: string): ElementProp => {
    const root = new THREE.Group();
    root.name = name;
    root.quaternion.copy(alignQ);
    root.visible = false;
    pk.root.add(root);
    const flipper = new THREE.Group();
    root.add(flipper);
    if (panelSrc) {
      const src = panelSrc.material as THREE.Material | THREE.Material[];
      const m = ctx.disposer.track(
        (Array.isArray(src) ? src[0] : src).clone(),
      ) as THREE.MeshStandardMaterial;
      // Dust and soot: the same panel, darker and duller.
      if (dirty && m.color) m.color.multiply(DIRT);
      if (dirty && 'roughness' in m) m.roughness = 1;
      mk.add(flipper, panelGeo(), m, {
        ink: true,
        name: dirty ? 'air_old_body' : 'air_new_body',
      });
      mk.add(flipper, new THREE.ConeGeometry(0.0055, 0.012, 10), mk.std(0xc62f26, 0.5), {
        pos: [ARROW_AT.x, ARROW_AT.y, ARROW_AT.z],
        name: 'air_arrow',
      });
      return { root, flipper };
    }
    buildElement(mk, flipper, dims, dirty);
    // GLB element, modelled at ELEMENT_GLB (radius, thickness) and stretched to this bike's seat.
    swapCoded(ctx, dirty ? 't_air_old' : 't_air_new', flipper, {
      ink: true,
      name: dirty ? 'air_old_body' : 'air_new_body',
      scale: [dims.r / ELEMENT_GLB.r, dims.len / ELEMENT_GLB.len, dims.r / ELEMENT_GLB.r],
    });
    return { root, flipper };
  };
  const oldEl = makeElement(true, 'air_old_element');
  const newEl = makeElement(false, 'air_new_element');
  const ghost = pk.ghostOf(
    panelSrc
      ? merge([
          positionsOnly(panelGeo()),
          positionsOnly(
            new THREE.ConeGeometry(0.0055, 0.012, 10).translate(ARROW_AT.x, ARROW_AT.y, ARROW_AT.z),
          ),
        ])
      : elementGhostGeometry(dims),
  );
  ghost.quaternion.copy(alignQ);
  pk.root.add(ghost);
  // Two rings in the cover's face plane (normal OUT); on a long console they are stretched along the bike.
  const ring = (r: number, at: number) => {
    const g = new THREE.TorusGeometry(r, 0.004, 6, 40);
    const bs = box.getSize(new THREE.Vector3());
    if (top) g.rotateX(HALF_PI).scale(1, 1, Math.max(1, bs.z / bs.x));
    else g.rotateY(HALF_PI);
    return g.translate(
      top ? A.c.x : at,
      top ? at : A.c.y,
      A.c.z,
    );
  };
  const coverGhost = pk.ghostOf(
    merge([ring(A.r * 0.96, outMin + 0.012), ring(A.r * 0.5, outMax - 0.008)]),
  );
  pk.root.add(coverGhost);

  // Two toggle latches and a few ribs ride on the cover (children of the bike node, scaled back to metres).
  const holder = new THREE.Group();
  holder.name = 'air_latch_holder';
  const nodeScale = coverNode.scale.x || 1;
  holder.scale.setScalar(1 / nodeScale);
  coverNode.add(holder);
  const latches: LatchModel[] = [];
  const coverMeshHost = coverMeshOf();
  // Top boxes: the console's own screws are the retainers (see setLatch), no coded latches or ribs.
  if (!top) {
    coverNode.updateWorldMatrix(true, true);
    holder.updateWorldMatrix(true, false);
    const rc = new THREE.Raycaster();
    const org = new THREE.Vector3();
    const dir = OUT.clone().negate();
    const hq = new THREE.Quaternion();
    holder.getWorldQuaternion(hq).invert();
    /** Surface point and outward normal of the cover at height dy, depth dz (fractions of the radius). */
    const surface = (dy: number, dz: number) => {
      if (!coverMeshHost) return null;
      for (let k = 0; k < 9; k++) {
        const f = 1 - k * 0.09;
        org
          .copy(A.c)
          .addScaledVector(U, dy * f * A.r)
          .addScaledVector(W, dz * f * A.r)
          .addScaledVector(OUT, outMax + 0.1 - A.c.dot(OUT));
        rc.set(org, dir);
        const hit = rc.intersectObject(coverMeshHost, false)[0];
        if (hit?.face) {
          const n = hit.face.normal
            .clone()
            .transformDirection(coverMeshHost.matrixWorld);
          if (n.dot(OUT) < 0) n.negate();
          return { p: hit.point.clone(), n };
        }
      }
      return null;
    };
    const basis = new THREE.Matrix4();
    const bq = new THREE.Quaternion();
    for (const dz of [-0.42, 0.42]) {
      const l = buildLatch(mk, holder);
      // GLB base plate and lever; the lever group is the pivot that setOpen turns.
      const leverPivot = l.group.children[1];
      swapCoded(ctx, 't_latch_base', l.group, { ink: true, name: 'air_latch_base' }, [leverPivot]);
      swapCoded(ctx, 't_latch_lever', leverPivot, { ink: true, name: 'air_latch_lever' });
      const sf = surface(-0.86, dz);
      if (sf) {
        const toC = A.c.clone().sub(sf.p);
        toC.addScaledVector(sf.n, -toC.dot(sf.n)).normalize();
        const zb = new THREE.Vector3().crossVectors(sf.n, toC).normalize();
        basis.makeBasis(sf.n, toC, zb);
        bq.setFromRotationMatrix(basis);
        l.group.position.copy(
          holder.worldToLocal(sf.p.clone().addScaledVector(toC, 0.006)),
        );
        l.group.quaternion.copy(hq).multiply(bq);
      } else {
        l.group.position
          .set(0, 0, 0)
          .addScaledVector(OUT, outMin + 0.012 - A.c.dot(OUT))
          .addScaledVector(U, -A.r * 0.9)
          .addScaledVector(W, dz * A.r);
      }
      l.setOpen(0);
      latches.push(l);
    }
    // Ribs: thin raised lines that follow the shape of the cover, like the ribbing on a cast cover.
    const ribMat = mk.std(0x8c959c, 0.35, 0.85);
    for (const dy of [0.5, 0.18]) {
      const pts: [number, number, number][] = [];
      for (let i = 0; i <= 10; i++) {
        const dz = -0.62 + (1.24 * i) / 10;
        const sf = surface(dy, dz);
        if (!sf) continue;
        const w = sf.p.clone().addScaledVector(sf.n, 0.0016);
        const l = holder.worldToLocal(w);
        pts.push([l.x, l.y, l.z]);
      }
      if (pts.length >= 4)
        mk.add(holder, wire(pts, 0.0022, 6), ribMat, { name: 'air_cover_rib' });
    }
  }
  ctx.disposer.add(() => holder.removeFromParent());

  // Highlight hull of the cover while the task waits for the player.
  const coverMesh = coverMeshOf();
  const hull = coverMesh ? ctx.kit.addHighlight(coverMesh) : null;
  let aimed = false;
  let beacon = false;
  const paintHull = () => {
    if (hull) hull.visible = aimed || beacon;
  };
  // Before the player touches the task the cover is as the bike has it (no extra draw calls): the latches and
  // ribs appear when the focus view opens or any step is committed.
  const applyLook = () => {
    holder.visible = live || steps().length > 0;
  };

  // Invisible pick volume around the housing.
  const pickMesh = new THREE.Mesh(
    ctx.disposer.track(new THREE.BoxGeometry(0.2, 0.22, 0.24)),
    ctx.disposer.track(new THREE.MeshBasicMaterial({ visible: false })),
  );
  pickMesh.name = 'air_pick';
  pickMesh.position.copy(A.c);
  scene.add(pickMesh);
  ctx.disposer.add(() => pickMesh.removeFromParent());

  /* ---------- state helpers ---------- */
  const steps = (): string[] =>
    (store.getState().steps[AIR_TASK] as string[] | undefined) ?? [];
  const nextStep = (): AirStep | null => nextAirStep(steps());
  const unlockReason = (): string | null =>
    lockReason(store.getState(), config, AIR_TASK);
  const refreshBeacon = () => {
    applyLook();
    beacon = !live && unlockReason() === null && nextStep() !== null;
    paintHull();
  };

  /* ---------- session state ---------- */
  let live = false;
  let ui: SvcUi | null = null;
  let substep = 0;
  let chain = false;
  let misses = 0;
  let toastAt = -99;
  let now = 0;
  let flip: Flip = START_FLIP;
  let ghostLeft = 0;
  let needsSync = false;
  let latchU: [number, number] = [0, 0];
  let pull: { pointer: number; x0: number; y0: number; p: number } | null =
    null;

  const session = createSession(gsap, reduced);
  const cam = createView(ctx, canvas, focusEl, ZOOM);
  const tl = () => session.tl();
  const run = (line: ReturnType<typeof gsap.timeline>) => session.run(line);
  const flights = createFlights(session, cam, () => ui);
  const toClient = (w: THREE.Vector3) => cam.toClient(w);
  const rectOf = () => cam.rect();
  const snapPx = (k = 1) => snapRadiusPx(rectOf().width, rectOf().height) * k;
  const grabRadius = () =>
    Math.max(64, 0.13 * Math.min(rectOf().width, rectOf().height));

  /* ---------- cover pose: hinge angle, or carried by the hand ---------- */
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpQ2 = new THREE.Quaternion();
  const setHinge = (theta: number, lift = 0) => {
    coverNode.scale.copy(coverScale);
    if (top) {
      // The console comes straight off along its removal axis (no hinge on the real part). Never
      // below rest: an anticipation dip or an elastic settle would push it into the tank.
      tmpV2.copy(coverRest.pos).addScaledVector(REMOVE, (Math.max(0, theta) / OPEN_ANGLE) * LIFT_OFF);
      tmpV2.y += lift;
      setCarried(tmpV2, coverRest.quat, 1);
      return;
    }
    swingAbout(coverRest, A.hinge, HINGE_AXIS, theta, lift);
  };
  /** World pose for the cover node: used while the hand or a flight carries it. */
  const setCarried = (
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    k: number,
  ) => {
    const parent = coverNode.parent;
    if (!parent) return;
    parent.updateWorldMatrix(true, false);
    coverNode.position.copy(parent.worldToLocal(tmpV.copy(pos)));
    parent.getWorldQuaternion(tmpQ2).invert();
    coverNode.quaternion.copy(tmpQ2.multiply(tmpQ.copy(quat)));
    coverNode.scale.copy(coverScale).multiplyScalar(k);
  };
  const coverWorld = (pos: THREE.Vector3, quat: THREE.Quaternion) => {
    coverNode.updateWorldMatrix(true, false);
    coverNode.getWorldPosition(pos);
    coverNode.getWorldQuaternion(quat);
  };
  const restCover = () => {
    coverNode.position.copy(coverLocalPos);
    coverNode.quaternion.copy(coverLocalQuat);
    coverNode.scale.copy(coverScale);
  };
  /** A dummy that gsap animates while the cover is carried. */
  const carry = {
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    k: 1,
  };
  const applyCarry = () => setCarried(carry.pos, carry.quat, carry.k);

  /** Retainers: the coded latches, or on a top-access bike the console's own screws. */
  const retainerCount = () => (top ? screws.length : latches.length);
  const setLatch = (i: number, u: number) => {
    latchU[i] = u;
    poseRetainer(i, u);
  };
  function poseRetainer(i: number, u: number) {
    latches[i]?.setOpen(u);
    const sc = screws[i];
    if (sc) {
      // Unthreads: one turn anticlockwise seen from the head while it backs out 12 mm (was three
      // turns in 0.75 s, about 4 rev/s; now the shared played-turn speed, see flipLatch).
      sc.node.position.copy(sc.pos).addScaledVector(sc.dir, 0.012 * u);
      sc.node.quaternion.copy(tmpQ.setFromAxisAngle(sc.dir, u * SCREW_TURN)).multiply(sc.quat);
    }
  }
  const latchWorld = (i: number, out: THREE.Vector3) => {
    const sc = screws[i];
    if (sc) {
      sc.node.updateWorldMatrix(true, false);
      return sc.node.getWorldPosition(out).addScaledVector(OUT, 0.012);
    }
    const l = latches[i];
    if (!l) return out.copy(A.c);
    l.group.updateWorldMatrix(true, false);
    l.group.getWorldPosition(out);
    // The marker sits on the lever, a little above the pivot.
    return out.addScaledVector(OUT, 0.018).add(tmpV.set(0, 0.012, 0));
  };

  /* ---------- element poses ---------- */
  const setFlipNow = (f: Flip) => {
    newEl.flipper.rotation.z = Math.PI * f;
  };
  const seatPose = (el: ElementProp) => {
    el.root.position.copy(A.e);
    el.root.quaternion.copy(alignQ);
    el.root.scale.setScalar(1);
    el.flipper.rotation.set(0, 0, 0);
  };

  /* ---------- derived visuals ---------- */
  const animating = () =>
    session.busy > 0 || tray.drag() !== null || pull !== null;

  const syncBase = () => {
    applyLook();
    if (animating()) {
      needsSync = true;
      return;
    }
    needsSync = false;
    const v = airVisual(steps());
    const next = nextStep();
    // The cover: on the housing, or in the tray (invisible on the bike).
    restCover();
    coverNode.visible = v.coverOn && coverWasVisible;
    // Latches ride the cover. Waiting to be closed again, they are open.
    const open = next === 'cover_closed' ? 1 : 0;
    setLatch(0, open);
    setLatch(1, open);
    // Elements: only visible once the cover is off the housing.
    oldEl.root.visible = v.oldElementOn && !v.coverOn;
    seatPose(oldEl);
    newEl.root.visible = v.newElementOn && !v.coverOn;
    seatPose(newEl);
    // Not seated yet: the new element lies in the tray, turned over.
    if (!v.newElementOn) {
      setFlipNow(flip);
    }
    ghost.visible = false;
    coverGhost.visible = false;
    ghostLeft = 0;
    latchU = [open, open];
    pull = null;
    paintCompare();
  };

  /* ---------- gesture table ---------- */
  const currentGesture = (): AirGesture | null =>
    airGestureAt(steps(), substep);
  const hints = createHints(config.hintSeconds, {
    glow: () => pulseHint(6),
    words: () => {
      const g = currentGesture();
      if (g) ctx.ui.caption(ta(`how.${g}`), 6000);
      pulseHint(6);
    },
    offer: () => ctx.ui.toast(ta('idleAssist')),
    expire: () => {
      ui?.markers.forEach((m) => m.hint(false));
      refresh();
    },
  });

  /** Where the marker rings sit for the gesture that is due. */
  const targetsFor = (g: AirGesture | null): THREE.Vector3[] => {
    if (!g) return [];
    switch (g) {
      case 'latch': {
        const out: THREE.Vector3[] = [];
        const done = latchesDone(substep, nextStep());
        const closing = nextStep() === 'cover_closed';
        for (let i = 0; i < retainerCount(); i++) {
          const isDone = closing ? latchU[i] < 0.5 : latchU[i] > 0.5;
          if (!isDone) out.push(latchWorld(i, new THREE.Vector3()));
        }
        void done;
        return out;
      }
      case 'pull_cover':
        return [A.c.clone().addScaledVector(OUT, 0.05)];
      case 'lift_old':
        return [A.e.clone().addScaledVector(OUT, A.elen * 0.6)];
      case 'place_new':
      case 'place_cover':
        return [A.e.clone().addScaledVector(OUT, 0.02)];
    }
  };

  /* ---------- panel and tray ---------- */
  const gestureText = (g: AirGesture | null, next: AirStep | null): string => {
    if (!next) return ta('allDone');
    const idx = AIR_STEPS.indexOf(next);
    const head = `${idx + 1}/${AIR_STEPS.length}  ${t(`steps.${AIR_TASK}.${next}`)}`;
    const how = g ? ta(`how.${g}`) : '';
    const assist = ctx.settings().assisted ? ` ${ta('assisted')}` : '';
    return `${head} ${how}${assist}`.trim();
  };

  const askHint = () => {
    const g = currentGesture();
    if (!g) return;
    const level = Math.min(2, store.getState().hintLevel[AIR_TASK] ?? 0);
    const how = ta(`how.${g}`);
    const msg = level > 0 ? `${how} ${ta('idleAssist')}` : how;
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    store.dispatch({
      type: 'HINT_SHOWN',
      objective: AIR_TASK,
      level: Math.min(3, level + 1),
    });
    pulseHint(5);
  };

  const mainButton = () => {
    const plan = mainButtonPlan(
      AIR_SPEC,
      steps(),
      substep,
      ctx.settings().assisted,
    );
    if (plan.none || !plan.step) return [];
    const label =
      plan.perGesture && plan.gesture
        ? ta(`gestureDo.${plan.gesture}`)
        : ta(`stepDo.${plan.step}`);
    const out = [
      {
        id: 'do',
        label,
        primary: true,
        soft: session.busy > 0,
        onSelect: doNext,
      },
    ];
    // The new element is turned over until the player turns it: the button does it.
    if (plan.step === 'new_seated')
      out.push({
        id: 'flip',
        label: ta('flip'),
        primary: false,
        soft: session.busy > 0,
        onSelect: doFlip,
      });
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

  const requiredPart = (g: AirGesture | null): AirPart | null =>
    g === 'place_new' ? 'filter_new' : g === 'place_cover' ? 'cover' : null;

  const paintCompare = () => {
    if (!ui) return;
    const st = steps();
    const show = st.includes('old_removed') && !st.includes('new_seated');
    ui.compare.show(
      show,
      show
        ? {
            oldIcon: AIR_ICONS.filter_old.icon,
            newIcon: AIR_ICONS.filter_new.icon,
            oldLabel: ta('part.filter_old'),
            newLabel: ta('part.filter_new'),
            text: ta('compare'),
          }
        : undefined,
    );
  };

  const refresh = () => {
    if (!live || !ui) return;
    const st = steps();
    const next = nextAirStep(st);
    const g = currentGesture();
    ctx.panel.update({
      title: ta('title'),
      instruction: gestureText(g, next),
      steps: mainButton(),
    });
    ui.render({
      parts: airTray(st),
      next: requiredPart(g),
      hint: hints.active(),
      held: tray.held(),
      rows: [{ steps: airStepRow(st) }],
      stepNo: next ? AIR_STEPS.indexOf(next) + 1 : AIR_STEPS.length,
      stepTotal: AIR_STEPS.length,
    });
    paintCompare();
    armMarkers();
    rootEl.dataset.airStep = next ?? 'done';
    rootEl.dataset.airGesture = g ?? '';
    rootEl.dataset.airPos = `${next ?? 'done'}:${substep}`;
    const flipChip = ui.tray.querySelector('[data-tray="filter_new"]');
    flipChip?.classList.toggle('is-flip', flip === 1);
  };

  const armMarkers = () => {
    const g = currentGesture();
    const list = live ? targetsFor(g) : [];
    ui?.markers.forEach((m, i) => {
      if (list[i]) m.show(false, 1);
      else m.hide();
    });
    coverGhost.visible = false;
    if (live && g === 'place_cover') {
      // Show where the cover goes.
      coverGhost.visible = true;
    }
    if (ui && list.length) {
      camera.updateMatrixWorld(true);
      const fr = cam.rectOf(ui.fx);
      list.forEach((w, i) => {
        const p = toClient(w);
        ui?.markers[i]?.move(p.x - fr.left, p.y - fr.top);
      });
    }
  };

  /* ---------- sound and pops ---------- */
  const pop = (text: string, w: THREE.Vector3) => {
    const p = toClient(w);
    ui?.pop(text, p.x - 150, p.y - 70);
  };

  /* ---------- commit ---------- */
  const commit = (step: AirStep) => {
    const r = ctx.dispatch({ type: 'COMMIT_STEP', task: AIR_TASK, step });
    substep = 0;
    chain = false;
    hints.touch();
    if (!r.ok) {
      syncBase();
      refresh();
      return false;
    }
    audio.play('confirm');
    ctx.ui.announce(ta(`done.${step}`));
    return true;
  };

  const afterGesture = (g: AirGesture) => {
    const move = advance(AIR_SPEC, steps(), substep, g);
    if (move.kind === 'stale') return;
    hints.touch();
    if (move.kind === 'next') {
      substep = move.substep;
      refresh();
      if (chain) queueAuto();
      return;
    }
    // Busy first: the state change below must not repaint the bike before the ending plays.
    session.hold();
    if (!commit(move.step)) {
      session.release();
      return;
    }
    const done = () => {
      session.release();
      if (session.busy === 0) settle();
    };
    done();
  };

  const settle = () => {
    if (!live) return;
    if (needsSync || !animating()) syncBase();
    refresh();
  };

  /* ---------- camera ---------- */
  const airCam = new THREE.Object3D();
  const placeCam = () => {
    const look = A.c.clone();
    look.x -= 0.01;
    let off = VIEW_OFFSET;
    if (top) {
      // Into the open box: the bike's `cam_air` direction, at the close-up distance.
      look.copy(A.e);
      const n = bike.find('cam_air');
      const tg = n?.userData.target as number[] | undefined;
      if (n && tg) {
        n.updateWorldMatrix(true, false);
        const d = n
          .getWorldPosition(new THREE.Vector3())
          .sub(bike.root.localToWorld(new THREE.Vector3(tg[0], tg[1], tg[2])));
        if (d.lengthSq() > 1e-6) off = d.setLength(VIEW_OFFSET.length());
      }
    }
    const a = cam.anchor('cam_air_view', look, off, look);
    airCam.position.copy(a.position);
    airCam.quaternion.copy(a.quaternion);
    airCam.updateMatrixWorld(true);
  };

  /* ---------- rejections ---------- */
  const neutralReject = (msg: string, pulse = true) => {
    feedback().wrong();
    audio.play('tick');
    ctx.ui.toast(msg);
    ctx.ui.announce(msg);
    chain = false;
    if (pulse) pulseHint(2.6);
    else refresh();
  };
  const pulseHint = (sec: number) => {
    hints.pulse(sec);
    ui?.markers.forEach((m) => m.isOn() && m.hint(true));
    refresh();
  };
  const nudge = (msg: string) => {
    ui?.markers.forEach((m) => m.isOn() && m.nudge());
    if (now - toastAt > 3) {
      toastAt = now;
      ctx.ui.toast(msg);
    }
  };
  const rejectPart = (part: AirPart) => {
    const v = classifyAirPart(part, steps());
    if (v.kind === 'worn') {
      neutralReject(ta('worn'));
      return;
    }
    misses++;
    neutralReject(
      part === 'cover' ? ta('coverLater') : t('reject.wrong_order'),
      misses >= 2,
    );
  };

  /* ---------- latches ---------- */
  const flipLatch = (i: number) => {
    const closing = nextStep() === 'cover_closed';
    if (session.busy > 0 || i < 0 || i >= retainerCount()) return;
    const open = closing ? 0 : 1;
    if (Math.abs(latchU[i] - open) < 0.5) return;
    session.hold();
    hints.touch();
    const l = latches[i];
    const k = { u: latchU[i] };
    const line = tl();
    if (top) {
      // A screw: one steady turn out (or in), then the tick of the head clearing (or seating).
      line.to(k, {
        u: open,
        duration: reduced() ? 0.2 : autoTurnSeconds(0, SCREW_TURN * Math.abs(open - k.u)),
        ease: MOTION.turnEase,
        onUpdate: () => poseRetainer(i, k.u),
      });
      line.call(() => {
        audio.playFx('cap', { gain: 0.8, pitch: open ? 1.35 : 1.2 });
        pop(ta('pop.click'), latchWorld(i, new THREE.Vector3()));
        latchU[i] = open;
      });
      line.eventCallback('onComplete', () => {
        setLatch(i, open);
        session.release();
        afterGesture('latch');
      });
      run(line);
      return;
    }
    // A short wind up the wrong way, a snap to the end, a small rebound.
    line.to(k, {
      u: latchU[i] + (open ? -0.12 : 0.12),
      duration: 0.06,
      ease: 'power2.out',
      onUpdate: () => l?.setOpen(k.u),
    });
    line.to(k, {
      u: open,
      duration: 0.12,
      ease: 'power3.in',
      onUpdate: () => l?.setOpen(k.u),
    });
    line.call(() => {
      audio.playFx('cap', { gain: 1, pitch: open ? 1 : 0.9 });
      pop(ta('pop.click'), latchWorld(i, new THREE.Vector3()));
      latchU[i] = open;
    });
    line.to(k, {
      u: open + (open ? -0.06 : 0.06),
      duration: 0.05,
      ease: 'power1.out',
      onUpdate: () => l?.setOpen(k.u),
    });
    line.to(k, {
      u: open,
      duration: 0.16,
      ease: 'elastic.out(1, 0.4)',
      onUpdate: () => l?.setOpen(k.u),
    });
    line.eventCallback('onComplete', () => {
      latchU[i] = open;
      l?.setOpen(open);
      session.release();
      afterGesture('latch');
    });
    run(line);
  };
  const firstOpenLatch = (): number => {
    const closing = nextStep() === 'cover_closed';
    for (let i = 0; i < retainerCount(); i++) {
      const done = closing ? latchU[i] < 0.5 : latchU[i] > 0.5;
      if (!done) return i;
    }
    return -1;
  };

  /* ---------- pull the cover off ---------- */
  const trayPoint = flights.trayPoint;
  /** Fly the cover (already swung open) into the tray chip, then hide it. */
  const coverToTray = (done: () => void) => {
    coverWorld(carry.pos, carry.quat);
    carry.k = 1;
    const to = trayPoint(carry.pos, 'cover');
    audio.playFx('slide', { gain: 0.8 });
    const line = tl();
    // Carried, not thrown: the shared flight speed (0.3 s power2.in before).
    const fly = flightSeconds(carry.pos.distanceTo(to), 0.45);
    line.to(carry.pos, {
      x: to.x,
      y: to.y,
      z: to.z,
      duration: fly,
      ease: MOTION.homeEase,
      onUpdate: applyCarry,
    });
    line.to(
      carry,
      { k: 0.3, duration: fly, ease: MOTION.homeEase, onUpdate: applyCarry },
      0,
    );
    line.eventCallback('onComplete', () => {
      coverNode.visible = false;
      restCover();
      ui?.chipPulse('cover');
      done();
    });
    run(line);
  };
  const swingOpen = (fromTheta: number, done: () => void) => {
    // A pulled cover is already up by 0.012 * p at theta 0.8 * p * OPEN_ANGLE: carry that lift on.
    const k = { th: fromTheta, lift: fromTheta > 0.01 ? 0.015 : 0 };
    const line = tl();
    // Anticipation: it settles in a hair before it comes away.
    if (fromTheta < 0.01)
      line.to(k, {
        th: -0.05,
        duration: 0.09,
        ease: 'power2.out',
        onUpdate: () => setHinge(k.th),
      });
    line.call(() => audio.playFx('slide', { gain: 0.9, pitch: 0.8 }));
    line.to(k, {
      th: OPEN_ANGLE,
      lift: 0.02,
      duration: 0.42,
      ease: 'power2.inOut',
      onUpdate: () => setHinge(k.th, k.lift * (k.th / OPEN_ANGLE)),
    });
    line.eventCallback('onComplete', () => done());
    run(line);
  };
  const pullAuto = () => {
    session.hold();
    swingOpen(0, () => {
      coverToTray(() => {
        session.release();
        afterGesture('pull_cover');
      });
    });
  };

  /* ---------- lift the old element out ---------- */
  const spots = (): { left: THREE.Vector3; right: THREE.Vector3 } => {
    const p = toClient(A.e);
    const r = rectOf();
    const dx = Math.max(60, Math.min(110, r.width * 0.09));
    const y = p.y - Math.max(30, r.height * 0.05);
    return {
      left: cam.pointerWorld(p.x - dx, y, A.e),
      right: cam.pointerWorld(p.x + dx, y, A.e),
    };
  };
  const liftOldAuto = () => {
    session.hold();
    audio.playFx('slide', { gain: 0.8 });
    feedback().dust(A.e);
    const o = oldEl.root;
    const n = newEl.root;
    const s = spots();
    const line = tl();
    // Anticipation: draw it a little out, then it lifts to the left spot and turns to show its face.
    const drawn = A.e.clone().addScaledVector(OUT, 0.03);
    line.to(o.position, {
      x: drawn.x,
      y: drawn.y,
      z: drawn.z,
      duration: 0.16,
      ease: 'power2.out',
    });
    line.to(o.position, {
      x: s.left.x,
      y: s.left.y,
      z: s.left.z,
      duration: 0.36,
      ease: 'power2.inOut',
    });
    line.to(o.rotation, { z: 0.5, duration: 0.36, ease: 'power2.inOut' }, '<');
    // The clean one comes out of the tray and hovers next to it.
    line.call(() => {
      n.visible = true;
      setFlipNow(0);
      n.quaternion.copy(alignQ);
      n.position.copy(trayPoint(s.right, 'filter_new'));
      n.scale.setScalar(0.3);
      ctx.ui.caption(ta('compare'), 3800);
    });
    line.to(n.position, {
      x: s.right.x,
      y: s.right.y,
      z: s.right.z,
      duration: 0.34,
      ease: 'back.out(1.6)',
    });
    line.to(
      n.scale,
      { x: 1, y: 1, z: 1, duration: 0.34, ease: 'back.out(1.6)' },
      '<',
    );
    line.to(n.rotation, { z: 0.5, duration: 0.34, ease: 'power2.inOut' }, '<');
    // One slow full turn of both about their own axes, side by side: a whole turn, so the reset to 0
    // after it is invisible (it stopped at 216 degrees and popped back 144).
    line.to(
      oldEl.flipper.rotation,
      { y: Math.PI * 2, duration: autoTurnSeconds(0, Math.PI * 2), ease: MOTION.turnEase },
      '>0.05',
    );
    line.to(
      newEl.flipper.rotation,
      { y: -Math.PI * 2, duration: autoTurnSeconds(0, Math.PI * 2), ease: MOTION.turnEase },
      '<',
    );
    line.call(() => {
      oldEl.flipper.rotation.y = 0;
      newEl.flipper.rotation.y = 0;
      newEl.root.rotation.z = 0;
      newEl.root.quaternion.copy(alignQ);
      setFlipNow(flip);
    });
    // Both go to the tray.
    line.call(() => {
      const to = trayPoint(n.position, 'filter_new');
      const fly = flightSeconds(n.position.distanceTo(to), 0.45);
      gsap.to(n.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: fly,
        ease: MOTION.homeEase,
      });
      gsap.to(n.scale, { x: 0.3, y: 0.3, z: 0.3, duration: fly, ease: MOTION.homeEase });
    });
    const oTo = trayPoint(o.position, 'filter_old');
    const oFly = flightSeconds(o.position.distanceTo(oTo), 0.45);
    line.to(o.position, {
      x: oTo.x,
      y: oTo.y,
      z: oTo.z,
      duration: oFly,
      ease: MOTION.homeEase,
    });
    line.to(o.scale, { x: 0.3, y: 0.3, z: 0.3, duration: oFly, ease: MOTION.homeEase }, '<');
    line.eventCallback('onComplete', () => {
      o.visible = false;
      n.visible = false;
      o.scale.setScalar(1);
      n.scale.setScalar(1);
      o.rotation.set(0, 0, 0);
      o.quaternion.copy(alignQ);
      ui?.chipPulse('filter_old');
      session.release();
      afterGesture('lift_old');
    });
    run(line);
  };

  /* ---------- place the new element ---------- */
  const doFlip = () => {
    if (!live || session.busy > 0) return;
    if (nextStep() !== 'new_seated') return;
    flip = toggleFlip(flip);
    hints.touch();
    audio.playFx('slide', { gain: 0.6, pitch: 1.4 });
    const target = Math.PI * flip;
    const el = newEl;
    if (reduced()) {
      el.flipper.rotation.z = target;
    } else {
      const line = tl();
      session.hold();
      line.to(el.root.position, {
        y: el.root.position.y + (el.root.visible ? 0.012 : 0),
        duration: 0.11,
        ease: 'power2.out',
        yoyo: true,
        repeat: 1,
      });
      line.to(
        el.flipper.rotation,
        { z: target, duration: 0.24, ease: 'back.out(1.7)' },
        0,
      );
      line.eventCallback('onComplete', () => {
        session.release();
        refresh();
      });
    }
    ctx.ui.announce(ta('flipped'));
    refresh();
  };

  /** Fly the new element to the housing; wrong way round it is turned back with a ghost. */
  const attemptSeat = () => {
    const verdict = seatVerdict(flip, ctx.settings().assisted);
    const el = newEl;
    session.hold();
    el.root.visible = true;
    const hover = A.e.clone().addScaledVector(OUT, HOVER);
    if (verdict.kind === 'ghost') {
      // Rejected neutrally: the ghost shows how it goes, the element shakes its head and goes back.
      audio.play('tick');
      ghost.position.copy(A.e);
      ghost.visible = true;
      ghostLeft = 3.2;
      const line = tl();
      line.to(el.root.position, {
        x: hover.x,
        y: hover.y,
        z: hover.z,
        duration: 0.2,
        ease: 'power2.out',
      });
      line.to(el.root.rotation, {
        x: 0.18,
        duration: 0.06,
        yoyo: true,
        repeat: 3,
        ease: 'sine.inOut',
      });
      line.call(() => {
        const to = trayPoint(el.root.position, 'filter_new');
        gsap.to(el.root.position, {
          x: to.x,
          y: to.y,
          z: to.z,
          duration: 0.18,
          ease: 'power2.out',
        });
        gsap.to(el.root.scale, { x: 0.3, y: 0.3, z: 0.3, duration: 0.18 });
      });
      line.to({}, { duration: 0.2 });
      line.eventCallback('onComplete', () => {
        el.root.visible = false;
        el.root.scale.setScalar(1);
        el.root.quaternion.copy(alignQ);
        session.release();
        neutralReject(ta('wayRound'), false);
      });
      run(line);
      return;
    }
    // Right way round (or aligned by assist): hover, then push in with a clunk.
    const line = tl();
    if (flip === 1) {
      flip = 0;
      line.to(el.flipper.rotation, {
        z: 0,
        duration: 0.22,
        ease: 'back.out(1.7)',
      });
    }
    line.to(el.root.position, {
      x: hover.x,
      y: hover.y,
      z: hover.z,
      duration: 0.16,
      ease: 'power2.out',
    });
    line.to(el.root.position, {
      x: A.e.x,
      y: A.e.y,
      z: A.e.z,
      duration: 0.1,
      ease: 'power3.in',
    });
    line.call(() => {
      audio.playFx('clunk', { gain: 0.55, pitch: 1.1 });
      ghost.visible = false;
      ghostLeft = 0;
    });
    // Contact squash along the axis, then a springy rebound.
    if (!reduced()) {
      line.to(el.root.scale, {
        x: 1,
        y: 0.94,
        z: 1,
        duration: 0.05,
        ease: 'power2.out',
      });
      line.to(el.root.scale, {
        x: 1,
        y: 1,
        z: 1,
        duration: 0.22,
        ease: 'elastic.out(1, 0.4)',
      });
    }
    line.eventCallback('onComplete', () => {
      session.release();
      afterGesture('place_new');
    });
    run(line);
  };

  /* ---------- place the cover ---------- */
  const placeCoverFrom = (fromPos: THREE.Vector3 | null) => {
    session.hold();
    coverNode.visible = true;
    // Where it stands when swung open: that is where it arrives first.
    setHinge(OPEN_ANGLE, 0.02);
    const openPos = new THREE.Vector3();
    const openQuat = new THREE.Quaternion();
    coverWorld(openPos, openQuat);
    carry.pos.copy(fromPos ?? trayPoint(openPos, 'cover'));
    carry.quat.copy(openQuat);
    carry.k = fromPos ? 1 : 0.3;
    applyCarry();
    audio.playFx('slide', { gain: 0.8 });
    const line = tl();
    line.to(carry.pos, {
      x: openPos.x,
      y: openPos.y,
      z: openPos.z,
      duration: 0.3,
      ease: 'power2.out',
      onUpdate: applyCarry,
    });
    line.to(
      carry,
      { k: 1, duration: 0.3, ease: 'power2.out', onUpdate: applyCarry },
      0,
    );
    const k = { th: OPEN_ANGLE, lift: 0.02 };
    line.to(k, {
      th: 0.0,
      lift: 0,
      duration: 0.34,
      ease: 'power3.in',
      onUpdate: () => setHinge(k.th, k.lift * (k.th / OPEN_ANGLE)),
    });
    line.call(() => {
      audio.playFx('clunk', { gain: 0.9, pitch: 0.9 });
      ghostLeft = 0;
    });
    if (!reduced()) {
      line.to(k, {
        th: -0.035,
        duration: 0.05,
        ease: 'power2.out',
        onUpdate: () => setHinge(k.th),
      });
      line.to(k, {
        th: 0,
        duration: 0.26,
        ease: 'elastic.out(1, 0.4)',
        onUpdate: () => setHinge(k.th),
      });
    }
    line.eventCallback('onComplete', () => {
      restCover();
      oldEl.root.visible = false;
      newEl.root.visible = false;
      session.release();
      afterGesture('place_cover');
    });
    run(line);
  };

  /* ---------- drags ---------- */
  type AirDrag = Drag<AirPart>;

  const tray = createTray<AirPart>(session, {
    canStart: () => live,
    begin: (d) => beginTrayDrag(d),
    move: (d, x, y) => moveHeld(d, x, y),
    drop: (d, x, y) => drop(d, x, y),
    tap: (part) => chipTap(part),
    giveBack: (d) => giveBack(d),
    changed: () => refresh(),
  });

  const depthRef = (): THREE.Vector3 => A.e.clone();

  const beginTrayDrag = (d: AirDrag): boolean => {
    const part = d.part;
    if (part === 'filter_old') {
      rejectPart(part);
      return false;
    }
    tray.setHeld(part);
    d.ref = depthRef();
    if (part === 'filter_new') {
      const o = newEl.root;
      d.obj = o;
      gsap.killTweensOf(o.position);
      gsap.killTweensOf(o.scale);
      o.visible = true;
      o.scale.setScalar(1);
      o.quaternion.copy(alignQ);
      o.rotation.z = 0;
      setFlipNow(flip);
    } else {
      // The cover is carried as a bike node: it lifts off its own pose.
      d.obj = null;
      carry.quat.copy(coverRest.quat);
      carry.k = 1;
      carry.pos.copy(cam.pointerWorld(d.x0, d.y0, d.ref));
      coverNode.visible = true;
      applyCarry();
    }
    refresh();
    return true;
  };

  const heldFollow = createHeldFollow();
  const moveHeld = (d: AirDrag, x: number, y: number) => {
    const w = cam.pointerWorld(x, y, d.ref);
    if (d.part === 'filter_new' && d.obj) {
      w.add(d.offset);
      heldFollow(d.obj.position, w);
    } else if (d.part === 'cover') {
      heldFollow(carry.pos, w);
      applyCarry();
    }
  };

  const giveBack = (d: AirDrag) => {
    if (d.part === 'filter_new' && d.obj) {
      const o = d.obj;
      flights.backToTray(o, d.part, () => {
        o.quaternion.copy(alignQ);
      });
    } else if (d.part === 'cover') {
      session.hold();
      const to = trayPoint(carry.pos, 'cover');
      const line = tl();
      line.to(carry.pos, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: 0.18,
        ease: 'power2.out',
        onUpdate: applyCarry,
      });
      line.to(carry, { k: 0.3, duration: 0.18, onUpdate: applyCarry }, 0);
      line.eventCallback('onComplete', () => {
        coverNode.visible = false;
        restCover();
        session.release();
      });
      run(line);
    }
  };

  const nearSocket = (x: number, y: number): boolean => {
    const p = toClient(A.e);
    return (
      !p.behind &&
      nearestSnap({ x, y }, [
        { at: { x: p.x, y: p.y }, radius: snapPx(1.5) },
      ]) === 0
    );
  };

  const drop = (d: AirDrag, x: number, y: number) => {
    const part = d.part;
    if (!nearSocket(x, y)) {
      giveBack(d);
      return;
    }
    const verdict = classifyAirPart(part, steps());
    const g = currentGesture();
    const fits =
      verdict.kind === 'ok' &&
      ((part === 'filter_new' && g === 'place_new') ||
        (part === 'cover' && g === 'place_cover'));
    if (!fits) {
      giveBack(d);
      rejectPart(part);
      return;
    }
    if (part === 'filter_new') attemptSeat();
    else placeCoverFrom(carry.pos.clone());
  };

  /* ---------- chip tap: the button path of a placement ---------- */
  const chipTap = (part: AirPart) => {
    if (!live || session.busy > 0) return;
    const v = classifyAirPart(part, steps());
    if (v.kind !== 'ok') {
      rejectPart(part);
      return;
    }
    if (ctx.settings().assisted) autoGesture(currentGesture());
    else autoStep();
  };

  /* ---------- automatic playback (tap path and assisted) ---------- */
  const queueAuto = () => {
    const line = tl();
    line.call(() => autoGesture(currentGesture()), [], reduced() ? 0 : 0.14);
    run(line);
  };
  const doNext = () => {
    if (!live || session.busy > 0) return;
    if (ctx.settings().assisted) autoGesture(currentGesture());
    else autoStep();
  };
  const autoStep = () => {
    chain = true;
    autoGesture(currentGesture());
  };
  const autoGesture = (g: AirGesture | null) => {
    if (!g || session.busy > 0 || !live) return;
    hints.touch();
    switch (g) {
      case 'latch': {
        const i = firstOpenLatch();
        if (i >= 0) flipLatch(i);
        break;
      }
      case 'pull_cover':
        pullAuto();
        break;
      case 'lift_old':
        liftOldAuto();
        break;
      case 'place_new': {
        const o = newEl.root;
        o.visible = true;
        o.quaternion.copy(alignQ);
        o.rotation.z = 0;
        o.scale.setScalar(1);
        setFlipNow(flip);
        o.position.copy(trayPoint(A.e, 'filter_new'));
        attemptSeat();
        break;
      }
      case 'place_cover':
        placeCoverFrom(null);
        break;
    }
  };

  /* ---------- scene drags: the cover pull and the old element ---------- */
  const startOldDrag = (id: number, x: number, y: number) => {
    const obj = oldEl.root;
    const ref = obj.getWorldPosition(new THREE.Vector3());
    const w = cam.pointerWorld(x, y, ref);
    feedback().dust(ref);
    gsap.killTweensOf(obj.position);
    tray.adopt({
      kind: 'lift_old',
      part: 'filter_old',
      obj,
      pointer: id,
      offset: obj.position.clone().sub(w),
      ref,
      ac: null,
      moved: false,
      x0: x,
      y0: y,
      origin: obj.position.clone(),
    });
    audio.playFx('slide', { gain: 0.4 });
  };
  const overTray = (x: number, y: number) => {
    const r = ui?.trayRect();
    const f = focusEl.getBoundingClientRect();
    if (r && inRect({ x, y }, r, 28)) return true;
    return f.width > 0 && inRect({ x, y }, f, 0);
  };
  const oldDragUp = (x: number, y: number) => {
    const d = tray.drag();
    if (!d || !d.obj) return;
    tray.release();
    const obj = d.obj;
    session.hold();
    if (overTray(x, y)) {
      audio.playFx('slide', { gain: 0.7 });
      const to = trayPoint(obj.position, 'filter_old');
      const line = tl();
      line.to(obj.position, {
        x: to.x,
        y: to.y,
        z: to.z,
        duration: 0.22,
        ease: 'power2.in',
      });
      line.to(obj.scale, { x: 0.3, y: 0.3, z: 0.3, duration: 0.08 });
      line.eventCallback('onComplete', () => {
        obj.visible = false;
        obj.scale.setScalar(1);
        ui?.chipPulse('filter_old');
        session.release();
        afterGesture('lift_old');
      });
      run(line);
      return;
    }
    const line = tl();
    line.to(obj.position, {
      x: d.origin.x,
      y: d.origin.y,
      z: d.origin.z,
      duration: 0.18,
      ease: 'power2.out',
    });
    line.eventCallback('onComplete', () => {
      session.release();
      refresh();
    });
    run(line);
  };

  const pullMove = (x: number, y: number) => {
    if (!pull) return;
    const need = Math.max(70, 0.16 * Math.min(rectOf().width, rectOf().height));
    const p = clamp(Math.hypot(x - pull.x0, y - pull.y0) / need, 0, 1);
    pull.p = p;
    setHinge(p * OPEN_ANGLE * 0.8, 0.012 * p);
    if (p >= 1) {
      pull = null;
      session.hold();
      swingOpen(OPEN_ANGLE * 0.8, () => {
        coverToTray(() => {
          session.release();
          afterGesture('pull_cover');
        });
      });
    }
  };
  const pullEnd = () => {
    if (!pull) return;
    const from = pull.p;
    pull = null;
    session.hold();
    const k = { th: from * OPEN_ANGLE * 0.8 };
    const line = tl();
    line.to(k, {
      th: 0,
      duration: 0.18,
      ease: 'power2.out',
      onUpdate: () => setHinge(k.th),
    });
    line.eventCallback('onComplete', () => {
      setHinge(0);
      session.release();
      refresh();
    });
    run(line);
  };

  /* ---------- canvas gestures ---------- */
  const sink = {
    down(x: number, y: number, pointerId: number) {
      if (!live || session.busy > 0 || tray.drag() || pull) return;
      hints.touch();
      const g = currentGesture();
      if (!g) return;
      const list = targetsFor(g);
      const nearest = (r: number) => {
        let best = -1;
        let bestD = r;
        list.forEach((w, i) => {
          const p = toClient(w);
          const dd = Math.hypot(x - p.x, y - p.y);
          if (dd <= bestD) {
            bestD = dd;
            best = i;
          }
        });
        return best;
      };
      if (ctx.settings().assisted) {
        // Only a tap on a glowing ring plays a move.
        if (nearest(grabRadius() * 1.3) >= 0) {
          autoGesture(g);
          return;
        }
        nudge(ta('nudgeAssist'));
        return;
      }
      if (g === 'latch') {
        const k = nearest(grabRadius());
        if (k < 0) {
          nudge(ta('nudgeLatch'));
          return;
        }
        // Map the ring back to its latch.
        const closing = nextStep() === 'cover_closed';
        const open: number[] = [];
        for (let i = 0; i < retainerCount(); i++) {
          const done = closing ? latchU[i] < 0.5 : latchU[i] > 0.5;
          if (!done) open.push(i);
        }
        const i = open[k];
        if (i !== undefined) flipLatch(i);
        return;
      }
      if (g === 'pull_cover') {
        if (nearest(grabRadius() * 1.4) >= 0) {
          pull = { pointer: pointerId, x0: x, y0: y, p: 0 };
          audio.playFx('slide', { gain: 0.3 });
          return;
        }
        nudge(ta('nudgePull'));
        return;
      }
      if (g === 'lift_old') {
        if (nearest(grabRadius() * 1.4) >= 0) {
          startOldDrag(pointerId, x, y);
          return;
        }
        nudge(ta('nudgeLift'));
        return;
      }
      nudge(ta('nudgeDrag'));
    },
    move(x: number, y: number, _dx: number, _dy: number, pointerId: number) {
      void _dx;
      void _dy;
      if (pull && pull.pointer === pointerId) {
        pullMove(x, y);
        return;
      }
      const d = tray.drag();
      if (d && d.pointer === pointerId && d.kind === 'lift_old') {
        d.moved = true;
        const w = cam.pointerWorld(x, y, d.ref).add(d.offset);
        if (d.obj) heldFollow(d.obj.position, w);
      }
    },
    up(x: number, y: number, pointerId: number) {
      const d = tray.drag();
      if (pull && pull.pointer === pointerId) pullEnd();
      else if (d && d.pointer === pointerId && d.kind === 'lift_old')
        oldDragUp(x, y);
    },
    cancel() {
      if (pull) pullEnd();
      const d = tray.drag();
      if (d && d.kind === 'lift_old') {
        tray.release();
        if (d.obj) d.obj.position.copy(d.origin);
      }
    },
  };

  /* ---------- flags for tests ---------- */
  let flagKey = '';
  const paintFlags = () => {
    const cover = coverNode.visible ? 1 : 0;
    const old = oldEl.root.visible ? 1 : 0;
    const neu = newEl.root.visible ? 1 : 0;
    const key = `${cover}${old}${neu}${flip}${latchU[0] > 0.5 ? 1 : 0}${latchU[1] > 0.5 ? 1 : 0}${ghost.visible ? 1 : 0}`;
    if (key !== flagKey) {
      flagKey = key;
      rootEl.dataset.airVisual = `cover:${cover ? 'on' : 'off'} old:${old} new:${neu} flip:${flip} latch:${latchU[0] > 0.5 ? 'open' : 'shut'},${latchU[1] > 0.5 ? 'open' : 'shut'} ghost:${ghost.visible ? 1 : 0}`;
    }
    const n = String(steps().length);
    if (rootEl.dataset.airDone !== n) rootEl.dataset.airDone = n;
    const b = animating() ? '1' : '0';
    if (rootEl.dataset.airBusy !== b) rootEl.dataset.airBusy = b;
  };

  /* ---------- frame ---------- */
  let warmFrames = 0;
  const warmStep = () => {
    if (warmFrames > 2) return;
    warmFrames++;
    if (warmFrames === 1) pk.warm(true, () => undefined);
    else if (warmFrames === 2)
      pk.warm(false, () => {
        oldEl.root.visible = false;
        newEl.root.visible = false;
        ghost.visible = false;
        coverGhost.visible = false;
        if (!live) syncBase();
      });
  };

  const off = ctx.onFrame((dt, time) => {
    warmStep();
    now = time;
    pk.pulse(reduced() ? 0.5 : 0.5 + 0.5 * Math.sin(time * 5));
    paintFlags();
    if (ghostLeft > 0) {
      ghostLeft -= dt;
      if (ghostLeft <= 0) {
        ghostLeft = 0;
        ghost.visible = false;
      }
    }
    if (!live || !ui) return;
    camera.updateMatrixWorld(true);
    cam.beginFrame([ui.fx]);
    cam.applyOffset();
    session.prune();
    hints.tick(dt, !animating() && nextStep() !== null);
    const g = currentGesture();
    const list = targetsFor(g);
    const fr = cam.rectOf(ui.fx);
    ui.markers.forEach((m, i) => {
      const w = list[i];
      if (!w) {
        if (m.isOn() && g !== null) m.hide();
        return;
      }
      if (!m.isOn()) m.show(false, 1);
      const p = toClient(w);
      m.move(p.x - fr.left, p.y - fr.top);
    });
    if (needsSync && !animating()) settle();
    cam.endFrame();
    void approach;
  });
  ctx.disposer.add(off);

  /* ---------- focus session ---------- */
  const startSession = () => {
    session.start();
    live = true;
    substep = 0;
    chain = false;
    misses = 0;
    hints.reset();
    cam.clear();
    flip = START_FLIP;
    refreshBeacon();
    ui = createSvcUi(ctx, rootEl, session.signal() as AbortSignal, {
      key: 'air',
      parts: Object.fromEntries(
        Object.entries(AIR_ICONS).map(([k, v]) => [
          k,
          {
            icon: v.icon,
            label: ta(`part.${k}`),
            long: ta(`partLong.${k}`),
            worn: k === 'filter_old',
          },
        ]),
      ),
      trayLabel: ta('tray'),
      stepCountLabel: (n, total) => ta('stepCount', { n, total }),
      markers: 2,
      chipDown: (p, e) => tray.chipDown(p as AirPart, e),
      chipClick: (p) => chipTap(p as AirPart),
    });
    syncBase();
    refresh();
  };

  const endSession = () => {
    if (!live) return;
    live = false;
    pull = null;
    session.end();
    gsap.killTweensOf(oldEl.root.position);
    gsap.killTweensOf(newEl.root.position);
    gsap.killTweensOf(newEl.root.scale);
    ui?.destroy();
    ui = null;
    cam.clear();
    needsSync = false;
    syncBase();
    delete rootEl.dataset.airStep;
    delete rootEl.dataset.airGesture;
    delete rootEl.dataset.airPos;
    refreshBeacon();
  };
  ctx.disposer.add(() => {
    if (live) {
      live = false;
      session.end();
      cam.clear();
    }
  });

  const open = () => {
    placeCam();
    const why = unlockReason();
    if (why) {
      // Locked: the view opens and says why, with nothing to do yet.
      const msg = t(why);
      ctx.focus.begin({
        id: AIR_TASK,
        cam: airCam,
        panel: {
          title: ta('title'),
          instruction: msg,
          steps: [],
          help: ta('help'),
          onBack: () => ctx.focus.leave(),
        },
      });
      ctx.ui.announce(msg);
      return;
    }
    ctx.focus.begin({
      id: AIR_TASK,
      cam: airCam,
      panel: {
        title: ta('title'),
        instruction: gestureText(currentGesture(), nextStep()),
        steps: mainButton(),
        help: ta('help'),
        onBack: () => ctx.focus.leave(),
      },
      gestures: sink,
      onRotate: doFlip,
      onLeave: endSession,
    });
    if (ctx.focus.current() === AIR_TASK) startSession();
  };

  /* ---------- picker ---------- */
  const meshes: THREE.Mesh[] = [pickMesh];
  if (coverMesh) meshes.push(coverMesh);
  picker.add({
    id: AIR_TASK,
    meshes,
    center: A.c.clone(),
    label: () => ta('poi'),
    setHighlight(on) {
      aimed = on;
      paintHull();
    },
    onInteract: open,
  });

  /* ---------- state ---------- */
  ctx.onState((_s: RunState, e) => {
    if (e?.type === 'RESET') session.killAll();
    // Hints and discoveries change nothing the bike shows: never touch a gesture in flight for those.
    const structural = !e || e.type === 'RESET' || e.type === 'COMMIT_STEP';
    if (structural) syncBase();
    refreshBeacon();
    if (live && structural) refresh();
  });
  ctx.disposer.add(() => {
    picker.remove(AIR_TASK);
  });
  void svg;
  void AXIS_X;
};
