#!/usr/bin/env node
/**
 * Cynario test-rig — one browser session's half of the NAT-rig E2E. Two of
 * these run at once (`entrypoint.sh`, via `ip netns exec`), each confined
 * to its OWN network namespace (ns-client-a / ns-client-b) with no route to
 * the other — only to the shared "internet" namespace, and only through a
 * real NAT/SNAT hop. See test-rig/README.md for the full topology and why
 * it's nested namespaces inside one container rather than several
 * containers on separate Docker networks.
 *
 * Mirrors scripts/collab-e2e.ts's same-host flow (same selectors, same
 * assertions) but split across two independent processes that can only
 * coordinate via plain files under HANDOFF_DIR (never over the network —
 * the two namespaces are deliberately unable to reach each other directly,
 * which is the entire point of this rig; file handoff is test-
 * orchestration plumbing, not part of what's being proven).
 *
 * ROLE=A:
 *   1. Opens the builder, starts a live session, writes the live link to
 *      HANDOFF_DIR/live-link.txt.
 *   2. Waits for 2 connected peers + the "Live" indicator.
 *   3. Edits its title, writes the exact string to HANDOFF_DIR/title-a.txt.
 *   4. Waits for HANDOFF_DIR/title-b.txt, asserts its own title input
 *      updated to match (B's edit reached A over the real NAT-traversed
 *      connection), writes HANDOFF_DIR/title-b-ack.txt.
 *
 * ROLE=B:
 *   1. Waits for HANDOFF_DIR/live-link.txt, opens it, joins.
 *   2. Waits for 2 connected peers + the "Live" indicator.
 *   3. Waits for HANDOFF_DIR/title-a.txt, asserts its title input updated
 *      to match, writes HANDOFF_DIR/title-a-ack.txt.
 *   4. Edits its title, writes HANDOFF_DIR/title-b.txt.
 *
 * Exit code 0 = this side's half of the scenario passed. run.sh (outside
 * both containers) waits on both container exit codes.
 */

import { chromium } from 'playwright';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const ROLE = requireEnv('ROLE'); // 'A' | 'B'
if (ROLE !== 'A' && ROLE !== 'B') {
  throw new Error(`ROLE must be "A" or "B", got ${JSON.stringify(ROLE)}`);
}
const STATIC_APP_URL = requireEnv('STATIC_APP_URL'); // e.g. http://10.90.0.12
const HANDOFF_DIR = process.env.HANDOFF_DIR ?? '/handoff';
const TIMEOUT_MS = Number(process.env.NAT_SESSION_TIMEOUT_MS ?? 60_000);
const POLL_MS = 500;

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} env var is required`);
  return v;
}

function log(msg) {
  console.log(`[${ROLE}] ${msg}`);
}

mkdirSync(HANDOFF_DIR, { recursive: true });
const path = (name) => `${HANDOFF_DIR}/${name}`;

/** Poll a predicate/reader until it returns a truthy value or times out. */
async function poll(label, fn, timeoutMs = TIMEOUT_MS) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`[${ROLE}] timed out waiting for: ${label}${lastErr ? ` (last error: ${lastErr})` : ''}`);
}

/** Poll for a handoff file to appear, then return its trimmed contents. */
async function waitForFile(name, timeoutMs = TIMEOUT_MS) {
  return poll(
    `handoff file ${name}`,
    () => (existsSync(path(name)) ? readFileSync(path(name), 'utf8').trim() : false),
    timeoutMs
  );
}

function writeHandoff(name, contents) {
  writeFileSync(path(name), contents);
  log(`wrote handoff/${name}`);
}

async function avatarCount(page) {
  const group = page.getByRole('group', { name: "Who's on this scenario" }).first();
  if ((await group.count()) === 0) return 0;
  return group.locator('span[title]').count();
}

async function gotoWithRetry(page, url, attempts = 5) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
      return;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastErr;
}

async function main() {
  log(`starting — STATIC_APP_URL=${STATIC_APP_URL} HANDOFF_DIR=${HANDOFF_DIR}`);

  // --no-sandbox: this process runs inside a container that itself creates
  // nested network namespaces (see entrypoint.sh) with a deliberately
  // narrow capability set — not the combination Chromium's own setuid
  // sandbox expects. Same posture as every other containerized-Chromium
  // recipe (including Playwright's own Docker image docs).
  //
  // --unsafely-treat-insecure-origin-as-secure: the whole point of this rig
  // is serving the app over plain http from a private test IP (10.90.0.12),
  // not localhost/https — but Web Crypto (`crypto.subtle`, used by
  // src/lib/crypto.ts for the share-link encryption every live session
  // starts with) is spec'd to only exist in a secure context. Chromium
  // special-cases `http://localhost` as secure but NOT other private IPs,
  // so without this flag `crypto.subtle` is undefined here and
  // ShareModal's `build()` throws silently (phase stays 'building'/'error',
  // "Start live session" never renders) — this flag is exactly Chromium's
  // supported escape hatch for testing a non-TLS origin as if it were secure.
  // channel: 'chromium' — Playwright's default headless launch for this
  // version resolves to the separate "headless shell" binary, which does
  // NOT honor --unsafely-treat-insecure-origin-as-secure (confirmed by
  // direct comparison against the full `chrome` binary in this exact
  // image: identical args, headless shell keeps crypto.subtle undefined,
  // full chromium doesn't). Requesting the 'chromium' channel forces the
  // full binary, which enforces + respects the secure-context override
  // correctly.
  const browser = await chromium.launch({
    channel: 'chromium',
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--unsafely-treat-insecure-origin-as-secure=${STATIC_APP_URL}`,
    ],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    localStorage.setItem(
      'cynario_settings',
      JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
    );
  });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

  try {
    let titleInput;

    if (ROLE === 'A') {
      log('opening builder (fresh scenario)…');
      await gotoWithRetry(page, `${STATIC_APP_URL}/builder`);
      titleInput = page.getByPlaceholder('Scenario title...');
      await titleInput.waitFor({ state: 'visible', timeout: 20_000 });

      log('opening Share modal…');
      await page.getByRole('button', { name: 'Share this scenario' }).click();
      const startLiveButton = page.getByRole('button', { name: 'Start live session' });
      await startLiveButton.waitFor({ state: 'visible', timeout: 10_000 });
      log('clicking "Start live session"…');
      await startLiveButton.click();

      const liveLinkInput = page.getByLabel('Live session link');
      await liveLinkInput.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
      const liveUrl = await liveLinkInput.inputValue();
      if (!liveUrl || !liveUrl.includes('#')) {
        throw new Error(`live link looked wrong: ${JSON.stringify(liveUrl)}`);
      }
      writeHandoff('live-link.txt', liveUrl);

      await page.getByRole('button', { name: 'Close', exact: true }).last().click();
    } else {
      const liveUrl = await waitForFile('live-link.txt');
      log(`opening the live link (length ${liveUrl.length})…`);
      await gotoWithRetry(page, liveUrl);
      const joinButton = page.getByRole('button', { name: 'Save & join live session' });
      await joinButton.waitFor({ state: 'visible', timeout: 20_000 });
      log('clicking "Save & join live session"…');
      // Trailing slash is optional: the dev server (scripts/collab-e2e.ts's
      // target) serves `/builder?...` with no redirect, but this rig serves
      // a real static build through nginx, which 301s `/builder` to
      // `/builder/` — so the query string lands on `/builder/?...` here.
      await Promise.all([page.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }), joinButton.click()]);
      titleInput = page.getByPlaceholder('Scenario title...');
      await titleInput.waitFor({ state: 'visible', timeout: 20_000 });
    }

    log('waiting for 2 connected peers…');
    await poll('2 avatars', async () => (await avatarCount(page)) >= 2);
    await poll('"Live" indicator', async () => (await page.getByText('Live', { exact: true }).count()) > 0);
    log('connected — 2 avatars, "Live" indicator up');

    if (ROLE === 'A') {
      const titleFromA = `Live from A (NAT rig) ${Date.now()}`;
      log(`editing title to "${titleFromA}"…`);
      await titleInput.fill(titleFromA);
      await titleInput.blur();
      writeHandoff('title-a.txt', titleFromA);

      const titleFromB = await waitForFile('title-b.txt');
      log(`waiting for B's edit ("${titleFromB}") to arrive…`);
      await poll("A sees B's title edit", async () => (await titleInput.inputValue()) === titleFromB);
      log("A's title updated live from B's edit — real NAT-traversed sync confirmed");
      writeHandoff('title-b-ack.txt', 'ok');
      await waitForFile('title-a-ack.txt');
    } else {
      const titleFromA = await waitForFile('title-a.txt');
      log(`waiting for A's edit ("${titleFromA}") to arrive…`);
      await poll("B sees A's title edit", async () => (await titleInput.inputValue()) === titleFromA);
      log("B's title updated live from A's edit — real NAT-traversed sync confirmed");
      writeHandoff('title-a-ack.txt', 'ok');

      const titleFromB = `Live from B (NAT rig) ${Date.now()}`;
      log(`editing title to "${titleFromB}"…`);
      await titleInput.fill(titleFromB);
      await titleInput.blur();
      writeHandoff('title-b.txt', titleFromB);
      await waitForFile('title-b-ack.txt');
    }

    if (consoleErrors.length > 0) {
      log('console errors observed during the run:');
      for (const e of consoleErrors) log(`   ${e}`);
      throw new Error(`${consoleErrors.length} console error(s) during the session`);
    }

    log('GREEN — this side of the NAT-rig scenario passed.');
  } catch (err) {
    log(`diagnostics — current URL: ${page.url()}`);
    try {
      const dialogText = await page.locator('[role="dialog"]').first().innerText({ timeout: 2000 });
      log(`diagnostics — dialog text: ${JSON.stringify(dialogText)}`);
    } catch (diagErr) {
      log(`diagnostics — no dialog text available: ${diagErr}`);
    }
    if (consoleErrors.length > 0) {
      log('diagnostics — console errors captured before failure:');
      for (const e of consoleErrors) log(`   ${e}`);
    }
    throw err;
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`[${ROLE}] FAILED:`, err);
  process.exitCode = 1;
});
