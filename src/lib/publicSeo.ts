// Deliberate publication list, not access control. New routes require an explicit
// SEO decision; never derive this list from every generated page or app URL.
// The one computed part is the docs collection: every Markdown file under
// src/content/docs is a public docs page by construction (see publicSeoPaths.ts).
// Pure module: Bun scripts import it directly, so no Vite-only APIs here.
export const PUBLIC_SITE_ORIGIN = 'https://cynar.io';
export const PUBLIC_SITE_NAME = 'Cynario';

export const PUBLIC_SITE_PATHS = [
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
] as const;

// Social preview card, rendered by scripts/render-og-image.ts.
export const PUBLIC_OG_IMAGE = {
  url: `${PUBLIC_SITE_ORIGIN}/og-image.png`,
  width: 1200,
  height: 630,
  alt: 'Cynario logo with the line: Build and play branching scenarios for training and tabletop exercises.',
} as const;

/** Docs collection file path (relative to src/content/docs) to its entry id. */
export function docsEntryId(relativeFile: string): string {
  return relativeFile.replace(/\\/g, '/').replace(/\.md$/, '');
}

/** Public URL paths for docs collection entry ids, in a stable order. */
export function publicDocsPaths(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort().map((id) => `/docs/${id}/`);
}

export function publicSeoCanonical(url: URL, paths: readonly string[]): string | undefined {
  const path = `${url.pathname.replace(/\/+$/, '')}/`;
  if (!paths.includes(path)) return undefined;
  // Use only the allowlisted pathname: preview origin, queries and fragments
  // never become canonical or social metadata.
  return `${PUBLIC_SITE_ORIGIN}${path}`;
}

/**
 * JSON-LD for the home page only, serialized for an inline data block. A data
 * block is not executed, so the CSP script hashes do not cover it. `<` is
 * escaped so the text can never close the script element.
 */
export function homeStructuredData(canonical: string): string | undefined {
  const home = `${PUBLIC_SITE_ORIGIN}/`;
  if (canonical !== home) return undefined;
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        name: PUBLIC_SITE_NAME,
        url: home,
        applicationCategory: 'EducationalApplication',
        operatingSystem: 'Web',
        description:
          'Build and play branching scenarios for training, tabletop exercises and interactive lessons in the browser.',
        image: PUBLIC_OG_IMAGE.url,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      },
      {
        '@type': 'WebSite',
        name: PUBLIC_SITE_NAME,
        url: home,
      },
      {
        '@type': 'Organization',
        name: PUBLIC_SITE_NAME,
        url: home,
        logo: `${PUBLIC_SITE_ORIGIN}/logo.svg`,
      },
    ],
  };
  return JSON.stringify(graph).replace(/</g, '\\u003c');
}
