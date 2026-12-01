// The ONLY module that touches the projects collection. Pages, nav, home,
// footer, sitemap and JSON-LD read through these functions, so a hidden
// department or project cannot leak through a forgotten import.
import { getCollection, render, type CollectionEntry } from 'astro:content';
import {
  departments,
  isProjectVisible,
  type Department,
  type DepartmentId,
} from '../config/site.config';
import homeCopy from '../content/site/home.json';
import aboutCopy from '../content/site/about.json';
import contactCopy from '../content/site/contact.json';

export type Project = CollectionEntry<'projects'>;
export type { Department, DepartmentId };

export function enabledDepartments(): Department[] {
  return departments.filter((d) => d.enabled).sort((a, b) => a.order - b.order);
}

export function departmentByParam(param: string): Department | undefined {
  return enabledDepartments().find((d) => departmentParam(d) === param);
}

/** URL segment of a department, e.g. "/game-design/" becomes "game-design". */
export function departmentParam(d: Department): string {
  return d.path.replaceAll('/', '');
}

function enabledIds(): Set<DepartmentId> {
  return new Set(enabledDepartments().map((d) => d.id));
}

/** Enabled departments a project belongs to, primary first. */
export function projectDepartments(project: Project): Department[] {
  const enabled = enabledDepartments();
  return project.data.departments
    .map((id) => enabled.find((d) => d.id === id))
    .filter((d): d is Department => Boolean(d));
}

function isVisible(project: Project): boolean {
  return isProjectVisible(project.data.slug, project.data.departments);
}

/**
 * Projects that get a page: not hidden and in at least one enabled department.
 * With a department id, only that department's projects, in its own order.
 */
export async function visibleProjects(
  department?: DepartmentId,
): Promise<Project[]> {
  const ids = enabledIds();
  const all = (await getCollection('projects')).filter(isVisible);
  if (!department) {
    return all.sort(
      (a, b) =>
        primaryOrder(a, ids) - primaryOrder(b, ids) ||
        a.data.slug.localeCompare(b.data.slug),
    );
  }
  if (!ids.has(department)) return [];
  return all
    .filter((p) => p.data.departments.includes(department))
    .sort((a, b) => a.data.order[department]! - b.data.order[department]!);
}

function primaryOrder(project: Project, ids: Set<DepartmentId>): number {
  const first = project.data.departments.find((id) => ids.has(id))!;
  return (
    departments.find((d) => d.id === first)!.order * 1000 +
    (project.data.order[first] ?? 99)
  );
}

export async function projectBySlug(
  slug: string,
): Promise<Project | undefined> {
  return (await visibleProjects()).find((p) => p.data.slug === slug);
}

/** Next project in the given department, wrapping around. Undefined if alone. */
export async function nextProject(
  project: Project,
  department: DepartmentId,
): Promise<Project | undefined> {
  const list = await visibleProjects(department);
  const i = list.findIndex((p) => p.data.slug === project.data.slug);
  if (i === -1 || list.length < 2) return undefined;
  return list[(i + 1) % list.length];
}

export async function renderProject(project: Project) {
  return render(project);
}

export function workPath(project: Project): string {
  return `/work/${project.data.slug}/`;
}

/** The other enabled lens (for "also see" links), or undefined when only one is on. */
export function otherDepartment(id: DepartmentId): Department | undefined {
  return enabledDepartments().find((d) => d.id !== id);
}

/** Hook for a card: the lens line when the project has one, else oneLine. */
export function hookFor(project: Project, lens?: DepartmentId): string {
  return (lens && project.data.lensLine?.[lens]) || project.data.oneLine;
}

/** Minutes to read the case body at 220 words per minute, at least 1. */
export function readMinutes(project: Project): number {
  const body = (project.body ?? '')
    .replace(/^\s*(import|export)\s.*$/gm, ' ')
    // Keep quoted prop text (captions, titles), drop the rest of each tag.
    .replace(/<[^>]*>/g, (tag) =>
      [...tag.matchAll(/"([^"]{12,})"/g)].map((m) => m[1]).join(' '),
    )
    .replace(/[#*_`>|\-]+/g, ' ');
  const words = body.split(/\s+/).filter((w) => /\w/.test(w)).length;
  return Math.max(1, Math.round(words / 220));
}

/** All indexable paths, for the sitemap. */
export async function allPaths(): Promise<string[]> {
  const projects = await visibleProjects();
  return [
    '/',
    '/work/',
    ...enabledDepartments().map((d) => d.path),
    ...projects.map(workPath),
    '/about/',
    '/contact/',
  ];
}

interface CopyBlock {
  id: string;
  departments: string[];
  text: string;
}
interface Copy {
  title: string;
  description: string;
  blocks: CopyBlock[];
}
const copies = { home: homeCopy, about: aboutCopy, contact: contactCopy };

/** Page copy with blocks of disabled departments removed. */
export function siteCopy(name: keyof typeof copies): Copy {
  const ids = enabledIds();
  const copy = copies[name] as Copy;
  return {
    ...copy,
    blocks: copy.blocks.filter(
      (b) =>
        b.departments.length === 0 ||
        b.departments.some((id) => ids.has(id as DepartmentId)),
    ),
  };
}

/** Keep items whose departments list is empty or names an enabled lens. */
export function forEnabled<T extends { departments?: string[] }>(
  items: T[],
): T[] {
  const ids = enabledIds();
  return items.filter(
    (i) =>
      !i.departments?.length ||
      i.departments.some((id) => ids.has(id as DepartmentId)),
  );
}
