#!/usr/bin/env node
/**
 * federation:keygen — mint an Ed25519 publisher identity for `federation:publish`.
 *
 *   bun run federation:keygen
 *   bun run federation:keygen -- --out my-org.federation-key.json
 *
 * Writes a JSON keyfile ({ publicKey, privateKey, created }) that
 * `federation-publish.mjs --key <file>` signs every entry with, and prints
 * the PUBLIC half (safe to hand to anyone who wants to pin your source —
 * see /marketplace/sources → "Pin a publisher key"). The private half is a
 * secret: treat the keyfile like an SSH private key (see identity.ts's
 * documented zero-infra custody tradeoff — losing it means losing the
 * identity, there is no recovery).
 *
 * Reuses `generateIdentity()` from src/lib/identity.ts — the exact primitive
 * (`@noble/ed25519`) the shipped verify half (`resolveContent`'s Ed25519
 * check) already expects. Nothing here is a second crypto implementation.
 */
import { writeFileSync, existsSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateIdentity } from '../src/lib/identity.ts';

const args = process.argv.slice(2);
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = (s) => paint('1', s);
const dim = (s) => paint('2', s);
const green = (s) => paint('32', s);
const yellow = (s) => paint('33', s);
const red = (s) => paint('31', s);
const cyan = (s) => paint('36', s);

function flag(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
${bold('bun run federation:keygen')} — mint an Ed25519 publisher identity

  bun run federation:keygen
  bun run federation:keygen -- --out my-org.federation-key.json [--force]

Flags:
  --out=<path>   Keyfile path (default: federation-key.json)
  --force        Overwrite an existing keyfile
  --help         This message
`);
  process.exit(0);
}

async function main() {
  const outPath = resolve(process.cwd(), flag('out') || 'federation-key.json');
  const force = args.includes('--force');

  if (existsSync(outPath) && !force) {
    console.error(red(`✗ ${outPath} already exists — pass --force to overwrite.`));
    process.exit(1);
  }

  const identity = await generateIdentity();
  const record = {
    cynario: 'federation-identity/1',
    publicKey: identity.publicKey,
    privateKey: Buffer.from(identity.privateKey).toString('hex'),
    created: identity.created,
  };

  writeFileSync(outPath, JSON.stringify(record, null, 2) + '\n', 'utf8');
  try {
    chmodSync(outPath, 0o600); // best-effort: private key inside, restrict to owner
  } catch {
    /* not fatal (e.g. unsupported on this filesystem) */
  }

  console.log('');
  console.log(cyan('─'.repeat(58)));
  console.log(cyan('  ') + bold('Cynario') + cyan(' — federation identity generated'));
  console.log(cyan('─'.repeat(58)));
  console.log('');
  console.log(green(`  ✓ wrote ${outPath}`));
  console.log('');
  console.log(`  ${bold('Public key')} (safe to share — recipients pin this on your source):`);
  console.log(`    ${identity.publicKey}`);
  console.log('');
  console.log(
    yellow(
      `  ⚠ ${outPath} holds your PRIVATE key — treat it like an SSH key.\n    There is no recovery if you lose it (see identity.ts's documented\n    zero-infra custody tradeoff). Don't commit it to a public repo.`
    )
  );
  console.log('');
  console.log(dim(`  Next: bun run federation:publish -- --in <scenarios-dir> --out <out-dir> \\`));
  console.log(dim(`          --base-url https://YOUR-HOST/path --key ${outPath}`));
  console.log('');
}

main().catch((err) => {
  console.error(red(`\nfederation:keygen failed: ${err?.message || err}`));
  process.exit(1);
});
