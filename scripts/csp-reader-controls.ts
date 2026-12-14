import assert from 'node:assert/strict';
import type { Browser } from 'playwright';
import { installCspCaseOracle } from './production-csp-builder.ts';

const buildId = '11111111-1111-4111-8111-111111111111';
export const controlManifest = JSON.stringify({
  schemaVersion: 1,
  buildId,
  version: '1',
  gitHash: 'dev',
});

/** Change only the freshness consumer's read dependency in a disposable in-memory bundle.
 * The real freshness validator, validation callback, signal and state publication still run. */
async function buildFirstChunkMutation() {
  let substitutions = 0;
  const out = await Bun.build({
    entrypoints: ['src/stores/appFreshness.ts'],
    target: 'browser',
    format: 'esm',
    define: { 'import.meta.env.PROD': 'false' },
    plugins: [
      {
        name: 'first-chunk-control',
        setup(b) {
          b.onResolve({ filter: /\/readBoundedResponse\.ts$/ }, (args) => {
            if (!args.importer.endsWith('/http/validatedResponse.ts')) return;
            substitutions++;
            return { namespace: 'early-read', path: 'first-chunk' };
          });
          b.onLoad({ namespace: 'early-read', filter: /^first-chunk$/ }, () => ({
            loader: 'js',
            contents: `
        export function readBoundedResponseText() { throw new Error("expected a tagged fixture"); }
        export async function readBoundedResponse(response) {
          const reader = response.body.getReader();
          const {value:bytes} = await reader.read();
          await reader.cancel(); reader.releaseLock();
          return {bytes, text: new TextDecoder().decode(bytes)};
        }`,
          }));
        },
      },
    ],
  });
  assert.ok(out.success);
  assert.equal(substitutions, 1);
  return out.outputs[0].text();
}

export async function runReaderControls(browser: Browser, origin: string) {
  const mutation = await buildFirstChunkMutation();
  for (const test of [
    'first-chunk-cancel',
    'held-open',
    'early-release',
    'altered-wire',
    'receipt-without-read',
    'popup-failure',
    'quiet-popup',
  ] as const) {
    const context = await browser.newContext();
    const deadline = setTimeout(() => void context.close(), 30_000);
    try {
      const oracle = await installCspCaseOracle(context);
      const page = await context.newPage();
      const url = `${origin}/build-info.json`;
      let issued = 0;
      await page.route(url, async (route) => {
        issued++;
        await route.continue({
          headers: {
            ...route.request().headers(),
            ...oracle.proofs.headers(route.request(), 'build-identity', controlManifest),
            'x-fixture-mode': test,
          },
        });
      });
      await page.route(`${origin}/mutation.js`, (route) =>
        route.fulfill({ contentType: 'application/javascript', body: mutation })
      );
      await page.goto(origin);
      if (test === 'quiet-popup') {
        const opened = page.waitForEvent('popup');
        assert.equal(
          await page.evaluate(() => !!window.open('about:blank', 'quiet-control')),
          true
        );
        const popup = await opened;
        await popup.close();
        assert.equal(context.pages().length, 1, 'unexpected tab already closed');
        await assert.rejects(oracle.assertClean(test), /unexpected page creation/);
      } else if (test === 'popup-failure') {
        await context.route(`${origin}/popup-resource`, (route) => route.abort('aborted'));
        const opened = page.waitForEvent('popup');
        await page.evaluate(() => {
          window.open('/popup', 'control-popup');
        });
        const popup = await opened;
        const failed = popup.waitForEvent('requestfailed');
        await popup.evaluate(() =>
          fetch('/popup-resource').then(
            () => false,
            () => true
          )
        );
        assert.equal((await failed).failure()?.errorText, 'net::ERR_ABORTED');
        await assert.rejects(
          oracle.assertClean(test),
          /requestfailed.*popup-resource.*ERR_ABORTED/
        );
      } else {
        if (test === 'first-chunk-cancel' || test === 'held-open') {
          const aborted =
            test === 'held-open'
              ? page.waitForEvent('requestfailed', (r) => r.url() === url)
              : null;
          const status = await page.evaluate(async (id) => {
            const url = '/mutation.js';
            const { createAppFreshness } = await import(url);
            const store = createAppFreshness(id);
            let status = '';
            const stop = store.subscribe((s: { status: string }) => {
              status = s.status;
            });
            try {
              await store.check();
              return status;
            } finally {
              stop();
            }
          }, buildId);
          assert.equal(
            status,
            'current',
            'the mutation must receive, parse and validate ALL the expected bytes'
          );
          if (aborted) assert.equal((await aborted).failure()?.errorText, 'net::ERR_ABORTED');
        } else {
          await page.evaluate(
            async ({ test, body }) => {
              const res = await fetch('/build-info.json');
              if (test === 'early-release') {
                const reader = res.body!.getReader();
                await reader.read();
                reader.releaseLock();
                const next = res.body!.getReader();
                while (!(await next.read()).done) {
                  /* drain */
                }
                next.releaseLock();
              }
              if (test === 'altered-wire') {
                const reader = res.body!.getReader();
                while (!(await reader.read()).done) {
                  /* observe EOF of the altered body */
                }
                reader.releaseLock();
              }
              // Even a claim carrying the correct purpose and bytes cannot create a native EOF witness.
              const observer = Reflect.get(res, Symbol.for('cynario.validatedResponse'));
              observer('build-identity', new TextEncoder().encode(body));
              await (
                window as unknown as { __cspJsonProof(id: string): Promise<void> }
              ).__cspJsonProof(res.headers.get('x-cynario-fixture-attempt')!);
              if (test === 'receipt-without-read') await res.body!.cancel(); // settle transport after the unsupported claim
            },
            { test, body: controlManifest }
          );
        }
        await page.waitForLoadState('networkidle');
        assert.equal(issued, 1);
        await assert.rejects(
          oracle.assertClean(test),
          /unproven build-identity fixture: status200=true validated=false/
        );
      }
      console.log(`[ok] gate rejected ${test}`);
    } finally {
      clearTimeout(deadline);
      await context.close();
    }
  }
}
