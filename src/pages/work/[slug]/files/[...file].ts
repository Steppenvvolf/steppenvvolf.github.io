// Build hook for per-project static files (prototypes, videos, downloads).
// Files in src/static-by-project/<slug>/ are emitted to /work/<slug>/files/...
// only for visible projects, so hidden projects ship nothing.
import fs from 'node:fs';
import path from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';
import { visibleProjects } from '../../../../lib/visibility';

const root = path.resolve('src/static-by-project');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
};

function walk(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
    );
}

export const getStaticPaths = (async () => {
  const out: {
    params: { slug: string; file: string };
    props: { abs: string };
  }[] = [];
  for (const project of await visibleProjects()) {
    const dir = path.join(root, project.data.slug);
    if (!fs.existsSync(dir)) continue;
    for (const abs of walk(dir)) {
      out.push({
        params: {
          slug: project.data.slug,
          file: path.relative(dir, abs).split(path.sep).join('/'),
        },
        props: { abs },
      });
    }
  }
  return out;
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => {
  const abs = props.abs as string;
  return new Response(new Uint8Array(fs.readFileSync(abs)), {
    headers: {
      'Content-Type':
        types[path.extname(abs).toLowerCase()] ?? 'application/octet-stream',
    },
  });
};
