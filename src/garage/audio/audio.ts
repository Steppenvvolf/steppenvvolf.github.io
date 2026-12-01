/*
 * Audio stub: one AudioContext, created only from a user gesture inside the
 * game, with master / music / sfx gain buses and a few procedural one shots.
 * Everything is synthesized, nothing is downloaded. The game is fully
 * playable with this silent or unavailable.
 */

export interface AudioLevels {
  muted: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
}

export type Sfx = 'tick' | 'confirm' | 'page';

export interface GarageAudio {
  /** Call from a real user gesture. Safe to call many times. */
  unlock(): void;
  setLevels(levels: AudioLevels): void;
  play(sfx: Sfx): void;
  /** Placeholder music bed for the stereo: a quiet original two note drone. */
  setMusic(on: boolean): void;
  musicOn(): boolean;
  suspend(): void;
  resume(): void;
  dispose(): void;
  state(): 'off' | 'running' | 'suspended' | 'closed';
}

type Ctor = typeof AudioContext;

export function createAudio(initial: AudioLevels): GarageAudio {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let music: GainNode | null = null;
  let sfx: GainNode | null = null;
  let levels = { ...initial };
  let closed = false;
  let wantMusic = false;
  let held = false;
  let bed: { stop(): void } | null = null;

  const apply = () => {
    if (!ctx || !master || !music || !sfx) return;
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(
      levels.muted ? 0 : levels.masterVolume,
      now,
      0.02,
    );
    music.gain.setTargetAtTime(levels.musicVolume, now, 0.02);
    sfx.gain.setTargetAtTime(levels.sfxVolume, now, 0.02);
  };

  const startBed = () => {
    if (!ctx || !music || bed) return;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.gain.setTargetAtTime(0.12, ctx.currentTime, 0.4);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    const oscs = [82.4, 123.5, 164.8].map((f, i) => {
      const o = ctx!.createOscillator();
      o.type = i === 0 ? 'sawtooth' : 'triangle';
      o.frequency.value = f;
      o.detune.value = i * 4;
      o.connect(filter);
      o.start();
      return o;
    });
    filter.connect(out).connect(music);
    bed = {
      stop() {
        for (const o of oscs) {
          try {
            o.stop();
            o.disconnect();
          } catch {
            /* already stopped */
          }
        }
        filter.disconnect();
        out.disconnect();
      },
    };
  };
  const stopBed = () => {
    bed?.stop();
    bed = null;
  };

  const tone = (
    freq: number,
    dur: number,
    type: OscillatorType,
    gain: number,
    slideTo?: number,
  ) => {
    if (!ctx || !sfx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(sfx);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
  };

  return {
    unlock() {
      if (closed) return;
      if (!ctx) {
        const w = window as unknown as {
          AudioContext?: Ctor;
          webkitAudioContext?: Ctor;
        };
        const C = w.AudioContext ?? w.webkitAudioContext;
        if (!C) return;
        try {
          ctx = new C();
        } catch {
          ctx = null;
          return;
        }
        master = ctx.createGain();
        music = ctx.createGain();
        sfx = ctx.createGain();
        music.connect(master);
        sfx.connect(master);
        master.connect(ctx.destination);
        master.gain.value = levels.muted ? 0 : levels.masterVolume;
        music.gain.value = levels.musicVolume;
        sfx.gain.value = levels.sfxVolume;
        if (wantMusic) startBed();
      }
      if (!held && ctx.state === 'suspended') void ctx.resume().catch(() => {});
    },
    setLevels(next) {
      levels = { ...next };
      apply();
    },
    play(name) {
      if (name === 'tick') tone(880, 0.05, 'square', 0.08);
      else if (name === 'confirm') {
        tone(520, 0.09, 'triangle', 0.2);
        tone(1040, 0.14, 'sine', 0.12);
      } else tone(300, 0.12, 'triangle', 0.12, 180);
    },
    setMusic(on) {
      wantMusic = on;
      if (on) startBed();
      else stopBed();
    },
    musicOn: () => wantMusic,
    suspend() {
      held = true;
      if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => {});
    },
    resume() {
      held = false;
      if (ctx && ctx.state === 'suspended' && !closed)
        void ctx.resume().catch(() => {});
    },
    dispose() {
      if (closed) return;
      closed = true;
      stopBed();
      if (ctx) void ctx.close().catch(() => {});
      ctx = null;
      master = music = sfx = null;
    },
    state() {
      if (closed) return 'closed';
      if (!ctx) return 'off';
      return ctx.state === 'running' ? 'running' : 'suspended';
    },
  };
}
