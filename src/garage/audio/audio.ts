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

/** Workshop one shots: ratchet clicks, metal clunk, oil sounds, cap click. */
export type FxName =
  | 'ratchet'
  | 'clunk'
  | 'glug'
  | 'trickle'
  | 'cap'
  | 'slide'
  | 'pop'
  | 'horn'
  | 'hiss'
  | 'relay'
  | 'clack'
  | 'rustle'
  | 'buckle';

/** A held, filtered noise voice (spray hiss). Safe to keep calling after stop(). */
export interface SprayVoice {
  /** 0..1 loudness of the jet, smoothed. */
  setLevel(level: number): void;
  /** Surface under the jet: changes the colour of the hiss. */
  setSurface(surface: 'air' | 'dirt' | 'metal'): void;
  /** Release (short) and free the nodes. */
  stop(): void;
}

/** A held low ventilation hum with a slow wobble. Safe to call after stop(). */
export interface HumVoice {
  /** 0..1 loudness, smoothed. */
  setLevel(level: number): void;
  /** Fade out (short) and free the nodes. */
  stop(): void;
}

export interface GarageAudio {
  /** Call from a real user gesture. Safe to call many times. */
  unlock(): void;
  setLevels(levels: AudioLevels): void;
  play(sfx: Sfx): void;
  /** Procedural workshop sound. `pitch` multiplies every frequency, `gain` scales the level. */
  playFx(fx: FxName, opts?: { pitch?: number; gain?: number }): void;
  /** Start a spray hiss with an attack envelope. Returns null when audio is not running. */
  startSpray(): SprayVoice | null;
  /** Start the drying bay fan hum. Returns null when audio is not running. */
  startHum(): HumVoice | null;
  /** Placeholder music bed for the stereo: a quiet original two note drone. */
  setMusic(on: boolean): void;
  musicOn(): boolean;
  suspend(): void;
  resume(): void;
  dispose(): void;
  state(): 'off' | 'running' | 'suspended' | 'closed';
  /**
   * The running context and its buses, for a feature that builds its own held voices
   * (the engine and the door of the finale). Null while audio is off, suspended or closed.
   * Connect to `sfx` or `music` only, never to the destination, and stop what you start.
   */
  bus(): AudioBus | null;
}

export interface AudioBus {
  ctx: AudioContext;
  sfx: GainNode;
  music: GainNode;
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

  let noiseBuf: AudioBuffer | null = null;
  const noise = (): AudioBuffer | null => {
    if (!ctx) return null;
    if (noiseBuf) return noiseBuf;
    const len = Math.floor(ctx.sampleRate * 1.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    return buf;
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

  /** Short voices for the workshop sounds. Timings are in seconds from now. */
  const voice = (
    kind: 'tone' | 'noise',
    at: number,
    dur: number,
    gain: number,
    freq: number,
    opt: {
      type?: OscillatorType;
      slideTo?: number;
      q?: number;
      filter?: BiquadFilterType;
    } = {},
  ) => {
    if (!ctx || !sfx || ctx.state !== 'running') return;
    const c = ctx;
    const t0 = c.currentTime + at;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let src: OscillatorNode | AudioBufferSourceNode;
    let tail: AudioNode = g;
    const nodes: AudioNode[] = [g];
    if (kind === 'tone') {
      const o = c.createOscillator();
      o.type = opt.type ?? 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (opt.slideTo)
        o.frequency.exponentialRampToValueAtTime(opt.slideTo, t0 + dur);
      o.connect(g);
      src = o;
    } else {
      const buf = noise();
      if (!buf) return;
      const n = c.createBufferSource();
      n.buffer = buf;
      const f = c.createBiquadFilter();
      f.type = opt.filter ?? 'bandpass';
      f.frequency.value = freq;
      f.Q.value = opt.q ?? 1;
      n.connect(f).connect(g);
      nodes.push(f);
      src = n;
    }
    tail.connect(sfx);
    if (kind === 'noise')
      (src as AudioBufferSourceNode).start(t0, Math.random());
    else (src as OscillatorNode).start(t0);
    src.stop(t0 + dur + 0.03);
    src.onended = () => {
      src.disconnect();
      for (const n of nodes) n.disconnect();
    };
    tail = g;
  };
  const RATCHET_BANDS = [2600, 3100, 2300, 3500];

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
    startHum() {
      if (!ctx || !sfx || ctx.state !== 'running') return null;
      const c = ctx;
      const g = c.createGain();
      g.gain.value = 0;
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 340;
      const oscs = [58, 87.5, 116.4].map((f, i) => {
        const o = c.createOscillator();
        o.type = i === 0 ? 'sawtooth' : 'triangle';
        o.frequency.value = f;
        o.detune.value = i * 7;
        o.connect(low);
        o.start();
        return o;
      });
      // Air: quiet looped noise through a narrow band, the fan blades.
      const buf = noise();
      let air: AudioBufferSourceNode | null = null;
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 520;
      band.Q.value = 0.6;
      const airGain = c.createGain();
      airGain.gain.value = 0.35;
      if (buf) {
        air = c.createBufferSource();
        air.buffer = buf;
        air.loop = true;
        air.connect(band).connect(airGain).connect(g);
        air.start();
      }
      // Slow wobble of the fan speed.
      const lfo = c.createOscillator();
      lfo.frequency.value = 0.35;
      const lfoGain = c.createGain();
      lfoGain.gain.value = 40;
      lfo.connect(lfoGain).connect(low.frequency);
      lfo.start();
      low.connect(g).connect(sfx);
      let level = 1;
      let done = false;
      const top = 0.13;
      g.gain.setTargetAtTime(top * level, c.currentTime, 0.35);
      return {
        setLevel(v) {
          level = Math.max(0, Math.min(1, v));
          if (!done) g.gain.setTargetAtTime(top * level, c.currentTime, 0.2);
        },
        stop() {
          if (done) return;
          done = true;
          try {
            g.gain.cancelScheduledValues(c.currentTime);
            g.gain.setTargetAtTime(0, c.currentTime, 0.12);
            const end = c.currentTime + 0.6;
            for (const o of oscs) o.stop(end);
            lfo.stop(end);
            air?.stop(end);
          } catch {
            /* context already closed */
          }
          const first = oscs[0] as OscillatorNode;
          first.onended = () => {
            for (const o of oscs) o.disconnect();
            lfo.disconnect();
            lfoGain.disconnect();
            air?.disconnect();
            band.disconnect();
            airGain.disconnect();
            low.disconnect();
            g.disconnect();
          };
        },
      };
    },
    startSpray() {
      if (!ctx || !sfx || ctx.state !== 'running') return null;
      const buf = noise();
      if (!buf) return null;
      const c = ctx;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 2600;
      band.Q.value = 0.7;
      const low = c.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 7000;
      const g = c.createGain();
      g.gain.value = 0;
      src.connect(band).connect(low).connect(g).connect(sfx);
      src.start();
      g.gain.setTargetAtTime(0.25, c.currentTime, 0.04);
      let level = 1;
      let done = false;
      const colour = {
        air: [2300, 0.6, 1],
        dirt: [1500, 0.9, 1.25],
        metal: [3600, 1.3, 0.85],
      } as const;
      return {
        setLevel(v) {
          level = Math.max(0, Math.min(1, v));
          if (!done) g.gain.setTargetAtTime(0.25 * level, c.currentTime, 0.05);
        },
        setSurface(surface) {
          if (done) return;
          const [f, q, k] = colour[surface];
          band.frequency.setTargetAtTime(f, c.currentTime, 0.05);
          band.Q.setTargetAtTime(q, c.currentTime, 0.05);
          g.gain.setTargetAtTime(0.25 * level * k, c.currentTime, 0.05);
        },
        stop() {
          if (done) return;
          done = true;
          try {
            g.gain.cancelScheduledValues(c.currentTime);
            g.gain.setTargetAtTime(0, c.currentTime, 0.025);
            src.stop(c.currentTime + 0.14);
          } catch {
            /* context already closed */
          }
          src.onended = () => {
            src.disconnect();
            band.disconnect();
            low.disconnect();
            g.disconnect();
          };
        },
      };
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
    playFx(name, opts) {
      const k = opts?.pitch ?? 1;
      const v = opts?.gain ?? 1;
      if (name === 'ratchet') {
        // Four click flavours, each a little off pitch every time (+-3 percent).
        const jitter = 1 + (Math.random() * 2 - 1) * 0.03;
        const band = RATCHET_BANDS[
          Math.floor(Math.random() * RATCHET_BANDS.length)
        ] as number;
        const f = band * jitter * k;
        voice('noise', 0, 0.022, 0.5 * v, f, { q: 6 });
        voice('tone', 0, 0.012, 0.07 * v, 1500 * jitter * k, {
          type: 'square',
        });
        voice('tone', 0.012, 0.03, 0.09 * v, 420 * jitter * k, {
          type: 'triangle',
          slideTo: 300 * k,
        });
      } else if (name === 'clunk') {
        voice('tone', 0, 0.22, 0.4 * v, 160 * k, {
          type: 'triangle',
          slideTo: 58 * k,
        });
        voice('noise', 0, 0.1, 0.35 * v, 750 * k, { q: 1.2 });
        voice('tone', 0.01, 0.34, 0.07 * v, 1180 * k, {
          type: 'sine',
          slideTo: 1120 * k,
        });
      } else if (name === 'glug') {
        voice('tone', 0, 0.16, 0.26 * v, 210 * k, { slideTo: 115 * k });
        voice('tone', 0.02, 0.11, 0.09 * v, 420 * k, { slideTo: 240 * k });
      } else if (name === 'trickle') {
        const f = (2400 + Math.random() * 1600) * k;
        voice('noise', 0, 0.035, 0.1 * v, f, { q: 2, filter: 'highpass' });
        voice('tone', 0, 0.03, 0.035 * v, f * 0.7, { slideTo: f * 1.1 });
      } else if (name === 'cap') {
        voice('tone', 0, 0.02, 0.12 * v, 1900 * k, { type: 'square' });
        voice('tone', 0.045, 0.03, 0.1 * v, 1250 * k, { type: 'square' });
        voice('noise', 0.045, 0.04, 0.18 * v, 1800 * k, { q: 3 });
        voice('tone', 0.05, 0.12, 0.12 * v, 240 * k, {
          type: 'triangle',
          slideTo: 150 * k,
        });
      } else if (name === 'slide') {
        voice('noise', 0, 0.14, 0.2 * v, 520 * k, {
          q: 0.6,
          filter: 'lowpass',
        });
      } else if (name === 'horn') {
        // A short two tone beep, a third apart.
        voice('tone', 0, 0.22, 0.16 * v, 392 * k, { type: 'square' });
        voice('tone', 0, 0.22, 0.12 * v, 494 * k, { type: 'square' });
      } else if (name === 'hiss') {
        voice('noise', 0, 0.2, 0.3 * v, 4200 * k, {
          q: 0.8,
          filter: 'highpass',
        });
        voice('tone', 0.16, 0.05, 0.08 * v, 900 * k, { type: 'triangle' });
      } else if (name === 'clack') {
        // A heavy wall switch: a bright snap, a plastic body knock, a short low rattle.
        voice('tone', 0, 0.012, 0.16 * v, 2600 * k, { type: 'square' });
        voice('noise', 0, 0.035, 0.28 * v, 1700 * k, { q: 3 });
        voice('tone', 0.012, 0.06, 0.2 * v, 320 * k, {
          type: 'triangle',
          slideTo: 190 * k,
        });
        voice('tone', 0.07, 0.014, 0.07 * v, 1500 * k, { type: 'square' });
      } else if (name === 'rustle') {
        // Canvas: two short bands of soft noise, a little off every time.
        const j = 1 + (Math.random() * 2 - 1) * 0.12;
        voice('noise', 0, 0.09, 0.22 * v, 1900 * j * k, { q: 0.7 });
        voice('noise', 0.07, 0.12, 0.16 * v, 1300 * j * k, { q: 0.6 });
        voice('tone', 0.02, 0.1, 0.05 * v, 150 * k, { type: 'triangle', slideTo: 110 * k });
      } else if (name === 'buckle') {
        // A strap buckle: a bright metal click and a leather creak.
        voice('tone', 0, 0.014, 0.16 * v, 3000 * k, { type: 'square' });
        voice('noise', 0, 0.03, 0.26 * v, 2600 * k, { q: 5 });
        voice('tone', 0.035, 0.02, 0.12 * v, 1700 * k, { type: 'square' });
        voice('noise', 0.05, 0.16, 0.1 * v, 700 * k, { q: 2.5 });
      } else if (name === 'relay') {
        // A key switch: a dry click, then a soft thunk.
        voice('tone', 0, 0.012, 0.14 * v, 2100 * k, { type: 'square' });
        voice('noise', 0, 0.03, 0.2 * v, 1400 * k, { q: 4 });
        voice('tone', 0.03, 0.08, 0.14 * v, 210 * k, {
          type: 'triangle',
          slideTo: 130 * k,
        });
      } else {
        voice('tone', 0, 0.07, 0.12 * v, 660 * k, {
          type: 'triangle',
          slideTo: 990 * k,
        });
      }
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
    bus() {
      if (closed || !ctx || !sfx || !music || ctx.state !== 'running') return null;
      return { ctx, sfx, music };
    },
    state() {
      if (closed) return 'closed';
      if (!ctx) return 'off';
      return ctx.state === 'running' ? 'running' : 'suspended';
    },
  };
}
