/*
 * Toon 3D motorcycle for HeroBike. Loaded lazily by dynamic import(), never
 * part of the initial bundle. Everything three.js lives in this file.
 *
 * Model: tries /models/bike.glb, falls back to a chunky placeholder built
 * from primitives. Look: MeshToonMaterial with a 3-step gradient, inverted
 * hull outline with a constant pixel thickness, one hard key light.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export interface BikeController {
  setProgress(p: number): void;
  rev(): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

export interface BikeOptions {
  modelUrl: string;
  /** Fraction of the stage height where the wheels touch the ground. */
  ground: number;
  onLost?: () => void;
}

const COL = {
  ink: 0x131211,
  inkLite: 0x2c2824,
  tyre: 0x25221f,
  cream: 0xf0e7d5,
  red: 0xb83525,
  gold: 0xf2ca46,
  chrome: 0xd3d6da,
};

const MAX_DPR = 1.75;
const OUTLINE_PX = 2.8;
const PARK_YAW = -0.7;
const TWOS = 1 / 12;
const BIKE_LEN = 4.4;

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const rad = (d: number) => (d * Math.PI) / 180;

/* ---------- materials ---------- */

function makeGradient(): THREE.DataTexture {
  const data = new Uint8Array([40, 130, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const OUTLINE_VERT = /* glsl */ `
  uniform float uThick;
  uniform vec2 uRes;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec3 nView = normalize(normalMatrix * normal);
    vec2 dir = nView.xy;
    float len = length(dir);
    dir = len > 1e-4 ? dir / len : vec2(0.0);
    clip.xy += dir * (uThick * 2.0 / uRes) * clip.w;
    gl_Position = clip;
  }
`;
const OUTLINE_FRAG = /* glsl */ `
  void main() { gl_FragColor = vec4(0.035, 0.032, 0.03, 1.0); }
`;

/* ---------- main entry ---------- */

export async function createBikeScene(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  opts: BikeOptions,
): Promise<BikeController> {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(22, 1, 0.5, 120);

  const gradient = makeGradient();
  const toonCache = new Map<string, THREE.MeshToonMaterial>();
  const toon = (color: number, emissive = 0) => {
    const key = `${color}:${emissive}`;
    let m = toonCache.get(key);
    if (!m) {
      m = new THREE.MeshToonMaterial({
        color,
        gradientMap: gradient,
        emissive: emissive ? color : 0x000000,
        emissiveIntensity: emissive,
      });
      toonCache.set(key, m);
    }
    return m;
  };

  const outlineMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uThick: { value: OUTLINE_PX },
      uRes: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    fog: false,
    toneMapped: false,
  });

  // Hull geometry: weld by position so split normals cannot open gaps.
  const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
  const hullOf = (geo: THREE.BufferGeometry) => {
    let h = hullCache.get(geo);
    if (!h) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', geo.getAttribute('position'));
      if (geo.index) g.setIndex(geo.index);
      h = mergeVertices(g, 1e-4);
      h.computeVertexNormals();
      hullCache.set(geo, h);
    }
    return h;
  };
  const addOutline = (mesh: THREE.Mesh) => {
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const o = new THREE.Mesh(hullOf(mesh.geometry), outlineMat);
    o.raycast = () => {};
    o.userData.isOutline = true;
    o.frustumCulled = false;
    mesh.add(o);
  };

  // Lights: one hard key plus a low fill so the dark step is never black.
  const key = new THREE.DirectionalLight(0xffffff, Math.PI * 0.78);
  key.position.set(-3.5, 6, 5);
  scene.add(key);
  scene.add(new THREE.AmbientLight(0xffffff, Math.PI * 0.2));

  /* ---------- rig ---------- */

  const rig = new THREE.Group();
  rig.rotation.order = 'ZYX';
  scene.add(rig);
  const shake = new THREE.Group();
  rig.add(shake);
  const pitchPivot = new THREE.Group();
  shake.add(pitchPivot);
  const content = new THREE.Group();
  pitchPivot.add(content);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1, 40),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(2.7, 0.95, 1);
  shadow.position.y = 0.01;
  shadow.renderOrder = -1;
  shadow.raycast = () => {};
  shake.add(shadow);

  const wheels: { spinner: THREE.Object3D; axis: THREE.Vector3; rear: boolean; radius: number }[] =
    [];
  const exhaustAnchor = new THREE.Object3D();
  let pivotX = -1.3;

  // Model ----------------------------------------------------------
  const glb = await loadGlb(opts.modelUrl);
  if (glb) {
    buildFromGlb(glb);
  } else {
    buildPlaceholder();
  }

  function buildPlaceholder() {
    const add = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      pos: [number, number, number] = [0, 0, 0],
      rot: [number, number, number] = [0, 0, 0],
      scl: [number, number, number] = [1, 1, 1],
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(...pos);
      m.rotation.set(...rot);
      m.scale.set(...scl);
      parent.add(m);
      addOutline(m);
      return m;
    };
    const between = (
      a: THREE.Vector3,
      b: THREE.Vector3,
      r: number,
      mat: THREE.Material,
      r2 = r,
    ) => {
      const len = a.distanceTo(b);
      const geo = new THREE.CylinderGeometry(r2, r, len, 14);
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        b.clone().sub(a).normalize(),
      );
      content.add(m);
      addOutline(m);
      return m;
    };
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

    const chrome = toon(COL.chrome);
    const red = toon(COL.red);
    const gold = toon(COL.gold);
    const inkLite = toon(COL.inkLite);
    const tyreMat = toon(COL.tyre);

    // wheels
    const makeWheel = (x: number, name: string, rear: boolean) => {
      const spinner = new THREE.Group();
      spinner.name = name;
      spinner.position.set(x, 0.72, 0);
      content.add(spinner);
      add(spinner, new THREE.TorusGeometry(0.48, 0.24, 18, 40), tyreMat);
      add(
        spinner,
        new THREE.CylinderGeometry(0.34, 0.34, 0.3, 28),
        chrome,
        [0, 0, 0],
        [Math.PI / 2, 0, 0],
      );
      for (let i = 0; i < 3; i++) {
        add(
          spinner,
          new THREE.BoxGeometry(0.66, 0.08, 0.34),
          inkLite,
          [0, 0, 0],
          [0, 0, (i * Math.PI) / 3 + 0.3],
        );
      }
      add(
        spinner,
        new THREE.CylinderGeometry(0.12, 0.12, 0.42, 16),
        gold,
        [0, 0, 0],
        [Math.PI / 2, 0, 0],
      );
      wheels.push({ spinner, axis: new THREE.Vector3(0, 0, 1), rear, radius: 0.72 });
    };
    makeWheel(-1.3, 'wheel_rear', true);
    makeWheel(1.3, 'wheel_front', false);

    // engine and cylinders
    add(content, new RoundedBoxGeometry(1.0, 0.72, 0.5, 3, 0.12), chrome, [0.05, 0.78, 0]);
    add(content, new THREE.CylinderGeometry(0.2, 0.23, 0.5, 18), chrome, [0.38, 1.16, 0], [0, 0, -0.5]);
    add(content, new THREE.CylinderGeometry(0.2, 0.23, 0.5, 18), chrome, [-0.22, 1.16, 0], [0, 0, 0.5]);
    add(content, new THREE.CylinderGeometry(0.25, 0.25, 0.1, 18), gold, [0.5, 1.4, 0], [0, 0, -0.5]);
    add(content, new THREE.CylinderGeometry(0.25, 0.25, 0.1, 18), gold, [-0.34, 1.4, 0], [0, 0, 0.5]);

    // frame
    between(V(0.8, 1.78, 0), V(0.42, 0.98, 0), 0.1, inkLite);
    between(V(-0.2, 1.1, 0.27), V(-1.3, 0.72, 0.27), 0.07, chrome);
    between(V(-0.2, 1.1, -0.27), V(-1.3, 0.72, -0.27), 0.07, chrome);

    // tank, badge, seat, rear body, tail light
    add(content, new THREE.SphereGeometry(1, 28, 20), red, [0.12, 1.52, 0], [0, 0, -0.1], [0.78, 0.38, 0.47]);
    for (const s of [1, -1]) {
      add(content, new THREE.CylinderGeometry(0.16, 0.16, 0.06, 20), gold, [0.12, 1.52, 0.45 * s], [Math.PI / 2, 0, 0]);
    }
    add(content, new THREE.SphereGeometry(1, 24, 16), inkLite, [-0.72, 1.46, 0], [0, 0, 0.06], [0.95, 0.2, 0.4]);
    add(content, new RoundedBoxGeometry(0.95, 0.44, 0.52, 3, 0.14), red, [-0.8, 1.2, 0], [0, 0, 0.1]);
    add(content, new THREE.SphereGeometry(0.11, 14, 10), gold, [-1.3, 1.3, 0], [0, 0, 0], [1, 1, 1.4]);

    // fenders
    const fender = (cx: number, centre: number, arcLen: number, r: number) => {
      const f = add(
        content,
        new THREE.TorusGeometry(r, 0.07, 10, 30, arcLen),
        red,
        [cx, 0.72, 0],
        [0, 0, centre - arcLen / 2],
        [1, 1, 3.2],
      );
      return f;
    };
    fender(-1.3, Math.PI / 2 + 0.45, Math.PI * 0.5, 0.86);
    fender(1.3, Math.PI / 2 - 0.4, Math.PI * 0.52, 0.86);

    // forks
    const hub = (z: number) => V(1.3, 0.72, z);
    const top = (z: number) => V(0.73, 1.95, z * 0.93);
    for (const z of [0.3, -0.3]) {
      const mid = hub(z).lerp(top(z), 0.42);
      between(hub(z), mid, 0.11, gold);
      between(mid, top(z), 0.07, chrome);
    }
    between(V(0.73, 1.95, -0.3), V(0.73, 1.95, 0.3), 0.07, chrome);

    // handlebars
    between(V(0.6, 2.14, -0.56), V(0.6, 2.14, 0.56), 0.05, chrome);
    between(V(0.73, 1.95, 0.25), V(0.6, 2.14, 0.3), 0.045, chrome);
    between(V(0.73, 1.95, -0.25), V(0.6, 2.14, -0.3), 0.045, chrome);
    between(V(0.6, 2.14, 0.4), V(0.6, 2.14, 0.64), 0.06, inkLite);
    between(V(0.6, 2.14, -0.4), V(0.6, 2.14, -0.64), 0.06, inkLite);

    // headlight
    add(content, new THREE.SphereGeometry(0.25, 24, 18), chrome, [1.02, 1.74, 0], [0, 0, 0], [0.9, 1, 1]);
    add(content, new THREE.SphereGeometry(0.17, 18, 14), gold, [1.22, 1.74, 0], [0, 0, 0], [0.5, 1, 1]);
    gold.emissive.set(COL.gold);
    gold.emissiveIntensity = 0.22;

    // rear shocks
    for (const z of [0.32, -0.32]) {
      between(V(-0.55, 1.22, z), V(-1.12, 0.78, z), 0.06, gold);
    }

    // exhaust: header tube plus flared muffler, both sides
    for (const z of [0.38, -0.38]) {
      const curve = new THREE.CatmullRomCurve3([
        V(0.5, 1.0, z * 0.7),
        V(0.84, 0.78, z),
        V(0.7, 0.52, z),
        V(0.1, 0.42, z),
        V(-0.75, 0.52, z),
      ]);
      add(content, new THREE.TubeGeometry(curve, 40, 0.09, 12), chrome);
      add(
        content,
        new THREE.CylinderGeometry(0.2, 0.14, 1.3, 20),
        chrome,
        [-1.45, 0.58, z],
        [0, 0, Math.PI / 2 - 0.08],
      );
      add(
        content,
        new THREE.CylinderGeometry(0.15, 0.15, 0.04, 20),
        toon(COL.ink),
        [-2.11, 0.63, z],
        [0, 0, Math.PI / 2 - 0.08],
      );
    }
    exhaustAnchor.position.set(-2.2, 0.66, 0.38);
    content.add(exhaustAnchor);
    pivotX = -1.3;
  }

  function buildFromGlb(model: THREE.Object3D) {
    const orient = new THREE.Group();
    orient.add(model);
    content.add(orient);
    // Pass 1: long horizontal axis becomes X.
    orient.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(orient);
    const size = box.getSize(new THREE.Vector3());
    if (size.z > size.x) orient.rotation.y = Math.PI / 2;
    orient.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(orient);
    const len = box.getSize(new THREE.Vector3()).x || 1;
    orient.scale.setScalar(BIKE_LEN / len);
    orient.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(orient);
    const centre = box.getCenter(new THREE.Vector3());
    orient.position.set(-centre.x, -box.min.y, -centre.z);
    orient.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(orient);

    // Materials: everything becomes toon, colour decides the role.
    const mapped = new Map<string, THREE.MeshToonMaterial>();
    const meshes: THREE.Mesh[] = [];
    orient.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    for (const mesh of meshes) {
      const src = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const out = src.map((m) => {
        let t = mapped.get(m.uuid);
        if (!t) {
          t = toon(roleColor(m as THREE.MeshStandardMaterial, mesh.name));
          mapped.set(m.uuid, t);
        }
        return t;
      });
      mesh.material = Array.isArray(mesh.material) ? out : out[0];
      mesh.castShadow = false;
    }
    for (const mesh of meshes) addOutline(mesh);

    // Wheels: topmost nodes whose name matches; spin about a pivot at their centre.
    const re = /wheel|tire|tyre|rim/i;
    const found: THREE.Object3D[] = [];
    const walk = (o: THREE.Object3D, inside: boolean) => {
      const hit = !inside && re.test(o.name) && !o.userData.isOutline;
      if (hit) found.push(o);
      o.children.forEach((c) => walk(c, inside || hit));
    };
    walk(orient, false);
    const lateral = new THREE.Vector3(0, 0, 1);
    const contentQ = new THREE.Quaternion();
    content.updateMatrixWorld(true);
    content.getWorldQuaternion(contentQ);
    for (const node of found) {
      const b = new THREE.Box3().setFromObject(node);
      const c = b.getCenter(new THREE.Vector3());
      const parent = node.parent!;
      const spinner = new THREE.Group();
      parent.add(spinner);
      parent.updateMatrixWorld(true);
      spinner.position.copy(parent.worldToLocal(c.clone()));
      spinner.updateMatrixWorld(true);
      spinner.attach(node);
      // lateral axis (content frame Z) expressed in the spinner parent's frame
      const pq = new THREE.Quaternion();
      parent.getWorldQuaternion(pq);
      const rel = contentQ.clone().invert().multiply(pq);
      const axis = lateral.clone().applyQuaternion(rel.invert());
      const size = b.getSize(new THREE.Vector3());
      wheels.push({
        spinner,
        axis: axis.normalize(),
        rear: c.x < (box.min.x + box.max.x) / 2,
        radius: Math.max(size.y, 0.3) / 2,
      });
    }
    exhaustAnchor.position.set(box.min.x, box.min.y + (box.max.y - box.min.y) * 0.22, 0);
    content.add(exhaustAnchor);
    pivotX = box.min.x + BIKE_LEN * 0.12;
  }

  pitchPivot.position.set(pivotX, 0, 0);
  content.position.set(-pivotX, 0, 0);

  /* ---------- fx layers (DOM, comic style) ---------- */

  const linesLayer = root.querySelector<HTMLElement>('.hb-lines');
  const puffLayer = root.querySelector<HTMLElement>('.hb-puffs');
  const lineEls: HTMLElement[] = [];
  const lineSeeds: { y: number; len: number; gap: number }[] = [];
  if (linesLayer) {
    for (let i = 0; i < 14; i++) {
      const el = document.createElement('i');
      el.className = i % 4 === 0 ? 'hb-line hb-line-gold' : 'hb-line';
      linesLayer.appendChild(el);
      lineEls.push(el);
      lineSeeds.push({ y: (i / 13) * 2 - 1, len: 0.45 + ((i * 37) % 11) / 18, gap: ((i * 53) % 7) / 7 });
    }
  }
  interface Puff {
    el: HTMLElement;
    x: number;
    y: number;
    vx: number;
    vy: number;
    age: number;
    life: number;
    s0: number;
    s1: number;
    on: boolean;
  }
  const puffs: Puff[] = [];
  if (puffLayer) {
    for (let i = 0; i < 26; i++) {
      const el = document.createElement('i');
      el.className = 'hb-puff';
      el.style.display = 'none';
      puffLayer.appendChild(el);
      puffs.push({ el, x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, s0: 10, s1: 40, on: false });
    }
  }

  /* ---------- state ---------- */

  let W = 1;
  let H = 1;
  let dpr = 1;
  let progTarget = 0;
  let prog = 0;
  let prevProg = 0;
  let progVel = 0;
  let paused = false;
  let revT = 0;
  let burstLeft = 0;
  let burstTimer = 0;
  let emitAcc = 0;
  let breath = 0;
  let wheelSpin = 0;
  let wheelApplied = 0;
  let twosAcc = 0;
  let stepsSinceTwos = 0;
  let dirty = true;
  let disposed = false;
  let camDist = 10;
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  const REV_TIME = 0.6;

  const tip = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  /* ---------- sizing ---------- */

  function resize() {
    const r = root.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    H = Math.max(1, Math.round(r.height));
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    outlineMat.uniforms.uRes.value.set(W * dpr, H * dpr);
    outlineMat.uniforms.uThick.value = OUTLINE_PX * dpr * (W < 480 ? 0.8 : 1);
    camera.aspect = W / H;
    // Fit: bike (2.5 tall, ~5.6 wide with yaw margin) inside the stage.
    const tanH = Math.tan(rad(camera.fov / 2));
    const needH = 2.9 / Math.max(0.2, opts.ground - 0.07);
    const dH = needH / (2 * tanH);
    const dW = 5.8 / 0.94 / (2 * tanH * camera.aspect);
    camDist = Math.max(dH, dW);
    placeCamera(0);
    root.style.setProperty('--hb-ground', `${opts.ground * 100}%`);
    dirty = true;
  }

  function placeCamera(t: number) {
    const d = camDist * (1 + 0.012 * Math.sin(t * 0.6));
    const el = rad(7);
    camera.clearViewOffset();
    camera.position.set(0.2 * Math.sin(t * 0.4) * 0.1, 1.0 + d * Math.sin(el), d * Math.cos(el));
    camera.lookAt(0, 1.0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    // pin the ground contact point at the requested fraction of the stage height
    tmp.set(0, 0, 0).project(camera);
    const curY = (1 - tmp.y) * 0.5 * H;
    const want = (opts.ground - 0.035) * H; // origin sits a bit above the road, nearer wheel lands on it
    camera.setViewOffset(W, H, 0, curY - want, W, H);
  }

  /* ---------- fx helpers ---------- */

  function project(v: THREE.Vector3, out: { x: number; y: number }) {
    tmp.copy(v).project(camera);
    out.x = (tmp.x * 0.5 + 0.5) * W;
    out.y = (-tmp.y * 0.5 + 0.5) * H;
  }

  const scr = { x: 0, y: 0 };
  function emitPuff() {
    const p = puffs.find((q) => !q.on);
    if (!p) return;
    exhaustAnchor.getWorldPosition(tip);
    project(tip, scr);
    const heading = 1; // the bike always heads right on screen
    const scale = clamp(W / 900, 0.55, 1.2);
    p.on = true;
    p.age = 0;
    p.life = 0.7 + Math.random() * 0.4;
    p.x = scr.x + (Math.random() - 0.5) * 8;
    p.y = scr.y + (Math.random() - 0.5) * 8;
    p.vx = -heading * (50 + Math.random() * 80) * scale;
    p.vy = -(12 + Math.random() * 34) * scale;
    p.s0 = (12 + Math.random() * 8) * scale;
    p.s1 = (38 + Math.random() * 28) * scale;
    p.el.style.display = '';
  }

  function updatePuffs(dt: number) {
    for (const p of puffs) {
      if (!p.on) continue;
      p.age += dt;
      const k = p.age / p.life;
      if (k >= 1) {
        p.on = false;
        p.el.style.display = 'none';
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const s = lerp(p.s0, p.s1, Math.sqrt(k));
      p.el.style.width = p.el.style.height = `${s.toFixed(1)}px`;
      p.el.style.transform = `translate3d(${(p.x - s / 2).toFixed(1)}px,${(p.y - s / 2).toFixed(1)}px,0)`;
      p.el.style.opacity = String(k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45);
    }
  }
  const anyPuff = () => puffs.some((p) => p.on);

  function updateLines(speed: number) {
    if (!lineEls.length) return;
    if (speed < 0.02) {
      if (linesLayer && linesLayer.dataset.on === '1') {
        linesLayer.dataset.on = '0';
        lineEls.forEach((el) => (el.style.opacity = '0'));
      }
      return;
    }
    if (linesLayer) linesLayer.dataset.on = '1';
    tmp.set(rig.position.x - 2.5, 1.0, 0);
    const tail = { x: 0, y: 0 };
    project(tmp, tail);
    lineEls.forEach((el, i) => {
      const s = lineSeeds[i];
      const len = s.len * speed * W * 0.34;
      const right = tail.x - s.gap * W * 0.05;
      const y = tail.y + s.y * H * 0.2 - 3;
      el.style.opacity = String(Math.min(1, speed * 1.4));
      el.style.transform = `translate3d(${(right - 100).toFixed(1)}px,${y.toFixed(1)}px,0) scaleX(${(len / 100).toFixed(3)})`;
    });
  }

  /* ---------- frame logic ---------- */

  function revNow() {
    revT = REV_TIME;
    burstLeft = 8;
    burstTimer = 0;
    dirty = true;
  }

  function step(dt: number, t: number, twos: boolean) {
    // smoothed scrub value
    prevProg = prog;
    prog += (progTarget - prog) * (1 - Math.exp(-dt * 10));
    if (Math.abs(progTarget - prog) < 1e-4) prog = progTarget;
    progVel = lerp(progVel, Math.abs(prog - prevProg) / Math.max(dt, 1e-4), 0.2);

    ptr.x += (ptr.tx - ptr.x) * (1 - Math.exp(-dt * 6));
    ptr.y += (ptr.ty - ptr.y) * (1 - Math.exp(-dt * 6));

    if (revT > 0) revT = Math.max(0, revT - dt);
    const envClick = revT / REV_TIME;

    const u = clamp(prog / 0.3);
    const v = clamp((prog - 0.3) / 0.7);
    const ptrW = 1 - smooth(0.25, 0.45, prog);

    // pose
    const yaw = lerp(PARK_YAW, 0, smooth(0, 1, u)) + ptr.x * rad(15) * ptrW;
    const speed = smooth(0.12, 0.75, v);
    const dist = Math.pow(v, 2.2) * (viewHalfWidth() + 3.6);
    rig.position.x = dist;
    rig.rotation.y = yaw;
    rig.rotation.z = -ptr.x * rad(6) * ptrW;
    rig.scale.set(1 + 0.2 * speed, 1 - 0.07 * speed, 1);

    const revP =
      smooth(0, 0.06, prog) * (0.35 + 0.65 * (1 - smooth(0.3, 1, prog)));
    const rev = Math.max(envClick, revP);
    const idle = paused ? 0 : 1;
    const S = idle * 0.15 + rev;
    shake.position.set(
      S * 0.012 * Math.sin(t * 71),
      S * 0.03 * (Math.sin(t * 93) + 0.6 * Math.sin(t * 131 + 1.3)),
      0,
    );
    shake.rotation.z = S * 0.012 * Math.sin(t * 107 + 0.7);

    const wheelie = 0.2 * smooth(0, 0.14, v) * (1 - 0.6 * smooth(0.4, 1, v));
    pitchPivot.rotation.z = wheelie + 0.05 * envClick;

    // wheels: rolling with position plus spin-up
    const progSpin = smooth(0, 0.05, prog) * (1 - smooth(0.3, 0.36, prog));
    const spinVel = envClick * 26 + progSpin * 12;
    wheelSpin += spinVel * dt;
    wheelRoll = dist / 0.72 + v * 30;

    // breathing camera
    if (!paused) breath += dt;
    if (twos) {
      // comic signature: wheels and smoke update on twos
      const stepDt = stepsSinceTwos || TWOS;
      stepsSinceTwos = 0;
      wheelApplied = wheelRoll + wheelSpin;
      for (const w of wheels) {
        const a = -(wheelApplied * (w.rear ? 1 : 0.0) + wheelRoll * (w.rear ? 0 : 1));
        w.spinner.quaternion.setFromAxisAngle(w.axis, a);
      }
      updatePuffs(stepDt);
    } else {
      stepsSinceTwos += dt;
    }

    // smoke emission
    if (burstLeft > 0) {
      burstTimer -= dt;
      if (burstTimer <= 0) {
        emitPuff();
        burstLeft--;
        burstTimer = 0.055;
      }
    }
    const rate = prog > 0.01 && prog < 0.9 ? clamp(progVel * 40, 0, 16) : 0;
    emitAcc += rate * dt;
    while (emitAcc >= 1) {
      emitAcc -= 1;
      emitPuff();
    }

    updateLines(speed);
    placeCamera(breath);
    rig.updateMatrixWorld(true);
  }

  let wheelRoll = 0;

  function viewHalfWidth() {
    return Math.tan(rad(camera.fov / 2)) * camDist * camera.aspect;
  }

  /* ---------- loop ---------- */

  let raf = 0;
  let last = 0;
  let timeAcc = 0;
  let inView = true;

  function animating() {
    return (
      dirty ||
      !paused ||
      revT > 0 ||
      burstLeft > 0 ||
      Math.abs(progTarget - prog) > 1e-4 ||
      Math.abs(ptr.tx - ptr.x) > 1e-3 ||
      anyPuff()
    );
  }

  function frame(now: number) {
    raf = 0;
    if (disposed) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    timeAcc += dt;
    if (animating()) {
      twosAcc += dt;
      let twos = false;
      if (twosAcc >= TWOS) {
        twosAcc %= TWOS;
        twos = true;
      }
      step(dt, timeAcc, twos);
      renderer.render(scene, camera);
      dirty = false;
    }
    schedule();
  }

  function schedule() {
    if (disposed || raf) return;
    if (inView && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  /* ---------- events ---------- */

  const io = new IntersectionObserver(
    (entries) => {
      inView = entries[entries.length - 1].isIntersecting;
      if (inView) {
        last = performance.now();
        schedule();
      } else stopLoop();
    },
    { rootMargin: '80px' },
  );
  io.observe(root);

  const onVis = () => {
    if (document.hidden) stopLoop();
    else {
      last = performance.now();
      schedule();
    }
  };
  document.addEventListener('visibilitychange', onVis);

  const ro = new ResizeObserver(() => resize());
  ro.observe(root);

  const onMove = (e: PointerEvent) => {
    ptr.tx = clamp((e.clientX / window.innerWidth) * 2 - 1, -1, 1);
    ptr.ty = clamp((e.clientY / window.innerHeight) * 2 - 1, -1, 1);
    schedule();
  };
  const onLeave = () => {
    ptr.tx = 0;
    ptr.ty = 0;
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);

  const hit = (e: MouseEvent | PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObject(pitchPivot, true).length > 0;
  };
  const onClick = (e: MouseEvent) => {
    if (hit(e)) revNow();
  };
  let hoverT = 0;
  const onHover = (e: PointerEvent) => {
    const n = performance.now();
    if (n - hoverT < 80) return;
    hoverT = n;
    canvas.style.cursor = hit(e) ? 'pointer' : '';
  };
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('pointermove', onHover);

  const onLost = (e: Event) => {
    e.preventDefault();
    stopLoop();
    opts.onLost?.();
  };
  canvas.addEventListener('webglcontextlost', onLost);

  resize();
  step(0.016, 0, true);
  renderer.render(scene, camera);
  last = performance.now();
  schedule();

  return {
    setProgress(p: number) {
      progTarget = clamp(p);
      schedule();
    },
    rev: revNow,
    setPaused(b: boolean) {
      paused = b;
      dirty = true;
      schedule();
    },
    dispose() {
      disposed = true;
      stopLoop();
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('pointermove', onHover);
      canvas.removeEventListener('webglcontextlost', onLost);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      toonCache.forEach((m) => m.dispose());
      outlineMat.dispose();
      gradient.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      lineEls.forEach((el) => el.remove());
      puffs.forEach((p) => p.el.remove());
    },
  };
}

/* ---------- glTF helpers ---------- */

async function loadGlb(url: string): Promise<THREE.Object3D | null> {
  let buf: ArrayBuffer;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    buf = await res.arrayBuffer();
  } catch {
    return null;
  }
  if (buf.byteLength < 20 || new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'glTF') {
    return null;
  }
  const loader = new GLTFLoader();
  const head = new TextDecoder('latin1').decode(
    new Uint8Array(buf, 0, Math.min(buf.byteLength, 262144)),
  );
  try {
    if (head.includes('EXT_meshopt_compression')) {
      const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
      loader.setMeshoptDecoder(MeshoptDecoder);
    }
    const gltf = await loader.parseAsync(buf, '');
    return gltf.scene;
  } catch (err) {
    console.warn('[hero-bike] glb failed to parse, using placeholder', err);
    return null;
  }
}

function roleColor(m: THREE.MeshStandardMaterial, meshName: string): number {
  const name = `${m.name ?? ''} ${meshName}`.toLowerCase();
  const hsl = { h: 0, s: 0, l: 0.5 };
  if (m.color) m.color.getHSL(hsl);
  if (/tire|tyre|rubber/.test(name)) return COL.tyre;
  if (/tank|fender|mudguard|fairing|body|paint|panel|cowl/.test(name)) return COL.red;
  if (/seat|grip|leather|cable|hose/.test(name)) return COL.inkLite;
  if (/chrome|metal|steel|alu|exhaust|pipe|rim|spoke|fork|engine|disc|brake/.test(name)) {
    return COL.chrome;
  }
  if ((m.metalness ?? 0) > 0.5) return COL.chrome;
  if (/gold|brass|light|lamp|lens/.test(name)) return COL.gold;
  if (hsl.l < 0.16) return COL.inkLite;
  if (hsl.s > 0.35 && hsl.l > 0.2) {
    return hsl.h > 0.09 && hsl.h < 0.18 ? COL.gold : COL.red;
  }
  return hsl.l > 0.8 ? COL.cream : COL.chrome;
}
