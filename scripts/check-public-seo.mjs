// Run after the app production build: build-contained -- bun scripts/check-public-seo.mjs
// Inspect generated metadata without executing scripts. Public pages must have
// a head; headless production-disabled dev fragments must also omit SEO tags.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import {
  PUBLIC_OG_IMAGE,
  PUBLIC_SITE_NAME,
  PUBLIC_SITE_ORIGIN,
  PUBLIC_SITE_PATHS,
  docsEntryId,
  publicDocsPaths,
} from '../src/lib/publicSeo.ts';

const dist = new URL('../dist/', import.meta.url);
// Same rule as src/lib/publicSeoPaths.ts (import.meta.glob), read from disk here
// because Bun has no Vite glob. The walk below proves it matches the built docs.
const docsRoot = new URL('../src/content/docs/', import.meta.url);
const docsFiles = readdirSync(docsRoot, { recursive: true })
  .map(String)
  .filter((name) => name.endsWith('.md'));
const PUBLIC_DOCS_PATHS = publicDocsPaths(docsFiles.map(docsEntryId));
const PUBLIC_SEO_PATHS = [...PUBLIC_SITE_PATHS, ...PUBLIC_DOCS_PATHS];
assert.ok(PUBLIC_DOCS_PATHS.length > 0, 'No docs pages found in the docs collection');
const expectedUrls = PUBLIC_SEO_PATHS.map((path) => `${PUBLIC_SITE_ORIGIN}${path}`);
const selectors = [
  'link[rel="canonical"]',
  'meta[property="og:title"]',
  'meta[property="og:description"]',
  'meta[property="og:url"]',
  'meta[property="og:type"]',
  'meta[name="twitter:card"]',
  'meta[property="og:site_name"]',
  'meta[property="og:image"]',
  'meta[property="og:image:width"]',
  'meta[property="og:image:height"]',
  'meta[property="og:image:alt"]',
];
const homeTitle = 'Cynario: Free Interactive Learning & Scenario Builder';
const homeDescription =
  'Create and play interactive learning experiences, branching stories, and scenarios with Cynario. Free and open source forever, right in your browser.';
// Existing compatibility redirects in src/pages/docs/[...slug].astro use
// Astro core routing/3xx.js, not Layout. They retain noindex + refresh; setting
// site deliberately changes their destination canonical from relative to
// production-absolute. Assert that form, with no ordinary non-public exception.
const nativeRedirectTargets = new Map([
  ['/docs/guides/getting-started/', '/docs/getting-started'],
  ['/docs/guides/builder/', '/docs/builder-guide'],
  ['/docs/guides/player/', '/docs/player'],
  ['/docs/guides/sharing/', '/docs/sharing'],
  ['/docs/guides/self-hosting/', '/docs/self-hosting'],
  ['/docs/architecture/', '/docs/architecture/overview'],
]);
const seen = new Set();
const checkedPaths = new Set();
const nativeRedirects = new Set();
const builtDocsPages = new Set();
let omitted = 0;
let noindexed = 0;

function checkHtml(file, path) {
  checkedPaths.add(path);
  const html = readFileSync(file, 'utf8');
  const isPublic = PUBLIC_SEO_PATHS.includes(path);
  const head = html.match(/<head\b[^>]*>[\s\S]*?<\/head>/i)?.[0];
  assert.ok(head || !isPublic, `${path}: public page head missing`);
  const dom = new JSDOM(
    head && path !== '/' ? `<!doctype html><html>${head}<body></body></html>` : html
  );
  try {
    const document = dom.window.document;
    const redirectTarget = nativeRedirectTargets.get(path);
    if (redirectTarget) {
      assert.equal(head, undefined, `${path}: expected native headless redirect`);
      assert.equal(document.querySelectorAll('meta[name="robots"]').length, 1);
      assert.equal(document.querySelector('meta[name="robots"]').content, 'noindex');
      assert.equal(document.querySelectorAll('meta[http-equiv="refresh"]').length, 1);
      assert.equal(
        document.querySelector('meta[http-equiv="refresh"]').content,
        `0;url=${redirectTarget}`
      );
      assert.equal(
        document.querySelector('title').textContent,
        `Redirecting to: ${redirectTarget}`
      );
      assert.equal(
        document.querySelector('link[rel="canonical"]').getAttribute('href'),
        `${PUBLIC_SITE_ORIGIN}${redirectTarget}`,
        `${path}: native redirect destination canonical must now be production-absolute`
      );
      nativeRedirects.add(path);
      console.log(`${path}: native redirect to ${redirectTarget}; robots=noindex preserved`);
    }
    for (const selector of selectors) {
      assert.equal(
        document.querySelectorAll(selector).length,
        isPublic || (redirectTarget && selector === 'link[rel="canonical"]') ? 1 : 0,
        `${path}: ${selector}`
      );
    }
    const robots = document.querySelectorAll('meta[name="robots"]');
    const jsonLd = document.querySelectorAll('script[type="application/ld+json"]');
    if (path !== '/') assert.equal(jsonLd.length, 0, `${path}: structured data is home-only`);
    if (path.startsWith('/docs/') && !redirectTarget) builtDocsPages.add(path);
    if (!isPublic) {
      // Every non-public page with a head stays crawlable but out of search.
      if (head) {
        assert.equal(robots.length, 1, `${path}: non-public page needs one robots meta`);
        assert.match(robots[0].content, /\bnoindex\b/, `${path}: robots must be noindex`);
        noindexed++;
      }
      omitted++;
      return;
    }
    assert.equal(robots.length, 0, `${path}: public page must not carry a robots meta`);
    seen.add(path);
    assert.equal(document.querySelectorAll('title').length, 1, `${path}: duplicate title`);
    assert.equal(
      document.querySelectorAll('meta[name="description"]').length,
      1,
      `${path}: description`
    );
    const title = document.querySelector('title').textContent;
    const description = document.querySelector('meta[name="description"]').content;
    assert.ok(title && description, `${path}: empty metadata copy`);
    const canonical = `${PUBLIC_SITE_ORIGIN}${path}`;
    assert.equal(document.querySelector('link[rel="canonical"]').getAttribute('href'), canonical);
    assert.equal(document.querySelector('meta[property="og:url"]').content, canonical);
    assert.equal(document.querySelector('meta[property="og:title"]').content, title);
    assert.equal(document.querySelector('meta[property="og:description"]').content, description);
    assert.equal(document.querySelector('meta[property="og:type"]').content, 'website');
    assert.equal(
      document.querySelector('meta[name="twitter:card"]').content,
      'summary_large_image'
    );
    assert.equal(document.querySelector('meta[property="og:site_name"]').content, PUBLIC_SITE_NAME);
    assert.equal(document.querySelector('meta[property="og:image"]').content, PUBLIC_OG_IMAGE.url);
    assert.equal(
      document.querySelector('meta[property="og:image:width"]').content,
      String(PUBLIC_OG_IMAGE.width)
    );
    assert.equal(
      document.querySelector('meta[property="og:image:height"]').content,
      String(PUBLIC_OG_IMAGE.height)
    );
    assert.equal(
      document.querySelector('meta[property="og:image:alt"]').content,
      PUBLIC_OG_IMAGE.alt
    );
    if (path === '/') {
      assert.equal(jsonLd.length, 1, 'Homepage needs one JSON-LD block');
      const graph = JSON.parse(jsonLd[0].textContent)['@graph'];
      const app = graph.find((item) => item['@type'] === 'SoftwareApplication');
      assert.equal(app.name, PUBLIC_SITE_NAME);
      assert.equal(app.url, `${PUBLIC_SITE_ORIGIN}/`);
      assert.equal(app.applicationCategory, 'EducationalApplication');
      assert.equal(app.operatingSystem, 'Web');
      assert.equal(app.offers.price, '0');
      assert.ok(
        graph.some((item) => item['@type'] === 'WebSite'),
        'WebSite block'
      );
      assert.ok(
        graph.some((item) => item['@type'] === 'Organization'),
        'Organization block'
      );
      assert.equal(title, homeTitle);
      assert.equal(description, homeDescription);
      assert.equal(document.querySelectorAll('h1').length, 1, 'Homepage needs one H1');
      const interactions = document.querySelector('script[src^="/assets/homeInteractions"]');
      assert.ok(interactions, 'Homepage interactions must load as a same-origin script for CSP');
      assert.ok(readFileSync(new URL(interactions.getAttribute('src').slice(1), dist)).length);
      const exportNodes = [...document.querySelectorAll('script, style, template')];
      const templateCopy = exportNodes
        .filter((node) => node.tagName === 'TEMPLATE')
        .map((node) => node.content.textContent);
      exportNodes.forEach((node) => node.remove());
      const attributes = [
        ...document.body.querySelectorAll('[title], [aria-label], [alt]'),
      ].flatMap((node) => ['title', 'aria-label', 'alt'].map((name) => node.getAttribute(name)));
      for (const copy of [
        title,
        description,
        document.body.textContent,
        ...templateCopy,
        ...attributes,
      ]) {
        const longDash = copy?.match(/.{0,20}[\u2013\u2014].{0,20}/u);
        assert.ok(!longDash, `Homepage copy must not use a long dash: ${longDash?.[0]}`);
      }
    }
    console.log(`${path}: ${title} -> ${canonical}`);
  } finally {
    dom.window.close();
  }
}

function walk(directory, relative = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const name = `${relative}${entry.name}`;
    const file = new URL(entry.name, directory);
    if (entry.isDirectory()) {
      walk(new URL(`${entry.name}/`, directory), `${name}/`);
    } else if (name.endsWith('.html')) {
      const path = `/${name.replace(/index\.html$/, '')}`;
      checkHtml(file, path);
    }
  }
}
walk(dist);
assert.deepEqual([...seen].sort(), [...PUBLIC_SEO_PATHS].sort(), 'Missing public landing output');
assert.ok(omitted > 0, 'No non-public pages tested');
assert.deepEqual(
  [...builtDocsPages].sort(),
  [...PUBLIC_SEO_PATHS.filter((path) => path.startsWith('/docs/'))].sort(),
  'Every built docs page, and only those, must be public'
);
// Explicit app and utility omissions cannot silently disappear from the proof.
for (const path of [
  '/builder/',
  '/player/',
  '/scenarios/',
  '/marketplace/',
  '/audience/',
  '/slides-demo/',
  '/404.html',
]) {
  assert.ok(checkedPaths.has(path), `${path}: required non-public omission was not inspected`);
}
const sitemap = readFileSync(new URL('sitemap.xml', dist), 'utf8');
const xml = new JSDOM(sitemap, { contentType: 'application/xml' });
try {
  const document = xml.window.document;
  assert.equal(
    document.documentElement.namespaceURI,
    'http://www.sitemaps.org/schemas/sitemap/0.9'
  );
  assert.deepEqual(
    Array.from(document.querySelectorAll('loc'), (loc) => loc.textContent),
    expectedUrls
  );
  assert.equal(document.querySelectorAll('url').length, expectedUrls.length);
  assert.equal(document.querySelector('lastmod, changefreq, priority'), null);
} finally {
  xml.window.close();
}
// The social preview card ships as a 1200x630 PNG (IHDR width/height).
const ogFile = new URL(new URL(PUBLIC_OG_IMAGE.url).pathname.slice(1), dist);
assert.ok(existsSync(ogFile), 'og image missing from output');
const png = readFileSync(ogFile);
assert.equal(png.toString('latin1', 1, 4), 'PNG', 'og image must be a PNG');
assert.equal(png.readUInt32BE(16), PUBLIC_OG_IMAGE.width, 'og image width');
assert.equal(png.readUInt32BE(20), PUBLIC_OG_IMAGE.height, 'og image height');
assert.equal(
  readFileSync(new URL('robots.txt', dist), 'utf8'),
  'Sitemap: https://cynar.io/sitemap.xml\n'
);
assert.equal(
  readFileSync(new URL('_headers', dist), 'utf8'),
  readFileSync(new URL('../public/_headers', import.meta.url), 'utf8'),
  'Security headers must be preserved in the output'
);
console.log(
  `Public SEO output passed: ${seen.size} public pages, ${omitted - nativeRedirects.size} normal non-public HTML omissions (${noindexed} noindex), ${nativeRedirects.size} preserved native noindex redirects.`
);
console.log(
  `Inspected ${fileURLToPath(dist)}; sitemap and origin robots.txt match the explicit publication list.`
);
