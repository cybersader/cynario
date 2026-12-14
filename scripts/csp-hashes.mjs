#!/usr/bin/env node
/**
 * Regenerate the CSP script-src hashes for the Cloudflare and nginx policies.
 *
 * The strict CSP avoids 'unsafe-inline' by hashing every inline <script> the
 * static build emits (our anti-FOUC theme script + Astro's hydration
 * bootstraps). Those bytes change when Astro is upgraded or the theme script is
 * edited, so this script re-derives them from the built output.
 *
 * Usage:
 *   bun run build && bun run csp:hashes
 * then paste the printed `script-src ...` fragment into public/_headers and
 * nginx-security-headers.conf. Keep the narrow WebAssembly token: the locally
 * bundled Argon2id Worker compiles its embedded module at runtime.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { CONTROLLED_REVEAL_SCRIPT } from '../src/lib/slides/revealAssets.ts';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
if (!existsSync(dist)) {
  console.error('dist/ not found — run `bun run build` first.');
  process.exit(1);
}

const htmls = [];
(function walk(d) {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) walk(p);
    else if (e.endsWith('.html')) htmls.push(p);
  }
})(dist);
htmls.sort();

// inline <script> = a <script> tag with NO src attribute and a non-empty body.
// JSON-LD (type="application/ld+json") is a data block the browser never runs,
// so CSP script-src does not apply to it and it gets no hash.
const re = /<script(?![^>]*\bsrc=)((?:\s[^>]*)?)>([\s\S]*?)<\/script>/gi;
const isDataBlock = (attrs) => /\btype\s*=\s*["']?application\/ld\+json/i.test(attrs);
const hashes = new Map(); // hash -> sample
function addBody(body, sample = body.trim().slice(0, 80)) {
  if (body.trim() === '') return;
  const hash = createHash('sha256').update(body, 'utf8').digest('base64');
  if (!hashes.has(hash)) hashes.set(hash, sample);
}
for (const f of htmls) {
  const html = readFileSync(f, 'utf8');
  let m;
  while ((m = re.exec(html))) if (!isDataBlock(m[1])) addBody(m[2]);
}
addBody(CONTROLLED_REVEAL_SCRIPT, 'controlled Presenter Reveal runtime');

const sortedHashes = [...hashes.entries()].sort(([left], [right]) => left.localeCompare(right));
const sources = [
  "'self'",
  "'wasm-unsafe-eval'",
  'https://www.youtube.com',
  ...sortedHashes.map(([hash]) => `'sha256-${hash}'`),
];
console.log(
  `Scanned ${htmls.length} HTML files plus the controlled Presenter Reveal runtime — ${hashes.size} unique inline scripts.\n`
);
for (const [hash, sample] of sortedHashes) {
  console.log(`  'sha256-${hash}'  ${JSON.stringify(sample)}`);
}
console.log(
  `\nPaste into public/_headers and nginx-security-headers.conf:\n  script-src ${sources.join(' ')};`
);
