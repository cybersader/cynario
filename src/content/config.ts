import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

/**
 * The `docs` collection backs the native, on-brand documentation under /docs/*.
 *
 * Entries are plain Markdown in src/content/docs/**. The file path becomes the
 * route slug (e.g. concepts/logic.md → /docs/concepts/logic), and `group` +
 * `order` drive the DocsLayout sidebar tree. There is no Starlight here — pages
 * render through SiteLayout + the design tokens like the rest of the site.
 */
const docs = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/docs' }),
  schema: z.object({
    // Page <h1> / metadata title.
    title: z.string(),
    description: z.string().optional(),
    // Sidebar grouping + within-group ordering.
    group: z.enum(['Guides', 'Concepts', 'Architecture', 'Agent context']),
    order: z.number().default(0),
    // Short label for the sidebar (defaults to `title` when omitted).
    navLabel: z.string().optional(),
  }),
});

export const collections = { docs };
