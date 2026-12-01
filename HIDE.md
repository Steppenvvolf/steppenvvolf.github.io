# Hiding things

1. Hide a department: set `enabled: false` in `src/config/site.config.ts`. Its route, nav item, sitemap entry and copy blocks disappear.
2. Hide one project: add its slug to `hiddenProjects` in the same file. Its page, images, static files and links are not built.
3. A project also disappears when every department it names is disabled. Adding a department later is `enabled: true` plus projects that name it.
4. `npm run build` fails if the configured CV mentions a hidden project, or if any leak term of a hidden project is found in `dist/`, or if a hidden department's path appears in `dist/` or its label appears as a nav item or heading. The label in running prose (for example the job title "Senior Level Designer") is allowed. `npm run test:toggles` proves it.
5. Order of the nav and the home page is the `order` field in the same file.

Honest note: this hides content from the built site only. The public repo source and the git history keep every hidden file until it is removed and the history is rewritten.
