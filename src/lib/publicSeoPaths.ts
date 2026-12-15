// The full publication list: the deliberate site pages plus one entry per docs
// collection file, read at build time. Vite-only (import.meta.glob), so Bun
// scripts compute the docs part from the filesystem with the same helpers.
import {
  PUBLIC_SITE_PATHS,
  docsEntryId,
  publicDocsPaths,
  publicSeoCanonical,
} from '@/lib/publicSeo';

const DOCS_PREFIX = '../content/docs/';
const docsFiles = Object.keys(import.meta.glob('../content/docs/**/*.md'));

export const PUBLIC_DOCS_IDS: readonly string[] = docsFiles.map((file) =>
  docsEntryId(file.slice(DOCS_PREFIX.length))
);

export const PUBLIC_SEO_PATHS: readonly string[] = [
  ...PUBLIC_SITE_PATHS,
  ...publicDocsPaths(PUBLIC_DOCS_IDS),
];

/** Canonical production URL for an allowlisted page, otherwise undefined (noindex). */
export function publicCanonical(url: URL): string | undefined {
  return publicSeoCanonical(url, PUBLIC_SEO_PATHS);
}
