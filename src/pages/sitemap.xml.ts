import type { APIRoute } from 'astro';
import { PUBLIC_SITE_ORIGIN } from '@/lib/publicSeo';
import { PUBLIC_SEO_PATHS } from '@/lib/publicSeoPaths';

// All locations are fixed, XML-safe production URLs: the deliberate site pages
// plus the docs collection. No crawl of app routes, user content, or invented
// modification dates.
export const GET = (() =>
  new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PUBLIC_SEO_PATHS.map((path) => `  <url><loc>${PUBLIC_SITE_ORIGIN}${path}</loc></url>`).join('\n')}\n</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
  )) satisfies APIRoute;
