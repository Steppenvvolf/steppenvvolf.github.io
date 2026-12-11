// The only file to edit to hide or show things. See HIDE.md.
// Keep this file free of imports: scripts/validate.mjs loads it with plain Node.

export type DepartmentId = 'product' | 'game';

export interface Department {
  id: DepartmentId;
  label: string;
  // Short label for the nav.
  short: string;
  path: string;
  enabled: boolean;
  order: number;
  // Index code (not shown on pages).
  code: string;
  // One line under "Start here".
  startLine: string;
  // Projects named in startLine. The line is dropped if any of them is not visible.
  startLineNeeds: string[];
  // Plain intro under the lens title.
  intro: string;
  // Three short facts shown as a strip under the intro.
  facts: string[];
  // Optional files under public/ (e.g. '/cv/x.pdf'). A button shows only when the file exists at build time.
  cv?: string;
  portfolioPdf?: string;
  // Old URLs that redirect here. Only emitted while the lens is enabled.
  redirectFrom: string[];
  // Text that must never appear anywhere in dist when this department is disabled.
  // The label is NOT here: it is checked only as a nav or heading label (validate.mjs).
  leakTerms: string[];
}

const baseDepartments: Department[] = [
  {
    id: 'product',
    label: 'Product & UX',
    short: 'Product & UX',
    path: '/product-ux/',
    enabled: true,
    order: 1,
    code: '01 PX',
    startLine:
      'Short on time? Top Eleven for the full UX process, MBS Kontrolor for a product taken from paper to release.',
    startLineNeeds: ['top-eleven-assistant', 'mbs-kontrolor'],
    intro:
      'Apps and sites I took from research and flows to the finished screen. Some for clients, some of my own.',
    facts: [
      'In games since 2018',
      'UX and product since 2025',
      'Research, flows, UI and front end',
    ],
    cv: '/files/stefan-malinovic-ux-cv.pdf',
    portfolioPdf: '/files/stefan-malinovic-product-ux-portfolio.pdf',
    redirectFrom: ['/ux/', '/product/'],
    leakTerms: ['/product-ux/'],
  },
  {
    id: 'game',
    label: 'Game & Level Design',
    short: 'Game & Level Design',
    path: '/game-level-design/',
    enabled: true,
    order: 2,
    code: '02 GL',
    startLine:
      "Short on time? Riders Republic for shipped open-world work, Tale's Edge for process and systems.",
    startLineNeeds: ['riders-republic', 'tales-edge'],
    intro:
      'Levels, missions and game systems for shipped games, for studio projects still in development and for my own games.',
    facts: [
      'In games since 2018',
      'Ubisoft, PlayStudios, Welt der Wunder, Red Sixteen',
      'Level, mission and systems design',
    ],
    cv: '/files/stefan-malinovic-game-level-cv.pdf',
    portfolioPdf: '/files/stefan-malinovic-game-level-portfolio.pdf',
    redirectFrom: ['/game-design/', '/level-design/'],
    leakTerms: ['/game-level-design/'],
  },
];

// Hide single projects without touching their department.
const baseHiddenProjects: string[] = []; // later: ['mbs-kontrolor']

// Which CV the site offers. Checked against hidden projects at build time.
export const cv = {
  file: 'stefan-malinovic-cv.pdf', // offered only when public/cv/<file> exists
  mentions: ['mbs-kontrolor', 'top-eleven-assistant'],
};

// Test hook only: scripts/test-toggles.mjs sets SITE_TEST_OVERRIDE to
// {"disable":["product"],"hide":["mbs-kontrolor"]}. Never set in CI or production.
const raw =
  typeof process !== 'undefined' ? process.env?.SITE_TEST_OVERRIDE : undefined;
const override: { disable?: string[]; hide?: string[] } = raw
  ? JSON.parse(raw)
  : {};

export const departments: readonly Department[] = baseDepartments.map((d) => ({
  ...d,
  enabled: d.enabled && !(override.disable ?? []).includes(d.id),
}));

export const hiddenProjects: readonly string[] = [
  ...baseHiddenProjects,
  ...(override.hide ?? []),
];

/**
 * Single rule for "does this project exist on the site": not hidden by name and
 * in at least one enabled department. Used by the content loader (so a hidden
 * project is never parsed, imported or emitted), visibility.ts and the validators.
 */
export function isProjectVisible(
  slug: string,
  departmentIds: string[],
): boolean {
  if (hiddenProjects.includes(slug)) return false;
  return departmentIds.some((id) =>
    departments.some((d) => d.id === id && d.enabled),
  );
}

// Home page. hero.mode: '2d' = the inked biker, '3d' = the toon motorcycle model.
export const home = {
  hero: { mode: '2d' as '2d' | '3d' },
  // Lead works, in order. Hidden or invisible ones are skipped.
  // Fact strip under the hero line.
  facts: [
    'In games since 2018',
    'Ubisoft, PlayStudios, Welt der Wunder, Red Sixteen',
  ],
  featured: ['top-eleven-assistant', 'riders-republic', 'mbs-kontrolor', 'tales-edge'],
};

// Pages that open behind the brick wall (FX, shown once per session).
export const brickWallPages = ['/garage/'];
