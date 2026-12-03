/*
 * The owner's tool cart: a GLB rolling cart beside the bike with the task tools lying on it all the time as
 * garage clutter (ratchet, filters, oil bottles, funnel, plug sockets, work lamp, cloth). The tools are the
 * SAME GLB files the task props use (decoded once by world/prop-glb.ts, nothing is generated twice). The static
 * cart and all its tools are merged into one mesh with one atlas (base colour plus the packed roughness and
 * metal map), so the whole cart is one draw call plus its ink outline.
 *
 * During a task, a press on a tool that is in view selects it exactly like its hotbar slot: the press is
 * forwarded to the tray chip of that part (`[data-tray="<part>"]`), so the tray's own pointer handlers run
 * (tap selects, drag carries). Outside a task the cart does nothing. The hotbar stays: close task cameras
 * do not show the cart.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Feature } from './api.ts';
import { propScene } from '../world/prop-glb.ts';
import { sceneEnvMap } from './task-glb.ts';

/** Where the cart stands (world metres, floor level) and which way its long side runs. */
export const CART_AT = { x: -2.03, z: -1.2, yaw: 0 } as const;

interface ToolSpec {
  /** GLB id (same file as the task prop). */
  id: string;
  /** Tray chip values this tool selects, first one present in the open task wins. */
  parts: readonly string[];
  /** Position on the top tray as fractions of its width (x) and length (z), -0.5..0.5. */
  at: readonly [number, number];
  yaw: number;
  /** Rotation about X and Z (radians) applied before the tool is dropped on the tray: lays an upright model down. */
  lay?: readonly [number, number];
  /** Dry task: the cloth is a button, not a tray chip. */
  button?: string;
}

const H = Math.PI / 2;
export const CART_TOOLS: readonly ToolSpec[] = [
  { id: 't_ratchet', parts: ['ratchet'], at: [-0.28, -0.34], yaw: 0.4, lay: [H, 0] },
  { id: 't_filter_new', parts: ['filter_new'], at: [0.25, -0.34], yaw: 0.1 },
  { id: 't_filter_box', parts: ['filter_box'], at: [-0.25, -0.1], yaw: -0.3 },
  { id: 't_filter_slim', parts: ['filter_slim'], at: [0.0, -0.05], yaw: 0.25 },
  { id: 't_oil_bottle', parts: ['bottle_oil', 'bottle_engine'], at: [0.27, 0.12], yaw: 0.6 },
  { id: 't_gear_bottle', parts: ['bottle_gear'], at: [-0.22, 0.2], yaw: -0.5 },
  { id: 't_funnel', parts: [], at: [0.05, 0.22], yaw: 0.9 },
  { id: 't_plug_socket', parts: ['socket_plug'], at: [-0.3, 0.38], yaw: 1.2, lay: [H, 0] },
  { id: 't_plug_socket_wide', parts: ['socket_wide'], at: [0.0, 0.4], yaw: 2.0, lay: [H, 0] },
  { id: 't_work_lamp', parts: ['lamp'], at: [0.27, 0.38], yaw: -0.2 },
  { id: 't_rag', parts: [], at: [0.3, -0.12], yaw: 0.5, button: '[data-dry="cloth"]' },
];

const CART_ID = 't_cart';
/** Atlas cell in px at the high tier: the cart takes 2x2 cells (top left), each tool one cell. */
const CELL = 512;

interface Placed {
  spec: ToolSpec;
  box: THREE.Box3;
}

/** Copy any attribute (also quantised ones) into plain floats. */
function floatAttr(src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number): THREE.BufferAttribute {
  const out = new Float32Array(src.count * size);
  for (let i = 0; i < src.count; i++) {
    out[i * size] = src.getX(i);
    out[i * size + 1] = src.getY(i);
    if (size > 2) out[i * size + 2] = src.getZ(i);
  }
  return new THREE.BufferAttribute(out, size);
}

/** Geometry of one source mesh baked into `matrix`, UVs remapped into the atlas cell (x, y, w, h in 0..1). */
function bake(
  m: THREE.Mesh,
  matrix: THREE.Matrix4,
  cell: readonly [number, number, number, number],
): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = m.geometry.getAttribute('position');
  g.setAttribute('position', floatAttr(pos, 3));
  g.setAttribute('normal', floatAttr(m.geometry.getAttribute('normal'), 3));
  const uv = m.geometry.getAttribute('uv');
  const f = floatAttr(uv, 2);
  const inset = 0.006;
  for (let i = 0; i < f.count; i++) {
    const u = Math.min(1, Math.max(0, f.getX(i)));
    const v = Math.min(1, Math.max(0, f.getY(i)));
    f.setXY(i, cell[0] + (inset + u * (1 - 2 * inset)) * cell[2], cell[1] + (inset + v * (1 - 2 * inset)) * cell[3]);
  }
  g.setAttribute('uv', f);
  if (m.geometry.index) {
    const idx = m.geometry.index;
    const a = new Uint32Array(idx.count);
    for (let i = 0; i < idx.count; i++) a[i] = idx.getX(i);
    g.setIndex(new THREE.BufferAttribute(a, 1));
  }
  g.applyMatrix4(matrix);
  return g;
}

type Img = CanvasImageSource & { width: number; height: number };
const imageOf = (t: THREE.Texture | null | undefined): Img | null => {
  const i = t?.image as Img | undefined;
  return i && i.width ? i : null;
};

export const toolCartFeature: Feature = (ctx) => {
  const cartSrc = propScene(CART_ID);
  if (!cartSrc) return;
  const { scene, disposer } = ctx;
  const low = ctx.tier() === 'low';
  const cell = low ? CELL / 2 : CELL;
  const size = cell * 4;

  const root = new THREE.Group();
  root.name = 'tool_cart';
  root.position.set(CART_AT.x, 0, CART_AT.z);
  root.rotation.y = CART_AT.yaw;
  scene.add(root);
  disposer.add(() => root.removeFromParent());

  const baseCv = document.createElement('canvas');
  baseCv.width = baseCv.height = size;
  const ormCv = document.createElement('canvas');
  ormCv.width = ormCv.height = size;
  const bctx = baseCv.getContext('2d');
  const octx = ormCv.getContext('2d');
  if (!bctx || !octx) return;
  bctx.fillStyle = '#7f7f7f';
  bctx.fillRect(0, 0, size, size);
  octx.fillStyle = '#ffa060'; // occlusion 1, roughness 0.63, metal 0.38 where nothing is drawn
  octx.fillRect(0, 0, size, size);

  const sourceMesh = (scn: THREE.Object3D): THREE.Mesh[] => {
    const out: THREE.Mesh[] = [];
    scn.updateMatrixWorld(true);
    scn.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) out.push(m);
    });
    return out;
  };
  const paint = (m: THREE.Mesh, x: number, y: number, w: number, h: number) => {
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    const base = imageOf(mat.map);
    if (base) bctx.drawImage(base, x, y, w, h);
    const orm = imageOf(mat.metalnessMap ?? mat.roughnessMap);
    if (orm) octx.drawImage(orm, x, y, w, h);
  };
  const frac = (x: number, y: number, w: number, h: number): [number, number, number, number] => [
    x / size,
    y / size,
    w / size,
    h / size,
  ];

  const parts: THREE.BufferGeometry[] = [];

  /* the cart: 2x2 cells at the top left */
  const cartMeshes = sourceMesh(cartSrc);
  const cartBox = new THREE.Box3();
  for (const m of cartMeshes) {
    paint(m, 0, 0, cell * 2, cell * 2);
    parts.push(bake(m, m.matrixWorld, frac(0, 0, cell * 2, cell * 2)));
    cartBox.expandByObject(m);
  }
  if (!parts.length) return;

  /* tray surface: raycast down on the cart geometry */
  const cartGeo = mergeGeometries(parts.map((g) => g.clone()), false);
  const cartMesh = new THREE.Mesh(cartGeo, new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const sz = cartBox.getSize(new THREE.Vector3());
  const ctr = cartBox.getCenter(new THREE.Vector3());
  /** Highest surface of the cart below y = top at the point (x, z), in cart space. */
  const trayY = (x: number, z: number): number => {
    ray.set(new THREE.Vector3(x, cartBox.max.y + 0.2, z), down);
    const hit = ray.intersectObject(cartMesh, false)[0];
    return hit ? hit.point.y : cartBox.max.y;
  };

  /* tools, one atlas cell each (x runs right of the cart, then the rows under it) */
  const cells: [number, number][] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (c >= 2 || r >= 2) cells.push([c * cell, r * cell]);
  const placed: Placed[] = [];
  let cellAt = 0;
  for (const spec of CART_TOOLS) {
    const src = propScene(spec.id);
    const slot = cells[cellAt];
    if (!src || !slot) continue;
    const meshes = sourceMesh(src);
    if (!meshes.length) continue;
    cellAt++;
    const [cx, cy] = slot;
    // Tool matrix: lay it down, spin it, then drop it so its lowest point rests on the tray.
    const x = ctr.x + spec.at[0] * sz.x * 0.8;
    const z = ctr.z + spec.at[1] * sz.z * 0.8;
    const rot = new THREE.Matrix4()
      .makeRotationY(spec.yaw)
      .multiply(new THREE.Matrix4().makeRotationX(spec.lay?.[0] ?? 0))
      .multiply(new THREE.Matrix4().makeRotationZ(spec.lay?.[1] ?? 0));
    const local = new THREE.Box3();
    for (const m of meshes) {
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox as THREE.Box3;
      local.union(b.clone().applyMatrix4(m.matrixWorld).applyMatrix4(rot));
    }
    const y = trayY(x, z) - local.min.y;
    const place = new THREE.Matrix4().makeTranslation(x, y, z).multiply(rot);
    const box = new THREE.Box3();
    for (const m of meshes) {
      paint(m, cx, cy, cell, cell);
      const mx = new THREE.Matrix4().multiplyMatrices(place, m.matrixWorld);
      parts.push(bake(m, mx, frac(cx, cy, cell, cell)));
      const b = m.geometry.boundingBox as THREE.Box3;
      box.union(b.clone().applyMatrix4(mx));
    }
    placed.push({ spec, box: box.expandByScalar(0.012) });
  }

  const geo = disposer.track(mergeGeometries(parts, false));
  for (const g of parts) g.dispose();
  cartGeo.dispose();
  cartMesh.material.dispose();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();

  const mkTex = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = disposer.track(new THREE.CanvasTexture(cv));
    t.flipY = false;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const baseTex = mkTex(baseCv, true);
  const ormTex = mkTex(ormCv, false);
  const mat = disposer.track(
    new THREE.MeshStandardMaterial({
      map: baseTex,
      roughnessMap: ormTex,
      metalnessMap: ormTex,
      roughness: 1,
      metalness: 1,
      envMap: sceneEnvMap(scene),
      envMapIntensity: 0.4,
    }),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'tool_cart_body';
  mesh.raycast = () => {};
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  root.add(mesh);
  ctx.kit.addInk(mesh, 'prop');

  /* ---------- selecting a tool from the cart during a task ---------- */
  const canvas = ctx.renderer.domElement;
  const ndc = new THREE.Vector2();
  const rc = new THREE.Raycaster();
  const inv = new THREE.Matrix4();
  const tmp = new THREE.Vector3();
  const visibleChip = (parts: readonly string[]): HTMLElement | null => {
    for (const p of parts) {
      const el = document.querySelector<HTMLElement>(`[data-tray="${p}"]`);
      if (el && !el.hidden && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0) return el;
    }
    return null;
  };
  const onDown = (e: PointerEvent) => {
    if (e.target !== canvas || !ctx.focus.current()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    rc.setFromCamera(ndc, ctx.camera);
    // Into cart space, so the boxes stay axis aligned whatever the yaw.
    root.updateMatrixWorld(true);
    inv.copy(root.matrixWorld).invert();
    const o = rc.ray.origin.clone().applyMatrix4(inv);
    const d = rc.ray.direction.clone().transformDirection(inv);
    const local = new THREE.Ray(o, d);
    let best: Placed | null = null;
    let bestT = Infinity;
    for (const p of placed) {
      const hit = local.intersectBox(p.box, tmp);
      if (!hit) continue;
      const t = hit.distanceTo(o);
      if (t < bestT) {
        bestT = t;
        best = p;
      }
    }
    if (!best) return;
    // Something solid in front (the bike, a wall) hides the tool.
    const wall = rc.intersectObjects([ctx.bike.root], true).find((h) => !h.object.userData.isOutline);
    if (wall && wall.distance < bestT - 0.02) return;
    const chip = visibleChip(best.spec.parts);
    const button = best.spec.button ? document.querySelector<HTMLElement>(best.spec.button) : null;
    if (chip) {
      e.stopImmediatePropagation();
      e.preventDefault();
      chip.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          button: 0,
          buttons: 1,
          clientX: e.clientX,
          clientY: e.clientY,
          isPrimary: e.isPrimary,
        }),
      );
    } else if (button && !button.hidden && button.getClientRects().length > 0) {
      e.stopImmediatePropagation();
      e.preventDefault();
      button.click();
    }
  };
  // Capture on the window runs before the canvas gesture handlers of the open task.
  window.addEventListener('pointerdown', onDown, true);
  disposer.add(() => window.removeEventListener('pointerdown', onDown, true));
};
