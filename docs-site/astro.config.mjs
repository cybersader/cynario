// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightThemeFlexoki from 'starlight-theme-flexoki';
import starlightImageZoom from 'starlight-image-zoom';
import starlightSiteGraph from 'starlight-site-graph';
import starlightObsidian, { obsidianSidebarGroup } from 'starlight-obsidian';
import rehypeExternalLinks from 'rehype-external-links';
import rehypeRaw from 'rehype-raw';
import remarkObsidianCallout from 'remark-obsidian-callout';
import remarkWikiLink from 'remark-wiki-link';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';

const manifest = new URL('./.curated-vault-manifest.json', import.meta.url);
const hasCuratedNotes =
  existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).fileCount > 0;

// https://astro.build/config
export default defineConfig({
  site: 'https://cybersader.github.io',
  base: '/cynario',

  vite: {
    // starlight-site-graph's bundled deps (chroma-js, micromatch, etc.)
    // reference Node's `process` global. Without these defines, browsers
    // throw "process is not defined" and the graph component fails to
    // initialize.
    define: {
      'process.platform': '"browser"',
      'process.version': '"v0.0.0"',
      'process.env': '{}',
    },
    server: {
      // Allow access from Docker / Tailscale / LAN / cross-machine previews.
      allowedHosts: true,
      // WSL workaround: inotify doesn't fire reliably for /mnt/c/ paths.
      watch: { usePolling: true, interval: 300 },
    },
  },

  markdown: {
    // Allow raw HTML in .md files
    remarkRehype: { allowDangerousHtml: true },
    remarkPlugins: [
      /** @type {any} unified-version compatibility */ (remarkObsidianCallout),
      [remarkWikiLink, { aliasDivider: '|' }],
    ],
    rehypePlugins: [
      rehypeRaw,
      [rehypeExternalLinks, { target: '_blank', rel: ['noopener', 'noreferrer'] }],
    ],
  },

  integrations: [
    starlight({
      title: 'Cynario Docs',
      description:
        'Documentation and working context for Cynario, a graph-based creator and player for interactive, branching scenarios.',
      lastUpdated: true,

      logo: {
        src: './src/assets/logo.svg',
        alt: 'Cynario',
      },

      // Cynario docs theme layer — loads AFTER flexoki (which appends user
      // customCss last), re-brands the accent to product cyan, and provides the
      // landing/walkthrough design primitives.
      customCss: ['./src/styles/docs.css'],

      // Page title plus a quiet Copy page button (copies the page as Markdown).
      // It also renders starlight-obsidian's note tags, which that plugin's own
      // PageTitle override would otherwise add.
      components: {
        PageTitle: './src/components/overrides/PageTitle.astro',
      },

      head: [
        {
          // starlight-site-graph bug workaround: normalize data-slug
          // to have trailing slash so sitemap lookup works.
          tag: 'script',
          content: [
            "document.addEventListener('DOMContentLoaded', () => {",
            "  for (const c of document.querySelectorAll('graph-component[data-slug]')) {",
            "    const slug = c.getAttribute('data-slug');",
            "    if (slug && !slug.endsWith('/')) c.setAttribute('data-slug', slug + '/');",
            '  }',
            '});',
          ].join('\n'),
        },
        {
          // remark-obsidian-callout emits data-expandable / data-expanded attributes.
          // This script adds click-to-toggle behavior.
          tag: 'script',
          content: [
            "document.addEventListener('DOMContentLoaded', () => {",
            '  document.querySelectorAll(\'[data-expandable="true"]\').forEach((cb) => {',
            "    const title = cb.querySelector('.callout-title');",
            '    if (!title) return;',
            "    title.addEventListener('click', () => {",
            "      const expanded = cb.getAttribute('data-expanded') === 'true';",
            "      cb.setAttribute('data-expanded', expanded ? 'false' : 'true');",
            '    });',
            '  });',
            '});',
          ].join('\n'),
        },
        {
          // Scroll-reveal for elements tagged `.reveal` (landing cards, walkthrough
          // steps). Gentle, one-shot, and disabled under prefers-reduced-motion.
          tag: 'script',
          content: [
            "var __reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;",
            'var __ok = !__reduce && ("IntersectionObserver" in window);',
            // Arm the hidden state at parse time so cards never flash before JS —
            // but only when animation is actually possible.
            "if (__ok) document.documentElement.setAttribute('data-reveal', '');",
            "document.addEventListener('DOMContentLoaded', () => {",
            '  const els = document.querySelectorAll(".reveal");',
            '  if (!__ok) return;',
            '  const io = new IntersectionObserver((entries) => {',
            '    for (const e of entries) {',
            '      if (e.isIntersecting) {',
            "        e.target.classList.add('is-in');",
            '        io.unobserve(e.target);',
            '      }',
            '    }',
            "  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });",
            '  els.forEach((el) => io.observe(el));',
            '});',
          ].join('\n'),
        },
      ],

      plugins: [
        starlightThemeFlexoki(),
        starlightImageZoom(),
        starlightSiteGraph(),
        starlightObsidian({
          // Staged by scripts/build-curated-docs-vault.mjs from the explicit
          // docs-site/curated-notes.json allowlist. Never point this at the repo.
          vault: '.curated-vault',
          // Use a dedicated generated namespace: the plugin clears its content,
          // asset, and public output directories on every dev/build run.
          output: 'open-trail',
          sidebar: {
            label: 'Open development trail',
            collapsed: true,
          },
          copyFrontmatter: 'all',
        }),
      ],

      // IA: journey guidance first, stable reference second, and a small
      // manifest-curated open development trail last. The raw repository vault
      // is never a Starlight source; scripts/build-curated-docs-vault.mjs stages
      // only explicitly reviewed public-safe notes.
      sidebar: [
        {
          label: 'Get started',
          autogenerate: { directory: 'start' },
        },
        { label: 'Roadmap', link: '/roadmap/' },
        {
          label: 'Author',
          items: [
            { label: 'The authoring model', link: '/architecture/authoring-model/' },
            { label: 'Authoring Modes', link: '/architecture/authoring-modes/' },
            { label: 'Mode ⊥ Render Pipeline', link: '/architecture/mode-render-pipeline/' },
            { label: 'Logic & Effects', link: '/architecture/logic-and-effects/' },
            { label: 'The expression language', link: '/architecture/expression-language/' },
            { label: 'Create with AI', link: '/guides/ai-context-pack/' },
            {
              label: 'Worlds, timelines, and branches',
              link: '/guides/scenario-building/worlds-timelines-and-branches/',
            },
            {
              // Per-Mode walkthroughs (F4 slice 2) — the authoring-model idiom
              // (Walkthrough/WalkStep) applied to a real little scenario in
              // each Mode. Order fixed via each page's `sidebar.order`.
              label: 'Mode walkthroughs',
              autogenerate: { directory: 'guides/modes' },
            },
            {
              label: 'System & architecture',
              collapsed: true,
              items: [
                { label: 'Tech stack', link: '/architecture/tech-stack/' },
                { label: 'Data model', link: '/architecture/data-model/' },
                {
                  label: 'Determinism & security',
                  link: '/architecture/determinism-and-security/',
                },
              ],
            },
          ],
        },
        {
          label: 'Play & share',
          items: [
            {
              label: 'Marketplace',
              autogenerate: { directory: 'guides/marketplace' },
            },
            {
              label: 'Results',
              autogenerate: { directory: 'guides/result-evidence' },
            },
            {
              label: 'Collaboration',
              autogenerate: { directory: 'guides/collaboration' },
            },
          ],
        },
        {
          label: 'Self-host',
          autogenerate: { directory: 'guides/self-hosting' },
        },
        {
          label: 'Enterprise',
          autogenerate: { directory: 'guides/enterprise' },
        },
        {
          label: 'Dev workflow',
          autogenerate: { directory: 'development' },
          collapsed: true,
        },
        {
          label: 'Reference',
          autogenerate: { directory: 'reference' },
          collapsed: true,
        },
        // ── Project internals (working surface, demoted) ──
        {
          label: 'Design decisions',
          autogenerate: { directory: 'decisions' },
          collapsed: true,
        },
        {
          label: 'Active work',
          autogenerate: { directory: 'active' },
          collapsed: true,
        },
        {
          label: 'Learnings',
          autogenerate: { directory: 'learnings' },
          collapsed: true,
        },
        ...(hasCuratedNotes ? [obsidianSidebarGroup] : []),
      ],
    }),
    {
      name: 'cynario-pagefind-copy',
      hooks: {
        // Pagefind is generated by Starlight in its previous build hook, not
        // bundled from node_modules. Update only this upstream diagnostic.
        'astro:build:done': async ({ dir }) => {
          const file = new URL('pagefind/pagefind.js', dir);
          const source = await readFile(file, 'utf8');
          const updated = source.replace(
            'log(`Preload \\u2014 bailing out of search operation now.`)',
            'log(`Preload: bailing out of search operation now.`)'
          );
          if (updated !== source) await writeFile(file, updated);
        },
      },
    },
  ],
});
