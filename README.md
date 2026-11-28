# steppenvvolf.github.io (V03 foundation)

Astro 6 static site. Node 22 or newer (CI runs 22 with `npm ci` and `npm run build`).

| Command                | Purpose                                                                   |
| ---------------------- | ------------------------------------------------------------------------- |
| `npm run dev`          | Local dev server                                                          |
| `npm run build`        | Validate sources, build, validate `dist/` (dashes, leaks, links, H1, alt) |
| `npm run test:toggles` | Build with each department off and with a project hidden, assert no leak  |
| `LAUNCH=1 npm run build` | Launch build: as `npm run build`, and fails while any `<Evidence status="awaiting">` slot remains |
| `npm run check`        | Astro type check                                                          |

- `src/config/site.config.ts`: departments, hidden projects, CV. See `HIDE.md`.
- `src/lib/visibility.ts`: the only module that reads the projects collection.
- `src/content/projects/*.mdx`: one record per project (schema in `src/content.config.ts`).
- `src/data/facts.json`: single source for employers, dates and titles.
- `src/assets/projects/<slug>/`: images (via `astro:assets`). `src/static-by-project/<slug>/`: prototypes and downloads, emitted to `/work/<slug>/files/` for visible projects only.
- `_legacy/`: the previous site, not built, kept for content migration.
- `public/privacy.html` must stay byte-identical (sha256 in `scripts/privacy.sha256`).
