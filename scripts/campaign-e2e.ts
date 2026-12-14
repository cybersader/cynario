import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { createLogicSampleScenario, createSampleScenario } from '../src/lib/sampleScenario.ts';
import type { Scenario } from '../src/types/scenario.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const hasFlag = (name: string): boolean => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4371);
const STATIC_PORT = Number(flag('static-port') ?? 4370);
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const KEEP_FILES = hasFlag('keep-files');
const TIMEOUT_MS = 90_000;
const PUBLISHED_BASE_URL = `http://localhost:${STATIC_PORT}`;
const SOURCE_URL = `${PUBLISHED_BASE_URL}/index.json`;
const PASSPHRASE = 'orbit amber harbor canvas lantern';
const ROTATED_PASSPHRASE = 'cedar cobalt meadow signal river';
const TEST_PASSPHRASES = [PASSPHRASE, ROTATED_PASSPHRASE];
const FIXTURE_TAG = 'campaign-e2e-fixture';
const RUN_STAMP = Date.now();
const REVISION_R1 = `protected R1 <img data-revision-injection="protected-r1"> ${RUN_STAMP}`;
const REVISION_R2 = `protected R2 <script data-revision-injection="protected-r2"> ${RUN_STAMP}`;

const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;

function ensureLocalNodeModules(): void {
  const local = join(REPO_ROOT, 'node_modules');
  if (existsSync(join(local, 'reveal.js', 'dist', 'reveal.js'))) return;
  let cursor = dirname(REPO_ROOT);
  while (cursor !== dirname(cursor)) {
    const candidate = join(cursor, 'node_modules');
    if (existsSync(join(candidate, 'reveal.js', 'dist', 'reveal.js'))) {
      if (!existsSync(local)) symlinkSync(candidate, local, 'dir');
      else if (!existsSync(join(local, 'reveal.js'))) {
        symlinkSync(join(candidate, 'reveal.js'), join(local, 'reveal.js'), 'dir');
      }
      return;
    }
    cursor = dirname(cursor);
  }
  throw new Error('Could not find an installed reveal.js dependency for the dev harness.');
}

function log(message: string): void {
  console.log(message);
}

function fixtureScenarios(): Scenario[] {
  const first = structuredClone(createSampleScenario());
  const second = structuredClone(createLogicSampleScenario());
  first.id = `campaign-e2e-a-${RUN_STAMP}`;
  first.meta = {
    ...first.meta,
    title: `Campaign E2E — ${first.meta.title}`,
    description: 'Protected campaign browser proof.',
    tags: [...(first.meta.tags ?? []), FIXTURE_TAG],
  };
  second.id = `campaign-e2e-b-${RUN_STAMP}`;
  second.meta = {
    ...second.meta,
    title: `Campaign E2E — ${second.meta.title}`,
    description: 'Second protected campaign fixture.',
    tags: [...(second.meta.tags ?? []), FIXTURE_TAG],
  };
  return [first, second];
}

function publishProtectedCampaign(options: {
  inputDir: string;
  publishedDir: string;
  keyPath: string;
  passwordPath: string;
  revision: string;
}): void {
  execFileSync(
    'bun',
    [
      'scripts/federation-publish.mjs',
      '--protected',
      '--in',
      options.inputDir,
      '--out',
      options.publishedDir,
      '--base-url',
      PUBLISHED_BASE_URL,
      '--source-id',
      `campaign-e2e-source-${RUN_STAMP}`,
      '--revision',
      options.revision,
      '--name',
      'Campaign E2E Security Month',
      '--note',
      'A real protected campaign published by the CLI.',
      '--trust',
      'org',
      '--password-file',
      options.passwordPath,
      '--key',
      options.keyPath,
      '--key-id',
      'campaign-e2e-key',
    ],
    { cwd: REPO_ROOT, stdio: 'inherit' }
  );
  if (!existsSync(join(options.publishedDir, 'index.json'))) {
    throw new Error('protected publisher did not produce index.json');
  }
}

function startStaticServer(rootDir: string, port: number, requests: string[]): Promise<Server> {
  const normalizedRoot = resolve(rootDir);
  const server = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Expose-Headers', 'Content-Length');
    const pathname = decodeURIComponent(new URL(request.url ?? '/', PUBLISHED_BASE_URL).pathname);
    requests.push(pathname);
    const filePath = resolve(normalizedRoot, `.${pathname}`);
    if (!filePath.startsWith(`${normalizedRoot}/`) || !existsSync(filePath)) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('not found');
      return;
    }
    try {
      const body = await readFile(filePath);
      response.writeHead(200, {
        'content-type':
          extname(filePath) === '.json' ? 'application/json' : 'application/octet-stream',
        'content-length': String(body.byteLength),
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(500, { 'content-type': 'text/plain' });
      response.end('read error');
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolvePromise(server));
  });
}

async function gotoWithRetry(page: Page, url: string, attempts = 3): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(750);
    }
  }
  throw lastError;
}

async function assertPasswordAbsent(page: Page, consoleMessages: string[]): Promise<void> {
  let browserState: { url: string; local: Record<string, string>; session: Record<string, string> };
  for (let attempt = 0; ; attempt += 1) {
    try {
      browserState = await page.evaluate(() => ({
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
      break;
    } catch (error) {
      if (attempt >= 2 || !String(error).includes('Execution context was destroyed')) throw error;
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    }
  }
  const serialized = JSON.stringify(browserState);
  if (TEST_PASSPHRASES.some((passphrase) => serialized.includes(passphrase))) {
    throw new Error('campaign password leaked into URL or web storage');
  }
  if (
    consoleMessages.some((message) =>
      TEST_PASSPHRASES.some((passphrase) => message.includes(passphrase))
    )
  ) {
    throw new Error('campaign password leaked into the browser console');
  }
}

async function assertMobileLayout(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button, a, summary')).filter(
      (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }
    );
    return {
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      undersized: buttons
        .map((element) => ({
          text: element.textContent?.trim() ?? '',
          height: element.getBoundingClientRect().height,
        }))
        .filter((button) => button.height < 44),
    };
  });
  if (metrics.scrollWidth > metrics.viewport) {
    throw new Error(
      `campaign layout overflows at 375px (${metrics.scrollWidth} > ${metrics.viewport})`
    );
  }
  const criticalUndersized = metrics.undersized.filter((button) =>
    /Open & play|Forget unlock|Unlock protected source|Play saved copy|Save this revision as another copy|Details/.test(
      button.text
    )
  );
  if (criticalUndersized.length > 0) {
    throw new Error(`campaign touch target below 44px: ${JSON.stringify(criticalUndersized)}`);
  }
}

async function main(): Promise<void> {
  const tmpDir = mkdtempSync(join(tmpdir(), 'cynario-campaign-e2e-'));
  const inputDir = join(tmpDir, 'in');
  const publishedDir = join(tmpDir, 'published');
  const keyPath = join(tmpDir, 'campaign-key.json');
  const passwordPath = join(tmpDir, 'campaign-password.txt');
  const rotatedPasswordPath = join(tmpDir, 'campaign-password-rotated.txt');
  mkdirSync(inputDir, { recursive: true });

  const [first, second] = fixtureScenarios();
  writeFileSync(join(inputDir, 'first.json'), JSON.stringify(first), 'utf8');
  writeFileSync(join(inputDir, 'second.json'), JSON.stringify(second), 'utf8');
  writeFileSync(passwordPath, `${PASSPHRASE}\n`, { encoding: 'utf8', mode: 0o600 });
  writeFileSync(rotatedPasswordPath, `${ROTATED_PASSPHRASE}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  log(`→ wrote protected campaign fixtures to ${inputDir}`);

  execFileSync('bun', ['scripts/federation-keygen.mjs', '--out', keyPath, '--force'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  const identity = JSON.parse(readFileSync(keyPath, 'utf8')) as { publicKey: string };

  publishProtectedCampaign({
    inputDir,
    publishedDir,
    keyPath,
    passwordPath,
    revision: REVISION_R1,
  });

  ensureLocalNodeModules();
  execFileSync('node', ['scripts/generate-reveal-assets.mjs'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  const staticRequests: string[] = [];
  const staticServer = await startStaticServer(publishedDir, STATIC_PORT, staticRequests);
  await harness.start();
  const browser: Browser = await chromium.launch();
  let context: BrowserContext | undefined;

  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript(
      ({ sourceUrl, publicKey }) => {
        localStorage.setItem(
          'cynario_marketplace_sources',
          JSON.stringify([
            {
              id: 'campaign-e2e-pin',
              name: 'Campaign E2E pinned source',
              url: sourceUrl,
              trust: 'org',
              trusted: true,
              publicKey,
              integrityPolicy: 'signature-required',
            },
          ])
        );
        localStorage.setItem(
          'cynario_settings',
          JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
        );
      },
      { sourceUrl: SOURCE_URL, publicKey: identity.publicKey }
    );
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const consoleMessages: string[] = [];
    page.on('console', (message) => {
      consoleMessages.push(message.text());
      if (
        message.type() === 'error' &&
        !message
          .text()
          .includes('Failed to load resource: the server responded with a status of 404')
      ) {
        consoleErrors.push(message.text());
      }
    });
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

    const campaignUrl = new URL('/campaign', BASE_URL);
    campaignUrl.searchParams.set('source', SOURCE_URL);

    log('→ opening the signed protected campaign…');
    await gotoWithRetry(page, campaignUrl.href);
    await page
      .getByLabel('Protected source password')
      .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await page.getByText('Verified pinned signature', { exact: true }).waitFor();
    await page.getByText(`Source host`).waitFor();

    log('→ proving a wrong password fails closed…');
    await page.getByLabel('Protected source password').fill('definitely wrong password');
    await page.getByRole('button', { name: 'Unlock protected source' }).click();
    await page
      .getByText('That password or protected source could not be verified. Nothing was saved.')
      .waitFor({ timeout: TIMEOUT_MS });
    await assertPasswordAbsent(page, consoleMessages);

    log('→ unlocking with the real browser Worker and opting into remember…');
    await page.getByLabel('Protected source password').fill(PASSPHRASE);
    await page.getByText('Remember on this browser profile').click();
    await page.getByRole('button', { name: 'Unlock protected source' }).click();
    await page
      .getByRole('heading', { name: 'Campaign E2E pinned source' })
      .waitFor({ timeout: TIMEOUT_MS });
    await page.getByText('Published as “Campaign E2E Security Month”', { exact: true }).waitFor();
    await page.getByText('Unlock remembered on this browser profile.').waitFor();
    await page.getByRole('heading', { name: first.meta.title }).waitFor();
    await page.getByRole('heading', { name: second.meta.title }).waitFor();
    await assertPasswordAbsent(page, consoleMessages);

    log('→ adding one verified Scenario to My scenarios without forcing Play…');
    const secondCard = page.locator('article').filter({ hasText: second.meta.title });
    await secondCard.getByRole('button', { name: 'Add to My scenarios' }).click();
    await page
      .getByText(
        `“${second.meta.title}” was added to My scenarios with its protected-source record.`
      )
      .waitFor({ timeout: TIMEOUT_MS });
    await secondCard.getByRole('link', { name: 'Go to My scenarios' }).waitFor();
    await assertPasswordAbsent(page, consoleMessages);

    log('→ decrypting one Scenario through inspectImport, saving, and playing…');
    const firstCard = page.locator('article').filter({ hasText: first.meta.title });
    await firstCard.getByRole('button', { name: 'Open & play' }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );
    try {
      await page.waitForFunction(
        (title) => document.body.innerText.includes(title),
        first.meta.title,
        { timeout: TIMEOUT_MS }
      );
    } catch (error) {
      const body = (await page.locator('body').innerText()).slice(0, 2_000);
      throw new Error(
        `player did not render imported title; body was: ${body}; console: ${consoleErrors.join(' | ')}`,
        { cause: error }
      );
    }
    await assertPasswordAbsent(page, consoleMessages);
    const protectedR1Id = new URL(page.url()).searchParams.get('id');
    if (!protectedR1Id) throw new Error('protected R1 player URL omitted its local Scenario id');
    const protectedR1EditTitle = `Preserved protected R1 edit ${RUN_STAMP}`;
    const protectedR1Provenance = await page.evaluate(
      ({ scenarioId, title }) => {
        const scenarioKey = `cynario_scenario_${scenarioId}`;
        const stored = JSON.parse(localStorage.getItem(scenarioKey) ?? 'null');
        if (!stored) throw new Error('protected R1 body missing');
        stored.meta.title = title;
        localStorage.setItem(scenarioKey, JSON.stringify(stored));
        return JSON.parse(
          localStorage.getItem(`cynario_scenario_provenance_${scenarioId}`) ?? 'null'
        );
      },
      { scenarioId: protectedR1Id, title: protectedR1EditTitle }
    );
    if (
      protectedR1Provenance?.format !== 'scenario-provenance/1' ||
      protectedR1Provenance?.revision !== REVISION_R1
    ) {
      throw new Error('protected R1 did not persist its exact provenance revision');
    }

    log('→ reloading the campaign from the remembered device capability…');
    const focusedUrl = new URL(campaignUrl.href);
    focusedUrl.searchParams.set('entry', first.id);
    await gotoWithRetry(page, focusedUrl.href);
    await page
      .getByText('Unlocked with a capability remembered on this browser profile.')
      .waitFor({ timeout: TIMEOUT_MS });
    await page.getByRole('heading', { name: first.meta.title }).waitFor();
    if ((await page.locator('article').count()) !== 1) {
      throw new Error('entry query did not keep the campaign shelf source-qualified and focused');
    }

    log('→ republishing with a fresh root and recovering from the stale remembered capability…');
    rmSync(publishedDir, { recursive: true, force: true });
    publishProtectedCampaign({
      inputDir,
      publishedDir,
      keyPath,
      passwordPath: rotatedPasswordPath,
      revision: REVISION_R2,
    });
    const rotatedBootstrap = JSON.parse(readFileSync(join(publishedDir, 'index.json'), 'utf8')) as {
      catalog: { url: string };
    };
    const rotatedCatalogPath = new URL(rotatedBootstrap.catalog.url, PUBLISHED_BASE_URL).pathname;
    await gotoWithRetry(page, focusedUrl.href);
    const recoveredPasswordInput = page.getByLabel('Protected source password');
    await recoveredPasswordInput.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await page.waitForFunction(
      () =>
        document.activeElement instanceof HTMLInputElement &&
        document.activeElement.type === 'password',
      undefined,
      { timeout: TIMEOUT_MS }
    );
    await recoveredPasswordInput.fill(ROTATED_PASSPHRASE);
    await page.getByText('Remember on this browser profile').click();
    await page.getByRole('button', { name: 'Unlock protected source' }).click();
    await page
      .getByRole('heading', { name: 'Campaign E2E pinned source' })
      .waitFor({ timeout: TIMEOUT_MS });
    await page.getByText('Published as “Campaign E2E Security Month”', { exact: true }).waitFor();
    await page.getByText('Unlock remembered on this browser profile.').waitFor();
    await page.getByRole('heading', { name: first.meta.title }).waitFor();
    await assertPasswordAbsent(page, consoleMessages);

    log('→ proving protected R1 remains playable while R2 is active…');
    const r2Card = page.locator('article').filter({ hasText: first.meta.title });
    await r2Card
      .getByText('Your saved copy came from a different source revision.', { exact: true })
      .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const revisionDetails = r2Card.locator('details');
    if (await revisionDetails.evaluate((element) => (element as HTMLDetailsElement).open)) {
      throw new Error('protected revision Details was open initially');
    }
    const protectedControlRequestCount = (): number =>
      staticRequests.filter(
        (pathname) => pathname === '/index.json' || pathname === rotatedCatalogPath
      ).length;
    const controlRequestsBeforeDetails = protectedControlRequestCount();
    await revisionDetails.locator('summary').click();
    const protectedLabels = await revisionDetails.locator('dt').allTextContents();
    if (
      JSON.stringify(protectedLabels.map((label) => label.trim())) !==
      JSON.stringify(['Saved copy', 'Source now declares'])
    ) {
      throw new Error(
        `protected revision Details labels changed: ${JSON.stringify(protectedLabels)}`
      );
    }
    const protectedRevisions = await revisionDetails.locator('bdi').allTextContents();
    if (protectedRevisions[0] !== REVISION_R1 || protectedRevisions[1] !== REVISION_R2) {
      throw new Error(`protected exact revisions changed: ${JSON.stringify(protectedRevisions)}`);
    }
    if ((await r2Card.locator('[data-revision-injection]').count()) !== 0) {
      throw new Error('protected opaque revision label created an injected element');
    }
    await page.waitForTimeout(100);
    if (protectedControlRequestCount() !== controlRequestsBeforeDetails) {
      throw new Error('protected revision Details refetched bootstrap or catalog');
    }

    await page.setViewportSize({ width: 375, height: 812 });
    await assertMobileLayout(page);
    const controlRequestsBeforeR1Play = protectedControlRequestCount();
    await r2Card.getByRole('link', { name: 'Play saved copy' }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );
    await page.getByRole('heading', { name: protectedR1EditTitle }).waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    if (protectedControlRequestCount() !== controlRequestsBeforeR1Play) {
      throw new Error('playing preserved protected R1 refetched bootstrap or catalog');
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoWithRetry(page, focusedUrl.href);
    await page
      .getByText('Unlocked with a capability remembered on this browser profile.')
      .waitFor({ timeout: TIMEOUT_MS });
    const saveCard = page.locator('article').filter({ hasText: first.meta.title });
    await saveCard
      .getByText('Your saved copy came from a different source revision.', { exact: true })
      .waitFor({ state: 'visible' });
    const controlRequestsBeforeR2Save = protectedControlRequestCount();
    const saveCurrentRevision = saveCard.getByRole('button', {
      name: 'Save this revision as another copy',
    });
    await saveCurrentRevision.focus();
    await page.keyboard.press('Enter');
    await page
      .getByText(
        `“${first.meta.title}” was added to My scenarios with its protected-source record.`
      )
      .waitFor({ timeout: TIMEOUT_MS });
    await page.waitForFunction(
      () =>
        !document.body.innerText.includes('Your saved copy came from a different source revision.'),
      undefined,
      { timeout: TIMEOUT_MS }
    );
    if (new URL(page.url()).pathname !== '/campaign') {
      throw new Error('protected second-copy save navigated away from its shelf');
    }
    const refreshedProtectedPlay = saveCard.getByRole('link', { name: 'Play saved copy' });
    if (!(await refreshedProtectedPlay.evaluate((element) => document.activeElement === element))) {
      throw new Error('protected second-copy keyboard save did not focus Play saved copy');
    }
    if (protectedControlRequestCount() !== controlRequestsBeforeR2Save) {
      throw new Error('protected second-copy save refetched bootstrap or catalog');
    }
    const protectedCopyState = await page.evaluate(
      ({ originalScenarioId, revisionR2 }) => {
        const ids = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]') as string[];
        const direct = ids.flatMap((scenarioId) => {
          const provenance = JSON.parse(
            localStorage.getItem(`cynario_scenario_provenance_${scenarioId}`) ?? 'null'
          );
          if (
            provenance?.originalScenarioId !== originalScenarioId ||
            provenance?.derivedFromScenarioId
          ) {
            return [];
          }
          return [{ scenarioId, revision: provenance.revision }];
        });
        return {
          direct,
          exactCurrentId: direct.find((copy) => copy.revision === revisionR2)?.scenarioId ?? null,
          total: ids.length,
        };
      },
      { originalScenarioId: first.id, revisionR2: REVISION_R2 }
    );
    if (protectedCopyState.direct.length !== 2 || !protectedCopyState.exactCurrentId) {
      throw new Error(
        `protected R1/R2 copies were not preserved separately: ${JSON.stringify(protectedCopyState)}`
      );
    }
    await saveCard.getByRole('link', { name: 'Play saved copy' }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );
    await page.getByRole('heading', { name: first.meta.title }).waitFor({ state: 'visible' });
    if (new URL(page.url()).searchParams.get('id') !== protectedCopyState.exactCurrentId) {
      throw new Error('protected exact-current R2 did not become the default Play target');
    }

    await gotoWithRetry(page, focusedUrl.href);
    await page
      .getByText('Unlocked with a capability remembered on this browser profile.')
      .waitFor({ timeout: TIMEOUT_MS });
    const repeatProtectedCard = page.locator('article').filter({ hasText: first.meta.title });
    if ((await repeatProtectedCard.locator('[data-saved-revision-notice]').count()) !== 0) {
      throw new Error('protected exact-current repeat open still showed a revision notice');
    }
    const protectedRepeatCount = await page.evaluate(
      () => (JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]') as string[]).length
    );
    if (protectedRepeatCount !== protectedCopyState.total) {
      throw new Error('protected repeat open created a third copy');
    }

    log('→ checking the 375px campaign layout and touch targets…');
    await page.setViewportSize({ width: 375, height: 812 });
    await assertMobileLayout(page);
    await assertPasswordAbsent(page, consoleMessages);

    log('→ forgetting the wrapped capability independently…');
    await page.getByRole('button', { name: 'Forget unlock' }).click();
    await page
      .getByText('Remembered unlock removed. This tab remains open until you leave or reload.')
      .waitFor();
    await page.reload({ waitUntil: 'load' });
    await page
      .getByLabel('Protected source password')
      .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await assertPasswordAbsent(page, consoleMessages);

    if (consoleErrors.length > 0) {
      throw new Error(`browser console errors: ${consoleErrors.join(' | ')}`);
    }

    log('');
    log('========================================================================');
    log('CAMPAIGN E2E — GREEN: protected CLI publish → signed static source →');
    log('wrong-password refusal → Worker unlock → save/play R1 → republish R2 →');
    log('preserve R1 → save/select R2 → mobile/forget, with no password leakage.');
    log('========================================================================');
  } finally {
    await context?.close();
    await browser.close();
    harness.stop();
    staticServer.close();
    if (KEEP_FILES) log(`→ fixture files kept at ${tmpDir}`);
    else rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('✗ CAMPAIGN E2E FAILED:', error);
  process.exitCode = 1;
});
