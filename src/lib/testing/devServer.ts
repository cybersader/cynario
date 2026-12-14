/**
 * Shared dev-server harness for smoke-test runners.
 *
 * Extracted so `scripts/desktop-smoke.ts` doesn't reimplement the spawn /
 * wait-for-ready / restart-on-death dance that `scripts/mobile-smoke.ts`
 * pioneered inline. `mobile-smoke.ts` is left exactly as it was (its own
 * inline copy, untouched) — this module is net-new and only the desktop
 * runner depends on it, so there is no risk of changing mobile's behavior.
 *
 * Why a restart guard exists at all: `predev`'s `dev-preflight.mjs` kills ANY
 * `astro dev` process in a cynario cwd regardless of port, so a *sibling*
 * agent running `bun run dev` can SIGTERM a smoke test's own server mid-run.
 * `ensureAlive()` detects that and respawns + re-warms rather than reporting a
 * false failure.
 */

import { spawn, type ChildProcess } from 'node:child_process';

export interface DevServerOptions {
  /** Port to spawn `astro dev` on. Ignored when `externalUrl` is set. */
  port: number;
  /** Use an already-running server instead of spawning one. */
  externalUrl?: string;
  /** Serve the existing production build without an HMR WebSocket (needed for real bfcache). */
  preview?: boolean;
  /** Leave the spawned server running on exit (for manual poking). */
  keepServer?: boolean;
  /** Echo the dev server's stdout/stderr (mirrors `SMOKE_VERBOSE`). */
  verbose?: boolean;
}

export interface DevServerHarness {
  /** The URL every navigation in the runner should use. */
  readonly baseUrl: string;
  /** Spawn (or wait for) the server. Resolves once it responds. */
  start(): Promise<void>;
  /** One-shot liveness probe against an arbitrary URL (defaults to baseUrl). */
  isAlive(url?: string): Promise<boolean>;
  /**
   * Guarantee a live server before a step. Returns true if a restart
   * happened. When it does, `onRestart` runs after the new server is ready
   * (e.g. to re-warm Vite's dep pre-bundle) before this resolves.
   */
  ensureAlive(onRestart?: () => Promise<void>): Promise<boolean>;
  /** Kill the spawned server (no-op for externalUrl, or when keepServer). */
  stop(): void;
  /** How many times ensureAlive() had to respawn — surfaced for reporting. */
  readonly restarts: number;
}

async function waitForServer(url: string, timeoutMs = 90_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: 'manual' });
      if (res.status > 0) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`dev server never became ready at ${url} within ${timeoutMs}ms`);
}

export function createDevServerHarness(opts: DevServerOptions): DevServerHarness {
  const baseUrl = opts.externalUrl ?? `http://localhost:${opts.port}`;
  let server: ChildProcess | undefined;
  let restarts = 0;

  function spawnDev(): void {
    server = spawn(
      'bunx',
      ['astro', opts.preview ? 'preview' : 'dev', '--port', String(opts.port)],
      {
        cwd: process.cwd(),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env },
      }
    );
    server.stdout?.on('data', (d) => {
      if (opts.verbose || process.env.SMOKE_VERBOSE) process.stdout.write(`[dev] ${String(d)}`);
    });
    server.stderr?.on('data', (d) => {
      if (opts.verbose || process.env.SMOKE_VERBOSE) process.stderr.write(`[dev!] ${String(d)}`);
    });
  }

  async function isAlive(url: string = baseUrl): Promise<boolean> {
    try {
      const res = await fetch(url, { redirect: 'manual' });
      return res.status > 0;
    } catch {
      return false;
    }
  }

  async function start(): Promise<void> {
    if (opts.externalUrl) {
      console.log(`→ Using running server at ${opts.externalUrl} (not spawning one).`);
      await waitForServer(opts.externalUrl);
      return;
    }
    console.log(`→ Spawning ${opts.preview ? 'preview' : 'dev'} server on :${opts.port} …`);
    spawnDev();
    await waitForServer(baseUrl);
    console.log(`✓ dev server ready at ${baseUrl}`);
  }

  async function ensureAlive(onRestart?: () => Promise<void>): Promise<boolean> {
    if (await isAlive()) return false;
    if (opts.externalUrl) {
      console.log('⚠ external server is down and we do not own it: waiting for it to return…');
      await waitForServer(opts.externalUrl);
      return false;
    }
    restarts++;
    console.log(
      `⚠ dev server died (likely dev-preflight from a sibling "bun run dev"). Restarting (#${restarts})…`
    );
    try {
      server?.kill('SIGTERM');
    } catch {
      /* already gone */
    }
    spawnDev();
    await waitForServer(baseUrl);
    if (onRestart) await onRestart();
    console.log('✓ dev server restarted' + (onRestart ? ' + re-warmed.' : '.'));
    return true;
  }

  function stop(): void {
    if (server && !opts.keepServer) {
      server.kill('SIGTERM');
      console.log('→ dev server stopped.');
    } else if (server && opts.keepServer) {
      console.log(`→ dev server left running on :${opts.port} (--keep-server).`);
    }
  }

  return {
    baseUrl,
    start,
    isAlive,
    ensureAlive,
    stop,
    get restarts() {
      return restarts;
    },
  };
}
