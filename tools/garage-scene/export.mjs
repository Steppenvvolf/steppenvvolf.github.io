#!/usr/bin/env node
// Dev tool (not a test): export the live garage world to _assets-src/garage/scene-export/garage-scene.glb.
//   node tools/garage-scene/export.mjs [--out <file.glb>] [--timeout <seconds>]
// Starts `astro dev` on a free port, opens /garage/?export=scene in headless Chromium (software WebGL),
// clicks "Enter the garage", waits for the download of garage-scene.glb, saves it, then stops the dev
// server by its exact PID. No screenshots. Also writes <out>.report.json (what was exported and skipped).
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const OUT = resolve(arg('--out', resolve(REPO, '_assets-src/garage/scene-export/garage-scene.glb')));
const TIMEOUT_MS = Number(arg('--timeout', '300')) * 1000;

const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });

async function waitForServer(url, child, ms = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (child.exitCode !== null) throw new Error(`astro dev exited early (code ${child.exitCode})`);
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('astro dev did not come up');
}

const port = await freePort();
const astroBin = resolve(REPO, 'node_modules/astro/bin/astro.mjs');
// Spawn node on the astro entry directly (not through npx), so child.pid is the dev server itself.
const server = spawn(process.execPath, [astroBin, 'dev', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: REPO,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
const stopServer = () =>
  new Promise((res) => {
    if (server.exitCode !== null) return res();
    server.once('exit', () => res());
    process.kill(server.pid, 'SIGTERM'); // exact PID, never pkill
    setTimeout(() => server.exitCode === null && process.kill(server.pid, 'SIGKILL'), 5000).unref();
  });

let code = 0;
let browser;
try {
  const base = `http://127.0.0.1:${port}`;
  console.log(`astro dev pid ${server.pid} on port ${port}`);
  await waitForServer(`${base}/garage/`, server);
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[page error]', String(e).slice(0, 300)));
  page.on('console', (m) => {
    const t = m.text();
    if (/garage|export/i.test(t) && m.type() !== 'debug') console.log(`[page ${m.type()}]`, t.slice(0, 300));
  });
  // Downloads: garage-scene.glb -> OUT, code-built__<root>.glb -> <out dir>/code-built/<root>.glb
  const saves = [];
  const codeDir = resolve(dirname(OUT), 'code-built');
  mkdirSync(codeDir, { recursive: true });
  page.on('download', (dl) => {
    const f = dl.suggestedFilename();
    const dest = f === 'garage-scene.glb' ? OUT : resolve(codeDir, f.replace(/^code-built__/, ''));
    saves.push(dl.saveAs(dest));
  });
  mkdirSync(dirname(OUT), { recursive: true });
  // The first dev run may re-optimise dependencies and reload the page once: click again if the export never started.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto(`${base}/garage/?export=scene`, { waitUntil: 'domcontentloaded' });
    if (await page.locator('#brick-wall').count()) {
      await page.keyboard.press('Escape'); // skip the brick wall
      await page.locator('#brick-wall').waitFor({ state: 'detached' });
    }
    await page.locator('[data-garage-enter]').click();
    try {
      await page.waitForFunction(() => window.__garageSceneExport?.done === true, null, { timeout: TIMEOUT_MS / 3 });
      break;
    } catch (err) {
      if (attempt === 3) throw err;
      console.log(`attempt ${attempt}: export not finished, retrying`);
    }
  }
  await Promise.all(saves);
  const report = await page.evaluate(() => window.__garageSceneExport ?? null);
  writeFileSync(OUT.replace(/\.glb$/, '.report.json'), JSON.stringify(report, null, 2));
  console.log(`saved ${OUT} (${statSync(OUT).size} bytes) + ${report?.codeBuilt?.length ?? 0} code-built GLBs in ${codeDir}`);
  if (report) {
    console.log(`lights: ${report.lights}; cameras: ${report.cameras?.length}`);
    console.log(`top-level objects: ${report.topLevel.length}; skipped: ${JSON.stringify(report.skipped)}`);
    if (report.failed?.length) console.log(`could not export: ${report.failed.join(', ')}`);
    if (report.error) console.log(`note: ${report.error}`);
  }
} catch (err) {
  console.error('export failed:', err);
  console.error(serverLog.split('\n').slice(-15).join('\n'));
  code = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  await stopServer();
}
process.exit(code);
