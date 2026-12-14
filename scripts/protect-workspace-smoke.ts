import assert from 'node:assert/strict';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createServer, type Server } from 'node:http';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { createSampleScenario } from '../src/lib/sampleScenario.ts';

const PORT = 4381;
const STATIC_PORT = 4382;
const BASE_URL = `http://localhost:${PORT}`;
const SOURCE_BASE_URL = `http://localhost:${STATIC_PORT}`;
const PATH_TOKEN = 'synthetic-path-531c4b';
const QUERY_TOKEN = 'synthetic-query-81f4d2';
const SOURCE_URL = `${SOURCE_BASE_URL}/${PATH_TOKEN}/index.json?access=${QUERY_TOKEN}`;
const TIMEOUT_MS = 120_000;
const harness = createDevServerHarness({ port: PORT, preview: true });

function log(message: string): void {
  console.log(message);
}

async function waitForText(page: Page, text: string): Promise<void> {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: TIMEOUT_MS });
}

function startStaticServer(rootDir: string): Promise<Server> {
  const root = resolve(rootDir);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', SOURCE_BASE_URL);
    const path = resolve(root, `.${decodeURIComponent(url.pathname)}`);
    if (!path.startsWith(`${root}/`)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = readFileSync(path);
      response.writeHead(200, {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'content-length',
        'content-type': path.endsWith('.json') ? 'application/json' : 'application/octet-stream',
        'content-length': String(body.byteLength),
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404, { 'access-control-allow-origin': '*' });
      response.end('not found');
    }
  });
  return new Promise((resolveServer, reject) => {
    server.once('error', reject);
    server.listen(STATIC_PORT, () => resolveServer(server));
  });
}

function extractZip(zipPath: string, outDir: string): void {
  const files = unzipSync(new Uint8Array(readFileSync(zipPath)));
  for (const [path, bytes] of Object.entries(files)) {
    const output = resolve(outDir, path);
    if (!output.startsWith(`${resolve(outDir)}/`)) throw new Error(`unsafe ZIP path: ${path}`);
    mkdirSync(resolve(output, '..'), { recursive: true });
    writeFileSync(output, bytes);
  }
}

async function assertPasswordAbsent(
  page: Page,
  passphrase: string,
  consoleMessages: string[],
  zipPath: string
): Promise<void> {
  const state = await page.evaluate(() => ({
    url: window.location.href,
    local: Object.fromEntries(
      Array.from({ length: localStorage.length }, (_, index) => {
        const key = localStorage.key(index) ?? '';
        return [key, localStorage.getItem(key) ?? ''];
      })
    ),
    session: Object.fromEntries(
      Array.from({ length: sessionStorage.length }, (_, index) => {
        const key = sessionStorage.key(index) ?? '';
        return [key, sessionStorage.getItem(key) ?? ''];
      })
    ),
  }));
  if (JSON.stringify(state).includes(passphrase)) {
    throw new Error('protected package password leaked into URL or web storage');
  }
  if (consoleMessages.some((message) => message.includes(passphrase))) {
    throw new Error('protected package password leaked into browser console');
  }
  if (readFileSync(zipPath).includes(Buffer.from(passphrase))) {
    throw new Error('protected package password leaked into downloaded bytes');
  }
}

async function assertMobile(page: Page): Promise<void> {
  await page.setViewportSize({ width: 375, height: 812 });
  const metrics = await page.evaluate(() => ({
    viewport: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    critical: Array.from(document.querySelectorAll('button, a'))
      .filter((element) =>
        /Verify host|Copy link|Copy password|Copy pin|Copy participant instructions|Back to My scenarios/.test(
          element.textContent ?? ''
        )
      )
      .map((element) => ({
        text: element.textContent?.trim() ?? '',
        height: element.getBoundingClientRect().height,
      })),
  }));
  if (metrics.scrollWidth > metrics.viewport) {
    throw new Error(
      `Protect & share overflows at 375px (${metrics.scrollWidth} > ${metrics.viewport})`
    );
  }
  const undersized = metrics.critical.filter((target) => target.height < 44);
  if (undersized.length > 0) {
    throw new Error(`Protect & share touch target below 44px: ${JSON.stringify(undersized)}`);
  }
}

async function seedScenario(context: BrowserContext): Promise<{ id: string; title: string }> {
  const scenario = structuredClone(createSampleScenario());
  scenario.meta = {
    ...scenario.meta,
    modified: new Date().toISOString(),
  };
  await context.addInitScript((value) => {
    localStorage.setItem('cynario_scenarios', JSON.stringify([value]));
    localStorage.setItem(
      'cynario_settings',
      JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
    );
  }, scenario);
  return { id: scenario.id, title: scenario.meta.title };
}

const BLOCKED_MESSAGE =
  'This browser is blocking site storage. Cynario needs it to open protected sources. Allow site storage, then reopen your original participant link.';

function denyStorage(context: BrowserContext, both: boolean) {
  return context.addInitScript((denySession) => {
    for (const key of denySession ? ['localStorage', 'sessionStorage'] : ['localStorage']) {
      Object.defineProperty(window, key, {
        get() {
          throw new DOMException('Site data blocked', 'SecurityError');
        },
      });
    }
  }, both);
}

async function verifyStaticPlayerFallback(browser: Browser, exampleId: string) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await denyStorage(context, true);
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === BASE_URL ? route.continue() : route.abort()
    );
    const page = await context.newPage();
    await page.route('**/assets/*.js', (route) => route.abort());
    await page.goto(`${BASE_URL}/player?id=${encodeURIComponent(exampleId)}`);
    await page
      .getByText(/If your Scenario does not open, allow JavaScript and site storage/)
      .waitFor();
    await page.getByRole('link', { name: 'Go to Marketplace', exact: true }).waitFor();
    log('✓ static Player recovery is readable with scripts and storage blocked');
  } finally {
    await context.close();
  }
}

async function verifyBuilderTicketIsolation(browser: Browser) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const { id } = await seedScenario(context);
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === BASE_URL ? route.continue() : route.abort()
    );
    // Hold Player hydration so we can examine its actual snapshot before ticket consumption.
    let resume!: () => void;
    const hydration = new Promise<void>((resolve) => {
      resume = resolve;
    });
    await context.route('**/assets/*.js', async (route) => {
      const parent = route.request().frame().page();
      if (new URL(parent.url()).pathname.startsWith('/player')) await hydration;
      return route.fallback();
    });
    const builder = await context.newPage();
    await builder.goto(`${BASE_URL}/builder?id=${encodeURIComponent(id)}`);
    const test = builder.getByRole('button', { name: 'Test scenario', exact: true });
    await test.waitFor();
    const key = await builder.evaluate((value) => {
      const key = `cynario:protected-visit:${Date.now() + 600000}.${crypto.randomUUID()}`;
      sessionStorage.setItem(key, value);
      sessionStorage.setItem(key + '-other', value + '-other');
      // Deny the first issuer restoration write. Correct hand-off never attempts one.
      const set = Storage.prototype.setItem;
      let deny = true;
      Storage.prototype.setItem = function (k, v) {
        if (deny && k.startsWith('cynario:protected-visit:')) {
          deny = false;
          throw new DOMException('Denied', 'SecurityError');
        }
        return set.call(this, k, v);
      };
      return key;
    }, SOURCE_URL);
    const popup = builder.waitForEvent('popup');
    await test.click();
    const player = await popup;
    let snapshot;
    try {
      await player.waitForURL('**/player?**', { waitUntil: 'commit' });
      snapshot = await player.evaluate(() => {
        const keys = Object.keys(sessionStorage);
        return {
          source: keys.some((key) => key.startsWith('cynario:protected-visit:')),
          testTicket: keys.includes(
            `cynario:player-test-ticket:${new URLSearchParams(location.search).get('testTicket')}`
          ),
        };
      });
    } finally {
      resume();
    }
    assert.deepEqual(snapshot, { source: false, testTicket: true });
    await player.getByText('Test Mode', { exact: true }).waitFor();
    assert(
      await builder.evaluate(
        ({ key, value }) =>
          sessionStorage.getItem(key) === value &&
          sessionStorage.getItem(key + '-other') === value + '-other',
        {
          key,
          value: SOURCE_URL,
        }
      )
    );
    for (const page of [builder, player])
      assert(
        !(await page.evaluate(() =>
          Object.keys(sessionStorage).some((k) => k.startsWith('cynario:player-test-ticket:'))
        ))
      );
    log(
      '✓ Builder child gets only its one-use ticket, not the unrelated source checkpoint; issuer retains checkpoint'
    );
  } finally {
    await context.close();
  }
}

async function verifyBlockedCampaign(browser: Browser): Promise<void> {
  const failures: string[] = [];
  for (const denySession of [true, false])
    for (const blockChunks of [false, true]) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const profile = `${denySession ? 'both' : 'local'} getters denied, chunks ${blockChunks ? 'blocked' : 'available'}`;
      let sourceRequests = 0,
        tokenRequests = 0,
        blockedChunks = 0;
      try {
        await denyStorage(context, denySession);
        await context.route('**/*', async (route) => {
          const req = route.request(),
            url = new URL(req.url());
          if (url.origin === SOURCE_BASE_URL) sourceRequests++;
          if (url.origin !== BASE_URL) return route.abort();
          if (
            [req.url(), JSON.stringify(await req.allHeaders()), req.postData() ?? ''].some(
              (s) => s.includes(PATH_TOKEN) || s.includes(QUERY_TOKEN)
            )
          )
            tokenRequests++;
          if (blockChunks && url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js')) {
            blockedChunks++;
            return route.abort();
          }
          return route.continue();
        });
        const page = await context.newPage();
        for (const stage of ['arrival', 'reload']) {
          if (stage === 'arrival')
            await page.goto(`${BASE_URL}/campaign#${new URLSearchParams({ source: SOURCE_URL })}`);
          else await page.reload();
          await page.waitForLoadState('networkidle');
          const main = page.getByRole('main');
          if (!(await main.getByText(BLOCKED_MESSAGE, { exact: true }).isVisible()))
            failures.push(`${profile} ${stage}: missing recovery text`);
          if (
            !(await main
              .getByRole('link', { name: 'Go to Marketplace', exact: true })
              .isVisible()) ||
            (await main
              .getByRole('link', { name: 'Go to Marketplace', exact: true })
              .getAttribute('href')) !== '/marketplace'
          )
            failures.push(`${profile} ${stage}: missing safe link`);
          if (new URL(page.url()).search || new URL(page.url()).hash)
            failures.push(`${profile} ${stage}: address not clean`);
          if (sourceRequests || tokenRequests)
            failures.push(
              `${profile} ${stage}: source requests ${sourceRequests}, token requests ${tokenRequests}`
            );
        }
        if (blockChunks && !blockedChunks) failures.push(`${profile}: no chunks blocked`);
      } finally {
        await context.close();
      }
    }
  assert.deepEqual(failures, []);
  log(
    '✓ blocked Campaign: 4 profiles × arrival and reload; no source-host or token-bearing app requests'
  );
}

// Every test uses a new profile. Count the request including its Referer, not just
// the final address bar (which the head has already scrubbed).
async function verifyRepairJourneys(browser: Browser, participant: URL, password: string) {
  for (const profile of [
    'historic',
    'address',
    'metachar',
    'uuid',
    'suffix',
    'duplicate-first',
    'duplicate-second',
    'session',
    'local',
    'both',
  ] as const) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const ids = {
        suffix: '00e51abc-3564-40b7-9765-943c235bc704-private-suffix',
        'duplicate-first': 'duplicate-secret-id',
        'duplicate-second': 'duplicate-secret-id',
        historic: 'source/exact-private-id',
        address: SOURCE_URL,
        metachar: 'private-id?x=meta-canary#part',
        uuid: '00e51abc-3564-40b7-9765-943c235bc704',
      };
      const marks = [
        PATH_TOKEN,
        QUERY_TOKEN,
        'exact-private-id',
        'meta-canary',
        ...Object.values(ids),
      ];
      let app = 0,
        source = 0,
        leaks = 0;
      await context.route('**/*', async (r) => {
        const req = r.request(),
          origin = new URL(req.url()).origin;
        if (origin === BASE_URL) {
          app++;
          if (
            [req.url(), (await req.allHeaders()).referer ?? ''].some((v) =>
              marks.some((t) => v.includes(t))
            )
          )
            leaks++;
        } else if (origin === SOURCE_BASE_URL) source++;
        else return r.abort();
        return r.continue();
      });
      const page = await context.newPage();
      const isRegistered = profile in ids;
      if (isRegistered) {
        const id = ids[profile as keyof typeof ids];
        await page.goto(BASE_URL);
        const duplicate = profile.startsWith('duplicate-'),
          second = profile === 'duplicate-second';
        const rows = [
          {
            id,
            url: SOURCE_URL,
            name: 'Privacy fixture',
            trust: 'community',
            sourceKind: 'protected',
          },
        ];
        if (duplicate)
          rows.push({ ...rows[0], name: 'Second fixture', url: SOURCE_URL + '&fixture=second' });
        const plainAddress = SOURCE_BASE_URL + '/ordinary.json?test=ordinary-private-address';
        rows.push({
          id: 'plain-local',
          url: plainAddress,
          name: 'Ordinary fixture',
          trust: 'community',
          sourceKind: 'marketplace',
        });
        await page.evaluate(
          (rows) => localStorage.setItem('cynario_marketplace_sources', JSON.stringify(rows)),
          rows
        );
        await page.goto(`${BASE_URL}/marketplace/sources`);
        const row = page.locator('[data-source-row]').filter({
          has: page.getByRole('heading', {
            name: second ? 'Second fixture' : 'Privacy fixture',
            exact: true,
          }),
        });
        await row.waitFor();
        await page.waitForLoadState('networkidle');
        const attrs = await page
          .locator('[data-source-row], [data-source-row] *')
          .evaluateAll((nodes) => nodes.flatMap((n) => Array.from(n.attributes, (a) => a.value)));
        assert(
          !attrs.some((a) =>
            [...marks, ...rows.map((row) => row.url), 'ordinary-private-address'].some((secret) =>
              a.includes(secret)
            )
          ),
          'source identifier or address appeared in a row attribute'
        );
        const open = row.getByRole('button', { name: 'Open protected source', exact: true });
        assert.equal(await open.getAttribute('href'), null);
        const expected = rows[second ? 1 : 0].url;
        const fetched = page.waitForRequest((req) => req.url() === expected);
        await open.click();
        await fetched;
        assert.equal(
          await page.evaluate(() => localStorage.getItem('cynario_marketplace_sources')),
          JSON.stringify(rows),
          'Open must not rewrite source records'
        );
      } else {
        await context.addInitScript((mode) => {
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (
              mode === 'both' ||
              (this === sessionStorage ? mode === 'session' : mode === 'local')
            )
              throw new DOMException('Denied', 'QuotaExceededError');
            return write.call(this, k, v);
          };
        }, profile);
        await page.goto(participant.href);
      }
      const input = page.getByLabel('Protected source password');
      await input.fill(password);
      if (isRegistered) {
        const cdp = await context.newCDPSession(page);
        const history = await cdp.send('Page.getNavigationHistory');
        await cdp.detach();
        const state = await page.evaluate(() => JSON.stringify(window.history.state));
        assert(
          ![state, ...history.entries.flatMap((e) => [e.url, e.userTypedURL])].some((v) =>
            marks.some((m) => v.includes(m))
          ),
          'source identifier or address retained in history'
        );
      }
      assert.equal(new URL(page.url()).search + new URL(page.url()).hash, '');
      assert(!(await page.getByText(BLOCKED_MESSAGE, { exact: true }).isVisible()));
      await page.getByRole('button', { name: 'Unlock protected source' }).click();
      await page.getByRole('button', { name: 'Open & play' }).first().waitFor();
      if (profile === 'both') {
        await page.getByRole('button', { name: 'Open & play' }).first().click();
        await page
          .getByText('This Scenario was verified, but the browser could not save it.', {
            exact: true,
          })
          .waitFor();
      }
      if (!isRegistered) {
        const requests = source;
        await page.reload();
        if (profile === 'local') {
          await input.waitFor();
        } else {
          await page
            .getByText(
              'This browser could not keep this protected link after you left the page. Reopen your original participant link.',
              { exact: true }
            )
            .waitFor();
          await page.waitForLoadState('networkidle');
          assert.equal(source, requests);
          assert.equal(
            await page
              .getByRole('link', { name: 'Go to Marketplace', exact: true })
              .getAttribute('href'),
            '/marketplace'
          );
        }
      }
      if (profile === 'session') {
        // Reopening the original link works; once saved, the return needs no session write.
        await page.goto(participant.href);
        await input.fill(password);
        await page.getByRole('button', { name: 'Unlock protected source' }).click();
        await page.getByRole('button', { name: 'Open & play' }).first().click();
        await page.waitForURL('**/player?**');
        await page
          .getByRole('link', { name: /Back to .*protected source/ })
          .first()
          .click();
        await input.waitFor();
      }
      assert(source > 0);
      assert.equal(leaks, 0);
      log(
        `✓ repair ${profile}: ${app} app requests, ${source} source requests, no private URL or Referer`
      );
    } finally {
      await context.close();
    }
  }
}

async function verifyPrivateJourney(
  browser: Browser,
  participant: URL,
  password: string,
  arrival: 'participant' | 'alias' | 'prefixed' | 'registered' | 'legacy',
  prefixAlias: string
): Promise<void> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const sensitive = (value: string) =>
    [PATH_TOKEN, QUERY_TOKEN, encodeURIComponent(SOURCE_URL)].some((token) =>
      value.includes(token)
    );
  const legacy = new URL('/campaign/index.html', BASE_URL);
  const alias = new URL(arrival === 'prefixed' ? prefixAlias : '/campaign/index.html', BASE_URL);
  alias.hash = participant.hash;
  legacy.search = participant.hash.slice(1);
  let legacyDocuments = 0;
  let sourceReads = 0;
  let appRequests = 0;
  let sourceSawOrigin = false;
  const leaks: string[] = [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === new URL(BASE_URL).origin) {
      appRequests++;
      if (sensitive(request.url())) {
        if (arrival === 'legacy' && request.isNavigationRequest() && url.href === legacy.href)
          legacyDocuments++;
        else leaks.push(`URL (${request.resourceType()})`);
      }
      if (sensitive((await request.allHeaders()).referer ?? ''))
        leaks.push(`Referer (${request.resourceType()})`);
    } else if (url.href === SOURCE_URL) {
      sourceReads++;
      sourceSawOrigin ||= (await request.allHeaders()).origin === BASE_URL;
    } else if (url.origin !== SOURCE_BASE_URL) return route.abort();
    await route.continue();
  });
  // Check at the first paint opportunity, not just after asynchronous hydration.
  await context.addInitScript(
    ({ path, query }) => {
      addEventListener('pageshow', (event) => {
        document.documentElement.dataset.privateBfcache = String(event.persisted);
      });
      requestAnimationFrame(() => {
        document.documentElement.dataset.privateFirstFrame = String(
          ![path, query].some((value) => location.href.includes(value))
        );
      });
    },
    { path: PATH_TOKEN, query: QUERY_TOKEN }
  );
  try {
    const page = await context.newPage();
    const clean = async () => {
      assert(
        !(await page.getByText(BLOCKED_MESSAGE, { exact: true }).isVisible()),
        'false storage warning'
      );
      assert(!sensitive(page.url()), 'address retained a source coordinate');
      await page
        .locator('html[data-private-first-frame]')
        .waitFor({ state: 'attached', timeout: 5000 });
      assert.equal(await page.locator('html').getAttribute('data-private-first-frame'), 'true');
      const hrefs = await page
        .locator('a[href]')
        .evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).href));
      assert(!hrefs.some(sensitive), 'page re-emitted a source coordinate in a link');
      assert.deepEqual(leaks, []);
    };
    // Simulate refresh in the interval between the parser-blocking scrubber and hydration.
    const chunkPattern = '**/assets/*.js';
    let blockedChunks = 0;
    const blockHydration = () =>
      page.route(chunkPattern, (route) => {
        blockedChunks++;
        return route.abort();
      });
    if (arrival === 'registered') {
      await page.goto(`${BASE_URL}/marketplace/sources`);
      const input = page.getByPlaceholder('https://example.com/cynario-index.json');
      await input
        .locator('xpath=ancestor::astro-island[1][not(@ssr)]')
        .waitFor({ state: 'attached' });
      await input.fill(SOURCE_URL);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      const open = page.getByRole('button', { name: 'Open protected source' });
      assert(!sensitive((await open.getAttribute('href')) ?? ''));
      await blockHydration();
      await open.click();
    } else {
      await blockHydration();
      await page.goto(
        arrival === 'legacy'
          ? legacy.href
          : arrival === 'alias' || arrival === 'prefixed'
            ? alias.href
            : participant.href
      );
    }
    await page.waitForLoadState('domcontentloaded');
    if (arrival === 'alias' || arrival === 'legacy')
      assert.equal(new URL(page.url()).pathname, '/campaign/index.html');
    assert(blockedChunks > 0, 'did not block hydration chunks');
    assert.equal(new URL(page.url()).search + new URL(page.url()).hash, '');
    assert(
      await page.evaluate(() => !!history.state?.campaign),
      'missing pre-hydration checkpoint'
    );
    if (arrival === 'participant') {
      // An intentional opener copies sessionStorage; it must not overwrite the original visit.
      const popupPromise = page.waitForEvent('popup');
      await page.evaluate(() => {
        window.open('about:blank', '_blank');
      });
      const copy = await popupPromise;
      const slot = await page.evaluate(
        () => `cynario:protected-visit:${history.state.campaign.visit}`
      );
      assert(
        (await copy.evaluate((key) => sessionStorage.getItem(key), slot)) === SOURCE_URL,
        'opener copy lost its checkpoint'
      );
      await copy.route(chunkPattern, (route) => route.abort());
      const separate = new URL(participant.href);
      separate.hash = new URLSearchParams({
        source: `${SOURCE_BASE_URL}/unrelated/index.json`,
      }).toString();
      await copy.goto(separate.href);
      const copySlot = await copy.evaluate(
        () => `cynario:protected-visit:${history.state.campaign.visit}`
      );
      assert.notEqual(copySlot, slot);
      assert.equal(await page.evaluate((key) => sessionStorage.getItem(key), copySlot), null);
      assert(
        (await page.evaluate((key) => sessionStorage.getItem(key), slot)) === SOURCE_URL,
        'cloned checkpoint changed original source'
      );
      await copy.close();
    }
    await page.unroute(chunkPattern);
    await page.reload();
    const unlock = async () => {
      await page.getByLabel('Protected source password').fill(password);
      await clean();
      await page.getByRole('button', { name: 'Unlock protected source' }).click();
    };
    await unlock();
    await page.getByRole('button', { name: 'Open & play' }).click();
    await page.waitForURL('**/player?**');
    const back = page.getByRole('link', { name: /Back to .*protected source/ }).first();
    await back.waitFor();
    await clean();
    await page.reload();
    assert.equal(
      await page.evaluate(
        () =>
          Object.keys(sessionStorage).filter((k) => k.startsWith('cynario:protected-visit:')).length
      ),
      0,
      'saving must retire the pending address'
    );
    if (arrival === 'registered') {
      const savedId = new URL(page.url()).searchParams.get('id');
      assert(savedId);
      assert.equal(
        new URL((await back.getAttribute('href'))!, BASE_URL).searchParams.get('saved'),
        savedId
      );
      await page.evaluate((id) => {
        if (!localStorage.getItem('cynario_scenario_provenance_' + id))
          throw Error('missing saved provenance');
        localStorage.removeItem('cynario_marketplace_sources');
      }, savedId);
    }
    await back.click();
    await unlock();
    await page.locator('[data-protected-play-saved]').first().waitFor();
    await clean();
    await page.goBack({ waitUntil: 'commit' });
    await back.waitFor();
    await page
      .locator('html[data-private-bfcache="true"]')
      .waitFor({ state: 'attached', timeout: 5000 });
    await back.click();
    await unlock();
    await page.locator('[data-protected-play-saved]').first().waitFor();
    await clean();
    await page.reload();
    await unlock();
    await page.locator('[data-protected-play-saved]').first().waitFor();
    await clean();
    assert.equal(legacyDocuments, arrival === 'legacy' ? 1 : 0);
    assert(sourceReads > 0, 'source host never received expected bootstrap request');
    assert(sourceSawOrigin, 'source host did not observe the cross-origin bootstrap request');
    log(
      `✓ ${arrival}: ${appRequests} app requests; pre-hydration reload, Player reload, cached Back, repeat shelf return and reload`
    );
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  const tmpDir = mkdtempSync(join(tmpdir(), 'cynario-protect-smoke-'));
  const sourceDir = join(tmpDir, 'source');
  mkdirSync(sourceDir, { recursive: true });
  await harness.start();
  const browser = await chromium.launch({
    channel: 'chromium',
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    timezoneId: 'America/Los_Angeles',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const fixture = await seedScenario(context);
  const page = await context.newPage();
  const consoleMessages: string[] = [];
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    consoleMessages.push(message.text());
    if (
      message.type() === 'error' &&
      !message.text().includes('Failed to load resource: the server responded with a status of 404')
    ) {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  let staticServer: Server | null = null;
  // Mount the actual built document below a prefix on the same preview server.
  const prefixRoot = mkdtempSync(join(resolve('dist'), 'gate-prefix-'));
  const prefixAlias = `/${basename(prefixRoot)}/campaign/index.html`;

  try {
    mkdirSync(join(prefixRoot, 'campaign'));
    copyFileSync(resolve('dist/campaign/index.html'), join(prefixRoot, 'campaign/index.html'));
    await verifyBlockedCampaign(browser);
    await verifyStaticPlayerFallback(browser, fixture.id);
    await verifyBuilderTicketIsolation(browser);
    log('→ opening Protect & share from My scenarios…');
    await page.goto(`${BASE_URL}/scenarios`, { waitUntil: 'load' });
    const libraryActions = page.locator('[data-primary-actions]');
    await libraryActions.getByText('Library tools', { exact: true }).click();
    await libraryActions.getByRole('link', { name: 'Protect & share', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page
      .getByRole('link', { name: 'Protect and share scenario', exact: true })
      .and(page.locator(`main a[href="/protect?scenario=${encodeURIComponent(fixture.id)}"]`))
      .click();
    await page.getByText(fixture.title, { exact: true }).waitFor();
    await waitForText(page, 'Protecting one Scenario');
    if (await page.getByText('Choose what travels', { exact: true }).count()) {
      throw new Error('contextual Protect & share launch showed the multi-Scenario chooser');
    }

    log('→ setting up package signing and downloading a protected package…');
    const signingDetailsButton = page.getByRole('button', { name: 'Package signing details' });
    if ((await signingDetailsButton.getAttribute('aria-expanded')) !== 'false') {
      throw new Error('package-signing technical detail was expanded by default');
    }
    if (
      (await page.getByText(/Ed25519 signing identity/).count()) ||
      (await page.getByText('Regenerate', { exact: true }).count())
    ) {
      throw new Error('Protect utility detail rendered as default prose instead of icon actions');
    }
    await page.getByRole('button', { name: 'Generate a new passphrase' }).waitFor();
    await signingDetailsButton.click();
    await waitForText(page, 'Ed25519 signing identity');
    if ((await signingDetailsButton.getAttribute('aria-expanded')) !== 'true') {
      throw new Error('package-signing info icon did not expose technical detail');
    }
    await signingDetailsButton.click();
    await page.getByRole('button', { name: 'Set up package signing' }).click();
    await waitForText(page, 'Ready');
    const generatedPassphrase = (await page.locator('code').first().textContent())?.trim() ?? '';
    if (generatedPassphrase.split('-').length !== 14) {
      throw new Error('generated protected passphrase did not use the 14-word contract');
    }
    await page.getByRole('button', { name: 'Continue to package' }).click();
    await waitForText(page, 'Download the protected package');
    await page
      .getByText('Cynario will protect this Scenario and download one ZIP file.', { exact: true })
      .waitFor();
    await page
      .getByText(
        'After download, extract the ZIP and upload the folder to your website or storage service.',
        { exact: true }
      )
      .waitFor();
    if (
      (await page.getByText('Host receives', { exact: true }).count()) ||
      (await page.getByText('Media', { exact: true }).count()) ||
      (await page.getByText(/^Includes .* of uploaded media\.$/).count())
    ) {
      throw new Error('zero-media package showed the removed package dashboard or media summary');
    }
    const packageDetails = page.locator('details').filter({ hasText: 'Technical package details' });
    if ((await packageDetails.getAttribute('open')) !== null) {
      throw new Error('technical package details were expanded by default');
    }
    const downloadPromise = page.waitForEvent('download', { timeout: TIMEOUT_MS });
    await page.getByRole('button', { name: 'Download protected package' }).click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error('Protect & share did not produce a downloadable package');
    await waitForText(page, 'Package downloaded');
    if (await page.getByText(/0 bytes media/).count()) {
      throw new Error('zero-media package showed a confusing success metric');
    }

    extractZip(downloadPath, join(sourceDir, PATH_TOKEN));
    const publicPaths = Object.keys(unzipSync(new Uint8Array(readFileSync(downloadPath))));
    if (
      !publicPaths.includes('index.json') ||
      !publicPaths.some((path) => path.startsWith('objects/'))
    ) {
      throw new Error(`protected package layout is incomplete: ${publicPaths.join(', ')}`);
    }
    if (publicPaths.some((path) => path.toLowerCase().includes('protect-workspace-smoke'))) {
      throw new Error('Scenario title leaked into protected package paths');
    }

    log('→ hosting the extracted ciphertext and verifying the real URL…');
    staticServer = await startStaticServer(sourceDir);
    await page.getByLabel('Hosted protected source URL').fill(SOURCE_URL);
    await page.getByRole('button', { name: 'Verify host' }).click();
    await waitForText(page, 'Hosted source verified');
    const participantLink =
      (await page.locator('code').filter({ hasText: '/campaign' }).textContent())?.trim() ?? '';
    const participantUrl = new URL(participantLink);
    if (
      participantUrl.search !== '' ||
      new URLSearchParams(participantUrl.hash.slice(1)).get('source') !== SOURCE_URL ||
      new URLSearchParams(participantUrl.hash.slice(1)).get('entry') !== fixture.id ||
      [...new URLSearchParams(participantUrl.hash.slice(1)).keys()].sort().join(',') !==
        'entry,source'
    ) {
      throw new Error(
        'participant handoff link is not Scenario-targeted or contains separate secret material'
      );
    }

    const publisherPin =
      (
        await page
          .getByText('Publisher pin (send separately)', { exact: true })
          .locator('../..')
          .locator('code')
          .textContent()
      )?.trim() ?? '';
    await page.getByRole('button', { name: 'Copy participant instructions' }).click();
    await waitForText(page, 'Participant instructions copied');
    const participantInstructions = await page.evaluate(() => navigator.clipboard.readText());
    if (
      !participantInstructions.includes(participantLink) ||
      !participantInstructions.includes('Enter the password sent separately.') ||
      !participantInstructions.includes('Choose Open & play') ||
      !participantInstructions.includes('use Save results to create the result file') ||
      !participantInstructions.includes('Return that file to the facilitator') ||
      participantInstructions.includes(generatedPassphrase) ||
      (publisherPin.length > 0 && participantInstructions.includes(publisherPin))
    ) {
      throw new Error(
        'participant instructions are incomplete or contain separate secret material'
      );
    }

    await verifyRepairJourneys(browser, participantUrl, generatedPassphrase);
    for (const arrival of ['participant', 'alias', 'prefixed', 'registered', 'legacy'] as const) {
      await verifyPrivateJourney(
        browser,
        participantUrl,
        generatedPassphrase,
        arrival,
        prefixAlias
      );
    }
    await assertPasswordAbsent(page, generatedPassphrase, consoleMessages, downloadPath);
    await assertMobile(page);
    if (consoleErrors.length > 0) {
      throw new Error(`browser console errors: ${consoleErrors.join(' | ')}`);
    }

    log('');
    log('======================================================================');
    log('PROTECT WORKSPACE SMOKE — GREEN: contextual Scenario launch → identity →');
    log('local package download → extracted static host → signature/catalog/Scenario');
    log('verification → separate handoff artifacts → 375px, with no password leak.');
    log('======================================================================');
  } finally {
    rmSync(prefixRoot, { recursive: true, force: true });
    staticServer?.close();
    await context.close();
    await browser.close();
    harness.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('✗ PROTECT WORKSPACE SMOKE FAILED:', error);
  process.exitCode = 1;
});
