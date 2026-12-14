import assert from 'node:assert/strict';
import type { Browser } from 'playwright';
import { installCspCaseOracle } from './production-csp-builder.ts';
import { RAW_DEPLOY_CONFIG, VALIDATED_DEPLOY_CONFIG } from './csp-config-fixture.ts';

/** Keep the real read, receipt, init and cache; remove only the validation call. */
async function configWithoutValidator() {
  const out = await Bun.build({
    entrypoints: ['src/lib/deployConfig.ts'],
    target: 'browser',
    format: 'esm',
    plugins: [
      {
        name: 'skip-validator-control',
        setup(b) {
          b.onLoad({ filter: /\/deployConfig\.ts$/ }, async ({ path }) => {
            const source = await Bun.file(path).text();
            const call = 'const validated = validateDeployConfig(json);';
            assert.ok(source.includes(call), 'control must mutate the validator call');
            return {
              contents: source.replace(
                call,
                'const validated = Promise.resolve(json as DeployConfig);'
              ),
              loader: 'ts',
            };
          });
        },
      },
    ],
  });
  assert.ok(out.success);
  return out.outputs[0].text();
}

export async function runDomainControls(browser: Browser, origin: string, client: string) {
  for (const skip of [false, true]) {
    const context = await browser.newContext();
    try {
      const oracle = await installCspCaseOracle(context);
      const page = await context.newPage();
      const js = skip ? await configWithoutValidator() : client;
      await page.route(`${origin}/config-module.js`, (r) =>
        r.fulfill({ contentType: 'application/javascript', body: js })
      );
      await page.route(`${origin}/config.json`, (r) =>
        r.fulfill({
          contentType: 'application/json',
          headers: {
            'cache-control': 'no-store',
            ...oracle.proofs.headers(r.request(), 'deploy-config', RAW_DEPLOY_CONFIG),
          },
          body: RAW_DEPLOY_CONFIG,
        })
      );
      await page.goto(origin);
      const cached = await page.evaluate(async () => {
        const url = '/config-module.js';
        const m = await import(url);
        await m.initDeployConfig();
        return m.getDeployConfig();
      });
      await page.waitForLoadState('networkidle');
      await oracle.assertClean('config receipt');
      const check = () =>
        assert.deepEqual(cached, VALIDATED_DEPLOY_CONFIG, 'app must cache validated config');
      if (skip) {
        assert.deepEqual(cached, JSON.parse(RAW_DEPLOY_CONFIG));
        assert.throws(check, /app must cache validated config/);
      } else check();
      console.log(
        skip
          ? '[ok] semantic assertion rejected skip-validation mutation despite matching receipt'
          : '[ok] app cached normalized brand and dropped invalid accent'
      );
    } finally {
      await context.close();
    }
  }
  // A matching build ID alone must not produce `current`: reject a malformed manifest.
  const module = await Bun.build({
    entrypoints: ['src/stores/appFreshness.ts'],
    target: 'browser',
    format: 'esm',
    define: { 'import.meta.env.PROD': 'false' },
  });
  assert.ok(module.success);
  const context = await browser.newContext();
  try {
    const oracle = await installCspCaseOracle(context);
    const page = await context.newPage();
    const id = '11111111-1111-4111-8111-111111111111';
    const body = JSON.stringify({ schemaVersion: 2, buildId: id, version: '1', gitHash: 'dev' });
    const js = await module.outputs[0].text();
    await page.route(`${origin}/identity.js`, (r) =>
      r.fulfill({ contentType: 'application/javascript', body: js })
    );
    await page.route(`${origin}/build-info.json`, (r) =>
      r.fulfill({
        contentType: 'application/json',
        headers: {
          'cache-control': 'no-store',
          ...oracle.proofs.headers(r.request(), 'build-identity', body),
        },
        body,
      })
    );
    await page.goto(origin);
    const state = await page.evaluate(async (id) => {
      const url = '/identity.js';
      const { createAppFreshness } = await import(url);
      const store = createAppFreshness(id);
      let latest;
      const stop = store.subscribe((s: unknown) => (latest = s));
      try {
        await store.check();
        return latest;
      } finally {
        stop();
      }
    }, id);
    assert.deepEqual(state, { status: 'unable', reason: 'Invalid build information.' });
    await page.waitForLoadState('networkidle');
    await assert.rejects(oracle.assertClean('invalid identity'), /unproven build-identity fixture/);
    console.log('[ok] matching identity with invalid schema refused by freshness store');
  } finally {
    await context.close();
  }
}
