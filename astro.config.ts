// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import { departments } from './src/config/site.config';

// Old lens URLs redirect to the new ones, only while that lens is enabled
// (a disabled lens must leave no trace in dist).
const redirects: Record<string, string> = {};
for (const d of departments)
  if (d.enabled) for (const from of d.redirectFrom) redirects[from] = d.path;

// SITE_OUT_DIR is only used by `npm run test:toggles` (separate dist folders).
export default defineConfig({
  site: 'https://steppenvvolf.github.io',
  outDir: process.env.SITE_OUT_DIR ?? './dist',
  integrations: [mdx()],
  build: { format: 'directory' },
  redirects,
});
