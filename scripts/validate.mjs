// Validators that run inside `npm run build` (CI runs only `npm ci` + `npm run build`).
//   node scripts/validate.mjs src    checks before the build
//   node scripts/validate.mjs dist   checks of the built site
// Options: --allow=cv   skip the CV-vs-hidden-projects check (used by test:toggles).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];
const allow = new Set(
  process.argv
    .filter((a) => a.startsWith('--allow='))
    .flatMap((a) => a.slice(8).split(',')),
);
if (!['src', 'dist'].includes(mode)) {
  console.error('Usage: node scripts/validate.mjs <src|dist> [--allow=cv]');
  process.exit(2);
}
const config = await import(
  pathToFileURL(path.join(root, 'src/config/site.config.ts')).href
);
const { departments, hiddenProjects, cv, isProjectVisible } = config;
const distDir = path.resolve(root, process.env.SITE_OUT_DIR ?? 'dist');
const errors = [];
const warnings = [];
const fail = (kind, msg) => errors.push(`[${kind}] ${msg}`);

const walk = (dir) =>
  !fs.existsSync(dir)
    ? []
    : fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((e) =>
          e.isDirectory()
            ? walk(path.join(dir, e.name))
            : [path.join(dir, e.name)],
        );
const rel = (base, file) => path.relative(base, file).split(path.sep).join('/');
const TEXT =
  /\.(html|xml|txt|json|css|js|mjs|svg|webmanifest|astro|ts|mdx|md|map)$/i;
const DASH = /[–—]|&mdash;|&ndash;|&#8212;|&#8211;|&#x201[34];/i;

// ---------- project records (frontmatter of src/content/projects/*.mdx) ----------
const projectsDir = path.join(root, 'src/content/projects');
const projects = fs
  .readdirSync(projectsDir)
  .filter((f) => f.endsWith('.mdx'))
  .map((f) => {
    const text = fs.readFileSync(path.join(projectsDir, f), 'utf8');
    const m = text.match(/^---\n([\s\S]*?)\n---/);
    const data = m ? YAML.parse(m[1]) : {};
    return { file: f, slug: data.slug, data };
  });
const isVisible = (p) => isProjectVisible(p.slug, p.data.departments ?? []);
const visible = projects.filter(isVisible);
const hidden = projects.filter((p) => !isVisible(p));
const disabled = departments.filter((d) => !d.enabled);

// ---------- checks that hold in both modes ----------
function checkNoDashes(files, base) {
  for (const f of files)
    if (TEXT.test(f) && DASH.test(fs.readFileSync(f, 'utf8')))
      fail('dash', `${rel(base, f)} contains an em or en dash`);
}

function checkPrivacy(file) {
  const want = fs
    .readFileSync(path.join(root, 'scripts/privacy.sha256'), 'utf8')
    .trim();
  const got = crypto
    .createHash('sha256')
    .update(fs.readFileSync(file))
    .digest('hex');
  if (got !== want)
    fail('privacy', `${rel(root, file)} changed (sha256 ${got})`);
}

// ---------- SRC ----------
if (mode === 'src') {
  checkNoDashes(
    [...walk(path.join(root, 'src')), path.join(root, 'HIDE.md')].filter((f) =>
      fs.existsSync(f),
    ),
    root,
  );
  checkPrivacy(path.join(root, 'public/privacy.html'));

  // No component or page may import the collection except visibility.ts.
  for (const f of walk(path.join(root, 'src'))) {
    const r = rel(root, f);
    if (!/\.(astro|ts|tsx|js|mjs|mdx)$/.test(f)) continue;
    if (r === 'src/lib/visibility.ts' || r === 'src/content.config.ts')
      continue;
    const text = fs.readFileSync(f, 'utf8');
    if (
      /from\s+['"]astro:content['"]|getCollection\s*\(|getEntry\s*\(/.test(text)
    )
      fail(
        'collection',
        `${r} touches the content collection; use src/lib/visibility.ts`,
      );
  }

  // Project records.
  const known = new Set(departments.map((d) => d.id));
  const seen = new Set();
  for (const p of projects) {
    if (p.slug !== p.file.replace(/\.mdx$/, ''))
      fail('project', `${p.file}: slug "${p.slug}" must equal the file name`);
    if (seen.has(p.slug)) fail('project', `duplicate slug ${p.slug}`);
    seen.add(p.slug);
    for (const id of p.data.departments ?? [])
      if (!known.has(id))
        fail('project', `${p.file}: unknown department "${id}"`);
  }
  for (const slug of hiddenProjects)
    if (!seen.has(slug))
      fail('config', `hiddenProjects names unknown project "${slug}"`);

  // CV vs hidden projects.
  for (const slug of cv.mentions) {
    if (!seen.has(slug)) {
      fail('config', `cv.mentions names unknown project "${slug}"`);
      continue;
    }
    if (hidden.some((p) => p.slug === slug) && !allow.has('cv'))
      fail(
        'cv',
        `the configured CV mentions "${slug}", which is hidden. Switch CV file or unhide it`,
      );
  }

  // Per-project static folders belong to a known project; public/ holds nothing project-specific.
  const sbp = path.join(root, 'src/static-by-project');
  if (fs.existsSync(sbp))
    for (const e of fs.readdirSync(sbp, { withFileTypes: true }))
      if (!seen.has(e.name))
        fail('static', `src/static-by-project/${e.name} has no project record`);
  // ai-native-game-dev/: unlisted static application page (noindex, not in nav or sitemap).
  const allowedPublic =
    /^(ai-native-game-dev\/|fonts\/|cv\/|files\/|cursor\/|fx\/|hero\/|models\/|garage\/(ui|models|textures|audio)\/|favicon\.(ico|svg)$|robots\.txt$|privacy\.html$)/;
  for (const f of walk(path.join(root, 'public')))
    if (!allowedPublic.test(rel(path.join(root, 'public'), f)))
      fail(
        'public',
        `public/${rel(path.join(root, 'public'), f)} is not allowed; project files go in src/assets or src/static-by-project`,
      );

  // TODO markers in facts.json are reported, not failed.
  const todos = (
    fs
      .readFileSync(path.join(root, 'src/data/facts.json'), 'utf8')
      .match(/TODO/g) ?? []
  ).length;
  if (todos) warnings.push(`facts.json still has ${todos} TODO value(s)`);
}

// ---------- DIST ----------
if (mode === 'dist') {
  if (!fs.existsSync(distDir))
    throw new Error(`No build output at ${distDir}. Run the build first.`);
  const files = walk(distDir);
  const textFiles = files.filter((f) => TEXT.test(f));
  checkNoDashes(files, distDir);
  checkPrivacy(path.join(distDir, 'privacy.html'));

  const pages = files.filter((f) => f.endsWith('.html'));
  const exists = (urlPath) => {
    const c = path.resolve(distDir, '.' + urlPath);
    if (c !== distDir && !c.startsWith(distDir + path.sep)) return false;
    return (
      (fs.existsSync(c) && fs.statSync(c).isFile()) ||
      fs.existsSync(path.join(c, 'index.html'))
    );
  };
  for (const page of pages) {
    const name = rel(distDir, page);
    const html = fs.readFileSync(page, 'utf8');
    // Redirect stubs (old lens URLs) are not pages: no h1, title or main by design.
    if (/http-equiv="refresh"/i.test(html)) continue;
    // Private lab experiments (noindex) are exempt from the meta and main checks.
    const isPrivacy = name === 'privacy.html' || /^lab\//.test(name);
    // Static pages (project files, the unlisted ai-native-game-dev page and its write-up) are not site templates.
    const isStatic = /^(work\/[^/]+\/files|ai-native-game-dev)\//.test(name);
    if ((html.match(/<h1(?:\s|>)/g) ?? []).length !== 1)
      fail('h1', `${name}: expected exactly one h1`);
    if (!isPrivacy) {
      if (!/<title>[^<]+<\/title>/.test(html))
        fail('meta', `${name}: missing title`);
      if (!/<meta name="description" content="[^"]+"/.test(html))
        fail('meta', `${name}: missing description`);
    }
    if (!isPrivacy && !isStatic && !html.includes('id="main-content"'))
      fail('meta', `${name}: missing #main-content`);
    for (const m of html.matchAll(/<img\b[^>]*>/g))
      if (!/\balt(?:=|\s|\/?>)/.test(m[0]))
        fail('alt', `${name}: img without alt`);
    // Local links and sources (absolute and relative).
    const base = name.endsWith('index.html')
      ? '/' + name.replace(/index\.html$/, '')
      : '/' + name.replace(/[^/]*$/, '');
    const targets = [...html.matchAll(/(?:href|src)="([^"]*)"/g)].map(
      (m) => m[1],
    );
    for (const m of html.matchAll(/srcset="([^"]*)"/g))
      for (const part of m[1].split(','))
        targets.push(part.trim().split(/\s+/)[0]);
    for (const raw of targets) {
      if (!raw || /^(https?:|mailto:|tel:|data:|\/\/)/.test(raw)) continue;
      if (raw.startsWith('#')) {
        if (!html.includes(`id="${raw.slice(1)}"`))
          fail('link', `${name}: missing anchor ${raw}`);
        continue;
      }
      const clean = decodeURIComponent(raw.split(/[?#]/)[0]);
      const abs = clean.startsWith('/')
        ? clean
        : new URL(clean, 'http://x' + base).pathname;
      if (!exists(abs)) fail('link', `${name}: broken local link ${raw}`);
      const hash = raw.split('#')[1];
      if (hash && exists(abs)) {
        const t = path.resolve(distDir, '.' + abs);
        const tf = fs.existsSync(path.join(t, 'index.html'))
          ? path.join(t, 'index.html')
          : t;
        if (
          tf.endsWith('.html') &&
          !fs.readFileSync(tf, 'utf8').includes(`id="${hash}"`)
        )
          fail('link', `${name}: anchor #${hash} missing on ${abs}`);
      }
    }
  }

  // Sitemap entries must exist.
  const sm = path.join(distDir, 'sitemap.xml');
  if (fs.existsSync(sm))
    for (const m of fs
      .readFileSync(sm, 'utf8')
      .matchAll(/<loc>([^<]+)<\/loc>/g))
      if (!exists(new URL(m[1]).pathname))
        fail('sitemap', `sitemap lists missing page ${m[1]}`);

  // Case templates must carry their anchors.
  const need = {
    'ux-case': [
      'case-file',
      'brief',
      'users',
      'flow',
      'wireframes',
      'iterations',
      'findings',
      'prototype',
      'outcome',
      'still-wrong',
    ],
    'game-case': ['case-file', 'player-problem'],
    brief: ['case-file'],
    boards: ['case-file'],
  };
  for (const p of visible) {
    const f = path.join(distDir, 'work', p.slug, 'index.html');
    if (!fs.existsSync(f)) {
      fail('route', `visible project ${p.slug} has no page`);
      continue;
    }
    const html = fs.readFileSync(f, 'utf8');
    for (const id of need[p.data.template] ?? [])
      if (!html.includes(`id="${id}"`))
        fail(
          'template',
          `work/${p.slug}: ${p.data.template} needs section #${id}`,
        );
  }

  // Launch gate: no awaiting Evidence slot may ship when LAUNCH=1.
  if (process.env.LAUNCH === '1')
    for (const page of pages) {
      const n = (
        fs.readFileSync(page, 'utf8').match(/data-evidence-status="awaiting"/g) ?? []
      ).length;
      if (n)
        fail(
          'launch',
          `${rel(distDir, page)} still has ${n} awaiting Evidence slot(s)`,
        );
    }

  // Leak terms of everything hidden must be absent from text and from file paths.
  const terms = [];
  // Hidden department: route, links and sitemap entries are strict (path and
  // leakTerms anywhere). The label is only checked where it acts as a navigational
  // or section heading (nav, h1 to h6, breadcrumb, department gate), not in prose
  // such as the job title "Senior Level Designer".
  for (const d of disabled)
    for (const t of [d.path, ...d.leakTerms])
      terms.push({ why: `department ${d.id}`, term: t });
  for (const p of hidden)
    terms.push(
      { why: `project ${p.slug}`, term: p.slug },
      { why: `project ${p.slug}`, term: p.data.title },
      ...(p.data.leakTerms ?? []).map((t) => ({
        why: `project ${p.slug}`,
        term: t,
      })),
    );
  const corpus = textFiles.map((f) => ({
    name: rel(distDir, f),
    text: fs.readFileSync(f, 'utf8').toLowerCase(),
  }));
  const labelContexts = [
    /<nav\b[\s\S]*?<\/nav>/gi,
    /<h[1-6]\b[\s\S]*?<\/h[1-6]>/gi,
    /<(\w+)\b[^>]*(?:breadcrumb|dept-gate|department-gate)[^>]*>[\s\S]*?<\/\1>/gi,
  ];
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const d of disabled) {
    const re = new RegExp(`(?<![\\w-])${esc(d.label)}(?![\\w-])`, 'i');
    for (const f of pages) {
      const html = fs.readFileSync(f, 'utf8');
      for (const ctx of labelContexts)
        for (const m of html.matchAll(ctx))
          if (
            re.test(
              m[0]
                .replace(/<[^>]*>/g, ' ')
                .replace(/&(?:amp|#38|#x26);/gi, '&'),
            )
          )
            fail(
              'leak',
              `"${d.label}" (department ${d.id}) used as a heading or nav label in ${rel(distDir, f)}`,
            );
    }
  }
  for (const { why, term } of terms) {
    if (!term) continue;
    const t = term.toLowerCase();
    for (const c of corpus)
      if (c.text.includes(t))
        fail('leak', `"${term}" (${why}) found in ${c.name}`);
    for (const f of files)
      if (rel(distDir, f).toLowerCase().includes(t))
        fail('leak', `"${term}" (${why}) found in path ${rel(distDir, f)}`);
  }
}

for (const w of warnings) console.warn(`warning: ${w}`);
if (errors.length) {
  console.error(`validate ${mode}: ${errors.length} problem(s)`);
  for (const e of [...new Set(errors)]) console.error(`  ${e}`);
  process.exit(1);
}
console.log(
  `validate ${mode}: ok${mode === 'dist' ? ` (${visible.length} projects visible, ${hidden.length} hidden)` : ''}`,
);
