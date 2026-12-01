/*
 * Visuals of the wash: the dirt overlays that sit on the wash zone meshes, the
 * water jet, the pooled mist and drop particles, sparkles and the floor puddle.
 * Everything is allocated once, registered with the disposer and driven by the
 * feature each frame. No allocation in the frame path.
 */
import * as THREE from 'three';
import type { Disposer } from '../core/disposal.ts';
import { makeDirtTemplate, paintClean, rebuildMask } from './wash-math.ts';
import type { DirtLook } from './wash-math.ts';

export const MASK_SIZE = 128;

/* ---------- dirt overlay ---------- */

const DIRT_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying float vH;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vH = (modelMatrix * vec4(position, 1.0)).y;
  gl_Position = projectionMatrix * mv;
}
`;

// R = dirt left, G = wet sheen, B = dark splatter left, A = kind (0 dust film .. 1 wet mud).
const DIRT_FRAG = /* glsl */ `
uniform sampler2D uMask;
uniform float uReveal;
uniform float uWet;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying float vH;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec4 m = texture2D(uMask, vUv);
  float keep = 1.0;
  float edge = 0.0;
  if (uReveal > 0.001) {
    // Water rinses top to bottom, with a ragged front and a bright wet line on it.
    float coord = clamp((1.15 - vH) / 0.85, 0.0, 1.0) + (hash(floor(vUv * 36.0)) - 0.5) * 0.12;
    float hi = uReveal * 1.35 - 0.1;
    keep = smoothstep(hi - 0.2, hi, coord);
    edge = keep * (1.0 - keep) * 4.0;
  }
  float low = 1.0 - smoothstep(0.1, 1.1, vH);
  float cover = m.r * keep;
  float dark = m.b * keep;
  float kind = m.a;
  float grain = hash(floor(vUv * 300.0));
  vec3 dust = vec3(0.66, 0.62, 0.54);
  vec3 grime = vec3(0.17, 0.145, 0.12);
  vec3 mud = mix(vec3(0.2, 0.125, 0.07), vec3(0.34, 0.23, 0.13), grain * 0.5 + low * 0.15);
  vec3 col = mix(dust, mix(grime, mud, smoothstep(0.55, 0.95, kind)), smoothstep(0.15, 0.6, kind));
  col = mix(col, vec3(0.07, 0.045, 0.03), dark * 0.85);
  vec3 n = normalize(vN);
  float ndl = clamp(dot(n, normalize(vec3(0.3, 0.8, 0.5))) * 0.5 + 0.5, 0.0, 1.0);
  col *= 0.55 + 0.45 * ndl;
  float a = cover * mix(0.6, 0.95, smoothstep(0.1, 0.7, kind));
  a = clamp(max(a, dark * 0.95), 0.0, 0.95);
  float fres = pow(1.0 - abs(dot(n, normalize(vV))), 2.0);
  float wet = max(m.g, 1.0 - keep) * uWet;
  float bead = step(0.985, hash(floor(vUv * 140.0))) * m.g * uWet;
  float s = wet * (1.0 - a) * (0.05 + 0.3 * fres) + edge * 0.5 * (1.0 - a * 0.6) + bead * 0.5;
  vec3 sheen = vec3(0.78, 0.9, 1.0);
  float outA = a + s;
  if (outA < 0.004) discard;
  gl_FragColor = vec4((col * a + sheen * s) / max(outA, 0.0001), outA);
}
`;

export interface DirtZone {
  zone: string;
  overlay: THREE.Mesh;
  mask: Uint8Array;
  template: Uint8Array;
  /** Rebuild the mask from a saved bitset (clean cells lose dirt, gain sheen). */
  rebuild(bytes: Uint8Array, res: number): void;
  /** Wipe a soft footprint. Marks the texture for upload. */
  paint(u: number, v: number, ru: number, rv: number): void;
  /** Upload when something changed. At most once per call. */
  commit(): void;
  setReveal(k: number): void;
  setWet(k: number): void;
  /** Hide the overlay (a clean, dry zone draws nothing) or show it again. */
  setShown(on: boolean): void;
  isDirty(): boolean;
}

export function createDirtZone(
  zone: string,
  source: THREE.Mesh,
  seed: number,
  disposer: Disposer,
  look?: DirtLook,
): DirtZone {
  const template = makeDirtTemplate(MASK_SIZE, seed, look);
  const mask = template.slice();
  const tex = disposer.track(
    new THREE.DataTexture(
      mask,
      MASK_SIZE,
      MASK_SIZE,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    ),
  );
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  const mat = disposer.track(
    new THREE.ShaderMaterial({
      uniforms: {
        uMask: { value: tex },
        uReveal: { value: 0 },
        uWet: { value: 1 },
      },
      vertexShader: DIRT_VERT,
      fragmentShader: DIRT_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: false,
    }),
  );
  const overlay = new THREE.Mesh(source.geometry, mat);
  overlay.name = `dirt_${zone}`;
  overlay.renderOrder = 2;
  overlay.castShadow = false;
  overlay.receiveShadow = false;
  overlay.userData.isOverlay = true;
  overlay.userData.warmup = true;
  overlay.raycast = () => {};
  source.add(overlay);
  let dirty = false;
  return {
    zone,
    overlay,
    mask,
    template,
    rebuild(bytes, res) {
      rebuildMask(mask, MASK_SIZE, bytes, res, template, 1);
      dirty = true;
    },
    paint(u, v, ru, rv) {
      if (paintClean(mask, MASK_SIZE, u, v, ru * 1.15, rv * 1.15, 1))
        dirty = true;
    },
    commit() {
      if (!dirty) return;
      dirty = false;
      tex.needsUpdate = true;
    },
    setReveal(k) {
      mat.uniforms.uReveal!.value = k;
    },
    setWet(k) {
      mat.uniforms.uWet!.value = k;
    },
    setShown(on) {
      overlay.visible = on;
    },
    isDirty: () => dirty,
  };
}

/* ---------- textures drawn once ---------- */

function canvasTexture(
  size: [number, number],
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
  disposer: Disposer,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size[0];
  c.height = size[1];
  const g = c.getContext('2d');
  if (g) draw(g, size[0], size[1]);
  const tex = disposer.track(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------- water jet ---------- */

export interface Jet {
  mesh: THREE.Mesh;
  /** Place the jet between two world points. k = strength 0..1 (0 hides it). */
  update(
    tip: THREE.Vector3,
    end: THREE.Vector3,
    k: number,
    scroll: number,
  ): void;
}

export function createJet(scene: THREE.Scene, disposer: Disposer): Jet {
  const streaks = canvasTexture(
    [64, 256],
    (g, w, h) => {
      g.clearRect(0, 0, w, h);
      let seed = 7;
      const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < 38; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const len = 20 + rnd() * 90;
        const a = 0.25 + rnd() * 0.6;
        const grad = g.createLinearGradient(0, y, 0, y + len);
        grad.addColorStop(0, `rgba(255,255,255,0)`);
        grad.addColorStop(0.5, `rgba(255,255,255,${a})`);
        grad.addColorStop(1, `rgba(255,255,255,0)`);
        g.fillStyle = grad;
        g.fillRect(x, y, 1 + rnd() * 3, len);
      }
      // Soft body so the jet reads as a volume, with fading edges.
      const body = g.createLinearGradient(0, 0, w, 0);
      body.addColorStop(0, 'rgba(190,225,245,0)');
      body.addColorStop(0.5, 'rgba(190,225,245,0.35)');
      body.addColorStop(1, 'rgba(190,225,245,0)');
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = body;
      g.fillRect(0, 0, w, h);
    },
    disposer,
  );
  streaks.wrapS = THREE.RepeatWrapping;
  streaks.wrapT = THREE.RepeatWrapping;
  streaks.repeat.set(1, 3);
  // Narrow at the lance, wider at the hit: a gentle fan, not a laser.
  const geo = disposer.track(
    new THREE.CylinderGeometry(0.06, 0.006, 1, 10, 1, true),
  );
  const mat = disposer.track(
    new THREE.MeshBasicMaterial({
      map: streaks,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
      color: 0xd6ecf7,
      toneMapped: false,
      fog: false,
    }),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'wash_jet';
  mesh.userData.warmup = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  mesh.raycast = () => {};
  scene.add(mesh);
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  return {
    mesh,
    update(tip, end, k, scroll) {
      if (k < 0.02) {
        mesh.visible = false;
        return;
      }
      dir.subVectors(end, tip);
      const len = dir.length();
      if (len < 1e-3) {
        mesh.visible = false;
        return;
      }
      dir.divideScalar(len);
      mesh.visible = true;
      mesh.position.addVectors(tip, end).multiplyScalar(0.5);
      // The wide end (+Y) sits on the hit point.
      mesh.quaternion.setFromUnitVectors(up, dir);
      mesh.scale.set(0.5 + 0.5 * k, len, 0.5 + 0.5 * k);
      mat.opacity = 0.62 * k;
      streaks.offset.y = scroll;
      streaks.repeat.y = Math.max(1, len * 1.2);
    },
  };
}

/* ---------- pooled point sprites ---------- */

const POINT_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
uniform float uScale;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = max(1.0, aSize * uScale / max(0.1, -mv.z));
  vA = aAlpha;
  gl_Position = projectionMatrix * mv;
}
`;

const POINT_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
varying float vA;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  float a = t.a * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

export type ParticleKind = 'mist' | 'drop' | 'drip' | 'spark';

export interface ParticlePool {
  points: THREE.Points;
  capacity: number;
  /** Emit one particle. Returns false when the pool is full (the particle is dropped). */
  emit(
    kind: ParticleKind,
    p: THREE.Vector3,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
  ): boolean;
  update(dt: number): void;
  setScale(pixelsPerUnit: number): void;
  alive(): number;
  clear(): void;
}

export function createParticlePool(
  scene: THREE.Scene,
  disposer: Disposer,
  capacity: number,
  o: { additive: boolean; color: number; star: boolean },
): ParticlePool {
  const pos = new Float32Array(capacity * 3);
  const vel = new Float32Array(capacity * 3);
  const life = new Float32Array(capacity);
  const maxLife = new Float32Array(capacity);
  const size0 = new Float32Array(capacity);
  const kind = new Uint8Array(capacity);
  const sizes = new Float32Array(capacity);
  const alphas = new Float32Array(capacity);
  const geo = disposer.track(new THREE.BufferGeometry());
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage),
  );
  geo.setAttribute(
    'aSize',
    new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage),
  );
  geo.setAttribute(
    'aAlpha',
    new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage),
  );
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 50);
  const map = canvasTexture(
    [64, 64],
    (g, w, h) => {
      g.clearRect(0, 0, w, h);
      if (o.star) {
        g.translate(w / 2, h / 2);
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, w / 2);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(0.25, 'rgba(255,255,255,0.5)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.fillRect(-w / 2, -h / 2, w, h);
        g.fillStyle = 'rgba(255,255,255,0.95)';
        for (let i = 0; i < 2; i++) {
          g.rotate((Math.PI / 2) * i + (i ? 0 : 0));
          g.beginPath();
          g.moveTo(0, -w * 0.48);
          g.lineTo(w * 0.04, -w * 0.04);
          g.lineTo(w * 0.48, 0);
          g.lineTo(w * 0.04, w * 0.04);
          g.lineTo(0, w * 0.48);
          g.lineTo(-w * 0.04, w * 0.04);
          g.lineTo(-w * 0.48, 0);
          g.lineTo(-w * 0.04, -w * 0.04);
          g.closePath();
          g.fill();
        }
      } else {
        const grad = g.createRadialGradient(
          w / 2,
          h / 2,
          0,
          w / 2,
          h / 2,
          w / 2,
        );
        grad.addColorStop(0, 'rgba(255,255,255,0.95)');
        grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
      }
    },
    disposer,
  );
  const mat = disposer.track(
    new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: map },
        uColor: { value: new THREE.Color(o.color) },
        uScale: { value: 400 },
      },
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
    }),
  );
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;
  points.userData.warmup = true;
  points.visible = false;
  points.raycast = () => {};
  scene.add(points);
  let cursor = 0;
  let live = 0;
  const attrPos = geo.getAttribute('position') as THREE.BufferAttribute;
  const attrSize = geo.getAttribute('aSize') as THREE.BufferAttribute;
  const attrAlpha = geo.getAttribute('aAlpha') as THREE.BufferAttribute;
  const KIND = { mist: 0, drop: 1, drip: 2, spark: 3 } as const;
  return {
    points,
    capacity,
    emit(k, p, vx, vy, vz, l, size) {
      // Find a free slot starting at the cursor. Never grows, never allocates.
      for (let n = 0; n < capacity; n++) {
        const i = (cursor + n) % capacity;
        if (life[i]! > 0) continue;
        cursor = (i + 1) % capacity;
        pos[i * 3] = p.x;
        pos[i * 3 + 1] = p.y;
        pos[i * 3 + 2] = p.z;
        vel[i * 3] = vx;
        vel[i * 3 + 1] = vy;
        vel[i * 3 + 2] = vz;
        life[i] = l;
        maxLife[i] = l;
        size0[i] = size;
        kind[i] = KIND[k];
        live++;
        points.visible = true;
        return true;
      }
      return false;
    },
    update(dt) {
      if (live === 0) return;
      let any = 0;
      for (let i = 0; i < capacity; i++) {
        const l = life[i]!;
        if (l <= 0) {
          alphas[i] = 0;
          sizes[i] = 0;
          continue;
        }
        const nl = l - dt;
        if (nl <= 0) {
          life[i] = 0;
          alphas[i] = 0;
          sizes[i] = 0;
          live--;
          continue;
        }
        life[i] = nl;
        any++;
        const t = 1 - nl / maxLife[i]!;
        const kd = kind[i]!;
        const damp = kd === 0 ? 0.92 : kd === 3 ? 0.96 : 1;
        vel[i * 3] = vel[i * 3]! * Math.pow(damp, dt * 60);
        vel[i * 3 + 1] =
          vel[i * 3 + 1]! * Math.pow(damp, dt * 60) +
          (kd === 0 ? 0.25 : kd === 3 ? -0.6 : -4.2) * dt;
        vel[i * 3 + 2] = vel[i * 3 + 2]! * Math.pow(damp, dt * 60);
        pos[i * 3] = pos[i * 3]! + vel[i * 3]! * dt;
        pos[i * 3 + 1] = pos[i * 3 + 1]! + vel[i * 3 + 1]! * dt;
        pos[i * 3 + 2] = pos[i * 3 + 2]! + vel[i * 3 + 2]! * dt;
        if (kd === 0) {
          sizes[i] = size0[i]! * (0.6 + 1.5 * t);
          alphas[i] = 0.5 * (1 - t) * Math.min(1, t * 8);
        } else if (kd === 3) {
          sizes[i] =
            size0[i]! * (0.4 + 0.9 * Math.sin(Math.min(1, t * 1.2) * Math.PI));
          alphas[i] = 1 - t * t;
        } else {
          sizes[i] = size0[i]!;
          alphas[i] = 0.85 * (1 - t * t);
        }
      }
      attrPos.needsUpdate = true;
      attrSize.needsUpdate = true;
      attrAlpha.needsUpdate = true;
      if (any === 0) points.visible = false;
    },
    setScale(px) {
      mat.uniforms.uScale!.value = px;
    },
    alive: () => live,
    clear() {
      life.fill(0);
      alphas.fill(0);
      sizes.fill(0);
      live = 0;
      points.visible = false;
      attrAlpha.needsUpdate = true;
      attrSize.needsUpdate = true;
    },
  };
}

/* ---------- floor puddle ---------- */

export interface Puddle {
  mesh: THREE.Mesh;
  /** 0..1 amount of water on the floor. */
  setAmount(a: number): void;
  update(time: number): void;
}

const PUDDLE_VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PUDDLE_FRAG = /* glsl */ `
uniform float uAmt;
uniform float uTime;
varying vec2 vP;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
void main() {
  float r = length(vP);
  // A wobbly edge so the puddle is not a perfect disc.
  float ang = atan(vP.y, vP.x);
  float edge = 0.86 + 0.07 * sin(ang * 3.0 + 1.0) + 0.05 * sin(ang * 7.0 + 2.0);
  float body = 1.0 - smoothstep(edge - 0.2, edge, r);
  float ripple = 0.5 + 0.5 * sin(r * 26.0 - uTime * 2.2);
  ripple *= 1.0 - smoothstep(0.1, edge, r);
  float a = body * (0.42 + 0.14 * ripple) * uAmt;
  vec3 col = mix(vec3(0.1, 0.13, 0.18), vec3(0.55, 0.68, 0.8), ripple * 0.35 + (1.0 - r) * 0.15);
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
}
`;

export function createPuddle(scene: THREE.Scene, disposer: Disposer): Puddle {
  const geo = disposer.track(new THREE.CircleGeometry(1, 48));
  const mat = disposer.track(
    new THREE.ShaderMaterial({
      uniforms: { uAmt: { value: 0 }, uTime: { value: 0 } },
      vertexShader: PUDDLE_VERT,
      fragmentShader: PUDDLE_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      fog: false,
    }),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'wash_puddle';
  mesh.userData.warmup = true;
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0.05, 0.006, 0.05);
  mesh.renderOrder = 1;
  mesh.visible = false;
  mesh.raycast = () => {};
  scene.add(mesh);
  let amt = 0;
  return {
    mesh,
    setAmount(a) {
      amt = Math.max(0, Math.min(1, a));
      mat.uniforms.uAmt!.value = amt > 0.01 ? Math.min(1, amt * 3) : 0;
      mesh.visible = amt > 0.01;
      // Grows from a small pool under the wheels to a wide one.
      const s = 0.3 + 0.7 * amt;
      mesh.scale.set(0.95 * s, 1.55 * s, 1);
    },
    update(time) {
      mat.uniforms.uTime!.value = time;
    },
  };
}
