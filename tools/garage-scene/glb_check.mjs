// Compare a remodelled GLB with the one it replaces: name, origin, size, forward axis, node names.
//   node glb_check.mjs <new.glb> <original.glb> [--force]
// Exit 0 = fine (warnings printed), 2 = problems. glTF-Transform comes from the global gltf-transform CLI install.
import { execSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const NM = path.join(execSync('npm root -g').toString().trim(), '@gltf-transform/cli/node_modules');
const imp = (p) => import(pathToFileURL(path.join(NM, p)).href);
const { NodeIO } = await imp('@gltf-transform/core/dist/index.js');
const ext = await imp('@gltf-transform/extensions/dist/index.js');
const fn = await imp('@gltf-transform/functions/dist/index.js');
const { MeshoptDecoder } = await imp('meshoptimizer/index.js');
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ext.ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

async function facts(file) {
  const doc = await io.read(file);
  const scene = doc.getRoot().listScenes()[0];
  const b = fn.getBounds(scene);
  const size = b.max.map((v, i) => v - b.min[i]);
  const names = new Set();
  let tris = 0;
  scene.traverse((n) => {
    if (n.getName()) names.add(n.getName());
    const m = n.getMesh();
    if (m) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  });
  // vertex centroid in world space (forward-axis hint)
  let sum = [0, 0, 0];
  let cnt = 0;
  scene.traverse((n) => {
    const m = n.getMesh();
    if (!m) return;
    const w = n.getWorldMatrix();
    for (const p of m.listPrimitives()) {
      const pos = p.getAttribute('POSITION');
      const v = [0, 0, 0];
      const step = Math.max(1, Math.floor(pos.getCount() / 400));
      for (let i = 0; i < pos.getCount(); i += step) {
        pos.getElement(i, v);
        const x = w[0] * v[0] + w[4] * v[1] + w[8] * v[2] + w[12];
        const y = w[1] * v[0] + w[5] * v[1] + w[9] * v[2] + w[13];
        const z = w[2] * v[0] + w[6] * v[1] + w[10] * v[2] + w[14];
        sum[0] += x; sum[1] += y; sum[2] += z; cnt++;
      }
    }
  });
  return { min: b.min, max: b.max, size, names, tris: Math.round(tris), centroid: sum.map((v) => v / Math.max(1, cnt)) };
}

const [newF, oldF] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const force = process.argv.includes('--force');
const a = await facts(newF);
const o = await facts(oldF);
const errors = [];
const warns = [];
const f3 = (v) => v.map((x) => x.toFixed(3)).join(', ');
console.log(`original: size ${f3(o.size)}  min ${f3(o.min)}  tris ${o.tris}`);
console.log(`new:      size ${f3(a.size)}  min ${f3(a.min)}  tris ${a.tris}`);

// Origin: the base point (x/z centre, lowest y) must sit where the original's does.
const base = (f) => [(f.min[0] + f.max[0]) / 2, f.min[1], (f.min[2] + f.max[2]) / 2];
const bo = base(o), bn = base(a);
const tol = Math.max(0.03, 0.15 * Math.max(...o.size));
const off = bn.map((v, i) => v - bo[i]);
if (off.some((d) => Math.abs(d) > tol)) errors.push(`origin differs: base point moved by (${f3(off)}) m, allowed ${tol.toFixed(3)} m. Keep the pivot where the original had it.`);
// Size per axis within 0.5x..2x (a remodel may refine but not rescale or rotate).
['x', 'y', 'z'].forEach((ax, i) => {
  const r = a.size[i] / Math.max(1e-6, o.size[i]);
  if (r < 0.5 || r > 2) errors.push(`size along ${ax} is ${r.toFixed(2)}x the original (units must stay metres, axes must stay Y up). A rotated model shows up here.`);
});
// Forward axis: which side of the bounding box the mass leans to along Z (and X) must agree.
for (const i of [0, 2]) {
  const lean = (f) => (f.centroid[i] - (f.min[i] + f.max[i]) / 2) / Math.max(1e-6, f.size[i]);
  if (Math.abs(lean(o)) > 0.06 && lean(o) * lean(a) < 0) errors.push(`forward axis: the mass leans the other way along ${'xyz'[i]} (original ${lean(o).toFixed(2)}, new ${lean(a).toFixed(2)}). The model looks turned around.`);
}
// Node names the game or the generator may look up.
const wrap = path.basename(oldF, '.glb'); // a per-item file may carry a wrapper node named like the file
const missing = [...o.names].filter((n) => n !== wrap && !a.names.has(n));
if (missing.length) warns.push(`node names missing from the new file: ${missing.join(', ')}`);
warns.forEach((w) => console.log('WARN ', w));
errors.forEach((e) => console.log('ERROR', e));
if (errors.length && !force) process.exit(2);
if (errors.length) console.log('(--force: continuing)');
