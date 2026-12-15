#!/usr/bin/env node
/* global console, process */
/**
 * Cynario file server: browse mockups, the built site, or any
 * project file from another tailnet device (phone, laptop, an SSH session).
 *
 *   bun run serve            → browse the whole project on :8090
 *   bun run serve mockups    → browse mockups when available
 *   bun run serve dist       → browse the built site (run `bun run build` first)
 *   PORT=9000 bun run serve  → override the port
 *
 * Uses miniserve (browsable HTML listing and search) or Python's http.server.
 * Cynario defaults to :8090 so :8080 is free for other services. Reach it two ways:
 *   Level 0 (zero setup, WireGuard-encrypted):  http://<host>.<tailnet>.ts.net:8090/
 *   Level 1 (browser padlock / HTTPS):          tailscale serve --bg --set-path=/cynario http://localhost:8090
 *                                               → https://<host>.<tailnet>.ts.net/cynario
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let PORT = Number(process.env.PORT || 8090);
const args = process.argv.slice(2).filter((a) => a !== '--ts' && a !== 'ts');
const sub = args[0] || 'files';
const TS = process.argv.includes('--ts') || process.argv.includes('ts'); // also HTTPS path-mount
const PATHMOUNT = '/cynario';

// Walk up to a free port for the local server. The --ts HTTPS mount needs the
// fixed port, so only auto-shift when not mounting.
function portFree(p) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(p, '0.0.0.0');
  });
}
if (!TS) {
  for (let p = PORT; p < PORT + 25; p += 1) {
    if (await portFree(p)) {
      PORT = p;
      break;
    }
  }
}

const TARGETS = {
  files: repoRoot,
  mockups: resolve(repoRoot, 'knowledge-base/01-working/mockups'),
  catalog: resolve(repoRoot, 'design-catalog'), // the design-system catalog (browsable gallery)
  dist: resolve(repoRoot, 'dist'),
};
const dir = TARGETS[sub] ?? repoRoot;

function sh(cmd) {
  try {
    return execSync(cmd, { stdio: 'pipe' }).toString().trim();
  } catch {
    return '';
  }
}
const has = (c) => !!sh(`command -v ${c}`);

if (!existsSync(dir)) {
  console.error(`  Target not found: ${dir}\n  (for 'dist' run \`bun run build\` first)`);
  process.exit(1);
}

// tailnet hostname for the Level 0/1 URLs
let host = '';
try {
  host = JSON.parse(sh('tailscale status --json')).Self?.DNSName?.replace(/\.$/, '') || '';
} catch {
  /* tailscale absent or down: local-only */
}

console.log(`\n  Cynario serve, ${sub} → ${dir}`);
console.log(`  Local:   http://localhost:${PORT}/`);
if (host) {
  console.log(`  Tailnet: http://${host}:${PORT}/   (Level 0: no setup, tunnel-encrypted)`);
  console.log(`  HTTPS:   tailscale serve --bg --set-path=/cynario http://localhost:${PORT}`);
  console.log(`           → https://${host}/cynario   (Level 1: padlock; leaves :8080 alone)`);
}
// --ts mounts /cynario over HTTPS without replacing an existing root proxy.
// The background mount persists until explicitly removed.
if (TS) {
  if (has('tailscale')) {
    sh(`tailscale serve --bg --set-path=${PATHMOUNT} http://localhost:${PORT}`);
    if (host) console.log(`  HTTPS:   https://${host}${PATHMOUNT}   (Level 1: mounted)`);
    console.log(`  Unmount: tailscale serve --set-path=${PATHMOUNT} off`);
  } else {
    console.log('  (--ts given but tailscale not found: serving Level 0 only)');
  }
}
console.log('  Ctrl+C to stop (the --ts mount persists; run the unmount above).\n');

if (has('miniserve')) {
  // -i 0.0.0.0 so tailnet devices can reach it; dirs-first; dotfiles hidden (don't serve .env over the wire)
  const miniserveArgs = [
    dir,
    '-p',
    String(PORT),
    '-i',
    '0.0.0.0',
    '--title',
    `Cynario: ${sub}`,
    '-D',
  ];
  if (sub === 'catalog') miniserveArgs.push('--index', 'index.html'); // serve the gallery at /
  spawn('miniserve', miniserveArgs, { stdio: 'inherit' });
} else {
  console.log('  (miniserve not found: falling back to python3 http.server)');
  spawn('python3', ['-m', 'http.server', String(PORT), '--directory', dir, '--bind', '0.0.0.0'], {
    stdio: 'inherit',
  });
}
