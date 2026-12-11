import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import fs from 'node:fs';
import { isProjectVisible } from './config/site.config';

// Hidden projects are excluded here, before parsing, so their frontmatter and
// images are never imported and nothing of them can be emitted into dist.
const projectsDir = './src/content/projects';
const excluded = fs
  .readdirSync(projectsDir)
  .filter((f) => f.endsWith('.mdx'))
  .filter((f) => {
    const text = fs.readFileSync(`${projectsDir}/${f}`, 'utf8');
    const block = text.match(/^departments:\n((?:[ ]+- .+\n)+)/m)?.[1] ?? '';
    const ids = [...block.matchAll(/- (\w+)/g)].map((m) => m[1]!);
    return !isProjectVisible(f.replace(/\.mdx$/, ''), ids);
  })
  .map((f) => `!${f}`);

const departmentId = z.enum(['product', 'game']);

const projects = defineCollection({
  loader: glob({ pattern: ['*.mdx', ...excluded], base: projectsDir }),
  schema: ({ image }) =>
    z
      .object({
        slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
        title: z.string().min(1),
        // The 30-second read.
        oneLine: z.string().min(1),
        template: z.enum(['ux-case', 'game-case', 'brief', 'boards']),
        // First entry is the primary lens.
        departments: z.array(departmentId).min(1),
        // Per-department position in lists (lower first).
        order: z.partialRecord(departmentId, z.number()),
        // Card v2 fields.
        roleShort: z.string().min(1).max(40),
        // What kind of work, shown on the card and the page head. 'Case Study' gets the accent.
        labels: z.array(z.string().min(1).max(24)).min(1).max(4),
        studio: z.string().min(1).max(40),
        years: z.string().min(1).regex(/^[^\u2013\u2014]+$/, 'no em or en dashes'),
        proof: z.enum([
          'released',
          'live',
          'in-use',
          'in-development',
          'prototype',
          'concept',
          'study',
          'was-live',
        ]),
        origin: z.enum(['studio', 'client', 'self-initiated']),
        // Per-lens hook; falls back to oneLine.
        lensLine: z.partialRecord(departmentId, z.string().min(1)).optional(),
        spec: z
          .object({
            role: z.string().min(1),
            team: z.string().min(1),
            dates: z.string().min(1),
            platform: z.string().min(1),
            engine: z.string().optional(),
            // Everything used to make the work, AI tools included. The only place AI tools are named.
            tools: z.string().optional(),
            status: z.string().min(1),
            mine: z.string().min(1),
            notMine: z.string().min(1),
          })
          .strict(),
        evidence: z
          .array(
            z.enum([
              'shipped',
              'redrawn',
              'wireframe',
              'prototype',
              'demo-data',
              'study',
            ]),
          )
          .min(1),
        cover: image(),
        coverAlt: z.string().min(1),
        links: z
          .array(
            z
              .object({
                label: z.string().min(1),
                href: z.url({ protocol: /^https?$/ }),
              })
              .strict(),
          )
          .optional(),
        // Text that must not appear anywhere in dist while this project is hidden.
        leakTerms: z.array(z.string().min(2)).default([]),
        // true = never on home (e.g. Propast).
        // 'personal' = shown in the "Personal projects" subsection on the department page.
        group: z.enum(['personal']).optional(),
        // true = own project built with coding agents and generative models; shows the "AI Development" stamp.
        aiDevelopment: z.boolean().default(false),
        minor: z.boolean().default(false),
      })
      .strict()
      .superRefine((data, ctx) => {
        for (const d of data.departments) {
          if (typeof data.order[d] !== 'number')
            ctx.addIssue({
              code: 'custom',
              path: ['order', d],
              message: `order needs a number for department "${d}"`,
            });
        }
      }),
});

export const collections = { projects };
