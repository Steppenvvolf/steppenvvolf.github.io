/*
 * The ride-out: one authored timeline on the game clock. Clutch, a blip of
 * the throttle, first gear, then the bike rolls down its path, over the door
 * track and into the light while the revs climb, a guitar phrase lands as the
 * camera crosses the threshold, the sun flares, and an ink wipe hands over to
 * the end card. The finale is already committed when this starts, so it can
 * be skipped or abandoned at any frame.
 */
import * as THREE from 'three';
import type { FeatureContext } from './api.ts';
import type { TaskSession } from './task-kit/session.ts';
import { dampFactor } from './task-kit/motion.ts';
import type { DepartWorld } from './depart-world.ts';
import { DIAL_KMH, type Cockpit } from './depart-cockpit.ts';
import type { DepartAudio, EngineVoice } from './depart-audio.ts';
import {
  RIDE,
  axleCrossing,
  leanFor,
  rideDistance,
  rideSpeed,
  ridePose,
} from './depart-model.ts';

/** Values the timeline writes and the frame loop of the feature turns into poses. */
export interface RideRig {
  /** Metres along the path. */
  s: number;
  /** Bike lean, radians, positive to the right. */
  lean: number;
  /** Bike pitch, radians, positive nose up. */
  pitch: number;
  /** Continuous camera tremble, 0..1. */
  shake: number;
  /** One-off jolt that the frame loop lets decay, 0..1. */
  kick: number;
  /** Vertical bump of the camera in metres (decays). */
  bump: number;
  /** Degrees added to the field of view. */
  fov: number;
  /** Engine speed the picture shivers to. */
  rpm: number;
}

export interface CinematicDeps {
  ctx: FeatureContext;
  session: TaskSession;
  world: DepartWorld;
  cockpit: Cockpit;
  sound: DepartAudio;
  engine(): EngineVoice | null;
  layer: HTMLElement;
  rig: RideRig;
}

export interface Cinematic {
  /** Seconds from the first frame to the end card. */
  seconds: number;
  /** Start. `done` runs exactly once at the end, never after stop(). */
  play(done: () => void): void;
  /** Kill the timeline and clear the screen effects (skip, leave, dispose). */
  stop(): void;
  playing(): boolean;
  /** Per frame: the flare follows the painted sun. */
  frame(time: number): void;
  /** The black panel that covers the hand-over to the end card. */
  /** Ink over the picture. Off with `fadeS`: the ink fades out instead of cutting (under the end card). */
  cover(on: boolean, fadeS?: number): void;
}

const ROLL_AT = 0.75;
const WIPE = 0.34;

export function createCinematic(d: CinematicDeps): Cinematic {
  const { ctx, session, world, cockpit, sound, rig, layer } = d;
  const { gsap, camera } = ctx;
  const mk = (cls: string) => {
    const e = document.createElement('div');
    e.className = cls;
    e.setAttribute('aria-hidden', 'true');
    layer.append(e);
    return e;
  };
  const vignette = mk('dp-vignette');
  const lines = mk('dp-lines');
  const flare = mk('dp-flare');
  const white = mk('dp-white');
  const ink = mk('dp-ink');
  const fx = {
    lines: 0,
    flare: 0,
    flareScale: 0.5,
    white: 0,
    wipe: 0,
    vignette: 0,
  };
  let live = false;
  let line: ReturnType<TaskSession['tl']> | null = null;
  const sunNdc = new THREE.Vector3();
  let stepped = 0;

  const paint = (time: number) => {
    lines.style.opacity = String(fx.lines);
    if (fx.lines > 0.001) {
      // Comic speed lines are drawn on twos: they jump, they do not glide.
      const tick = Math.floor(time * 14);
      if (tick !== stepped) {
        stepped = tick;
        const a = ((tick * 37) % 9) - 4;
        lines.style.transform = `rotate(${a}deg) scale(${1 + ((tick * 13) % 5) * 0.02})`;
      }
    }
    vignette.style.opacity = String(fx.vignette);
    white.style.opacity = String(fx.white);
    if (fx.flare > 0.001) {
      sunNdc.copy(world.sun).project(camera);
      const w = layer.clientWidth;
      const h = layer.clientHeight;
      const behind = sunNdc.z > 1;
      const x = behind ? w / 2 : (sunNdc.x * 0.5 + 0.5) * w;
      const y = behind ? h * 0.4 : (-sunNdc.y * 0.5 + 0.5) * h;
      flare.style.opacity = String(fx.flare);
      flare.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${fx.flareScale.toFixed(3)})`;
    } else {
      flare.style.opacity = '0';
    }
    if (fx.wipe > 0.001) {
      const a = fx.wipe * 124;
      ink.style.opacity = '1';
      const shape = `polygon(0 0, ${a}% 0, ${a - 20}% 100%, 0 100%)`;
      ink.style.clipPath = shape;
      ink.style.setProperty('-webkit-clip-path', shape);
    } else ink.style.opacity = '0';
  };

  let inkFade: Animation | null = null;
  const clear = () => {
    inkFade?.cancel();
    inkFade = null;
    fx.lines = fx.flare = fx.white = fx.wipe = fx.vignette = 0;
    fx.flareScale = 0.5;
    paint(0);
  };

  const api: Cinematic = {
    seconds: ROLL_AT + RIDE.seconds + 0.12,
    playing: () => live,
    cover(on, fadeS = 0) {
      inkFade?.cancel();
      inkFade = null;
      if (!on && fadeS > 0 && fx.wipe > 0.001 && typeof ink.animate === 'function') {
        // The end card fades in over the ink: a cut to the garage under it read as a flash.
        const a = ink.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fadeS * 1000, easing: 'ease-out' });
        inkFade = a;
        a.onfinish = () => {
          if (inkFade !== a) return;
          inkFade = null;
          a.cancel();
          fx.wipe = 0;
          paint(0);
        };
        return;
      }
      fx.wipe = on ? 1 : 0;
      paint(0);
    },
    frame(time) {
      if (live || fx.wipe > 0) paint(time);
    },
    stop() {
      live = false;
      line?.kill();
      line = null;
      clear();
    },
    play(done) {
      api.stop();
      live = true;
      const eng = d.engine();
      const tl = session.tl('kill');
      line = tl;
      const roll = { p: 0 };
      const hands = { clutch: 0, throttle: 0 };
      const glare = { k: 0 };
      let frontDone = false;
      let rearDone = false;
      let leanNow = 0;
      let leanP = 0;
      const shiftP = 0.726;
      let gear = 1;
      const end = ROLL_AT + RIDE.seconds;

      const setHands = () => {
        cockpit.setClutch(hands.clutch);
        cockpit.setThrottle(hands.throttle);
        eng?.setThrottle(hands.throttle);
      };

      /* clutch in, blip, first gear */
      tl.to(
        hands,
        { clutch: 1, duration: 0.16, ease: 'power2.out', onUpdate: setHands },
        0,
      )
        .to(
          hands,
          {
            throttle: 0.9,
            duration: 0.11,
            ease: 'power2.out',
            onUpdate: setHands,
          },
          0.1,
        )
        .call(
          () => {
            eng?.setRpm(2700, 0.06);
            rig.kick = Math.max(rig.kick, 0.55);
          },
          [],
          0.1,
        )
        .to(rig, { rpm: 2700, duration: 0.14, ease: 'power2.out' }, 0.1)
        .to(
          hands,
          {
            throttle: 0,
            duration: 0.22,
            ease: 'power2.in',
            onUpdate: setHands,
          },
          0.23,
        )
        .call(() => eng?.setRpm(1150, 0.2), [], 0.25)
        .to(rig, { rpm: 1150, duration: 0.4, ease: 'power1.out' }, 0.25)
        .call(
          () => {
            ctx.audio.playFx('clunk', { pitch: 0.82, gain: 0.8 });
            cockpit.setLamp('neutral', false);
            rig.kick = Math.max(rig.kick, 0.3);
          },
          [],
          0.52,
        )
        .to(rig, { pitch: -0.012, duration: 0.07, ease: 'power2.out' }, 0.52)
        .to(
          rig,
          { pitch: 0, duration: 0.3, ease: 'elastic.out(1, 0.45)' },
          0.59,
        )
        /* clutch out, drive */
        .to(
          hands,
          {
            clutch: 0,
            duration: 0.6,
            ease: 'power1.inOut',
            onUpdate: setHands,
          },
          ROLL_AT - 0.05,
        )
        .to(
          hands,
          {
            throttle: 0.45,
            duration: 0.5,
            ease: 'power1.out',
            onUpdate: setHands,
          },
          ROLL_AT,
        )
        .to(
          hands,
          { throttle: 1, duration: 1.6, ease: 'power1.in', onUpdate: setHands },
          ROLL_AT + 1.4,
        )
        .to(
          rig,
          { pitch: 0.02, duration: 0.9, ease: 'power2.out' },
          ROLL_AT + 0.1,
        )
        .to(
          rig,
          { pitch: 0.034, duration: 1.8, ease: 'power1.inOut' },
          ROLL_AT + 2,
        )
        .to(
          roll,
          {
            p: 1,
            duration: RIDE.seconds,
            ease: 'none',
            onUpdate() {
              const s = rideDistance(roll.p);
              const v = rideSpeed(roll.p);
              rig.s = s;
              const pose = ridePose(s);
              // Ease into the bend: the lean arrives over a couple of metres, not in one frame.
              const want = leanFor(v, pose.curvature) * 2.4;
              // dt from the linear roll (0.06 per 60 Hz frame before, twice as fast at 120 Hz).
              const leanDt = Math.max(0, roll.p - leanP) * RIDE.seconds;
              leanP = roll.p;
              leanNow += (want - leanNow) * dampFactor(3.7, leanDt);
              rig.lean = leanNow;
              cockpit.setSteer(leanNow * 0.25);
              if (gear === 1 && roll.p >= shiftP) {
                gear = 2;
                // The shift: the revs fall, the bike nods, the drive comes back.
                eng?.setThrottle(0.1, 0.03);
                rig.kick = Math.max(rig.kick, 0.35);
              }
              const rpm = gear === 1 ? 1150 + v * 560 : 950 + v * 395;
              rig.rpm = rpm;
              eng?.setRpm(
                rpm,
                gear === 2 && roll.p < shiftP + 0.05 ? 0.09 : 0.05,
              );
              cockpit.setNeedle((v * 3.6) / DIAL_KMH);
              rig.fov = 15 * Math.min(1, v / 6.4) ** 1.4;
              rig.shake = 0.18 + 0.4 * Math.min(1, v / 6.5);
              fx.lines = 0.62 * Math.min(1, Math.max(0, (v - 2.2) / 3.6));
              fx.vignette = 0.5 * Math.min(1, v / 5);
              world.setBike(pose.x, pose.z);
              if (!frontDone && s >= axleCrossing(RIDE.frontAxle)) {
                frontDone = true;
                sound.thump(0.9);
                rig.bump = 0.016;
                rig.kick = Math.max(rig.kick, 0.4);
              }
              if (!rearDone && s >= axleCrossing(RIDE.rearAxle)) {
                rearDone = true;
                sound.thump(1);
                rig.bump = 0.02;
                rig.kick = Math.max(rig.kick, 0.45);
              }
            },
          },
          ROLL_AT,
        )
        /* the light: the eye adapts as the door frame passes, then the sun takes the frame */
        .to(
          glare,
          {
            k: 1,
            duration: 1.5,
            ease: 'power2.in',
            onUpdate: () => world.setGlare(0.55 * glare.k),
          },
          2.55,
        )
        .to(
          glare,
          {
            k: 0.2,
            duration: 0.9,
            ease: 'power2.out',
            onUpdate: () => world.setGlare(0.55 * glare.k),
          },
          4.1,
        )
        .call(() => sound.sting(), [], 3.2)
        .to(
          fx,
          { flare: 0.55, flareScale: 0.8, duration: 1.3, ease: 'power1.in' },
          3.5,
        )
        .to(
          fx,
          { flare: 1, flareScale: 2.6, duration: 1.05, ease: 'power2.in' },
          end - 1.2,
        )
        .to(fx, { white: 0.9, duration: 0.5, ease: 'power2.in' }, end - 0.62)
        /* panel: ink across the frame, the engine falls away under the last chord */
        .call(() => eng?.stop(0.7), [], end - WIPE + 0.05)
        .to(
          fx,
          { wipe: 1, duration: WIPE, ease: 'power3.in' },
          end - WIPE + 0.1,
        )
        .call(
          () => {
            if (!live) return;
            live = false;
            line = null;
            // The frame is black: drop the effects under it, keep the cover for the hand-over.
            fx.lines = fx.flare = fx.white = fx.vignette = 0;
            paint(0);
            done();
          },
          [],
          end + 0.12,
        );
    },
  };
  clear();
  return api;
}
