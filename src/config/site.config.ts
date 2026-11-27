// The only file to edit to hide or show things. See HIDE.md.
// Keep this file free of imports: scripts/validate.mjs loads it with plain Node.

export type DepartmentId =
  'ux' | 'product' | 'game' | 'level' | 'business' | 'problem';

export interface Department {
  id: DepartmentId;
  label: string;
  path: string;
  enabled: boolean;
  order: number;
  // Short code shown next to the label (index number in the design).
  code: string;
  // Text that must never appear in dist when this department is disabled.
  leakTerms: string[];
}

const baseDepartments: Department[] = [
  {
    id: 'ux',
    label: 'UX Design',
    path: '/ux/',
    enabled: true,
    order: 1,
    code: '01 UX',
    leakTerms: ['UX Design', '/ux/'],
  },
  {
    id: 'product',
    label: 'Product Design',
    path: '/product/',
    enabled: true,
    order: 2,
    code: '02 PD',
    leakTerms: ['Product Design', '/product/'],
  },
  {
    id: 'game',
    label: 'Game Design',
    path: '/game-design/',
    enabled: true,
    order: 3,
    code: '03 GD',
    leakTerms: ['Game Design', '/game-design/'],
  },
  {
    id: 'level',
    label: 'Level Design',
    path: '/level-design/',
    enabled: true,
    order: 4,
    code: '04 LD',
    leakTerms: ['Level Design', '/level-design/'],
  },
  {
    id: 'business',
    label: 'Business Design',
    path: '/business-design/',
    enabled: false,
    order: 5,
    code: '05 BD',
    leakTerms: ['Business Design', '/business-design/'],
  },
  {
    id: 'problem',
    label: 'Problem Design',
    path: '/problem-design/',
    enabled: false,
    order: 6,
    code: '06 PRD',
    leakTerms: ['Problem Design', '/problem-design/'],
  },
];

// Hide single projects without touching their department.
const baseHiddenProjects: string[] = []; // later: ['mbs-kontrolor']

// Which CV the site offers. Checked against hidden projects at build time.
export const cv = {
  file: 'stefan-malinovic-cv.pdf', // TODO: place the file in public/cv/ (task C-series)
  mentions: ['mbs-kontrolor', 'top-eleven-training'],
};

// Test hook only: scripts/test-toggles.mjs sets SITE_TEST_OVERRIDE to
// {"disable":["ux"],"hide":["mbs-kontrolor"]}. Never set in CI or production.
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
