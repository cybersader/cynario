#!/usr/bin/env node
/**
 * Cynario sharing script — interactive menu for serving and sharing.
 * Runs under bun or node, on WSL or Windows.
 *
 *   bun run share                — interactive menu
 *   bun run share:tailscale      — share dev via Tailscale
 *   bun run share:mockups        — serve mockups locally
 *   bun run share:cloudflare     — share via Cloudflare Tunnel
 */

import { execSync, spawn } from 'child_process';
import { createServer } from 'http';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { resolve, join, extname, normalize } from 'path';
import { createInterface } from 'readline';

const DEV_PORT = 4321;
const MOCKUP_PORT = 8080;
const DOCS_PORT = 4322;
const isWin = process.platform === 'win32';
const mockupsDir = resolve('knowledge-base/01-working/mockups');
const docsDir = resolve('docs-site');

let mode = process.argv[2] || 'interactive';
const children = [];
const servers = [];

function log(msg) { console.log(`  ${msg}`); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function run(cmd, opts = {}) {
  try { return execSync(cmd, { stdio: 'pipe', timeout: 30000, ...opts }).toString().trim(); }
  catch { return ''; }
}

function hasCmd(name) {
  return !!run(`${isWin ? 'where' : 'which'} ${name}`);
}

function getTailscale() {
  if (hasCmd('tailscale')) return 'tailscale';
  if (hasCmd('tailscale.exe')) return 'tailscale.exe';
  return null;
}

function track(child) { children.push(child); return child; }

// ── Stale-listener preflight ────────────────────────────────────────────────
// Recurring problem: another project (or a previous agent run) leaves an
// `astro dev` / `astro preview` / `vite` server squatting our dev port, bound
// to 127.0.0.1. When we then start the Cynario dev server, Astro can't bind the
// port and silently falls back to the next free one (4322, 4323…) — so the phone
// gets nothing on :4321 and `curl localhost:4321` serves the OTHER project's 404.
//
// This finds whatever holds `port` and clears it, but SURGICALLY:
//   - kill ONLY recognizable dev servers: astro dev/preview, vite, or a
//     `bun/npm/pnpm/yarn run dev|preview` wrapper.
//   - NEVER kill `python -m http.server` (used for screenshots) or anything we
//     don't positively recognize — instead warn and let Astro pick a fallback
//     port (same as before), so we can never nuke an unrelated process.

// Return [{ pid, cmdline }] for every process LISTENing on `port` (Linux/WSL).
function listenersOnPort(port) {
  // -H omits header; matches ":<port>" in the Local Address column.
  const out = run(`ss -tlnpH 'sport = :${port}'`);
  if (!out) return [];
  const pids = new Set();
  for (const m of out.matchAll(/pid=(\d+)/g)) pids.add(m[1]);
  return [...pids].map(pid => {
    let cmdline = '';
    try { cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim(); }
    catch { cmdline = run(`ps -o args= -p ${pid}`); }
    return { pid, cmdline };
  });
}

// Is this command line a dev/preview server we're allowed to kill?
function isKillableDevServer(cmdline) {
  const c = cmdline.toLowerCase();
  if (/python.*http\.server|http-server/.test(c)) return false; // explicit allow-out
  return (
    /\bastro\b.*\b(dev|preview)\b/.test(c) ||
    /\bvite\b/.test(c) ||
    /\b(bun|npm|pnpm|yarn|node|npx)\b.*\brun\b.*\b(dev|preview)\b/.test(c) ||
    /\b(bun|npm|pnpm|yarn)\b.*\b(dev|preview)\b/.test(c)
  );
}

// Free `port` before binding. Returns true if the port is (now) free.
function ensurePortFree(port) {
  const holders = listenersOnPort(port);
  if (holders.length === 0) return true;

  let allCleared = true;
  for (const { pid, cmdline } of holders) {
    if (isKillableDevServer(cmdline)) {
      log(`Port :${port} held by a stale dev server (pid ${pid}):`);
      log(`    ${cmdline || '(unknown cmdline)'}`);
      try {
        process.kill(Number(pid), 'SIGTERM');
        log(`  → sent SIGTERM to ${pid}`);
      } catch (e) {
        log(`  → could not signal ${pid}: ${e.message}`);
        allCleared = false;
      }
    } else {
      // Not a dev server (e.g. python http.server, editor, unknown) — DO NOT kill.
      log(`⚠ Port :${port} is held by a process we won't kill (pid ${pid}):`);
      log(`    ${cmdline || '(unknown cmdline)'}`);
      log(`  → leaving it alone; the dev server will fall back to another port.`);
      log(`    Free :${port} yourself if you need it, then re-run.`);
      allCleared = false;
    }
  }

  if (!allCleared) return false;

  // Give the OS a moment to release the socket, then confirm.
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (listenersOnPort(port).length === 0) { log(`Port :${port} is now free.`); return true; }
    execSync('sleep 0.25');
  }
  if (listenersOnPort(port).length === 0) { log(`Port :${port} is now free.`); return true; }
  log(`⚠ Port :${port} still held after SIGTERM; dev server may use a fallback port.`);
  return false;
}

function cleanup() {
  for (const c of children) { try { c.kill(); } catch { /* already dead */ } }
  for (const s of servers) { try { s.close(); } catch { /* already closed */ } }
  const ts = getTailscale();
  if (ts) run(`${ts} serve --bg off`);
}

async function prompt() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ts = getTailscale();
  console.log('\n━━━ Cynario Share ━━━\n');
  console.log('  1) Dev server              http://localhost:4321');
  console.log('  2) Serve mockups           http://localhost:8080');
  console.log(`  3) Share dev (Tailscale)   ${ts ? 'tailnet only' : '(not installed)'}`);
  console.log(`  4) Share mockups (TS)      ${ts ? 'tailnet only' : '(not installed)'}`);
  console.log('  5) Share dev (Cloudflare)  public URL');
  console.log(`  6) Docs site               ${existsSync(docsDir) ? 'http://localhost:4322' : '(not set up)'}\n`);
  return new Promise(res => {
    rl.question('  Choose [1-6]: ', a => {
      rl.close();
      res({ '1': 'dev', '2': 'mockups', '3': 'tailscale', '4': 'mockups-ts', '5': 'cloudflare', '6': 'docs' }[a.trim()] || 'dev');
    });
  });
}

function runner() {
  // Prefer bun; fall back to npx astro via node.
  // `--host` and `0.0.0.0` are SEPARATE array elements on purpose: spawn() with
  // shell:false (WSL/Linux) passes them as distinct argv entries, so astro never
  // sees a quoted "0.0.0.0" host (which would be invalid and fall back to
  // localhost). astro.config.mjs also sets server.host:true as a belt-and-braces.
  if (hasCmd('bun') || hasCmd('bun.exe')) return ['bun', ['run', 'dev', '--host', '0.0.0.0']];
  return ['npx', ['astro', 'dev', '--host', '0.0.0.0']];
}

function startDev() {
  // Clear any stale dev server squatting :4321 first, so astro can actually
  // bind 4321 and bind it on 0.0.0.0 (not fall back to 4322 on a busy port).
  ensurePortFree(DEV_PORT);
  log('Starting dev server...');
  const [cmd, args] = runner();
  return track(spawn(cmd, args, { stdio: 'inherit', shell: isWin }));
}

const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

// Built-in static server — no bun/python dependency.
// Tries MOCKUP_PORT first, then walks up to find a free port (other
// projects often hold 8080 with their own static servers).
async function startMockups() {
  if (!existsSync(mockupsDir)) {
    log('Mockups directory not found. Create files in knowledge-base/01-working/mockups/');
    process.exit(1);
  }

  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

    if (urlPath === '/' || urlPath === '/index.html') {
      const files = readdirSync(mockupsDir).filter(f => f.endsWith('.html'));
      const items = files
        .map(f => `<li style="margin:.5rem 0"><a href="/${f}" style="color:#7ccbfc">${f}</a></li>`)
        .join('');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:2rem">
        <h1 style="font-size:1.25rem">Cynario Mockups</h1><ul style="list-style:none;padding:0">${items}</ul></body></html>`);
      return;
    }

    const filePath = normalize(join(mockupsDir, urlPath));
    if (!filePath.startsWith(mockupsDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
    res.end(readFileSync(filePath));
  });

  const port = await new Promise((resolvePort, reject) => {
    let candidate = MOCKUP_PORT;
    const tryListen = () => server.listen(candidate, () => resolvePort(candidate));
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && candidate < MOCKUP_PORT + 10) {
        candidate += 1;
        tryListen();
      } else {
        reject(err);
      }
    });
    tryListen();
  });

  servers.push(server);
  return port;
}

async function tailscaleServe(port) {
  const ts = getTailscale();
  if (!ts) { log('Tailscale not found.'); return; }
  // Root-serve at https://<host>/ . `--bg` is required on current Tailscale or
  // `serve` runs in the foreground and blocks; without it the spawned process
  // can also detach uncleanly. This takes over the :443 root `/` proxy while
  // active (Stack B tradeoff — see knowledge-base/03-reference/serving-and-sharing.md).
  run(`${ts} serve --bg off`);
  run(`${ts} serve --bg ${port}`);
  await sleep(1500);
  // MagicDNS hostname for the exact phone URL (e.g. <host>.<tailnet>.ts.net)
  let host = '';
  try { host = (JSON.parse(run(`${ts} status --json`)).Self?.DNSName || '').replace(/\.$/, ''); }
  catch { /* tailscale down */ }
  const url = run(`${ts} serve status`).match(/(https:\/\/[^\s]+)/)?.[1] || (host ? `https://${host}` : '');
  const ip = run(`${ts} ip -4`).split('\n')[0]?.trim();
  console.log('');
  log('Open ONE of these on your phone (must be signed into the same Tailscale account):');
  if (url) log(`  HTTPS (padlock):  ${url}/`);
  if (host) log(`  Level 0 (raw):    http://${host}:${port}/   (no HTTPS, but never fights the root proxy)`);
  if (ip) log(`  By IP:            http://${ip}:${port}/   (tailnet only)`);
  if (!url && !host && !ip) log(`  http://localhost:${port}/`);
}

async function main() {
  if (mode === 'interactive') mode = await prompt();
  console.log(`\n  Mode: ${mode}\n`);

  if (mode === 'dev') {
    startDev();
    console.log(`\n  ✅ Dev server at http://localhost:${DEV_PORT}\n  Press Ctrl+C to stop.\n`);
  } else if (mode === 'mockups') {
    const port = await startMockups();
    console.log(`\n  ✅ Mockups at http://localhost:${port}\n  Press Ctrl+C to stop.\n`);
  } else if (mode === 'tailscale') {
    startDev();
    await sleep(3000);
    console.log(`\n  ✅ Dev server at http://localhost:${DEV_PORT}`);
    await tailscaleServe(DEV_PORT);
    console.log('\n  Press Ctrl+C to stop.\n');
  } else if (mode === 'mockups-ts') {
    const port = await startMockups();
    console.log(`\n  ✅ Mockups at http://localhost:${port}`);
    await tailscaleServe(port);
    console.log('\n  Press Ctrl+C to stop.\n');
  } else if (mode === 'cloudflare') {
    startDev();
    await sleep(3000);
    log('Starting Cloudflare Tunnel...');
    track(spawn('npx', ['cloudflared', 'tunnel', '--url', `http://localhost:${DEV_PORT}`], { stdio: 'inherit', shell: isWin }));
  } else if (mode === 'docs') {
    if (!existsSync(docsDir)) { log('docs-site/ not found. Set it up first.'); process.exit(1); }
    ensurePortFree(DOCS_PORT);
    log('Starting docs site...');
    const cmd = hasCmd('bun') || hasCmd('bun.exe') ? 'bun' : 'npx';
    const args = cmd === 'bun' ? ['run', 'dev', '--port', String(DOCS_PORT), '--host', '0.0.0.0'] : ['astro', 'dev', '--port', String(DOCS_PORT), '--host', '0.0.0.0'];
    track(spawn(cmd, args, { cwd: docsDir, stdio: 'inherit', shell: isWin }));
    console.log(`\n  ✅ Docs at http://localhost:${DOCS_PORT}\n  Press Ctrl+C to stop.\n`);
  }

  process.on('SIGINT', () => { console.log('\n  Stopping...'); cleanup(); console.log('  Done.'); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  await new Promise(() => {});
}

main().catch(e => { console.error(`  Error: ${e.message}`); cleanup(); process.exit(1); });
