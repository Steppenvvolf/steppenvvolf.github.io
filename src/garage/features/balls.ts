/*
 * The ball corner: a basketball and a soccer ball resting in wall holders, a hoop left of the clock and a
 * painted goal under the family photo (south wall). E picks a ball up, a click or F throws it, a click at a ball
 * on the floor within reach kicks it, E at the empty holder puts it back, E elsewhere drops it at the feet.
 * Physics is the small sphere solver in balls-physics.ts; rules and numbers are in balls-model.ts.
 * Plain fun: nothing is saved, nothing goes in the store or the notebook. Plan: docs/garage/BALLS-PLAN.md.
 */
import * as THREE from 'three';
import type { Feature, FeatureContext } from './api.ts';
import type { Interactable } from '../interaction/registry.ts';
import { glbPart, hasGlb } from './task-glb.ts';
import {
  BASKETBALL, SOCCER, advance, clearEvents, createBall, createWorld, decayStuck, isLost, launch, place,
} from './balls-physics.ts';
import type { Ball, BallParams, Box3d, World } from './balls-physics.ts';
import {
  GOAL, HOLDER, HOOP, HOOP_BOARD, HOOP_RIM, SOUTH_Z, goalScore, kickEligible, kickVelocity, rimScore, seat, throwVelocity,
} from './balls-model.ts';
import type { BallKind, Vel3 } from './balls-model.ts';
import { ROOM } from '../world/layout.ts';

/** Camera space offset of the ball in hand: right, down, forward. */
const HAND = { right: 0.23, down: -0.2, fwd: 0.52 } as const;
const SCORE_COOLDOWN = 1.0;
const GOAL_COOLDOWN = 1.2;
const MAX_PICK_SPEED = 1.5;
const SOUND_GAP = 0.07;

interface Rt {
  kind: BallKind;
  params: BallParams;
  body: Ball;
  /** Movable wrapper holding the GLB (or the coded sphere). */
  obj: THREE.Group;
  meshes: THREE.Mesh[];
  hull: THREE.Mesh | null;
  center: THREE.Vector3;
  rimCd: number;
  goalCd: number;
  pitch: number;
}

export const ballsFeature: Feature = (ctx: FeatureContext) => {
  const { scene, disposer, t } = ctx;
  const root = new THREE.Group();
  root.name = 'balls';
  scene.add(root);
  disposer.add(() => root.removeFromParent());

  /* ---------- scenery: holders, hoop, goal ---------- */
  const place3 = (id: string, x: number, y: number, z: number, tint?: number) => {
    const wrap = new THREE.Group();
    wrap.position.set(x, y, z);
    wrap.rotation.y = Math.PI; // local +z points out of the wall, into the room
    root.add(wrap);
    const part = glbPart(ctx, id, wrap, { tint });
    if (!part) {
      wrap.removeFromParent();
      return null;
    }
    for (const m of part.meshes) m.raycast = THREE.Mesh.prototype.raycast;
    return { wrap, ...part };
  };
  const hoop = place3('ball_hoop', HOOP.x, 0, SOUTH_Z);
  const goal = place3('ball_goal', GOAL.x, 0, SOUTH_Z - GOAL.offset, 0xd9d9d9);
  if (goal) {
    for (const m of goal.meshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -2;
        mat.polygonOffsetUnits = -2;
      }
      m.renderOrder = 1;
      m.raycast = () => {};
    }
  }
  const holders = {} as Record<BallKind, ReturnType<typeof place3>>;
  for (const kind of ['basket', 'soccer'] as const)
    holders[kind] = place3('ball_holder', HOLDER.x[kind], HOLDER.y, SOUTH_Z);

  /* ---------- balls ---------- */
  const makeBall = (kind: BallKind): Rt => {
    const params = kind === 'basket' ? BASKETBALL : SOCCER;
    const wrap = new THREE.Group();
    wrap.name = `ball_${kind}`;
    root.add(wrap);
    let meshes: THREE.Mesh[];
    const part = glbPart(ctx, kind === 'basket' ? 'ball_basket' : 'ball_soccer', wrap);
    if (part) meshes = part.meshes;
    else {
      // Coded fallback when the file did not load: a plain sphere in the ball's colour.
      const geo = disposer.track(new THREE.SphereGeometry(params.radius, 24, 16));
      const mesh = new THREE.Mesh(geo, ctx.kit.toon(kind === 'basket' ? 0xd9531e : 0xf0efe9));
      mesh.castShadow = false;
      wrap.add(mesh);
      meshes = [mesh];
    }
    for (const m of meshes) m.raycast = THREE.Mesh.prototype.raycast;
    const hull = meshes[0] ? ctx.kit.addHighlight(meshes[0]) : null;
    const body = createBall(params);
    const s = seat(kind, params.radius);
    place(body, s.x, s.y, s.z, true);
    return { kind, params, body, obj: wrap, meshes, hull, center: new THREE.Vector3(s.x, s.y, s.z), rimCd: 0, goalCd: 0, pitch: 0 };
  };
  const rts: Rt[] = [makeBall('basket'), makeBall('soccer')];
  const byKind = (k: BallKind) => rts.find((r) => r.kind === k) as Rt;

  /* ---------- world: colliders ---------- */
  const boxes: Box3d[] = [];
  for (const c of ctx.colliders) {
    if (c.id === 'col_bike') continue; // replaced by the measured bike box (real height, nothing hard coded)
    boxes.push({ minX: c.minX, maxX: c.maxX, minY: 0, maxY: c.height, minZ: c.minZ, maxZ: c.maxZ, kind: 'box' });
  }
  const bb = ctx.bikeBox;
  if (!bb.isEmpty())
    boxes.push({ minX: bb.min.x, maxX: bb.max.x, minY: Math.max(0, bb.min.y), maxY: bb.max.y, minZ: bb.min.z, maxZ: bb.max.z, kind: 'box' });
  if (hoop) boxes.push(HOOP_BOARD);
  const world: World = createWorld(
    { minX: ROOM.minX, maxX: ROOM.maxX, minZ: ROOM.minZ, maxZ: ROOM.maxZ, floorY: 0, ceilY: ROOM.height },
    boxes,
    hoop ? HOOP_RIM : null,
    rts.map((r) => r.body),
  );

  /* ---------- state ---------- */
  let held: Rt | null = null;
  let hoops = 0;
  let goals = 0;
  let evSeen = 0;
  let lastSound = 0;
  let clock = 0;
  const tmp = new THREE.Vector3();
  const hand = new THREE.Vector3();
  const vel: Vel3 = { x: 0, y: 0, z: 0 };
  let lastPx = 0;
  let lastPz = 0;
  let havePos = false;

  const finaleOver = () => ctx.store.getState().finaleCommitted;
  const reduced = () => ctx.reducedMotion();

  const resetBall = (r: Rt) => {
    const s = seat(r.kind, r.params.radius);
    place(r.body, s.x, s.y, s.z, true);
    if (!world.balls.includes(r.body)) world.balls.push(r.body);
    if (held === r) held = null;
  };

  /** World position of the ball in hand: camera space offset, kept inside the room. */
  const handPos = (out: THREE.Vector3, bob = 0) => {
    out.set(HAND.right, HAND.down + bob, -HAND.fwd).applyQuaternion(ctx.camera.quaternion).add(ctx.camera.position);
    const m = 0.13;
    out.x = Math.min(ROOM.maxX - m, Math.max(ROOM.minX + m, out.x));
    out.z = Math.min(ROOM.maxZ - m, Math.max(ROOM.minZ + m, out.z));
    out.y = Math.min(ROOM.height - m, Math.max(m, out.y));
    return out;
  };

  const pickUp = (r: Rt) => {
    if (held || !ctx.canAct() || finaleOver()) return;
    const i = world.balls.indexOf(r.body);
    if (i >= 0) world.balls.splice(i, 1); // the ball in hand is not simulated
    r.body.asleep = true;
    r.body.vx = r.body.vy = r.body.vz = 0;
    held = r;
    ctx.audio.playFx('rustle', { gain: 0.5 });
    ctx.ui.announce(t(`balls.held.${r.kind}`));
  };

  const putBack = (r: Rt) => {
    resetBall(r);
    ctx.audio.playFx('clack', { gain: 0.6, pitch: 1.2 });
  };

  /** Let go of the ball in hand at the player's feet (E elsewhere, a task starting). */
  const dropAtFeet = () => {
    const r = held;
    if (!r) return false;
    const pl = ctx.player();
    const fx = -Math.sin(pl.yaw);
    const fz = -Math.cos(pl.yaw);
    const reach = pl.radius + r.params.radius + 0.08;
    place(r.body, pl.x + fx * reach, 0.9, pl.z + fz * reach, false);
    r.body.vx = fx * 0.4;
    r.body.vz = fz * 0.4;
    world.balls.push(r.body);
    held = null;
    return true;
  };

  const throwHeld = (): boolean => {
    const r = held;
    if (!r || !ctx.canAct() || finaleOver()) return false;
    const pl = ctx.player();
    throwVelocity(vel, pl.yaw, pl.pitch);
    handPos(hand);
    place(r.body, hand.x, hand.y, hand.z, false);
    // a touch of backspin: the opposite of the rolling spin, a quarter of it
    const k = -0.25 / r.params.radius;
    launch(r.body, vel.x, vel.y, vel.z, k * -vel.z, 0, k * vel.x);
    world.balls.push(r.body);
    held = null;
    ctx.audio.playFx('slide', { gain: 0.5, pitch: 1.6 });
    return true;
  };

  const tryKick = (): boolean => {
    if (held || !ctx.canAct()) return false;
    const pl = ctx.player();
    let best: Rt | null = null;
    let bestD = Infinity;
    for (const r of rts) {
      const b = r.body;
      const d = kickEligible({
        px: pl.x, pz: pl.z, yaw: pl.yaw,
        bx: b.x, by: b.y, bz: b.z, radius: r.params.radius,
        speed: Math.hypot(b.vx, b.vy, b.vz), held: false, handsFull: false,
      });
      if (d < 0 || d >= bestD) continue;
      // Same occlusion test the E pick uses: nothing solid between the eye and the ball.
      if (!ctx.picker.isPathClear(ctx.camera.position, tmp.set(b.x, b.y + b.p.radius * 0.5, b.z))) continue;
      best = r;
      bestD = d;
    }
    if (!best) return false;
    kickVelocity(vel, best.kind, pl.yaw, pl.pitch);
    const spin = -0.5 / best.params.radius;
    launch(best.body, vel.x, vel.y, vel.z, spin * -vel.z, 0, spin * vel.x);
    ctx.audio.playFx('kick', { pitch: best.kind === 'soccer' ? 1 : 0.85 });
    lastSound = clock;
    return true;
  };

  /* ---------- interactables ---------- */
  for (const r of rts) {
    const item: Interactable = {
      id: `ball_${r.kind}`,
      meshes: r.meshes,
      center: r.center,
      label: () => t(`balls.pick.${r.kind}`),
      enabled: () => !held && Math.hypot(r.body.vx, r.body.vy, r.body.vz) < MAX_PICK_SPEED && world.balls.includes(r.body),
      setHighlight: (on) => {
        if (r.hull) r.hull.visible = on;
      },
      onInteract: () => pickUp(r),
    };
    disposer.add(ctx.picker.add(item));
    const h = holders[r.kind];
    if (h) {
      const hhull = h.meshes[0] ? ctx.kit.addHighlight(h.meshes[0]) : null;
      const s = seat(r.kind, r.params.radius);
      disposer.add(
        ctx.picker.add({
          id: `ball_holder_${r.kind}`,
          meshes: h.meshes,
          center: new THREE.Vector3(s.x, HOLDER.y, s.z),
          label: () => t('balls.putBack'),
          enabled: () => held === r,
          setHighlight: (on) => {
            if (hhull) hhull.visible = on;
          },
          onInteract: () => putBack(r),
        }),
      );
    }
  }

  /* ---------- hooks: click, key, E fallback, new run ---------- */
  disposer.add(ctx.hooks.click(() => (held ? throwHeld() : tryKick())));
  disposer.add(ctx.hooks.throwKey(() => void throwHeld()));
  disposer.add(ctx.hooks.interactFallback(() => dropAtFeet()));
  disposer.add(
    ctx.hooks.reset(() => {
      for (const r of rts) resetBall(r);
    }),
  );

  /* ---------- HUD ---------- */
  const hint = document.createElement('div');
  hint.className = 'cth-ball-hint';
  hint.setAttribute('aria-hidden', 'true');
  hint.hidden = true;
  const throwBtn = document.createElement('button');
  throwBtn.type = 'button';
  throwBtn.className = 'cth-btn cth-btn--primary cth-ball-throw';
  throwBtn.dataset.hud = 'ball-throw';
  throwBtn.textContent = t('balls.throw');
  throwBtn.hidden = true;
  throwBtn.addEventListener('click', () => void throwHeld());
  ctx.hudRoot.append(hint, throwBtn);
  disposer.add(() => {
    hint.remove();
    throwBtn.remove();
  });
  let hintKey = '';
  const syncHud = () => {
    const show = held !== null && ctx.canAct();
    const touch = ctx.isTouch();
    const key = show ? (touch ? 'touch' : 'key') : '';
    if (key === hintKey) return;
    hintKey = key;
    hint.hidden = !show;
    throwBtn.hidden = !show || !touch;
    if (show) hint.textContent = t(touch ? 'balls.hint.holdTouch' : 'balls.hint.holdKey');
  };

  /* ---------- scoring, per substep (exact crossing) ---------- */
  world.onSubstep = (w) => {
    for (const r of rts) {
      if (r.rimCd > 0) r.rimCd -= 1 / 120;
      if (r.goalCd > 0) r.goalCd -= 1 / 120;
      const b = r.body;
      if (hoop && !b.asleep && r.rimCd <= 0 && rimScore(b.px, b.py, b.pz, b.x, b.y, b.z, HOOP_RIM)) {
        r.rimCd = SCORE_COOLDOWN;
        hoops++;
        const msg = t('balls.swish', { n: hoops });
        ctx.audio.playFx('swish');
        ctx.ui.toast(msg);
        ctx.ui.announce(msg);
      }
    }
    for (let i = evSeen; i < w.eventCount; i++) {
      const e = w.events[i];
      if (!e || e.kind !== 'wall') continue;
      const r = rts[0]?.body === w.balls[e.ball] ? rts[0] : rts[1]?.body === w.balls[e.ball] ? rts[1] : null;
      if (!r || !goal || r.goalCd > 0) continue;
      if (goalScore(r.kind, e.nz, e.impact, e.cx, e.cy)) {
        r.goalCd = GOAL_COOLDOWN;
        goals++;
        const msg = t('balls.goal', { n: goals });
        ctx.audio.playFx('goal');
        ctx.ui.toast(msg);
        ctx.ui.announce(msg);
      }
    }
    evSeen = w.eventCount;
  };

  /* ---------- frame ---------- */
  disposer.add(
    ctx.onFrame((dt, time) => {
      clock = time;
      const pl = ctx.player();
      const pc = world.player;
      if (havePos && dt > 0) {
        let vx = (pl.x - lastPx) / dt;
        let vz = (pl.z - lastPz) / dt;
        // a station jump is not a walk: anything faster than the walking speed is a teleport
        if (Math.hypot(vx, vz) > 3.5) vx = vz = 0;
        pc.vx = vx;
        pc.vz = vz;
      }
      lastPx = pl.x;
      lastPz = pl.z;
      havePos = true;
      pc.x = pl.x;
      pc.z = pl.z;
      pc.r = pl.radius;
      pc.active = ctx.canAct();

      // A task or focus view starts: whatever is in hand falls at the feet.
      if (held && ctx.focus.current() !== null) dropAtFeet();

      evSeen = 0;
      advance(world, dt);

      // Sound: the strongest hit of the frame, rate limited.
      if (world.eventCount > 0 && clock - lastSound > SOUND_GAP) {
        let best = -1;
        let bi = 0;
        for (let i = 0; i < world.eventCount; i++) {
          const e = world.events[i];
          if (e && e.impact > best) {
            best = e.impact;
            bi = i;
          }
        }
        const e = world.events[bi];
        if (e && best > 0.9) {
          const r = rts[0]?.body === world.balls[e.ball] ? rts[0] : rts[1];
          const base = e.kind === 'player' ? 'kick' : 'bounce';
          const pitch = (r?.kind === 'soccer' ? 0.88 : 1) * (e.kind === 'rim' || e.kind === 'board' ? 1.7 : e.kind === 'wall' ? 0.85 : 1);
          ctx.audio.playFx(base, { gain: Math.min(1, best / 6), pitch });
          lastSound = clock;
        }
      }
      clearEvents(world);

      // Safety: a ball that left the room, went non finite or got stuck goes back to its holder.
      for (const r of rts) {
        if (r === held) continue;
        if (isLost(r.body, world.room)) resetBall(r);
        else decayStuck(r.body, dt);
      }

      // View: bodies drive the meshes, the ball in hand follows the camera.
      for (const r of rts) {
        const b = r.body;
        if (r === held) {
          const bob = reduced() ? 0 : Math.sin(time * 1.7) * 0.004;
          handPos(hand, bob);
          r.obj.position.copy(hand);
          r.obj.quaternion.set(b.qx, b.qy, b.qz, b.qw);
        } else {
          r.obj.position.set(b.x, b.y, b.z);
          r.obj.quaternion.set(b.qx, b.qy, b.qz, b.qw);
        }
        r.center.set(b.x, b.y, b.z);
      }
      syncHud();
    }),
  );
  // The corner needs the dry run of one frame so the first look at the wall is not an empty holder.
  for (const r of rts) {
    r.obj.position.set(r.body.x, r.body.y, r.body.z);
    r.center.set(r.body.x, r.body.y, r.body.z);
  }
  void byKind;
};
