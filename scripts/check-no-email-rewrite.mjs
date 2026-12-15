// Cloudflare Email Obfuscation rewrites any HTML page whose text contains an email address. The
// production deploy compares the live home and Builder pages byte for byte with the build, so an
// address in either page makes every deploy report failure. Keep "@" split by a tag in that copy.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
let failed = false;
for (const page of ['index.html', 'builder/index.html']) {
  const match = readFileSync(dist + page, 'utf8').match(email);
  if (match) {
    console.error(`${page}: "${match[0]}" would be rewritten by Cloudflare Email Obfuscation`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log('No email addresses in the deploy-verified pages.');
