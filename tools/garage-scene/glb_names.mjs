// Print the node names of a GLB as JSON (a wrapper node named like <root> is looked through): node glb_names.mjs <file.glb> <root>
import { execSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const NM = path.join(execSync('npm root -g').toString().trim(), '@gltf-transform/cli/node_modules');
const imp = (p) => import(pathToFileURL(path.join(NM, p)).href);
const { NodeIO } = await imp('@gltf-transform/core/dist/index.js');
const ext = await imp('@gltf-transform/extensions/dist/index.js');
const { MeshoptDecoder } = await imp('meshoptimizer/index.js');
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ext.ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
const root = process.argv[3];
const names = [];
doc.getRoot().listScenes()[0].traverse((n) => {
  const nm = n.getName();
  if (nm && nm !== root) names.push(nm);
});
console.log(JSON.stringify(names));
