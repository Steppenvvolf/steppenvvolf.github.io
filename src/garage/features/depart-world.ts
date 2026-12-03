/*
 * The world side of the finale: the roll-up door (the baked curtain is bent
 * along the drum path, slat by slat), the opening behind it, the road outside
 * (the comic panorama projected from one point onto a driveway, banks and a
 * far wall, so it lines up from the saddle and parallaxes as the bike rolls),
 * and the light that comes in: a wedge on the floor, a beam with dust in it,
 * a warm sun on the bike and a lift of the exposure. The room is baked, so
 * nothing here relights it.
 */
import * as THREE from 'three';
import type { FeatureContext } from './api.ts';
import { curtainPoint, doorGap, RIDE } from './depart-model.ts';
import type { CurtainShape } from './depart-model.ts';

/** Fake sun elevation used for the floor wedge and the beam (the painted sun sits lower). */
const SUN_TAN = Math.tan((20 * Math.PI) / 180);
/** Point the panorama is projected from: a rider's eye just inside the door. */
const PROJECTOR = new THREE.Vector3(0, 1.36, -3.3);
/** Focal length of the painting in image widths (about 85 degrees across). */
const FOCAL = 0.55;
/** Height of the painted horizon, 0 bottom .. 1 top. */
const HORIZON = 0.572;
const BACKDROP_RADIUS = 34;

export interface DepartWorld {
  /** False when the room has no door to animate (procedural fallback without a panel). */
  hasDoor: boolean;
  doorTravel: number;
  /** 0 shut .. 1 open: bends the curtain, opens the wall, drives every light. */
  setDoor(open: number): void;
  door(): number;
  /** Start loading the panorama (idempotent). */
  preload(): void;
  /** Where the bike is along Z, for its shadow in the wedge. */
  setBike(x: number, z: number): void;
  /** Extra exposure on top of the door light (the eye adapting on the way out), 0..1. */
  setGlare(v: number): void;
  /** Headlight on the closed door, 0..1. */
  setHeadlight(v: number): void;
  /** World position of the painted sun, for the flare. */
  sun: THREE.Vector3;
  frame(time: number, tier: 'low' | 'high'): void;
  /** Back to the closed, dark garage. */
  reset(): void;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function createDepartWorld(ctx: FeatureContext): DepartWorld {
  const { room, scene, camera, renderer, disposer } = ctx;
  room.root.updateMatrixWorld(true);

  /* ---------- the curtain ---------- */
  const shutter = room.find('shutter');
  const panelNode = room.find('shutter_panel') as THREE.Mesh | null;
  const panel = panelNode?.isMesh ? panelNode : null;
  const travel = Number(shutter?.userData.travel ?? 2.9) || 2.9;
  let rest: Float32Array | null = null;
  let curtainPos: THREE.BufferAttribute | null = null;
  let shape: CurtainShape = { top: 2.99, drum: 0.1, wrap: 0.034, side: 1 };
  let doorZ: number = RIDE.doorZ;
  let doorHalf = 1.8;
  const inv = new THREE.Matrix4();
  const v = new THREE.Vector3();
  if (panel) {
    const src = panel.geometry;
    const pos = src.getAttribute('position');
    const n = pos.count;
    rest = new Float32Array(n * 3);
    let minX = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let sumZ = 0;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(panel.matrixWorld);
      rest[i * 3] = v.x;
      rest[i * 3 + 1] = v.y;
      rest[i * 3 + 2] = v.z;
      minX = Math.min(minX, v.x);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
      sumZ += v.z;
    }
    doorHalf = (maxX - minX) / 2;
    void sumZ;
    if (shutter) doorZ = shutter.getWorldPosition(v).z;
    shape = { ...shape, top: maxY - 0.03 };
    // A float copy the frame loop may rewrite: the file's own geometry is quantised and shared.
    const geo = new THREE.BufferGeometry();
    for (const [name, size] of [
      ['position', 3],
      ['uv', 2],
      ['uv1', 2],
      ['color', 3],
    ] as const) {
      const a = src.getAttribute(name);
      if (!a) continue;
      const f = new Float32Array(n * size);
      for (let i = 0; i < n; i++) {
        f[i * size] = a.getX(i);
        f[i * size + 1] = a.getY(i);
        if (size === 3) f[i * size + 2] = a.getZ(i);
      }
      geo.setAttribute(name, new THREE.BufferAttribute(f, size));
    }
    if (src.index) geo.setIndex(src.index.clone());
    curtainPos = geo.getAttribute('position') as THREE.BufferAttribute;
    curtainPos.setUsage(THREE.DynamicDrawUsage);
    panel.geometry = disposer.track(geo);
    panel.frustumCulled = false;
    inv.copy(panel.matrixWorld).invert();
  }

  const bendCurtain = (open: number) => {
    if (!rest || !curtainPos) return;
    const raise = doorGap(open, travel);
    for (let i = 0; i < curtainPos.count; i++) {
      const p = curtainPoint(rest[i * 3 + 1] as number, raise, shape);
      v.set(
        rest[i * 3] as number,
        p.y,
        (rest[i * 3 + 2] as number) + p.z,
      ).applyMatrix4(inv);
      curtainPos.setXYZ(i, v.x, v.y, v.z);
    }
    curtainPos.needsUpdate = true;
  };

  /* ---------- the wall behind the door: a baked slab closes the opening ---------- */
  const shell = room.find('static_shell') as THREE.Mesh | null;
  let shutIndex: THREE.BufferAttribute | null = null;
  let openIndex: THREE.BufferAttribute | null = null;
  if (shell?.isMesh && shell.geometry.index) {
    const g = shell.geometry;
    const idx = g.index as THREE.BufferAttribute;
    const pos = g.getAttribute('position');
    const behind = (i: number) => {
      v.fromBufferAttribute(pos, i).applyMatrix4(shell.matrixWorld);
      return v.z < doorZ - 0.22 && Math.abs(v.x) < doorHalf + 0.7;
    };
    const keep: number[] = [];
    for (let t = 0; t < idx.count; t += 3) {
      const a = idx.getX(t);
      const b = idx.getX(t + 1);
      const c = idx.getX(t + 2);
      if (!(behind(a) && behind(b) && behind(c))) keep.push(a, b, c);
    }
    if (keep.length < idx.count) {
      shutIndex = idx;
      openIndex = new THREE.BufferAttribute(
        pos.count > 65535 ? new Uint32Array(keep) : new Uint16Array(keep),
        1,
      );
    }
  }
  let wallOpen = false;
  const setWall = (open: boolean) => {
    if (!shell || !shutIndex || !openIndex || open === wallOpen) return;
    wallOpen = open;
    shell.geometry.setIndex(open ? openIndex : shutIndex);
  };
  // The geometry is disposed with the room: put its own index back first.
  disposer.add(() => setWall(false));

  /* ---------- outside ---------- */
  const outside = new THREE.Group();
  outside.name = 'depart_outside';
  outside.visible = false;
  scene.add(outside);

  const horizon = disposer.track(
    new THREE.ShaderMaterial({
      uniforms: {
        map: { value: null as THREE.Texture | null },
        uP: { value: PROJECTOR.clone() },
        uFocal: { value: FOCAL },
        uHorizon: { value: HORIZON },
        uAspect: { value: 2048 / 958 },
        uGain: { value: 1 },
        uSky: { value: new THREE.Color(0.5, 0.13, 0.05) },
        uTop: { value: new THREE.Color(0.85, 0.36, 0.1) },
        uFoot: { value: new THREE.Color(0.6, 0.36, 0.2) },
        uFlat: { value: new THREE.Color(0.95, 0.6, 0.3) },
        uReady: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        uniform vec3 uP;
        uniform float uFocal;
        uniform float uHorizon;
        uniform float uAspect;
        uniform float uGain;
        uniform float uReady;
        uniform vec3 uSky;
        uniform vec3 uTop;
        uniform vec3 uFoot;
        uniform vec3 uFlat;
        varying vec3 vW;
        void main() {
          vec3 d = vW - uP;
          float depth = max(0.05, -d.z);
          vec2 uv = vec2(0.5 + d.x / depth * uFocal, uHorizon + d.y / depth * uFocal * uAspect);
          // Sideways the painting repeats mirrored (more forest, more hills). The driveway at its foot
          // is plain concrete, so there it is stretched instead: mirrored shadows would read as arrows.
          float um = abs(mod(uv.x + 1.0, 2.0) - 1.0);
          float uc = clamp(uv.x, 0.04, 0.96);
          float u = mix(uc, um, smoothstep(0.24, 0.33, uv.y));
          vec3 c = texture2D(map, vec2(u, clamp(uv.y, 0.006, 0.994))).rgb;
          // The painting ends its road in a hard straight edge against a sunlit concrete apron. On the
          // ground that edge runs straight across the road the rider is on. The asphalt just above it is
          // carried down over the apron, fading in over about a metre, so the road runs on to the
          // drain at the door and reads as one surface (the verges at either side keep the apron).
          // A blurred read (LOD bias): the one painted row is stretched down the apron, so the yellow line
          // and the cracks must not smear into vertical streaks.
          vec3 road = texture2D(map, vec2(u, 0.318), 4.0).rgb;
          float onRoad = smoothstep(0.1, 0.15, u) * (1.0 - smoothstep(0.8, 0.86, u));
          c = mix(c, road, smoothstep(0.215, 0.285, uv.y) * (1.0 - smoothstep(0.30, 0.318, uv.y)) * onRoad);
          // Nearer than the foot of the painting: the same concrete, without stretching one row of pixels.
          c = mix(uFoot, c, smoothstep(0.0, 0.06, uv.y));
          // Its top edge melts into the colour of the sky there, then a deep dusk overhead.
          c = mix(c, uTop, smoothstep(0.9, 1.0, uv.y));
          c = mix(c, uSky, smoothstep(1.0, 2.3, uv.y));
          // Until the art has loaded: a plain warm sky over a darker ground.
          vec3 plain = mix(uFlat * 0.45, uFlat, smoothstep(uHorizon - 0.02, uHorizon + 0.25, uv.y));
          c = mix(plain, c, uReady);
          gl_FragColor = vec4(c * uGain, 1.0);
          #include <colorspace_fragment>
        }`,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    }),
  );
  horizon.name = 'depart_horizon';

  const mesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    name: string,
    order = 0,
  ) => {
    const m = new THREE.Mesh(disposer.track(geo), mat);
    m.name = name;
    m.raycast = () => {};
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;
    m.renderOrder = order;
    return m;
  };

  // Driveway and road, with the verges rising into banks so trees and rocks are not painted flat.
  const depthLen = BACKDROP_RADIUS + 3;
  const groundGeo = new THREE.PlaneGeometry(150, depthLen, 60, 22);
  groundGeo.rotateX(-Math.PI / 2);
  groundGeo.translate(0, 0, doorZ - depthLen / 2 - 0.02);
  {
    const p = groundGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const side = Math.abs(p.getX(i)) - 5.2;
      const out = doorZ - p.getZ(i);
      if (side > 0) p.setY(i, 0.3 * Math.pow(side, 1.25) * smooth(0.2, 4, out));
    }
  }
  const ground = mesh(groundGeo, horizon, 'depart_ground');
  ground.position.y = -0.006;
  const wallGeo = new THREE.CylinderGeometry(
    BACKDROP_RADIUS,
    BACKDROP_RADIUS,
    64,
    56,
    1,
    true,
    Math.PI - 1.45,
    2.9,
  );
  wallGeo.translate(PROJECTOR.x, 29, PROJECTOR.z);
  const wall = mesh(wallGeo, horizon, 'depart_backdrop');
  // The door track: a steel strip where the garage floor meets the driveway.
  const track = mesh(
    new THREE.BoxGeometry(doorHalf * 2 + 0.1, 0.03, 0.09),
    disposer.track(new THREE.MeshBasicMaterial({ color: 0x2b2622 })),
    'depart_track',
  );
  track.position.set(0, 0.001, doorZ - 0.03);
  outside.add(ground, wall, track);

  let wantArt = false;
  let art: THREE.Texture | null = null;
  const preload = () => {
    if (wantArt) return;
    wantArt = true;
    const small =
      ctx.tier() === 'low' ||
      window.matchMedia('(max-width: 900px), (max-height: 500px)').matches;
    new THREE.TextureLoader().load(
      `${ctx.assetBaseUrl}ui/${small ? 'horizon-1024' : 'horizon'}.webp`,
      (tex) => {
        if (disposer.disposed) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = 8;
        art = disposer.track(tex);
        const img = tex.image as { width: number; height: number };
        horizon.uniforms.map!.value = tex;
        horizon.uniforms.uAspect!.value = img.width / img.height;
        horizon.uniforms.uReady!.value = 1;
        // The sky above and the concrete below continue in the painting's own edge colours.
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 16;
          const g = c.getContext('2d', { willReadFrequently: true });
          if (g) {
            g.drawImage(tex.image as CanvasImageSource, 0, 0, 16, 16);
            const avg = (row: number) => {
              const d = g.getImageData(0, row, 16, 1).data;
              let r = 0;
              let gg = 0;
              let b = 0;
              for (let i = 0; i < 16; i++) {
                r += d[i * 4] as number;
                gg += d[i * 4 + 1] as number;
                b += d[i * 4 + 2] as number;
              }
              return new THREE.Color().setRGB(
                r / 4080,
                gg / 4080,
                b / 4080,
                THREE.SRGBColorSpace,
              );
            };
            (horizon.uniforms.uTop!.value as THREE.Color).copy(avg(0));
            (horizon.uniforms.uFoot!.value as THREE.Color).copy(avg(15));
          }
        } catch {
          /* the default edge colours stay */
        }
      },
      undefined,
      () => {
        /* the plain sky stays: the finale works without the painting */
      },
    );
  };
  void art;

  const sun = new THREE.Vector3(
    PROJECTOR.x,
    PROJECTOR.y + (BACKDROP_RADIUS * 0.062) / FOCAL / (2048 / 958),
    PROJECTOR.z - BACKDROP_RADIUS,
  );

  /* ---------- light coming in ---------- */
  const lightGroup = new THREE.Group();
  lightGroup.name = 'depart_light';
  lightGroup.visible = false;
  scene.add(lightGroup);
  const shared = {
    uGap: { value: 0 },
    uTan: { value: SUN_TAN },
    uDoorZ: { value: doorZ },
    uHalf: { value: doorHalf },
    uTime: { value: 0 },
    uI: { value: 0 },
    uBike: { value: new THREE.Vector2(0, 0) },
  };
  const VERT = /* glsl */ `
    varying vec3 vW;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`;
  const additive = (
    fragmentShader: string,
    extra: Record<string, THREE.IUniform> = {},
  ) =>
    disposer.track(
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...extra },
        vertexShader: VERT,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
  const NOISE = /* glsl */ `
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }`;

  // The wedge: the door opening thrown on the floor, with the bike's long shadow in it.
  const wedgeLen = 9.2;
  const wedgeGeo = new THREE.PlaneGeometry(doorHalf * 2 + 2.4, wedgeLen, 1, 1);
  wedgeGeo.rotateX(-Math.PI / 2);
  wedgeGeo.translate(0, 0.013, doorZ + wedgeLen / 2);
  const wedge = mesh(
    wedgeGeo,
    additive(/* glsl */ `
      uniform float uGap; uniform float uTan; uniform float uDoorZ; uniform float uHalf; uniform float uI; uniform float uTime;
      uniform vec2 uBike;
      varying vec3 vW;
      ${NOISE}
      void main() {
        float dz = vW.z - uDoorZ;
        float len = uGap / uTan;
        float pen = 0.05 + 0.05 * dz;
        float a = 1.0 - smoothstep(len - 0.25 - 0.12 * len, len + 0.05, dz);
        a *= 1.0 - smoothstep(uHalf - pen, uHalf + pen * 1.6, abs(vW.x));
        a *= smoothstep(-0.02, 0.1, dz);
        a *= 1.0 - 0.3 * clamp(dz / 9.0, 0.0, 1.0);
        // The bike stands in the light: a soft long shadow away from the sun.
        float bz = vW.z - uBike.y;
        float w = 0.3 + 0.03 * max(0.0, bz);
        float sh = (1.0 - smoothstep(w - 0.1, w + 0.12, abs(vW.x - uBike.x)));
        sh *= smoothstep(-1.25, -0.95, bz) * (1.0 - smoothstep(3.6, 4.6, bz));
        a *= 1.0 - 0.82 * sh;
        a *= 0.9 + 0.1 * noise(vW.xz * 3.0);
        a *= 1.0 - 0.45 * smoothstep(0.5, 7.5, dz);
        vec3 col = vec3(1.0, 0.5, 0.17) * uI * a * 0.16;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`),
    'depart_wedge',
    3,
  );

  // The beam: slices across the room, lit only under the line from the door edge to the floor.
  const SLICES = 9;
  const sliceGeo = new THREE.BufferGeometry();
  {
    const pos: number[] = [];
    const index: number[] = [];
    for (let i = 0; i < SLICES; i++) {
      const z = doorZ + 0.25 + (i / (SLICES - 1)) * 7.2;
      const b = i * 4;
      pos.push(
        -doorHalf - 0.4,
        0,
        z,
        doorHalf + 0.4,
        0,
        z,
        doorHalf + 0.4,
        3.1,
        z,
        -doorHalf - 0.4,
        3.1,
        z,
      );
      index.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    sliceGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    sliceGeo.setIndex(index);
  }
  const beam = mesh(
    sliceGeo,
    additive(/* glsl */ `
      uniform float uGap; uniform float uTan; uniform float uDoorZ; uniform float uHalf; uniform float uI; uniform float uTime;
      varying vec3 vW;
      ${NOISE}
      void main() {
        float dz = vW.z - uDoorZ;
        float top = uGap - dz * uTan;
        float a = smoothstep(top + 0.02, top - 0.3, vW.y) * step(0.0, top);
        a *= 1.0 - smoothstep(uHalf - 0.15, uHalf + 0.12, abs(vW.x));
        a *= 0.55 + 0.45 * noise(vec2(vW.x * 2.2 + uTime * 0.05, vW.y * 1.4 - uTime * 0.03 + dz));
        a *= 1.0 - 0.5 * clamp(dz / 8.0, 0.0, 1.0);
        a *= smoothstep(0.0, 1.6, dz);
        gl_FragColor = vec4(vec3(1.0, 0.62, 0.28) * uI * a * 0.014, 1.0);
        #include <colorspace_fragment>
      }`),
    'depart_beam',
    4,
  );

  // Glare around the opening: the sun is right there.
  const glareGeo = new THREE.PlaneGeometry(doorHalf * 2 + 3, 4.6);
  glareGeo.translate(0, 1.7, doorZ + 0.015);
  const glare = mesh(
    glareGeo,
    additive(/* glsl */ `
      uniform float uGap; uniform float uHalf; uniform float uI;
      varying vec3 vW;
      void main() {
        float dx = max(0.0, abs(vW.x) - uHalf);
        float dy = max(0.0, vW.y - uGap);
        float inside = step(abs(vW.x), uHalf) * step(vW.y, uGap);
        float spill = exp(-dx * 3.4) * exp(-dy * 3.0) * (1.0 - inside);
        float core = 0.0;
        float open = smoothstep(0.0, 0.5, uGap);
        gl_FragColor = vec4(vec3(1.0, 0.7, 0.36) * uI * open * (spill * 0.16 + core), 1.0);
        #include <colorspace_fragment>
      }`),
    'depart_glare',
    2,
  );

  // Dust in the beam.
  const MOTES = 170;
  const moteGeo = new THREE.BufferGeometry();
  {
    const pos = new Float32Array(MOTES * 3);
    const seedA = new Float32Array(MOTES * 2);
    let seed = 1223;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < MOTES; i++) {
      pos[i * 3] = (rnd() * 2 - 1) * (doorHalf - 0.1);
      pos[i * 3 + 1] = 0.08 + rnd() * 2.7;
      pos[i * 3 + 2] = doorZ + 0.3 + rnd() * 6.6;
      seedA[i * 2] = rnd();
      seedA[i * 2 + 1] = rnd();
    }
    moteGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    moteGeo.setAttribute('seed', new THREE.BufferAttribute(seedA, 2));
  }
  const moteMat = disposer.track(
    new THREE.ShaderMaterial({
      uniforms: { ...shared, uPx: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform float uGap; uniform float uTan; uniform float uDoorZ; uniform float uTime; uniform float uPx;
        attribute vec2 seed;
        varying float vA;
        void main() {
          vec3 p = position;
          float t = uTime * (0.05 + seed.x * 0.06);
          p.x += sin(t * 2.3 + seed.y * 40.0) * 0.16;
          p.y = 0.05 + mod(p.y + sin(t + seed.x * 30.0) * 0.14 - uTime * 0.012 * (0.4 + seed.y), 2.8);
          p.z += cos(t * 1.7 + seed.x * 17.0) * 0.2;
          float top = uGap - (p.z - uDoorZ) * uTan;
          vA = smoothstep(top, top - 0.25, p.y) * step(0.0, top);
          vA *= 0.45 + 0.55 * sin(uTime * (0.6 + seed.y * 1.6) + seed.x * 60.0);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uPx * (1.4 + seed.y * 2.4) / max(0.3, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uI;
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = (1.0 - smoothstep(0.2, 1.0, d)) * max(0.0, vA);
          gl_FragColor = vec4(vec3(1.0, 0.8, 0.5) * a * uI * 0.6, 1.0);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    }),
  );
  const motes = new THREE.Points(moteGeo, moteMat);
  disposer.track(moteGeo);
  motes.name = 'depart_motes';
  motes.frustumCulled = false;
  motes.raycast = () => {};
  motes.renderOrder = 5;
  lightGroup.add(wedge, beam, glare, motes);

  // Warm sun on the bike. It sits in the scene from the start (at zero) so no program recompiles when the door opens.
  const sunLight = new THREE.DirectionalLight(0xffb066, 0);
  sunLight.name = 'depart_sun';
  sunLight.position.set(0.4, 1.9, doorZ - 4);
  sunLight.target.position.set(0, 0.7, 0);
  sunLight.castShadow = false;
  scene.add(sunLight, sunLight.target);
  disposer.add(() => {
    scene.remove(outside, lightGroup, sunLight, sunLight.target, lamp);
  });

  /* ---------- headlight on the closed door ---------- */
  const lampGeo = new THREE.CircleGeometry(1.15, 40);
  const lamp = mesh(
    lampGeo,
    disposer.track(
      new THREE.ShaderMaterial({
        uniforms: { uI: { value: 0 } },
        vertexShader: /* glsl */ `
          varying vec2 vP;
          void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uI;
          varying vec2 vP;
          void main() {
            float r = length(vP * vec2(0.82, 1.0)) / 1.15;
            float a = (1.0 - smoothstep(0.0, 1.0, r));
            a = a * a * 0.55 + (1.0 - smoothstep(0.0, 0.32, r)) * 0.5;
            gl_FragColor = vec4(vec3(1.0, 0.86, 0.6) * a * uI, 1.0);
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    ),
    'depart_headlight_pool',
    2,
  );
  lamp.position.set(0, 0.86, doorZ + 0.075);
  lamp.visible = false;
  scene.add(lamp);

  /* ---------- driving it ---------- */
  const baseExposure = renderer.toneMappingExposure;
  const baseFar = camera.far;
  let open = 0;
  let glareK = 0;
  let headlight = 0;
  const size = new THREE.Vector2();

  const applyLight = () => {
    const gap = doorGap(open, travel);
    shared.uGap.value = gap;
    // The light arrives a little late: the first gap is a blade, then it floods.
    const k = smooth(0.0, 0.85, open);
    shared.uI.value = 0.25 + 0.75 * k;
    sunLight.intensity = 1.7 * k;
    renderer.toneMappingExposure = baseExposure * (1 + 0.16 * k + 0.9 * glareK);
    horizon.uniforms.uGain!.value = 1.0 + 0.45 * glareK;
    const lit = open > 0.0005;
    lightGroup.visible = lit;
    outside.visible = lit;
    setWall(lit);
    const far = lit ? 160 : baseFar;
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    // The headlight pool slides off the door as the curtain lifts past it.
    (lamp.material as THREE.ShaderMaterial).uniforms.uI!.value =
      headlight * 0.34 * (1 - smooth(0.05, 0.5, open));
    lamp.visible = headlight > 0.001 && open < 0.5;
  };

  const setDoor = (next: number) => {
    const o = Math.min(1, Math.max(0, next));
    if (o === open) return;
    open = o;
    bendCurtain(open);
    applyLight();
  };

  return {
    hasDoor: panel !== null,
    doorTravel: travel,
    setDoor,
    door: () => open,
    preload,
    sun,
    setBike(x, z) {
      shared.uBike.value.set(x, z);
    },
    setGlare(k) {
      glareK = Math.min(1, Math.max(0, k));
      applyLight();
    },
    setHeadlight(k) {
      headlight = Math.min(1, Math.max(0, k));
      applyLight();
    },
    frame(time, tier) {
      if (!lightGroup.visible) return;
      shared.uTime.value = time;
      const low = tier === 'low';
      motes.visible = !low && !ctx.reducedMotion();
      beam.visible = !low;
      renderer.getDrawingBufferSize(size);
      moteMat.uniforms.uPx!.value = size.y * 0.0042;
    },
    reset() {
      glareK = 0;
      headlight = 0;
      open = -1;
      setDoor(0);
      shared.uBike.value.set(0, 0);
      renderer.toneMappingExposure = baseExposure;
    },
  };
}
