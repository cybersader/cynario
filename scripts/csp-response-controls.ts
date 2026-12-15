#!/usr/bin/env bun
/** Loopback-only controls for the production CSP oracle. No retries or live endpoints. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { installCspCaseOracle } from './production-csp-builder.ts';
import { controlManifest, runReaderControls } from './csp-reader-controls.ts';
import { runDomainControls } from './csp-domain-controls.ts';
import { requireOnlineFreshness } from './csp-response-proof.ts';

const built = await Bun.build({
  entrypoints: ['src/lib/deployConfig.ts'],
  target: 'browser',
  format: 'esm',
});
assert.ok(built.success);
const client = await built.outputs[0].text();
const GOOD = '{"defaults":{"theme":"dark"}}';
const browser = await chromium.launch();
const server = fork(
  new URL('./fixtures/csp-response-server.mjs', import.meta.url),
  [GOOD, client, controlManifest],
  { execPath: 'node', execArgv: [] }
);
try {
  const [port] = await Promise.race([
    once(server, 'message'),
    once(server, 'exit').then(() => {
      throw new Error('fixture server exited before listening');
    }),
  ]);
  assert.ok(Number.isInteger(port));
  const origin = `http://127.0.0.1:${port}`;
  // Mechanism probe, not an acceptance policy. On a fixed Chromium all rows may report zero.
  if (process.argv.includes('--matrix')) {
    const page = await browser.newPage();
    await page.goto(origin);
    const failures = new Set<string>();
    page.on('requestfailed', (r) => failures.add(r.url()));
    for (const action of ['lock-only', 'read', 'read-release'] as const) {
      for (const cache of ['default', 'no-store']) {
        const result = await page.evaluate(
          async ({ action, cache, expected }) => {
            for (let i = 0; i < 120; i++) {
              const res = await fetch(`/matrix?${cache}&${action}&i=${i}`, { cache: 'no-store' });
              const reader = res.body!.getReader();
              let text = '';
              if (action === 'lock-only') {
                reader.releaseLock();
                text = await res.text();
              } else {
                for (;;) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  text += new TextDecoder().decode(value);
                }
                if (action === 'read-release') reader.releaseLock();
              }
              if (text !== expected || JSON.parse(text).defaults.theme !== 'dark') return false;
            }
            return true;
          },
          { action, cache, expected: GOOD }
        );
        assert.ok(result);
        await page.waitForLoadState('networkidle');
        console.log(
          `[matrix] ${action} response=${cache} exact=120/120 networkFailures=${failures.size}`
        );
        failures.clear();
      }
    }
    await page.close();
  }
  for (const test of [
    'complete',
    'abort',
    'navigation',
    'truncated',
    'over-limit',
    'invalid',
    'wrong-bytes',
    'wrong-status',
    'csp',
    'unexpected',
  ] as const) {
    let responseMode: string = test;

    const context = await browser.newContext();
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      void context.close();
    }, 30_000);
    try {
      const oracle = await installCspCaseOracle(context);
      const page = await context.newPage();
      let falseAborts = 0;
      page.on('requestfailed', (req) => {
        if (oracle.proofs.ownsAbort(req)) falseAborts++;
      });
      // Stamp a real local socket response, not just a Playwright fulfill. For the
      // unexpected-resource control fail the SAME URL without issuing a fixture nonce.
      const ids = Array.from({ length: 120 }, () => crypto.randomUUID());
      const unused = new Set<string>(ids);
      if (test === 'complete') {
        // No route interception for this control: a real no-store socket reliably
        // exercises the Chromium report. Issue each host-generated nonce exactly once.
        page.on('request', (request) => {
          if (request.url() !== `${origin}/config.json`) return;
          const id = request.headers()['x-cynario-fixture-attempt'];
          assert.ok(unused.delete(id));
          oracle.proofs.headers(request, 'deploy-config', GOOD, id);
        });
      } else
        await page.route(`${origin}/config.json`, async (route) => {
          if (test === 'unexpected') return route.abort('aborted');
          const h = oracle.proofs.headers(route.request(), 'deploy-config', GOOD);
          await route.continue({
            headers: { ...route.request().headers(), ...h, 'x-fixture-mode': responseMode },
          });
        });
      await page.goto(test === 'csp' ? `${origin}/csp` : origin);
      await page.evaluate(async () => {
        const url = '/client.js';
        const { loadDeployConfig } = await import(url);
        Object.assign(window, { loadFixture: loadDeployConfig });
      });
      const load = (count: number) =>
        page.evaluate(async (n) => {
          const loadFixture = (
            window as typeof window & {
              loadFixture(): Promise<{ defaults?: { theme: string } } | null>;
            }
          ).loadFixture;
          let ok = 0;
          for (let i = 0; i < n; i++) if ((await loadFixture())?.defaults?.theme === 'dark') ok++;
          return ok;
        }, count);
      if (test === 'complete') {
        await page.evaluate((nonces) => {
          const native = window.fetch.bind(window);
          const ctrl = new AbortController();
          Object.assign(window, { cleanupController: () => ctrl.abort() });
          window.fetch = (input, init) => {
            const headers = new Headers(init?.headers);
            headers.set('x-cynario-fixture-attempt', nonces.shift()!);
            return native(input, {
              ...init,
              headers,
              ...(nonces.length === 0 ? { signal: ctrl.signal } : {}),
            });
          };
        }, ids);
        const n = ids.length;
        assert.equal(await load(n), n);
        assert.equal(unused.size, 0);
        await page.waitForLoadState('networkidle');
        await oracle.assertClean(test);
        console.log(
          `[ok] ${n}/${n} validated no-store streamed socket responses (${falseAborts} reported aborted by Chromium ${browser.version()})`
        );
        await page.evaluate(() =>
          (window as unknown as { cleanupController(): void }).cleanupController()
        );
        await oracle.assertClean('abort after completed validation and terminal event');
        console.log('[ok] controller cleanup did not revoke a completed request');
        await context.setOffline(true);
        await assert.rejects(
          requireOnlineFreshness(page),
          /offline environment: online freshness case not exercised/
        );
        console.log('[ok] offline precondition rejected without waiting for freshness');
      } else {
        if (test === 'abort' || test === 'navigation') {
          if (test === 'abort')
            await page.evaluate(() => {
              const controller = new AbortController();
              const fetch = window.fetch.bind(window);
              window.fetch = (input, init) => fetch(input, { ...init, signal: controller.signal });
              Object.assign(window, { abortFixture: () => controller.abort() });
            });
          const response = page.waitForResponse(`${origin}/config.json`);
          const failed = page.waitForEvent(
            'requestfailed',
            (req) => req.url() === `${origin}/config.json`
          );
          const active = load(1).catch(() => -1);
          await response;
          if (test === 'abort') {
            await page.evaluate(() =>
              (window as typeof window & { abortFixture(): void }).abortFixture()
            );
            assert.equal(await active, 0);
          } else {
            await page.goto(`${origin}/replacement`);
            await active;
          }
          assert.equal((await failed).failure()?.errorText, 'net::ERR_ABORTED');
        } else {
          const valid = await load(1);
          assert.equal(valid, test === 'wrong-bytes' || test === 'wrong-status' ? 1 : 0);
          if (test === 'wrong-bytes') {
            // A fully valid retry in the same document must not clear its predecessor.
            responseMode = 'complete';
            assert.equal(await load(1), 1);
          }
        }
        await page.waitForLoadState('networkidle');
        await assert.rejects(
          oracle.assertClean(test),
          test === 'unexpected'
            ? /requestfailed.*ERR_ABORTED/
            : test === 'csp'
              ? /Content Security Policy|connect-src/i
              : test === 'truncated'
                ? /requestfailed.*CONTENT_LENGTH_MISMATCH|unproven deploy-config/
                : /unproven deploy-config/
        );
        console.log(`[ok] gate rejected ${test}`);
      }
    } finally {
      clearTimeout(deadline);
      await context.close();
      assert.ok(!expired, `control deadline: ${test}`);
    }
  }
  await runReaderControls(browser, origin);
  await runDomainControls(browser, origin, client);
} finally {
  if (server.connected) server.disconnect();
  await browser.close();
}
