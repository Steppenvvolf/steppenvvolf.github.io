/*
 * 3D bottles for the memory shelf, built at runtime: lathe bodies (a rounded
 * square extrusion for the square ones), caps and stoppers, merged into ONE
 * vertex coloured mesh with an ink outline, plus ONE label mesh that reads a
 * single canvas atlas (3x3 cells). That is three draw calls for nine bottles,
 * plus the outline. Pick targets are invisible boxes (never drawn). Labels are
 * original: a flat colour, a border or a few dots, and the name in plain
 * type. Everything goes through the feature disposer.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FeatureContext } from './api.ts';
import { arc, lathe, roundedRect, slab } from './oil-models.ts';
import {
  BOTTLE_IDS,
  LABELS,
  SILHOUETTES,
  layoutSlots,
  silhouetteHeight,
} from './bottles-model.ts';
import type { BottleId, LabelDesign, Silhouette, Slot } from './bottles-model.ts';
import { bottleNode, bottlePart, loadBottleModel } from './bottles-glb.ts';

const HALF_PI = Math.PI / 2;
const CELL = 512;
const GRID = 3;
const SEG = 14;

/* ---------- geometry ---------- */

type Part = { geo: THREE.BufferGeometry; color: number | 'liquid' };

/** Profile (radius, y) of a bottle from base to lip, closed on the axis. */
function profile(s: Silhouette, rb: number, bodyH: number): [number, number][] {
  const rs = rb * s.taper;
  const pts: [number, number][] = [
    [0, 0],
    [rb * 0.9, 0],
    [rb, Math.min(0.004, bodyH * 0.5)],
    [rs, bodyH],
  ];
  const n = 4;
  for (const [r, y] of arc(0, 0, 1, 0, HALF_PI, n).slice(1)) {
    pts.push([s.neckR + (rs - s.neckR) * r, bodyH + s.shoulderH * y]);
  }
  const top = bodyH + s.shoulderH + s.neckH;
  pts.push([s.neckR, top - 0.008]);
  pts.push([s.neckR * 1.2, top - 0.006]);
  pts.push([s.neckR * 1.2, top]);
  pts.push([0, top]);
  return pts;
}

function body(s: Silhouette): THREE.BufferGeometry {
  if (s.kind === 'square') {
    const lo = slab(roundedRect(s.w, s.d, s.corner), s.bodyH, 0.002);
    const sh = lathe(profile(s, s.w / 2 - 0.001, 0.004), SEG);
    sh.translate(0, s.bodyH - 0.004, 0);
    return mergeKeep([lo, sh]);
  }
  const g = lathe(profile(s, s.w / 2, s.bodyH), SEG);
  if (s.kind === 'flat') {
    const base = s.d / s.w;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, Math.max(0, (pos.getY(i) - s.bodyH) / s.shoulderH));
      const k = base + (1 - base) * t * t;
      pos.setZ(i, pos.getZ(i) * k);
      const nz = nor.getZ(i) / k;
      const l = Math.hypot(nor.getX(i), nor.getY(i), nz) || 1;
      nor.setXYZ(i, nor.getX(i) / l, nor.getY(i) / l, nz / l);
    }
  }
  return g;
}

/** Non indexed geometry with plain float position, normal and uv only (a decoded GLB may carry quantised ints). */
function flat(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [
    ['position', 3],
    ['normal', 3],
    ['uv', 2],
  ] as const) {
    const a = src.getAttribute(name);
    const f = new Float32Array((a ? a.count : src.getAttribute('position').count) * size);
    if (a) {
      for (let i = 0; i < a.count; i++) {
        f[i * size] = a.getX(i);
        f[i * size + 1] = a.getY(i);
        if (size === 3) f[i * size + 2] = a.getZ(i);
      }
    }
    out.setAttribute(name, new THREE.BufferAttribute(f, size));
  }
  if (src !== g) src.dispose();
  return out;
}

function mergeKeep(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const f = list.map(flat);
  const out = mergeGeometries(f, false) ?? new THREE.BufferGeometry();
  for (const g of [...list, ...f]) g.dispose();
  return out;
}

function capParts(s: Silhouette): Part[] {
  const y0 = s.bodyH + s.shoulderH + s.neckH;
  const c = s.cap;
  const cyl = (r: number, h: number, y: number, color: number | 'liquid'): Part => ({
    geo: new THREE.CylinderGeometry(r * 0.96, r, h, SEG).translate(0, y + h / 2, 0),
    color,
  });
  if (c.kind === 'cork') {
    const head = c.head ?? c.color;
    return [
      cyl(c.r * 0.92, c.h * 0.62, y0 - 0.002, c.color),
      cyl(c.r * 1.3, c.h * 0.4, y0 + c.h * 0.6, head),
    ];
  }
  if (c.kind === 'foil') return [cyl(c.r, c.h, y0 - 0.006, c.color)];
  return [cyl(c.r, c.h, y0, c.color)];
}

/** Label patch, bottle facing +Z. Returns the geometry and its size in metres. */
function labelPatch(s: Silhouette): { geo: THREE.BufferGeometry; lw: number; lh: number } {
  const lh = Math.min(s.bodyH * 0.55, 0.07);
  const yc = s.bodyH * 0.5;
  if (s.kind === 'square') {
    const lw = s.w - 2 * s.corner - 0.012;
    const g = new THREE.PlaneGeometry(lw, lh).translate(0, yc, s.d / 2 + 0.0006);
    return { geo: g, lw, lh };
  }
  const rb = s.w / 2;
  const span = s.kind === 'flat' ? 1.5 : 1.7;
  const g = new THREE.CylinderGeometry(rb + 0.0006, rb + 0.0006, lh, 18, 1, true, -span / 2, span);
  g.translate(0, yc, 0);
  if (s.kind === 'flat') {
    const k = s.d / s.w;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      pos.setZ(i, pos.getZ(i) * k);
      const nz = nor.getZ(i) / k;
      const l = Math.hypot(nor.getX(i), nor.getY(i), nz) || 1;
      nor.setXYZ(i, nor.getX(i) / l, nor.getY(i) / l, nz / l);
    }
  }
  return { geo: g, lw: rb * span, lh };
}

/* ---------- label atlas ---------- */

/** The two families the game already loads (--f-display, --f-body), read from the game root so every device draws the same labels. */
const FALLBACK = {
  display: "Anton, Impact, 'Arial Narrow', sans-serif",
  body: "'Inter Variable', Inter, system-ui, 'DejaVu Sans', sans-serif",
};
let FONTS: { display: string; serif: string; sans: string; hand: string } = {
  display: FALLBACK.display,
  serif: FALLBACK.display,
  sans: FALLBACK.body,
  hand: FALLBACK.display,
};
function readFonts(el: Element | null) {
  const cs = el ? getComputedStyle(el) : null;
  const display = cs?.getPropertyValue('--f-display').trim() || FALLBACK.display;
  const body = cs?.getPropertyValue('--f-body').trim() || FALLBACK.body;
  // Every look uses one of the two game families. "serif" labels use the display face too.
  FONTS = { display, serif: display, sans: body, hand: display };
}

const css = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function fit(g: CanvasRenderingContext2D, text: string, maxW: number, maxPx: number, family: string, weight: string) {
  let px = maxPx;
  g.font = `${weight} ${px}px ${family}`;
  const w = g.measureText(text).width;
  if (w > maxW) {
    px = Math.max(8, Math.floor((px * maxW) / w));
    g.font = `${weight} ${px}px ${family}`;
  }
  return px;
}

function drawLabel(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  d: LabelDesign,
  lines: { l1: string; l2: string; sub: string },
) {
  const fam = FONTS[d.font];
  const weight = d.font === 'serif' || d.font === 'sans' ? '700' : '400';
  const hand = d.font === 'hand';
  g.fillStyle = css(d.bg);
  g.fillRect(0, 0, W, H);
  g.strokeStyle = css(d.accent);
  g.fillStyle = css(d.accent);
  if (d.motif === 'frame') {
    g.lineWidth = W * 0.03;
    g.strokeRect(W * 0.05, H * 0.05, W * 0.9, H * 0.9);
  } else if (d.motif === 'stripe') {
    g.fillRect(0, 0, W, H * 0.09);
    g.fillRect(0, H * 0.91, W, H * 0.09);
  } else if (d.motif === 'dots') {
    for (let i = 0; i < 5; i++) {
      g.beginPath();
      g.arc(W * (0.2 + i * 0.15), H * 0.93, W * 0.028, 0, Math.PI * 2);
      g.fill();
    }
    g.fillRect(0, 0, W, H * 0.05);
  }
  g.fillStyle = css(d.fg);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const draw = (text: string, x: number, y: number, maxW: number, maxPx: number, seed: number) => {
    if (!hand) {
      fit(g, text, maxW, maxPx, fam, weight);
      g.fillText(text, x, y);
      return;
    }
    // Home-made look from the display face: uneven baseline and size, a slight turn per letter and per line.
    const px = fit(g, text, maxW * 0.92, maxPx, fam, weight);
    const chars = [...text];
    const rnd = (i: number) => {
      const v = Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453;
      return v - Math.floor(v) - 0.5;
    };
    const sizes = chars.map((_, i) => px * (1 + rnd(i) * 0.16));
    const widths = chars.map((c, i) => {
      g.font = `${weight} ${sizes[i]}px ${fam}`;
      return g.measureText(c).width;
    });
    const total = widths.reduce((a, w) => a + w, 0);
    const k = total > maxW ? maxW / total : 1;
    g.save();
    g.translate(x, y);
    g.rotate(-0.045 + rnd(99) * 0.03);
    let cx = (-total * k) / 2;
    chars.forEach((c, i) => {
      g.save();
      g.translate(cx + (widths[i] * k) / 2, rnd(i + 31) * px * 0.14);
      g.rotate(rnd(i + 7) * 0.12);
      g.scale(k, 1);
      g.font = `${weight} ${sizes[i]}px ${fam}`;
      g.fillText(c, 0, 0);
      g.restore();
      cx += widths[i] * k;
    });
    g.restore();
  };
  const two = lines.l2.length > 0;
  const big = hand ? H * 0.26 : H * 0.23;
  const y1 = two ? H * 0.34 : H * 0.44;
  draw(lines.l1, W / 2, y1, W * 0.84, big, 1);
  if (two) draw(lines.l2, W / 2, H * 0.57, W * 0.84, big, 2);
  if (lines.sub) {
    g.fillStyle = css(hand ? d.accent : d.fg);
    draw(lines.sub, W / 2, H * 0.78, W * 0.8, hand ? H * 0.1 : H * 0.085, 3);
  }
}

export interface BottleProps {
  root: THREE.Group;
  /** Invisible pick boxes, one per bottle. */
  proxies: THREE.Mesh[];
  idOf(mesh: THREE.Object3D): BottleId | null;
  /** Redraw the labels (fonts that arrive late). */
  redraw(): void;
  slots: Slot[];
  /** Label art of one bottle as a canvas copy, for the card. */
  labelCanvas(id: BottleId, px: number): HTMLCanvasElement | null;
}

export function createBottleProps(ctx: FeatureContext): BottleProps {
  const { disposer, kit, scene, t } = ctx;
  const root = new THREE.Group();
  root.name = 'shelf_bottles';
  scene.add(root);
  disposer.add(() => root.removeFromParent());

  const slots = layoutSlots();
  const bodies: THREE.BufferGeometry[] = [];
  const labels: THREE.BufferGeometry[] = [];
  const proxies: THREE.Mesh[] = [];
  const byMesh = new Map<THREE.Object3D, BottleId>();
  const sizes: Record<string, { lw: number; lh: number }> = {};

  const proxyMat = disposer.track(
    new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const col = new THREE.Color();

  slots.forEach((slot) => {
    const s = SILHOUETTES[slot.id];
    const idx = BOTTLE_IDS.indexOf(slot.id);
    // Bottle models face +Z. The player stands to the west (-X), so turn the front toward -X.
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -HALF_PI + slot.yaw);
    m.compose(new THREE.Vector3(slot.x, slot.y, slot.z), q, new THREE.Vector3(1, 1, 1));

    // Body and caps with vertex colours.
    const fillY = s.fill * (s.bodyH + s.shoulderH);
    const parts: Part[] = [{ geo: body(s), color: 'liquid' }, ...capParts(s)];
    for (const p of parts) {
      const g = flat(p.geo);
      p.geo.dispose();
      const pos = g.getAttribute('position');
      const c = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const hex = p.color === 'liquid' ? (pos.getY(i) <= fillY ? s.liquid : s.glass) : p.color;
        col.set(hex);
        c[i * 3] = col.r;
        c[i * 3 + 1] = col.g;
        c[i * 3 + 2] = col.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.applyMatrix4(m);
      bodies.push(g);
    }

    // Label patch with atlas uvs.
    const lp = labelPatch(s);
    sizes[slot.id] = { lw: lp.lw, lh: lp.lh };
    const scale = CELL / Math.max(lp.lw, lp.lh);
    const dw = lp.lw * scale;
    const dh = lp.lh * scale;
    const cx = idx % GRID;
    const cy = Math.floor(idx / GRID);
    const lg = flat(lp.geo);
    lp.geo.dispose();
    const uv = lg.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      const u = (cx * CELL + uv.getX(i) * dw) / (CELL * GRID);
      const v = 1 - (cy * CELL + (1 - uv.getY(i)) * dh) / (CELL * GRID);
      uv.setXY(i, u, v);
    }
    lg.applyMatrix4(m);
    labels.push(lg);

    // Pick box: a little wider than the bottle, never drawn.
    const h = silhouetteHeight(s);
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(s.w + 0.012, h + 0.02, Math.max(s.d, 0.06) + 0.02),
      proxyMat,
    );
    disposer.track(box.geometry);
    box.position.set(slot.x, slot.y + h / 2, slot.z);
    box.rotation.y = -HALF_PI + slot.yaw;
    box.name = `bottle_pick_${slot.id}`;
    box.visible = false;
    root.add(box);
    proxies.push(box);
    byMesh.set(box, slot.id);
  });
  root.updateMatrixWorld(true);

  // One mesh for every glass body, cap and stopper. Vertex colours, one material.
  const bodyGeo = disposer.track(mergeGeometries(bodies, false) ?? new THREE.BufferGeometry());
  for (const g of bodies) g.dispose();
  const bodyMat = disposer.track(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.05 }),
  );
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.name = 'shelf_bottle_bodies';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.raycast = () => {};
  root.add(bodyMesh);
  kit.addInk(bodyMesh, 'prop');

  // Label atlas.
  const canvas = document.createElement('canvas');
  canvas.width = CELL * GRID;
  canvas.height = CELL * GRID;
  const g2 = canvas.getContext('2d');
  const draw = () => {
    if (!g2) return;
    readFonts(ctx.renderer.domElement.closest('.cth'));
    g2.clearRect(0, 0, canvas.width, canvas.height);
    BOTTLE_IDS.forEach((id, i) => {
      const sz = sizes[id];
      if (!sz) return;
      const scale = CELL / Math.max(sz.lw, sz.lh);
      const W = Math.round(sz.lw * scale);
      const H = Math.round(sz.lh * scale);
      g2.save();
      g2.translate((i % GRID) * CELL, Math.floor(i / GRID) * CELL);
      g2.beginPath();
      g2.rect(0, 0, W, H);
      g2.clip();
      drawLabel(g2, W, H, LABELS[id], {
        l1: t(`bottles.${id}.label1`),
        l2: t(`bottles.${id}.label2`),
        sub: t(`bottles.${id}.labelSub`),
      });
      g2.restore();
    });
  };
  draw();
  const tex = disposer.track(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const labelGeo = disposer.track(mergeGeometries(labels, false) ?? new THREE.BufferGeometry());
  for (const g of labels) g.dispose();
  const labelMat = disposer.track(
    new THREE.MeshLambertMaterial({
      map: tex,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const labelMesh = new THREE.Mesh(labelGeo, labelMat);
  labelMesh.name = 'shelf_bottle_labels';
  labelMesh.raycast = () => {};
  labelMesh.receiveShadow = true;
  root.add(labelMesh);

  let alive = true;
  const abort = new AbortController();
  disposer.add(() => {
    alive = false;
    abort.abort();
  });

  /**
   * Swap the coded bottles for the modelled ones once the GLB is in (the coded ones stay if it never
   * arrives). Glass, liquid, caps and label strips are each merged into one mesh for the nine bottles:
   * four draw calls, plus the ink on the liquid and the caps (the glass has none, its hull would show
   * through it).
   */
  function useModel(model: THREE.Group) {
    const glassG: THREE.BufferGeometry[] = [];
    const liquidG: THREE.BufferGeometry[] = [];
    const capG: THREE.BufferGeometry[] = [];
    const labelG: THREE.BufferGeometry[] = [];
    const hi = ctx.tier() === 'high';
    const rel = new THREE.Matrix4();
    const mm = new THREE.Matrix4();
    const qq = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const paint = (g: THREE.BufferGeometry, color: (y: number) => [number, number, number, number], alpha: boolean) => {
      const pos = g.getAttribute('position');
      const n = alpha ? 4 : 3;
      const c = new Float32Array(pos.count * n);
      for (let i = 0; i < pos.count; i++) {
        const k = color(pos.getY(i));
        c[i * n] = k[0];
        c[i * n + 1] = k[1];
        c[i * n + 2] = k[2];
        if (alpha) c[i * n + 3] = k[3];
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, n));
    };
    const nextSizes: Record<string, { lw: number; lh: number }> = {};
    for (const slot of slots) {
      const node = bottleNode(model, slot.id);
      if (!node) return;
      const s = SILHOUETTES[slot.id];
      const idx = BOTTLE_IDS.indexOf(slot.id);
      qq.setFromAxisAngle(up, -HALF_PI + slot.yaw);
      mm.compose(new THREE.Vector3(slot.x, slot.y, slot.z), qq, new THREE.Vector3(1, 1, 1));
      node.updateMatrixWorld(true);
      const inv = node.matrixWorld.clone().invert();
      const part = (p: 'glass' | 'liquid' | 'cap' | 'label') => {
        const mesh = bottlePart(node, slot.id, p);
        if (!mesh) return null;
        rel.multiplyMatrices(inv, mesh.matrixWorld);
        const g = flat(mesh.geometry);
        g.applyMatrix4(rel);
        return { g, mesh };
      };
      const gl = part('glass');
      const li = part('liquid');
      const ca = part('cap');
      const lb = part('label');
      if (!gl || !li || !ca || !lb) return;
      const gc = new THREE.Color(s.glass);
      const lum = 0.2126 * gc.r + 0.7152 * gc.g + 0.0722 * gc.b;
      if (hi) gc.lerp(new THREE.Color(1, 1, 1), 0.4);
      const a = Math.min(0.7, Math.max(0.16, 0.6 - 0.55 * lum));
      paint(gl.g, () => [gc.r, gc.g, gc.b, a], !hi);
      const lc = new THREE.Color(s.liquid);
      paint(li.g, () => [lc.r, lc.g, lc.b, 1], false);
      const y0 = s.bodyH + s.shoulderH + s.neckH;
      const c1 = new THREE.Color(s.cap.color);
      const c2 = new THREE.Color(s.cap.head ?? s.cap.color);
      const cut = s.cap.kind === 'cork' ? y0 + s.cap.h * 0.6 : Infinity;
      paint(ca.g, (y) => (y > cut ? [c2.r, c2.g, c2.b, 1] : [c1.r, c1.g, c1.b, 1]), false);
      // Label strip: its uvs run 0..1 in the file (v measured from the top of the strip, glTF style).
      const lw = Number(lb.mesh.userData.lw ?? lb.mesh.parent?.userData.lw);
      const lh = Number(lb.mesh.userData.lh ?? lb.mesh.parent?.userData.lh);
      if (!(lw > 0) || !(lh > 0)) return;
      nextSizes[slot.id] = { lw, lh };
      const scale = CELL / Math.max(lw, lh);
      const dw = lw * scale;
      const dh = lh * scale;
      const cx = idx % GRID;
      const cy = Math.floor(idx / GRID);
      const uv = lb.g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        const u = (cx * CELL + uv.getX(i) * dw) / (CELL * GRID);
        const v = 1 - (cy * CELL + uv.getY(i) * dh) / (CELL * GRID);
        uv.setXY(i, u, v);
      }
      for (const [list, p] of [
        [glassG, gl],
        [liquidG, li],
        [capG, ca],
        [labelG, lb],
      ] as const) {
        p.g.applyMatrix4(mm);
        list.push(p.g);
      }
    }
    if (!alive || glassG.length !== slots.length) return;
    const merged = (list: THREE.BufferGeometry[]) => {
      const g = disposer.track(mergeGeometries(list, false) ?? new THREE.BufferGeometry());
      for (const x of list) x.dispose();
      return g;
    };
    const make = (name: string, geo: THREE.BufferGeometry, material: THREE.Material, shadow: boolean) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = name;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      root.add(mesh);
      return mesh;
    };
    const glassMat = disposer.track(
      hi
        ? new THREE.MeshPhysicalMaterial({
            vertexColors: true,
            transmission: 1,
            thickness: 0.008,
            ior: 1.5,
            roughness: 0.05,
            metalness: 0,
            envMapIntensity: 1.1,
          })
        : new THREE.MeshStandardMaterial({
            vertexColors: true,
            transparent: true,
            depthWrite: false,
            roughness: 0.14,
            metalness: 0.05,
          }),
    );
    const liquidMat = disposer.track(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0 }),
    );
    const capMat = disposer.track(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05 }),
    );
    const glass = make('shelf_bottle_glass', merged(glassG), glassMat, false);
    glass.renderOrder = 1;
    const liquid = make('shelf_bottle_liquid', merged(liquidG), liquidMat, true);
    const caps = make('shelf_bottle_caps', merged(capG), capMat, true);
    kit.addInk(liquid, 'prop');
    kit.addInk(caps, 'prop');
    const oldLabels = labelMesh.geometry;
    labelMesh.geometry = merged(labelG);
    oldLabels.dispose();
    bodyMesh.visible = false;
    Object.assign(sizes, nextSizes);
    draw();
    tex.needsUpdate = true;
  }
  void loadBottleModel(ctx.assetBaseUrl, abort.signal).then((model) => {
    if (model && alive) useModel(model);
  });
  // Web fonts that load after the first draw (the display face): redraw once they are in.
  void document.fonts?.ready.then(() => {
    if (!alive) return;
    draw();
    tex.needsUpdate = true;
  });

  return {
    root,
    proxies,
    slots,
    idOf: (mesh) => byMesh.get(mesh) ?? null,
    redraw() {
      draw();
      tex.needsUpdate = true;
    },
    labelCanvas(id, px) {
      const sz = sizes[id];
      const i = BOTTLE_IDS.indexOf(id);
      if (!sz || i < 0) return null;
      const scale = CELL / Math.max(sz.lw, sz.lh);
      const W = Math.round(sz.lw * scale);
      const H = Math.round(sz.lh * scale);
      const out = document.createElement('canvas');
      out.width = px;
      out.height = Math.round((px * H) / W);
      out.getContext('2d')?.drawImage(
        canvas,
        (i % GRID) * CELL,
        Math.floor(i / GRID) * CELL,
        W,
        H,
        0,
        0,
        out.width,
        out.height,
      );
      return out;
    },
  };
}
