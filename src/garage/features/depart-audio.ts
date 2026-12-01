/*
 * Sounds of the finale, synthesized on the game's audio buses: the starter,
 * a V-twin that idles with its uneven two-beat and climbs through the revs,
 * the roll-up door motor with its latch, and a short plucked, overdriven
 * guitar phrase for the ride-out. Nothing is downloaded. Every held voice is
 * registered here so leaving, skipping or exiting stops all of them at once.
 */
import type { GarageAudio } from '../audio/audio.ts';
import { FIRING } from './depart-model.ts';

export interface EngineVoice {
  /** Engine speed. `glide` is the time constant of the change in seconds. */
  setRpm(rpm: number, glide?: number): void;
  /** 0 closed .. 1 open: opens the tone and adds bite. */
  setThrottle(v: number, glide?: number): void;
  rpm(): number;
  stop(fade?: number): void;
}

export interface HeldVoice {
  stop(fade?: number): void;
}

export interface DepartAudio {
  /** Starter motor cranking. Stop it at the moment the engine catches. */
  starter(): HeldVoice | null;
  /** The running engine. One at a time: a second call returns the same voice. */
  engine(rpm: number): EngineVoice | null;
  /** Fuel pump prime: a short rising whine. */
  prime(): void;
  /** Door motor for `seconds`, ending in the spin down. */
  door(seconds: number): HeldVoice | null;
  /** The latch dropping and the curtain settling. */
  latch(): void;
  /** Two soft thumps of a wheel over the door track. */
  thump(gain?: number): void;
  /** The guitar phrase. Goes to the music bus. */
  sting(): void;
  /** Stop everything this module started. `keepSting` lets the guitar phrase ring out. */
  stopAll(fade?: number, keepSting?: boolean): void;
  /** Held voices still sounding (for the tests). */
  active(): number;
}

const IDLE_RPM = 900;
const HIGH_RPM = 2800;

function softClip(amount: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

/** A looping buffer of `cycles` engine cycles at a reference speed, every pulse a little different. */
function engineLoop(
  ctx: AudioContext,
  rpm: number,
  cycles: number,
  tone: { thump: number; pipe: number; crack: number; ring: number },
): AudioBuffer {
  const sr = ctx.sampleRate;
  const cycle = (120 / rpm) * sr;
  const len = Math.round(cycle * cycles);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  // Deterministic wobble: the same engine every time, never a machine gun.
  let seed = 7919;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let c = 0; c < cycles; c++) {
    for (let k = 0; k < FIRING.length; k++) {
      const at = Math.round(
        (c + (FIRING[k] as number) + (rnd() - 0.5) * 0.012) * cycle,
      );
      const amp = (k === 0 ? 1 : 0.86) * (0.9 + rnd() * 0.2);
      const f1 = tone.thump * (k === 0 ? 1 : 0.91) * (0.98 + rnd() * 0.04);
      const f2 = tone.pipe * (k === 0 ? 1 : 1.13);
      const n = Math.round(sr * tone.ring * 6);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const attack = Math.min(1, i / (sr * 0.0015));
        lp += (rnd() * 2 - 1 - lp) * 0.35;
        const v =
          Math.exp(-t / tone.ring) * Math.sin(2 * Math.PI * f1 * t) +
          0.5 *
            Math.exp(-t / (tone.ring * 0.6)) *
            Math.sin(2 * Math.PI * f2 * t + 0.6) +
          tone.crack * Math.exp(-t / (tone.ring * 0.22)) * lp;
        d[(at + i + len * 4) % len] += v * amp * attack * 0.5;
      }
    }
  }
  return buf;
}

/** Karplus-Strong string added into `out` at `at` seconds. */
function pluck(
  out: Float32Array,
  sr: number,
  at: number,
  freq: number,
  dur: number,
  amp: number,
  bright: number,
) {
  const n = Math.max(2, Math.round(sr / freq));
  const line = new Float32Array(n);
  let seed = Math.round(freq * 131) + 17;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  let prev = 0;
  for (let i = 0; i < n; i++) {
    // A pick, not white noise: low passed so the attack has body.
    prev += (rnd() * 2 - 1 - prev) * bright;
    line[i] = prev;
  }
  const start = Math.round(at * sr);
  const total = Math.min(out.length - start, Math.round(dur * sr));
  const release = Math.round(0.04 * sr);
  const loss = Math.pow(0.001, 1 / (freq * Math.max(0.2, dur) * 1.6));
  let p = 0;
  for (let i = 0; i < total; i++) {
    const cur = line[p] as number;
    const nxt = line[(p + 1) % n] as number;
    line[p] = (cur + nxt) * 0.5 * loss;
    p = (p + 1) % n;
    const tail = i > total - release ? (total - i) / release : 1;
    out[start + i] = (out[start + i] as number) + cur * amp * tail;
  }
}

/** The ride-out phrase: three low notes walking up, then a ringing fifth. */
function stingBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.round(sr * 3.6);
  const dry = new Float32Array(len);
  const E2 = 82.41;
  const step = 0.2;
  pluck(dry, sr, 0, E2, 0.19, 0.9, 0.55);
  pluck(dry, sr, step, E2, 0.17, 0.7, 0.5);
  pluck(dry, sr, step * 2, E2 * 1.189, 0.19, 0.85, 0.55);
  pluck(dry, sr, step * 3, E2 * 1.335, 0.26, 0.9, 0.6);
  const hit = step * 4 + 0.07;
  // Open fifth with the octave, each string doubled a few cents apart.
  for (const [mul, amp] of [
    [1, 0.8],
    [1.498, 0.62],
    [2, 0.6],
    [2.997, 0.4],
    [4, 0.3],
  ] as const) {
    pluck(dry, sr, hit, E2 * mul, 2.6, amp, 0.7);
    pluck(dry, sr, hit + 0.006, E2 * mul * 1.004, 2.6, amp * 0.7, 0.6);
  }
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  // Overdrive, then a small speaker: two one pole low passes and a high pass.
  let a = 0;
  let b = 0;
  let hp = 0;
  let last = 0;
  const cut = 1 - Math.exp((-2 * Math.PI * 3400) / sr);
  const hpk = Math.exp((-2 * Math.PI * 90) / sr);
  for (let i = 0; i < len; i++) {
    const x = Math.tanh((dry[i] as number) * 5.5) * 0.6;
    a += (x - a) * cut;
    b += (a - b) * cut;
    hp = hpk * (hp + b - last);
    last = b;
    const fade = i > len - sr * 0.5 ? (len - i) / (sr * 0.5) : 1;
    out[i] = hp * fade;
  }
  return buf;
}

export function createDepartAudio(audio: GarageAudio): DepartAudio {
  const held = new Set<HeldVoice>();
  let engineVoice: EngineVoice | null = null;
  let loops: {
    ctx: AudioContext;
    idle: AudioBuffer;
    high: AudioBuffer;
  } | null = null;
  let noiseBuf: { ctx: AudioContext; buf: AudioBuffer } | null = null;
  let sting: { ctx: AudioContext; buf: AudioBuffer } | null = null;
  let stingVoice: HeldVoice | null = null;

  const noise = (ctx: AudioContext) => {
    if (noiseBuf && noiseBuf.ctx === ctx) return noiseBuf.buf;
    const len = Math.floor(ctx.sampleRate * 1.3);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let seed = 4219;
    for (let i = 0; i < len; i++) {
      seed = (seed * 16807) % 2147483647;
      d[i] = (seed / 2147483647) * 2 - 1;
    }
    noiseBuf = { ctx, buf };
    return buf;
  };

  /** One short burst (click, thump, rattle tick) on a bus. */
  const burst = (
    ctx: AudioContext,
    dest: AudioNode,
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
  ): AudioScheduledSourceNode => {
    const t0 = ctx.currentTime + at;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const nodes: AudioNode[] = [g];
    let src: AudioScheduledSourceNode;
    if (kind === 'tone') {
      const o = ctx.createOscillator();
      o.type = opt.type ?? 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (opt.slideTo)
        o.frequency.exponentialRampToValueAtTime(opt.slideTo, t0 + dur);
      o.connect(g);
      o.start(t0);
      src = o;
    } else {
      const n = ctx.createBufferSource();
      n.buffer = noise(ctx);
      const f = ctx.createBiquadFilter();
      f.type = opt.filter ?? 'bandpass';
      f.frequency.value = freq;
      f.Q.value = opt.q ?? 1;
      n.connect(f).connect(g);
      nodes.push(f);
      n.start(t0, (at * 7.3) % 1);
      src = n;
    }
    g.connect(dest);
    src.stop(t0 + dur + 0.03);
    src.onended = () => {
      src.disconnect();
      for (const n of nodes) n.disconnect();
    };
    return src;
  };

  const register = (stop: (fade: number) => void): HeldVoice => {
    let done = false;
    const v: HeldVoice = {
      stop(fade = 0.08) {
        if (done) return;
        done = true;
        held.delete(v);
        try {
          stop(fade);
        } catch {
          /* the context is already closed */
        }
      },
    };
    held.add(v);
    return v;
  };

  const api: DepartAudio = {
    starter() {
      const bus = audio.bus();
      if (!bus) return null;
      const { ctx, sfx } = bus;
      const now = ctx.currentTime;
      const out = ctx.createGain();
      out.gain.value = 0;
      out.gain.setTargetAtTime(1, now, 0.02);
      // The motor: two saws a few hertz apart through a nasal band.
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 760;
      band.Q.value = 1.4;
      const motor = ctx.createGain();
      motor.gain.value = 0.2;
      const saws = [212, 217, 424].map((f, i) => {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f * 0.72, now);
        // The motor drags under load, then spins up as the crank frees.
        o.frequency.exponentialRampToValueAtTime(f, now + 0.25);
        o.frequency.exponentialRampToValueAtTime(f * 1.16, now + 1.2);
        const g = ctx.createGain();
        g.gain.value = i === 2 ? 0.35 : 1;
        o.connect(g).connect(band);
        o.start(now);
        return o;
      });
      band.connect(motor).connect(out);
      // Reduction gear: a thin bright rasp.
      const rasp = ctx.createBufferSource();
      rasp.buffer = noise(ctx);
      rasp.loop = true;
      const raspBand = ctx.createBiquadFilter();
      raspBand.type = 'bandpass';
      raspBand.frequency.value = 2700;
      raspBand.Q.value = 2.2;
      const raspGain = ctx.createGain();
      raspGain.gain.value = 0.07;
      rasp.connect(raspBand).connect(raspGain).connect(out);
      rasp.start(now);
      // Compression strokes load the motor: the whir pulses and the crank thumps.
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(5.2, now);
      lfo.frequency.linearRampToValueAtTime(8.5, now + 1.1);
      const depth = ctx.createGain();
      depth.gain.value = 0.35;
      lfo.connect(depth).connect(out.gain);
      lfo.start(now);
      const thumps: AudioScheduledSourceNode[] = [];
      for (let i = 0; i < 9; i++) {
        const at = 0.1 + i * 0.15 - i * i * 0.004;
        thumps.push(
          burst(ctx, out, 'tone', at, 0.09, i % 2 ? 0.2 : 0.28, 68, {
            type: 'triangle',
            slideTo: 44,
          }),
        );
      }
      out.connect(sfx);
      return register((fade) => {
        const t = ctx.currentTime;
        out.gain.cancelScheduledValues(t);
        out.gain.setTargetAtTime(0, t, fade / 3);
        const end = t + fade + 0.05;
        for (const o of saws) o.stop(end);
        lfo.stop(end);
        rasp.stop(end);
        for (const s of thumps) {
          try {
            s.stop(end);
          } catch {
            /* already ended */
          }
        }
        rasp.onended = () => {
          for (const n of [
            ...saws,
            lfo,
            depth,
            rasp,
            raspBand,
            raspGain,
            band,
            motor,
            out,
          ])
            n.disconnect();
        };
      });
    },

    engine(startRpm) {
      if (engineVoice) return engineVoice;
      const bus = audio.bus();
      if (!bus) return null;
      const { ctx, sfx } = bus;
      if (!loops || loops.ctx !== ctx) {
        loops = {
          ctx,
          idle: engineLoop(ctx, IDLE_RPM, 8, {
            thump: 58,
            pipe: 141,
            crack: 0.5,
            ring: 0.026,
          }),
          high: engineLoop(ctx, HIGH_RPM, 16, {
            thump: 92,
            pipe: 236,
            crack: 0.9,
            ring: 0.011,
          }),
        };
      }
      const now = ctx.currentTime;
      const out = ctx.createGain();
      out.gain.value = 0;
      out.gain.setTargetAtTime(0.5, now, 0.03);
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 620;
      tone.Q.value = 0.7;
      const drive = ctx.createWaveShaper();
      drive.curve = softClip(2.4);
      const mk = (buf: AudioBuffer) => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(g).connect(drive);
        src.start(now);
        return { src, g };
      };
      const idle = mk(loops.idle);
      const high = mk(loops.high);
      // Valve train and intake: a band of noise that grows with the revs.
      const air = ctx.createBufferSource();
      air.buffer = noise(ctx);
      air.loop = true;
      const airBand = ctx.createBiquadFilter();
      airBand.type = 'bandpass';
      airBand.frequency.value = 1500;
      airBand.Q.value = 0.8;
      const airGain = ctx.createGain();
      airGain.gain.value = 0;
      air.connect(airBand).connect(airGain).connect(out);
      air.start(now);
      // Body under the pulses: a sine at the pulse rate, felt more than heard.
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      const subGain = ctx.createGain();
      subGain.gain.value = 0.22;
      sub.connect(subGain).connect(out);
      sub.start(now);
      drive.connect(tone).connect(out);
      out.connect(sfx);

      let rpm = startRpm;
      let throttle = 0;
      let dead = false;
      const apply = (glide: number) => {
        if (dead) return;
        const t = ctx.currentTime;
        const mix = Math.min(1, Math.max(0, (rpm - 1050) / 1500));
        idle.src.playbackRate.setTargetAtTime(rpm / IDLE_RPM, t, glide);
        high.src.playbackRate.setTargetAtTime(rpm / HIGH_RPM, t, glide);
        idle.g.gain.setTargetAtTime(Math.cos((mix * Math.PI) / 2), t, glide);
        high.g.gain.setTargetAtTime(
          Math.sin((mix * Math.PI) / 2) * 0.9,
          t,
          glide,
        );
        sub.frequency.setTargetAtTime((rpm / 120) * 2, t, glide);
        subGain.gain.setTargetAtTime(0.24 - mix * 0.14, t, glide);
        tone.frequency.setTargetAtTime(
          560 + rpm * 0.32 + throttle * 2300,
          t,
          glide,
        );
        airGain.gain.setTargetAtTime(
          0.012 + mix * 0.05 + throttle * 0.05,
          t,
          glide,
        );
        airBand.frequency.setTargetAtTime(1200 + rpm * 0.35, t, glide);
        out.gain.setTargetAtTime(
          0.46 + throttle * 0.2 + mix * 0.08,
          t,
          Math.max(0.03, glide),
        );
      };
      apply(0.01);
      const reg = register((fade) => {
        dead = true;
        engineVoice = null;
        const t = ctx.currentTime;
        out.gain.cancelScheduledValues(t);
        out.gain.setTargetAtTime(0, t, fade / 3);
        const end = t + fade + 0.05;
        idle.src.stop(end);
        high.src.stop(end);
        air.stop(end);
        sub.stop(end);
        idle.src.onended = () => {
          for (const n of [
            idle.src,
            idle.g,
            high.src,
            high.g,
            air,
            airBand,
            airGain,
            sub,
            subGain,
            drive,
            tone,
            out,
          ])
            n.disconnect();
        };
      });
      engineVoice = {
        setRpm(next, glide = 0.12) {
          rpm = Math.max(300, next);
          apply(glide);
        },
        setThrottle(v, glide = 0.08) {
          throttle = Math.min(1, Math.max(0, v));
          apply(glide);
        },
        rpm: () => rpm,
        stop: (fade) => reg.stop(fade),
      };
      return engineVoice;
    },

    prime() {
      const bus = audio.bus();
      if (!bus) return;
      burst(bus.ctx, bus.sfx, 'tone', 0, 0.55, 0.045, 380, {
        type: 'triangle',
        slideTo: 640,
      });
      burst(bus.ctx, bus.sfx, 'noise', 0, 0.5, 0.03, 3200, { q: 3 });
    },

    door(seconds) {
      const bus = audio.bus();
      if (!bus) return null;
      const { ctx, sfx } = bus;
      const now = ctx.currentTime;
      const out = ctx.createGain();
      out.gain.value = 0;
      out.gain.setTargetAtTime(1, now, 0.05);
      out.gain.setTargetAtTime(0, now + seconds, 0.07);
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 820;
      const hum = [96, 144.5, 192].map((f, i) => {
        const o = ctx.createOscillator();
        o.type = i === 1 ? 'triangle' : 'sawtooth';
        o.frequency.setValueAtTime(f * 0.5, now);
        o.frequency.exponentialRampToValueAtTime(f, now + 0.22);
        o.frequency.setValueAtTime(f, now + seconds - 0.05);
        o.frequency.exponentialRampToValueAtTime(f * 0.55, now + seconds + 0.3);
        const g = ctx.createGain();
        g.gain.value = i === 0 ? 0.11 : 0.05;
        o.connect(g).connect(low);
        o.start(now);
        o.stop(now + seconds + 0.45);
        return o;
      });
      // Gearbox whine above the hum.
      const whine = ctx.createOscillator();
      whine.type = 'triangle';
      whine.frequency.setValueAtTime(380, now);
      whine.frequency.exponentialRampToValueAtTime(690, now + 0.3);
      whine.frequency.setValueAtTime(690, now + seconds - 0.05);
      whine.frequency.exponentialRampToValueAtTime(330, now + seconds + 0.3);
      const whineGain = ctx.createGain();
      whineGain.gain.value = 0.022;
      whine.connect(whineGain).connect(out);
      whine.start(now);
      whine.stop(now + seconds + 0.45);
      low.connect(out);
      out.connect(sfx);
      // Slats over the guides: a dry rattle, a little uneven, at the pace of the curtain.
      const ticks: AudioScheduledSourceNode[] = [];
      let seed = 97;
      for (let t = 0.12; t < seconds - 0.03; t += 0.082) {
        seed = (seed * 16807) % 2147483647;
        const r = seed / 2147483647;
        ticks.push(
          burst(
            ctx,
            out,
            'noise',
            t + r * 0.018,
            0.03,
            0.05 + r * 0.06,
            1700 + r * 1500,
            { q: 3.5 },
          ),
        );
      }
      return register((fade) => {
        const t = ctx.currentTime;
        out.gain.cancelScheduledValues(t);
        out.gain.setTargetAtTime(0, t, fade / 3);
        const end = t + fade + 0.05;
        for (const s of [...hum, whine, ...ticks]) {
          try {
            s.stop(end);
          } catch {
            /* already ended */
          }
        }
        (hum[0] as OscillatorNode).onended = () => {
          for (const n of [...hum, whine, whineGain, low, out]) n.disconnect();
        };
      });
    },

    latch() {
      const bus = audio.bus();
      if (!bus) return;
      const { ctx, sfx } = bus;
      burst(ctx, sfx, 'tone', 0, 0.2, 0.42, 150, {
        type: 'triangle',
        slideTo: 52,
      });
      burst(ctx, sfx, 'noise', 0, 0.07, 0.3, 900, { q: 1.4 });
      burst(ctx, sfx, 'tone', 0.004, 0.5, 0.05, 1240, { slideTo: 1190 });
      burst(ctx, sfx, 'tone', 0.004, 0.36, 0.035, 1863, { slideTo: 1800 });
      // The curtain settles against the stops.
      burst(ctx, sfx, 'noise', 0.11, 0.05, 0.1, 2300, { q: 3 });
      burst(ctx, sfx, 'noise', 0.19, 0.04, 0.05, 2700, { q: 3 });
    },

    thump(gain = 1) {
      const bus = audio.bus();
      if (!bus) return;
      burst(bus.ctx, bus.sfx, 'tone', 0, 0.13, 0.3 * gain, 96, {
        type: 'triangle',
        slideTo: 48,
      });
      burst(bus.ctx, bus.sfx, 'noise', 0, 0.05, 0.14 * gain, 620, { q: 1.2 });
    },

    sting() {
      const bus = audio.bus();
      if (!bus) return;
      const { ctx, music } = bus;
      if (!sting || sting.ctx !== ctx) sting = { ctx, buf: stingBuffer(ctx) };
      const src = ctx.createBufferSource();
      src.buffer = sting.buf;
      const g = ctx.createGain();
      g.gain.value = 0.34;
      src.connect(g).connect(music);
      src.start();
      const v = register((fade) => {
        const t = ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setTargetAtTime(0, t, fade / 3);
        src.stop(t + fade + 0.05);
      });
      stingVoice = v;
      src.onended = () => {
        held.delete(v);
        if (stingVoice === v) stingVoice = null;
        src.disconnect();
        g.disconnect();
      };
    },

    stopAll(fade = 0.08, keepSting = false) {
      for (const v of [...held])
        if (!(keepSting && v === stingVoice)) v.stop(fade);
      engineVoice = null;
    },
    active: () => held.size,
  };
  return api;
}
