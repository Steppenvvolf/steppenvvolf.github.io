/*
 * Walk-around and departure, the last chapter. One focus session carries the
 * player from the checklist page to the saddle, through key, run switch and
 * starter, the door, and the ride-out. Nothing of it is saved except the two
 * commits: PREFLIGHT_CONFIRM when the page is signed and DEPART_CONFIRM, which
 * is dispatched before the first frame of the cinematic. Leaving at any point
 * puts the garage back as it was (engine off, door shut), and leaving during
 * the ride is a skip: the end card is the only place it can land.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import type { RunState } from '../state/types.ts';
import type { FocusStep } from '../ui/ui.ts';
import { createSession } from './task-kit/session.ts';
import { createDepartWorld } from './depart-world.ts';
import { createCockpit } from './depart-cockpit.ts';
import { createDepartAudio } from './depart-audio.ts';
import type { EngineVoice, HeldVoice } from './depart-audio.ts';
import { createCinematic } from './depart-cinematic.ts';
import type { RideRig } from './depart-cinematic.ts';
import { createPreflightCard } from './preflight.ts';
import {
  canRide,
  controlFor,
  doorClear,
  preflightReport,
  ridePose,
} from './depart-model.ts';
import type { Beat, Control, PreflightReport } from './depart-model.ts';

const SESSION = 'preflight';
const DOOR_SECONDS = 2.6;
const IDLE_RPM = 940;

/** Read only view for the E2E suite (same idea as __cthStats). */
export interface DepartProbe {
  beat: Beat | 'idle';
  door: number;
  latched: boolean;
  engine: boolean;
  seated: boolean;
  /** Held sounds still playing. */
  voices: number;
  /** Door opening recorded at the moment the ride started (-1 before). */
  doorAtRide: number;
  /** Times the finale handed over to the end card in this mount. */
  ends: number;
  bikeZ: number;
  cinematic: boolean;
  /** State of the game's audio context. */
  audio: string;
}

export const departFeature: Feature = (ctx) => {
  const { t, bike, room, config, gsap, camera } = ctx;
  const rootEl = ctx.panel.custom.closest<HTMLElement>('.cth');
  if (!rootEl) return;
  const root: HTMLElement = rootEl;
  const ac = new AbortController();
  ctx.disposer.add(() => ac.abort());
  const reduced = () => ctx.reducedMotion();

  /* ---------- DOM ---------- */
  const layer = document.createElement('div');
  layer.className = 'dp-layer';
  rootEl.insertBefore(layer, rootEl.querySelector('.cth-fade'));
  ctx.disposer.add(() => layer.remove());

  const world = createDepartWorld(ctx);
  const cockpit = createCockpit(ctx);
  const sound = createDepartAudio(ctx.audio);
  ctx.disposer.add(() => sound.stopAll(0.02));
  const session = createSession(gsap, reduced);
  const rig: RideRig = {
    s: 0,
    lean: 0,
    pitch: 0,
    shake: 0,
    kick: 0,
    bump: 0,
    fov: 0,
    rpm: 0,
  };
  let engine: EngineVoice | null = null;
  let engineOn = false;
  const cine = createCinematic({
    ctx,
    session,
    world,
    cockpit,
    sound,
    engine: () => engine,
    layer,
    rig,
  });
  const card = createPreflightCard(ctx, layer, ac.signal, {
    onGo(group) {
      ctx.audio.play('tick');
      ctx.travel(group.station);
    },
  });

  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'dp-chip';
  chip.dataset.depart = 'open';
  chip.hidden = true;
  const chipName = document.createElement('span');
  chipName.textContent = t('preflight.chip');
  const chipState = document.createElement('small');
  chip.append(chipName, chipState);
  layer.append(chip);

  const skip = document.createElement('button');
  skip.type = 'button';
  skip.className = 'cth-btn dp-skip';
  skip.dataset.depart = 'skip';
  skip.textContent = t('depart.skip');
  skip.hidden = true;
  layer.append(skip);

  /* ---------- camera anchors ---------- */
  const lookAt = new THREE.Matrix4();
  const anchor = (
    parent: THREE.Object3D,
    name: string,
    eye: readonly [number, number, number],
    target: readonly [number, number, number],
  ) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(eye[0], eye[1], eye[2]);
    lookAt.lookAt(
      o.position,
      new THREE.Vector3(target[0], target[1], target[2]),
      o.up,
    );
    o.quaternion.setFromRotationMatrix(lookAt);
    parent.add(o);
    return o;
  };
  // Three quarter view from the front left: the whole bike, the page beside it.
  // The look target sits beside the bike, so the bike lands in the part of the frame the page leaves free.
  const camWalk = anchor(
    ctx.scene,
    'cam_walkaround',
    [-2.2, 1.42, -2.35],
    [-0.63, 0.62, 0.65],
  );
  const camWalkColumn = anchor(
    ctx.scene,
    'cam_walkaround_column',
    [-2.35, 1.42, -2.5],
    [-1.05, 0.62, 1.08],
  );
  /** Short landscape screens: the focus panel is a column on the right and the page lives inside it. */
  const columnQuery = window.matchMedia(
    '(max-height: 450px) and (orientation: landscape)',
  );
  let walkCam: THREE.Object3D = camWalk;
  const camStand = anchor(
    ctx.scene,
    'cam_stand',
    [-1.3, 0.5, -0.55],
    [-0.3, 0.1, 0.2],
  );
  // Close on the dial for the ignition (the file's own cockpit anchor sits further back).
  const camDash = anchor(
    bike.root,
    'cam_dash',
    [0, 1.27, 0.33],
    [0, 0.955, -0.42],
  );
  const camRide = anchor(
    bike.root,
    'cam_ride',
    [0, 1.385, 0.55],
    [0, 0.95, -5],
  );
  ctx.disposer.add(() => {
    camWalk.removeFromParent();
    camWalkColumn.removeFromParent();
    camStand.removeFromParent();
    camDash.removeFromParent();
    camRide.removeFromParent();
  });

  /* ---------- runtime state of the session ---------- */
  let active = false;
  let beat: Beat = 'walk';
  let busy = false;
  let latched = false;
  let seated = false;
  let doorAtRide = -1;
  let ends = 0;
  let starterVoice: HeldVoice | null = null;
  let doorVoice: HeldVoice | null = null;
  let own = false;
  /** The cinematic reached its last frame (as opposed to a skip). */
  let rideDone = false;
  const view = {
    from: camStand as THREE.Object3D,
    to: camStand as THREE.Object3D,
    k: 1,
    dip: 0,
    /** Swing the leg over: the move bows through a point up and behind the left grip instead of through the bars. */
    arc: false,
  };
  const ARC = new THREE.Vector3(-1.05, 1.95, 1.0);
  const restPos = bike.root.position.clone();
  const restQuat = bike.root.quaternion.clone();
  const restOrder = bike.root.rotation.order;
  const blob = room.find('contact_shadow');
  const blobZ = blob?.position.z ?? 0;
  const crank = { shake: 0 };

  const report = (): PreflightReport =>
    preflightReport(ctx.store.getState(), config);
  const door = () => ({ open: world.door(), latched });

  const setBeat = (next: Beat) => {
    beat = next;
    rootEl.dataset.departBeat = next;
    rootEl.dataset.depart =
      next === 'walk' ? 'walk' : next === 'ride' ? 'ride' : 'seat';
  };

  /* ---------- comic pops ---------- */
  const pop = (text: string, small: boolean, x = 50, y = 34) => {
    if (reduced() || !active) return;
    const el = document.createElement('div');
    el.className = small ? 'dp-pop dp-pop--small' : 'dp-pop';
    el.textContent = text;
    el.setAttribute('aria-hidden', 'true');
    el.style.left = `${x}%`;
    el.style.top = `${y}%`;
    layer.append(el);
    const tl = session.tl('kill');
    tl.fromTo(
      el,
      {
        xPercent: -50,
        yPercent: -50,
        scale: 0.2,
        rotation: small ? -6 : -11,
        opacity: 0,
      },
      {
        scale: 1,
        rotation: small ? -3 : -5,
        opacity: 1,
        duration: small ? 0.16 : 0.2,
        ease: 'back.out(3.2)',
      },
    )
      .to(el, {
        scale: small ? 1.04 : 1.08,
        duration: small ? 0.4 : 0.55,
        ease: 'none',
      })
      .to(el, { opacity: 0, scale: 1.25, duration: 0.2, ease: 'power2.in' })
      .call(() => el.remove());
    session.onEnd(() => el.remove());
  };

  /* ---------- panel ---------- */
  const LABEL: Record<Control, string> = {
    sign: 'preflight.sign',
    mount: 'preflight.mount',
    key: 'depart.key',
    run: 'depart.run',
    start: 'depart.start',
    door: 'depart.door',
    go: 'depart.go',
  };
  let line = '';
  const steps = (): FocusStep[] => {
    const control = controlFor(beat, report());
    if (beat === 'opening' || beat === 'mount')
      return [
        {
          id: 'do',
          label: t(beat === 'mount' ? 'depart.mounting' : 'depart.wait'),
          primary: true,
          soft: true,
          onSelect: () => {},
        },
      ];
    if (!control) return [];
    return [
      {
        id: 'do',
        label: t(LABEL[control]),
        primary: true,
        soft: busy,
        onSelect: () => act(control),
      },
    ];
  };
  const say = (text: string, announce = true) => {
    line = text;
    if (ctx.panel.isOpen() && active)
      ctx.panel.update({ instruction: text, steps: steps() });
    if (announce) ctx.ui.announce(text);
  };
  const refresh = () => {
    if (ctx.panel.isOpen() && active)
      ctx.panel.update({
        title: t(beat === 'walk' ? 'preflight.title' : 'depart.title'),
        instruction: line,
        steps: steps(),
        help: t(beat === 'walk' ? 'preflight.help' : 'depart.help'),
      });
  };
  const walkLine = (r: PreflightReport) =>
    r.signed
      ? t('preflight.instructionSigned')
      : r.ready
        ? t('preflight.instruction')
        : // The page itself is the list on every layout: the line only counts what is missing.
          t(
            r.missing.length === 1
              ? 'preflight.blockedShortOne'
              : 'preflight.blockedShort',
            {
              count: r.missing.length,
            },
          );

  /* ---------- clips ---------- */
  const clip = (
    build: (tl: ReturnType<typeof session.tl>) => void,
    after: () => void,
  ) => {
    busy = true;
    session.hold();
    refresh();
    const tl = session.tl('kill');
    build(tl);
    tl.call(() => {
      busy = false;
      session.release();
      after();
    });
    session.run(tl);
  };

  const mount = () => {
    setBeat('mount');
    card.show(false);
    say(t('depart.mounting'));
    const stand = { p: 0 };
    const hands = { reach: 0 };
    own = true;
    // The cockpit was authored at the framing FOV: the player's FOV setting does not apply here.
    ctx.fov.framing(1);
    view.from = walkCam;
    view.to = camStand;
    view.k = 0;
    view.arc = false;
    view.dip = 0;
    clip(
      (tl) => {
        // The stand: a push down against the spring, then it snaps up and the bike settles.
        // A look down at the stand first, so the kick is seen and not only heard.
        tl.to(view, { k: 1, duration: 0.5, ease: 'power2.inOut' }, 0)
          // The stand: a push down against the spring, then it snaps up and rings.
          .to(
            stand,
            {
              p: -0.13,
              duration: 0.14,
              ease: 'power2.out',
              onUpdate: () => cockpit.setStand(stand.p),
            },
            0.55,
          )
          .to(
            stand,
            {
              p: 1.06,
              duration: 0.17,
              ease: 'power3.in',
              onUpdate: () => cockpit.setStand(stand.p),
            },
            0.69,
          )
          .call(
            () => {
              ctx.audio.playFx('clunk', { pitch: 1.5, gain: 0.75 });
              ctx.audio.playFx('ratchet', { pitch: 0.7, gain: 0.6 });
              rig.kick = Math.max(rig.kick, 0.35);
            },
            [],
            0.86,
          )
          .to(
            stand,
            {
              p: 1,
              duration: 0.3,
              ease: 'elastic.out(1, 0.4)',
              onUpdate: () => cockpit.setStand(stand.p),
            },
            0.86,
          )
          // Leg over: the view rises, swings in over the tank and sinks into the seat.
          .call(
            () => {
              view.from = camStand;
              view.to = camDash;
              view.k = 0;
              view.arc = true;
              cockpit.setScreenClear(true);
            },
            [],
            1.25,
          )
          // About 114 degrees of view swing: 1.7 s sine (was 1.2 s power2.inOut, about 285 deg/s at the peak).
          .to(view, { k: 1, duration: 1.7, ease: 'sine.inOut' }, 1.25)
          // Hands come up onto the grips as the rider settles, not before there is a rider.
          .call(
            () => {
              seated = true;
              hands.reach = 0;
              cockpit.setReach(0);
              cockpit.setSeated(true);
            },
            [],
            2.55,
          )
          .to(
            hands,
            {
              reach: 1,
              duration: 0.3,
              ease: 'back.out(1.6)',
              onUpdate: () => cockpit.setReach(hands.reach),
            },
            2.55,
          )
          .call(
            () => ctx.audio.playFx('slide', { pitch: 0.7, gain: 0.9 }),
            [],
            2.75,
          )
          .to(view, { dip: 1, duration: 0.12, ease: 'power2.out' }, 2.85)
          .to(
            view,
            { dip: 0, duration: 0.5, ease: 'elastic.out(1, 0.5)' },
            2.97,
          );
      },
      () => {
        cockpit.setStand(1);
        seated = true;
        cockpit.setReach(1);
        cockpit.setScreenClear(true);
        cockpit.setSeated(true);
        view.from = view.to = camDash;
        view.k = 1;
        view.arc = false;
        setBeat('key');
        say(t('depart.keyHint'));
        refresh();
      },
    );
  };

  const turnKey = () => {
    const k = { key: 0, needle: 0, light: 0, lamp: 0 };
    clip(
      (tl) => {
        tl.call(() => {
          ctx.audio.playFx('relay');
          pop(t('depart.pop.key'), true, 62, 44);
        })
          .to(
            k,
            {
              key: 1,
              duration: 0.2,
              ease: 'back.out(2.4)',
              onUpdate: () => cockpit.setKey(k.key),
            },
            0,
          )
          .to(
            k,
            {
              light: 1,
              duration: 0.18,
              ease: 'power1.out',
              onUpdate: () => cockpit.setBacklight(k.light),
            },
            0.1,
          )
          .call(
            () => {
              for (const id of [
                'left',
                'neutral',
                'beam',
                'oil',
                'right',
              ] as const)
                cockpit.setLamp(id, true);
            },
            [],
            0.12,
          )
          // Self test: the needle swings to the stop and back.
          .to(
            k,
            {
              needle: 1,
              duration: 0.7,
              ease: 'sine.inOut',
              onUpdate: () => cockpit.setNeedle(k.needle),
            },
            0.2,
          )
          .to(
            k,
            {
              needle: 0,
              duration: 0.6,
              ease: 'power2.out',
              onUpdate: () => cockpit.setNeedle(k.needle),
            },
            0.92,
          )
          .to(
            k,
            {
              lamp: 1,
              duration: 0.35,
              ease: 'power1.out',
              onUpdate: () => {
                cockpit.setHeadlight(k.lamp);
                world.setHeadlight(k.lamp);
              },
            },
            0.3,
          )
          .call(() => cockpit.setLamp('left', false), [], 0.8)
          .call(() => cockpit.setLamp('right', false), [], 0.8)
          .call(() => cockpit.setLamp('beam', false), [], 1.0)
          .call(() => ctx.audio.play('tick'), [], 1.0)
          .to({}, { duration: 0.2 }, 1.12);
      },
      () => {
        cockpit.setKey(1);
        cockpit.setBacklight(1);
        cockpit.setNeedle(0);
        cockpit.setLamp('left', false);
        cockpit.setLamp('right', false);
        cockpit.setLamp('beam', false);
        cockpit.setLamp('neutral', true);
        cockpit.setLamp('oil', true);
        cockpit.setHeadlight(1);
        world.setHeadlight(1);
        setBeat('run');
        say(t('depart.keyDone'));
      },
    );
  };

  const flipRun = () => {
    const k = { p: 0 };
    clip(
      (tl) => {
        tl.call(() => {
          ctx.audio.playFx('clack');
          pop(t('depart.pop.run'), true, 68, 50);
        })
          .to(
            k,
            {
              p: 1,
              duration: 0.14,
              ease: 'back.out(3)',
              onUpdate: () => cockpit.setRun(k.p),
            },
            0,
          )
          .call(() => sound.prime(), [], 0.12)
          .to({}, { duration: 0.5 }, 0.14);
      },
      () => {
        cockpit.setRun(1);
        setBeat('start');
        say(t('depart.runDone'));
      },
    );
  };

  const startEngine = () => {
    const k = { press: 0, lamp: 1 };
    const dim = () => {
      cockpit.setHeadlight(k.lamp);
      world.setHeadlight(k.lamp);
    };
    say(t('depart.cranking'), false);
    clip(
      (tl) => {
        tl.to(
          k,
          {
            press: 1,
            duration: 0.07,
            ease: 'power2.out',
            onUpdate: () => cockpit.setStarter(k.press),
          },
          0,
        )
          .call(
            () => {
              starterVoice = sound.starter();
            },
            [],
            0.04,
          )
          // The starter pulls the lights down and rocks the bike.
          .to(k, { lamp: 0.5, duration: 0.1, onUpdate: dim }, 0.05)
          .to(crank, { shake: 0.4, duration: 0.15 }, 0.05)
          .call(
            () => {
              // Catch: the first pulses overshoot, then she drops onto her idle.
              starterVoice?.stop(0.12);
              starterVoice = null;
              engine = sound.engine(620);
              engine?.setThrottle(0.7, 0.03);
              engine?.setRpm(1950, 0.07);
              engineOn = true;
              rig.rpm = 1950;
              rig.kick = 1;
              cockpit.setLamp('oil', false);
              pop(t('depart.pop.start'), false, 50, 30);
            },
            [],
            1.0,
          )
          .to(
            k,
            {
              press: 0,
              duration: 0.12,
              ease: 'power1.out',
              onUpdate: () => cockpit.setStarter(k.press),
            },
            1.0,
          )
          .to(k, { lamp: 1, duration: 0.3, onUpdate: dim }, 1.0)
          .to(crank, { shake: 0, duration: 0.2 }, 1.0)
          .call(
            () => {
              engine?.setThrottle(0, 0.2);
              engine?.setRpm(IDLE_RPM, 0.32);
            },
            [],
            1.34,
          )
          .to(rig, { rpm: IDLE_RPM, duration: 0.9, ease: 'power2.out' }, 1.34)
          // Eyes up from the dial to the door.
          .call(
            () => {
              view.from = camDash;
              view.to = camRide;
              view.k = 0;
            },
            [],
            1.5,
          )
          .to(view, { k: 1, duration: 0.85, ease: 'power2.inOut' }, 1.5);
      },
      () => {
        starterVoice?.stop(0.05);
        starterVoice = null;
        crank.shake = 0;
        cockpit.setStarter(0);
        cockpit.setLamp('oil', false);
        dim();
        if (!engineOn) {
          engine = sound.engine(IDLE_RPM);
          engineOn = true;
        }
        rig.rpm = IDLE_RPM;
        engine?.setThrottle(0, 0.05);
        engine?.setRpm(IDLE_RPM, 0.05);
        view.from = view.to = camRide;
        view.k = 1;
        setBeat('door');
        say(`${t('depart.started')} ${t('depart.doorHint')}`);
      },
    );
  };

  const openDoor = () => {
    const k = { thumb: 0, open: 0, glare: 0 };
    setBeat('opening');
    say(t('depart.opening'));
    world.preload();
    clip(
      (tl) => {
        tl.to(
          k,
          {
            thumb: 1,
            duration: 0.09,
            ease: 'power2.out',
            onUpdate: () => cockpit.setRemote(k.thumb),
          },
          0,
        )
          .call(() => ctx.audio.play('tick'), [], 0.05)
          .to(
            k,
            {
              thumb: 0,
              duration: 0.22,
              ease: 'power1.out',
              onUpdate: () => cockpit.setRemote(k.thumb),
            },
            0.18,
          )
          .call(
            () => {
              ctx.audio.playFx('relay', { pitch: 0.7 });
              doorVoice = sound.door(DOOR_SECONDS);
            },
            [],
            0.3,
          )
          // The motor takes up the slack with a jerk, runs steady and slows into the stop.
          .to(
            k,
            {
              open: 0.012,
              duration: 0.09,
              ease: 'power2.out',
              onUpdate: () => world.setDoor(k.open),
            },
            0.3,
          )
          .to(
            k,
            {
              open: 1,
              duration: DOOR_SECONDS - 0.09,
              ease: 'sine.inOut',
              onUpdate: () => world.setDoor(k.open),
            },
            0.39,
          )
          // First light: the eye is caught out, then settles.
          .to(
            k,
            {
              glare: 0.32,
              duration: 0.7,
              ease: 'power2.out',
              onUpdate: () => world.setGlare(k.glare),
            },
            0.7,
          )
          .to(
            k,
            {
              glare: 0,
              duration: 1.5,
              ease: 'power1.inOut',
              onUpdate: () => world.setGlare(k.glare),
            },
            1.5,
          )
          .call(
            () => {
              sound.latch();
              doorVoice?.stop(0.25);
              doorVoice = null;
              rig.kick = Math.max(rig.kick, 0.3);
              pop(t('depart.pop.latch'), true, 50, 16);
            },
            [],
            0.3 + DOOR_SECONDS,
          )
          // The curtain bounces once on the stops.
          .to(
            k,
            {
              open: 0.988,
              duration: 0.07,
              ease: 'power1.out',
              onUpdate: () => world.setDoor(k.open),
            },
            0.3 + DOOR_SECONDS,
          )
          .to(
            k,
            {
              open: 1,
              duration: 0.22,
              ease: 'bounce.out',
              onUpdate: () => world.setDoor(k.open),
            },
            0.37 + DOOR_SECONDS,
          );
      },
      () => {
        doorVoice?.stop(0.1);
        doorVoice = null;
        cockpit.setRemote(0);
        world.setGlare(0);
        world.setDoor(1);
        latched = true;
        setBeat('ready');
        say(t('depart.ready'));
      },
    );
  };

  const ride = () => {
    // The door is the judge, not the button: the bike never moves under a curtain.
    if (!canRide(beat, door(), engineOn) || busy) return;
    doorAtRide = world.door();
    ctx.finale.hold();
    const r = ctx.dispatch({ type: 'DEPART_CONFIRM' });
    if (!r.ok) {
      ctx.finale.release();
      return;
    }
    setBeat('ride');
    ctx.ui.announce(t('depart.riding'));
    if (reduced()) {
      // No camera ride: cut straight to the card.
      ctx.focus.leave();
      return;
    }
    skip.hidden = false;
    skip.focus({ preventScroll: true });
    cine.play(() => {
      rideDone = true;
      cine.cover(true);
      ctx.focus.leave();
    });
  };

  function act(control: Control) {
    if (!active || busy) return;
    const r = report();
    if (control !== controlFor(beat, r)) return;
    if (control === 'sign') {
      const res = ctx.dispatch({ type: 'PREFLIGHT_CONFIRM' });
      if (!res.ok) return;
      ctx.audio.playFx('clunk', { pitch: 1.7, gain: 0.6 });
      ctx.audio.play('confirm');
      card.render(report(), false);
      card.stamp(true);
      say(t('preflight.signed'));
    } else if (control === 'mount') mount();
    else if (control === 'key') turnKey();
    else if (control === 'run') flipRun();
    else if (control === 'start') startEngine();
    else if (control === 'door') openDoor();
    else ride();
  }

  /* ---------- session ---------- */
  const restoreWorld = () => {
    world.reset();
    cockpit.reset();
    bike.root.position.copy(restPos);
    bike.root.rotation.order = restOrder;
    bike.root.quaternion.copy(restQuat);
    if (blob) blob.position.z = blobZ;
    rig.s =
      rig.lean =
      rig.pitch =
      rig.shake =
      rig.kick =
      rig.bump =
      rig.fov =
      rig.rpm =
        0;
    crank.shake = 0;
    if (own) {
      ctx.fov.framing(0);
      ctx.fov.boost(0);
    }
    own = false;
    engine = null;
    engineOn = false;
    latched = false;
    seated = false;
    starterVoice = null;
    doorVoice = null;
  };

  function leave() {
    if (!active) return;
    active = false;
    const wasRide = beat === 'ride';
    busy = false;
    session.end();
    cine.stop();
    // A skip cuts the sound with the picture. A finished ride lets the last chord ring into the card.
    const finished = wasRide && rideDone;
    sound.stopAll(finished ? 0.5 : 0.1, finished);
    restoreWorld();
    card.show(false);
    skip.hidden = true;
    delete root.dataset.depart;
    delete root.dataset.departBeat;
    beat = 'walk';
    if (wasRide) {
      ends++;
      ctx.finale.release();
    }
    // stop() above cleared the ink: after a finished ride put it back and fade it under the end card.
    if (finished && !reduced()) {
      cine.cover(true);
      cine.cover(false, 0.6);
    } else cine.cover(false);
    rideDone = false;
  }

  const open = () => {
    if (active || ctx.store.getState().finaleCommitted) return;
    const r = report();
    line = walkLine(r);
    beat = 'walk';
    const column = columnQuery.matches;
    walkCam = column ? camWalkColumn : camWalk;
    ctx.focus.begin({
      id: SESSION,
      cam: walkCam,
      panel: {
        title: t('preflight.title'),
        instruction: line,
        steps: [],
        // The walk-around page, the seat and the ride have their own layout: no small card.
        mini: false,
        help: t('preflight.help'),
        onBack: () => ctx.focus.leave(),
      },
      onLeave: leave,
    });
    if (ctx.focus.current() !== SESSION) return;
    active = true;
    busy = false;
    session.start();
    setBeat('walk');
    world.preload();
    (column ? ctx.panel.custom : layer).append(card.el);
    card.render(r, true);
    card.show(true);
    ctx.panel.update({ steps: steps() });
    // The panel opened without steps: put the keyboard on the action (or on Back when there is none).
    const first = rootEl.querySelector<HTMLElement>(
      '.cth-focus [data-step="do"]',
    );
    first?.focus({ preventScroll: true });
    ctx.ui.announce(`${t('preflight.title')}. ${line}`);
  };

  chip.addEventListener('click', open, { signal: ac.signal });
  skip.addEventListener(
    'click',
    () => {
      if (!active || beat !== 'ride') return;
      ctx.focus.leave();
    },
    { signal: ac.signal },
  );

  // The saddle is the way in for a player who walks up to the bike.
  const seat = bike.find('seat');
  const seatMeshes: THREE.Mesh[] = [];
  seat?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.isOutline) seatMeshes.push(m);
  });
  const nearEnd = (s: RunState) =>
    s.entered &&
    !s.finaleCommitted &&
    (s.phase === 'pack' || s.phase === 'preflight' || s.phase === 'depart');
  if (seat && seatMeshes.length) {
    const hulls = seatMeshes.map((m) => ctx.kit.addHighlight(m));
    ctx.picker.add({
      id: SESSION,
      meshes: seatMeshes,
      center: seat.getWorldPosition(new THREE.Vector3()),
      label: () => t('preflight.poi'),
      enabled: () => nearEnd(ctx.store.getState()),
      setHighlight(on) {
        for (const h of hulls) h.visible = on;
      },
      onInteract: open,
    });
  }

  ctx.onState((s, e) => {
    const show = nearEnd(s);
    chip.hidden = !show;
    if (show) {
      const r = preflightReport(s, config);
      chipState.textContent = r.ready
        ? t('preflight.chipReady')
        : t('preflight.chipLeft', { count: r.missing.length });
      chip.dataset.ready = String(r.ready);
      world.preload();
    }
    if (active && beat === 'walk' && e && e.type !== 'HINT_SHOWN') {
      const r = preflightReport(s, config);
      card.render(r, false);
      if (e.type !== 'PREFLIGHT_CONFIRM') say(walkLine(r), false);
      else refresh();
    }
  });

  /* ---------- frame ---------- */
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const qRoll = new THREE.Quaternion();
  const fwd = new THREE.Vector3(0, 0, 1);
  ctx.onFrame((dt, time) => {
    if (!active) return;
    session.prune();
    world.frame(time, ctx.tier());
    cine.frame(time);
    const still = reduced();
    rig.kick *= Math.exp(-dt * 6.5);
    rig.bump *= Math.exp(-dt * 10);

    if (beat === 'ride') {
      const pose = ridePose(rig.s);
      bike.root.position.set(restPos.x + pose.x, restPos.y, restPos.z + pose.z);
      bike.root.rotation.set(rig.pitch, pose.yaw, -rig.lean, 'YXZ');
      cockpit.setRoll(rig.s);
      if (blob) blob.position.z = blobZ + pose.z;
    }

    // Bars and mirrors live with the engine: a lump at idle, a buzz on the throttle.
    const run = engineOn
      ? 0.55 + 0.45 * Math.min(1, Math.max(0, (rig.rpm - 900) / 2200))
      : 0;
    // Camera shake has its own setting; reduced motion switches it off as well (and the rest of the ride motion).
    const shaky = !still && ctx.settings().cameraShake;
    const tremble = shaky ? Math.max(run, crank.shake * 1.6) : 0;
    if (seated) cockpit.shiver(tremble, time);

    if (own) {
      bike.root.updateWorldMatrix(true, true);
      view.from.matrixWorld.decompose(pA, qA, scl);
      view.to.matrixWorld.decompose(pB, qB, scl);
      if (view.arc) {
        const k = view.k;
        const a = (1 - k) * (1 - k);
        const b = 2 * k * (1 - k);
        camera.position.set(
          pA.x * a + ARC.x * b + pB.x * k * k,
          pA.y * a + ARC.y * b + pB.y * k * k,
          pA.z * a + ARC.z * b + pB.z * k * k,
        );
      } else camera.position.lerpVectors(pA, pB, view.k);
      camera.quaternion.slerpQuaternions(qA, qB, view.k);
      camera.position.y -= view.dip * 0.035;
      if (!still) {
        const amp = shaky
          ? run * 0.0011 +
            crank.shake * 0.004 +
            rig.shake * 0.0035 +
            rig.kick * 0.011
          : 0;
        camera.position.x += Math.sin(time * 53.1) * amp;
        camera.position.y +=
          Math.sin(time * 71.7 + 1.1) * amp + (shaky ? rig.bump : 0);
        qRoll.setFromAxisAngle(
          fwd,
          Math.sin(time * 39.3) * amp * 0.9 + rig.lean * 0.5,
        );
        camera.quaternion.multiply(qRoll);
      }
      // The runtime owns the FOV (it follows resize, rotation and the setting); the speed kick is added on top.
      ctx.fov.boost(still ? 0 : rig.fov);
    }
  });

  /* ---------- read only probe for the E2E suite ---------- */
  const host = rootEl as HTMLElement & { __cthDepart?: () => DepartProbe };
  host.__cthDepart = () => ({
    beat: active ? beat : 'idle',
    door: world.door(),
    latched: doorClear(door()),
    engine: engineOn,
    seated,
    voices: sound.active(),
    doorAtRide,
    ends,
    bikeZ: bike.root.position.z,
    cinematic: cine.playing(),
    audio: ctx.audio.state(),
  });
  ctx.disposer.add(() => {
    delete host.__cthDepart;
  });
};
