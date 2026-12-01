import { defineConfig } from '@playwright/test';

// E2E_PORT + SITE_OUT_DIR let parallel developers run separate suites without
// sharing a port or a dist folder.
const PORT = Number(process.env.E2E_PORT ?? 4329);
// The suite must never run against a stale dist. Building first is the default.
// E2E_SKIP_BUILD=1 reuses the current dist and a running preview, for quick
// reruns right after a build you just made yourself.
const skipBuild = process.env.E2E_SKIP_BUILD === '1';

// E2E for the garage game. Runs against the production build served by
// `astro preview`. Emulated viewports only: this is not device proof.
export default defineConfig({
  testDir: 'tests/garage',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    launchOptions: {
      // Software WebGL so the suite runs on machines without a GPU.
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1366, height: 768 } } },
    {
      name: 'touch-landscape',
      use: {
        viewport: { width: 844, height: 390 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      },
    },
  ],
  webServer: {
    command: `${skipBuild ? '' : 'npm run build && '}npx astro preview --host 127.0.0.1 --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/garage/`,
    reuseExistingServer: skipBuild,
    timeout: 240_000,
  },
});
