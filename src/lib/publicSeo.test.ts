import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { cases } from '@/components/usecase/cases';
import { GET } from '@/pages/sitemap.xml';
import {
  PUBLIC_OG_IMAGE,
  PUBLIC_SITE_ORIGIN,
  PUBLIC_SITE_PATHS,
  homeStructuredData,
} from './publicSeo';
import { PUBLIC_SEO_PATHS, publicCanonical as publicSeoCanonical } from './publicSeoPaths';

const sitePaths = [
  '/',
  '/about/',
  '/use-cases/',
  '/use-cases/tabletop/',
  '/use-cases/security-drills/',
  '/use-cases/onboarding/',
  '/use-cases/teaching/',
  '/use-cases/compliance/',
  '/use-cases/demos/',
  '/use-cases/support/',
  '/use-cases/safety/',
  '/use-cases/games/',
  '/use-cases/gamified-learning/',
  '/security/',
  '/privacy/',
  '/whats-new/',
  '/roadmap/',
  '/docs/',
];

// Every Markdown file in the docs collection is one public docs page.
const docsPaths = readdirSync(`${process.cwd()}/src/content/docs`, { recursive: true })
  .map(String)
  .filter((name) => name.endsWith('.md'))
  .map((name) => `/docs/${name.replace(/\.md$/, '')}/`)
  .sort();

const expectedPaths = [...sitePaths, ...docsPaths];

const excludedPaths = [
  '/docs/security',
  '/docs/not-a-page',
  '/docs/guides/getting-started',
  '/marketplace',
  '/marketplace/sources',
  '/404',
  '/audience',
  '/live',
  '/presenter',
  '/presenter/participant',
  '/receive',
  '/results',
  '/campaign',
  '/scenario',
  '/create/with-ai',
  '/slides-demo',
  '/dev/style-mockup',
  '/app',
  '/dev',
  '/dev/player',
  '/create',
  '/builder',
  '/player',
  '/scenarios',
  '/scenarios/private-id',
  '/recovery',
  '/shared',
  '/share',
  '/share/private-id',
  '/p/private-id',
  '/protect',
  '/use-cases/not-published',
  '/use-cases/tabletop/private-id',
];

describe('explicit public SEO publication boundary', () => {
  it('runs the Bun output proof after every root production build', () => {
    const { scripts } = JSON.parse(readFileSync(`${process.cwd()}/package.json`, 'utf8'));
    expect(scripts['check:public-seo']).toBe('bun scripts/check-public-seo.mjs');
    expect(scripts.build).toMatch(
      /^astro check && astro build && bun run check:public-seo(?: && |$)/
    );
  });

  it('contains exactly the approved pages plus the docs collection, with no duplicates', () => {
    expect(PUBLIC_SITE_ORIGIN).toBe('https://cynar.io');
    expect(PUBLIC_SITE_PATHS).toEqual(sitePaths);
    expect(docsPaths.length).toBeGreaterThan(10);
    expect(docsPaths).toContain('/docs/getting-started/');
    expect(docsPaths).toContain('/docs/concepts/logic/');
    expect(PUBLIC_SEO_PATHS).toEqual(expectedPaths);
    expect(new Set(PUBLIC_SEO_PATHS).size).toBe(expectedPaths.length);
  });

  it('describes a 1200x630 PNG social card that exists in public/', () => {
    expect(PUBLIC_OG_IMAGE.url).toBe('https://cynar.io/og-image.png');
    const png = readFileSync(`${process.cwd()}/public/og-image.png`);
    expect(png.toString('latin1', 1, 4)).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(PUBLIC_OG_IMAGE.alt).not.toMatch(/[\u2013\u2014\u00b7]/u);
    expect(existsSync(`${process.cwd()}/public/apple-touch-icon.png`)).toBe(true);
  });

  it('emits home-only structured data that cannot close its script element', () => {
    expect(homeStructuredData('https://cynar.io/about/')).toBeUndefined();
    const json = homeStructuredData('https://cynar.io/');
    expect(json).toBeDefined();
    expect(json).not.toContain('<');
    const graph = JSON.parse(json!)['@graph'];
    expect(
      graph.find((item: { '@type': string }) => item['@type'] === 'SoftwareApplication')
    ).toMatchObject({
      name: 'Cynario',
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Web',
      url: 'https://cynar.io/',
      offers: { price: '0' },
    });
    expect(graph.map((item: { '@type': string }) => item['@type'])).toEqual(
      expect.arrayContaining(['WebSite', 'Organization'])
    );
  });

  it('covers exactly the existing public landing routes and use-case catalog', () => {
    for (const name of [
      'index.astro',
      'about.astro',
      'use-cases.astro',
      'use-cases/[slug].astro',
      'security.astro',
      'privacy.astro',
      'whats-new.astro',
      'roadmap.astro',
      'docs.astro',
      'docs/[...slug].astro',
    ]) {
      expect(existsSync(`${process.cwd()}/src/pages/${name}`), name).toBe(true);
    }
    // [slug].astro emits one landing page per catalog entry. A new catalog route
    // must receive an explicit SEO review, rather than silently joining the map.
    expect(PUBLIC_SEO_PATHS.filter((path) => path.startsWith('/use-cases/'))).toEqual([
      '/use-cases/',
      ...cases.map(({ slug }) => `/use-cases/${slug}/`),
    ]);
  });

  it.each(expectedPaths)('canonicalizes %s with production origin and trailing slash', (path) => {
    for (const variant of [path, path === '/' ? '/' : path.slice(0, -1), `${path}//`]) {
      const url = new URL(
        `https://preview.example${variant}?id=private-id&token=secret#private-key`
      );
      expect(publicSeoCanonical(url)).toBe(`https://cynar.io${path}`);
    }
  });

  it.each(excludedPaths)('omits non-public or unknown route %s regardless of query', (path) => {
    for (const suffix of ['', '/', '?next=/about/&id=private-id#private-key']) {
      expect(
        publicSeoCanonical(new URL(`https://preview.example${path}${suffix}`))
      ).toBeUndefined();
    }
  });

  it('emits valid XML containing only the exact absolute publication URLs and no dates', async () => {
    const response = GET();
    expect(response.headers.get('Content-Type')).toBe('application/xml; charset=utf-8');
    const xml = await response.text();
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    expect(document.querySelector('parsererror')).toBeNull();
    expect(document.documentElement.localName).toBe('urlset');
    expect(document.documentElement.namespaceURI).toBe(
      'http://www.sitemaps.org/schemas/sitemap/0.9'
    );
    expect(Array.from(document.querySelectorAll('loc'), (node) => node.textContent)).toEqual(
      expectedPaths.map((path) => `https://cynar.io${path}`)
    );
    expect(document.querySelectorAll('url')).toHaveLength(expectedPaths.length);
    expect(document.querySelector('lastmod, changefreq, priority')).toBeNull();
    expect(xml).not.toMatch(/private-id|secret|preview\.example/g);
  });
});
