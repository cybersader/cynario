// Verify what readers can actually follow, including Astro-generated Markdown heading IDs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const dist = new URL('../dist/', import.meta.url);
const origin = 'https://cynar.io';
const pages = new Map();
function page(pathname) {
  const path = pathname.replace(/^\/|\/$/g, '');
  if (!pages.has(path)) {
    const file = new URL(`${path}/index.html`, dist);
    pages.set(path, new JSDOM(readFileSync(file, 'utf8')).window.document);
  }
  return pages.get(path);
}

let count = 0;
for (const [path, selector] of [
  ['/roadmap', 'main article a, main li a'],
  ['/whats-new', 'main ol a'],
]) {
  const links = [...page(path).querySelectorAll(selector)];
  assert.ok(links.length, `${path}: expected contextual links inside feature descriptions`);
  for (const link of links) {
    const href = link.getAttribute('href');
    assert.ok(href && link.textContent.trim(), `${path}: missing link text or destination`);
    const url = new URL(href, origin + path);
    assert.equal(url.origin, origin, `${path}: expected public app or documentation link: ${href}`);
    const target = page(url.pathname);
    if (url.hash) {
      const id = decodeURIComponent(url.hash.slice(1));
      assert.ok(target.getElementById(id), `${path}: missing anchor in ${href}`);
    }
    count++;
  }
}

const roadmap = page('/roadmap');
assert.ok(roadmap.querySelector('article a[href="/docs/player#present-and-review-a-run"]'));
assert.ok(
  roadmap
    .querySelector('article li a[href="/use-cases/security-drills"]')
    ?.closest('li')
    .textContent.includes('existing starters')
);
const notes = page('/whats-new');
const protectedNote = [...notes.querySelectorAll('ol li')].find((item) =>
  item.querySelector('h3')?.textContent.includes('Protected links keep their source private')
);
assert.ok(
  protectedNote?.querySelector(
    'a[href="/docs/protected-sharing#1-choose-how-participants-open-content"]'
  )
);
console.log(
  `Verified ${count} contextual links on the public roadmap and What's new, including their destination anchors.`
);
