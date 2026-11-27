// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';

// SITE_OUT_DIR is only used by `npm run test:toggles` (separate dist folders).
export default defineConfig({
  site: 'https://steppenvvolf.github.io',
  outDir: process.env.SITE_OUT_DIR ?? './dist',
  integrations: [mdx()],
  build: { format: 'directory' },
});
