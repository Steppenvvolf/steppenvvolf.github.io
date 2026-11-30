// npm run test:toggles
// Builds the site with each department off in turn and with a project hidden,
// then asserts: no route, no nav item, no sitemap entry, no link, no leak term.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = path.join(root, 'dist-test');
const node = ['--experimental-strip-types', '--no-warnings'];
const walk = (d) =>
  !fs.existsSync(d)
    ? []
    : fs
        .readdirSync(d, { withFileTypes: true })
        .flatMap((e) =>
          e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)],
        );

const config = await import(
  new URL('../src/config/site.config.ts', import.meta.url).href
);
const slugs = fs
  .readdirSync(path.join(root, 'src/content/projects'))
  .map((f) => f.replace(/\.mdx$/, ''));
const visibleDepartments = config.departments.filter((d) => d.enabled);

const scenarios = [
  { name: 'baseline' },
  ...visibleDepartments.map((d) => ({ name: `off-${d.id}`, disable: [d.id] })),
  { name: 'hide-mbs-kontrolor', hide: ['mbs-kontrolor'] },
];

let failures = 0;
const check = (cond, msg) => {
  if (!cond) {
    failures++;
    console.error(`  FAIL ${msg}`);
  }
};
const run = (args, env) =>
  spawnSync(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });

fs.rmSync(outRoot, { recursive: true, force: true });
const results = {};
for (const s of scenarios) {
  const out = path.join(outRoot, s.name);
  const env = {
    SITE_OUT_DIR: out,
    SITE_TEST_OVERRIDE: JSON.stringify({
      disable: s.disable ?? [],
      hide: s.hide ?? [],
    }),
  };
  console.log(`scenario ${s.name}`);
  const build = run(['node_modules/astro/bin/astro.mjs', 'build'], env);
  check(
    build.status === 0,
    `astro build failed\n${build.stderr || build.stdout}`,
  );
  if (build.status !== 0) continue;
  // The CV check is expected to fire when a CV-mentioned project disappears; checked below.
  const src = run([...node, 'scripts/validate.mjs', 'src'], env);
  const dist = run(
    [...node, 'scripts/validate.mjs', 'dist', '--allow=cv'],
    env,
  );
  const srcErrors = (src.stderr || '')
    .split('\n')
    .filter((l) => l.startsWith('  ['));
  check(dist.status === 0, `dist validator:\n${dist.stderr}`);

  const files = walk(out);
  const htmls = files
    .filter((f) => f.endsWith('.html'))
    .map((f) => fs.readFileSync(f, 'utf8'));
  const all = htmls.join('\n');
  const sitemap = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const nav = home.match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? '';
  results[s.name] = { files, srcErrors };

  for (const d of config.departments.filter(
    (d) => !d.enabled || (s.disable ?? []).includes(d.id),
  )) {
    const seg = d.path.replaceAll('/', '');
    check(
      !fs.existsSync(path.join(out, seg)),
      `${s.name}: route ${d.path} exists`,
    );
    check(
      !all.includes(`href="${d.path}"`),
      `${s.name}: a link to ${d.path} remains`,
    );
    check(!sitemap.includes(d.path), `${s.name}: sitemap lists ${d.path}`);
    check(
      !nav.includes(d.short) && !nav.replaceAll('&#38;', '&').includes(d.label),
      `${s.name}: nav shows ${d.label}`,
    );
  }
  for (const d of visibleDepartments.filter(
    (d) => !(s.disable ?? []).includes(d.id),
  )) {
    check(
      fs.existsSync(path.join(out, d.path.replaceAll('/', ''), 'index.html')),
      `${s.name}: ${d.path} missing`,
    );
    check(nav.includes(`href="${d.path}"`), `${s.name}: nav lacks ${d.path}`);
  }
  // Which projects must be gone: hidden by name, or all departments off.
  const off = new Set([
    ...config.departments.filter((d) => !d.enabled).map((d) => d.id),
    ...(s.disable ?? []),
  ]);
  for (const slug of slugs) {
    const data = fs.readFileSync(
      path.join(root, 'src/content/projects', `${slug}.mdx`),
      'utf8',
    );
    const deps = [
      ...data.match(/^departments:\n((?:  - .+\n)+)/m)[1].matchAll(/- (\w+)/g),
    ].map((m) => m[1]);
    const gone =
      (s.hide ?? []).includes(slug) || deps.every((id) => off.has(id));
    const dir = path.join(out, 'work', slug);
    if (gone) {
      check(!fs.existsSync(dir), `${s.name}: /work/${slug}/ still built`);
      check(
        !all.includes(`/work/${slug}/`),
        `${s.name}: link to /work/${slug}/ remains`,
      );
      check(
        !sitemap.includes(`/work/${slug}/`),
        `${s.name}: sitemap lists ${slug}`,
      );
    } else {
      check(
        fs.existsSync(path.join(dir, 'index.html')),
        `${s.name}: /work/${slug}/ missing`,
      );
    }
  }
  // The CV check must fire exactly when a CV-mentioned project disappears.
  const cvHit = srcErrors.some((l) => l.includes('[cv]'));
  const mentionGone = config.cv.mentions.some((slug) => {
    const data = fs.readFileSync(
      path.join(root, 'src/content/projects', `${slug}.mdx`),
      'utf8',
    );
    const deps = [
      ...data.match(/^departments:\n((?:  - .+\n)+)/m)[1].matchAll(/- (\w+)/g),
    ].map((m) => m[1]);
    return (s.hide ?? []).includes(slug) || deps.every((id) => off.has(id));
  });
  check(
    cvHit === mentionGone,
    `${s.name}: CV check ${cvHit ? 'fired' : 'silent'} but expected ${mentionGone ? 'to fire' : 'silence'}`,
  );
}

// Hidden project: its images and static files must not ship.
const base = new Set(
  (results.baseline?.files ?? []).map((f) =>
    path.relative(path.join(outRoot, 'baseline'), f),
  ),
);
const hide = results['hide-mbs-kontrolor']?.files ?? [];
const hideRel = hide.map((f) =>
  path.relative(path.join(outRoot, 'hide-mbs-kontrolor'), f),
);
check(
  base.has('work/mbs-kontrolor/files/prototype/index.html'),
  'baseline lacks the placeholder static file (test is blind)',
);
check(
  !hideRel.some((f) => f.startsWith('work/mbs-kontrolor')),
  'hidden project ships static files',
);
const astro = (rels) =>
  rels.filter((f) => f.startsWith('_astro/') && f.endsWith('.png'));
check(
  // Zoom links emit every original, so hiding a project drops several files, not one.
  astro(hideRel).length < astro([...base]).length,
  'hidden project original image still emitted',
);

// Leak-term proof: the validator must catch a planted leak.
const plant = path.join(outRoot, 'hide-mbs-kontrolor', 'about', 'index.html');
fs.appendFileSync(plant, '<!-- kontrolor -->');
const caught = run([...node, 'scripts/validate.mjs', 'dist', '--allow=cv'], {
  SITE_OUT_DIR: path.join(outRoot, 'hide-mbs-kontrolor'),
  SITE_TEST_OVERRIDE: JSON.stringify({ hide: ['mbs-kontrolor'] }),
});
check(
  caught.status === 1 && /\[leak\]/.test(caught.stderr),
  'validator missed a planted leak term',
);

// Hidden department: a planted nav link must be caught, prose with the label must not.
{
  const dir = path.join(outRoot, 'off-game');
  const env = {
    SITE_OUT_DIR: dir,
    SITE_TEST_OVERRIDE: JSON.stringify({ disable: ['game'] }),
  };
  const idx = path.join(dir, 'about', 'index.html');
  const orig = fs.readFileSync(idx, 'utf8');
  fs.appendFileSync(idx, '<p>Game &amp; Level Designer on a game</p>');
  const prose = run([...node, 'scripts/validate.mjs', 'dist', '--allow=cv'], env);
  check(prose.status === 0, `label in prose wrongly failed:\n${prose.stderr}`);
  fs.writeFileSync(idx, orig + '<nav><a href="/game-level-design/">Game &#38; Level Design</a></nav>');
  const link = run([...node, 'scripts/validate.mjs', 'dist', '--allow=cv'], env);
  check(
    link.status === 1 && /\[leak\]/.test(link.stderr),
    'validator missed a planted hidden department nav link',
  );
  fs.writeFileSync(idx, orig + '<nav><span>Game &#38; Level Design</span></nav>');
  const lab = run([...node, 'scripts/validate.mjs', 'dist', '--allow=cv'], env);
  check(
    lab.status === 1 && /heading or nav label/.test(lab.stderr),
    'validator missed a planted department label in nav',
  );
}

fs.rmSync(outRoot, { recursive: true, force: true });
console.log(
  failures
    ? `test:toggles FAILED (${failures})`
    : `test:toggles ok (${scenarios.length} scenarios)`,
);
process.exit(failures ? 1 : 0);
