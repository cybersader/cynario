/**
 * Federation E2E — the deliverable's heart.
 *
 *   bun run test:federation
 *   bun scripts/federation-e2e.ts -- --port 4361 --keep-server --keep-files
 *   bun scripts/federation-e2e.ts -- --url http://localhost:4321   # use a running server
 *
 * Drives the WHOLE org-federation loop on this machine, with NO mocks:
 *
 *   1. Generate two distinct scenarios and write them as scenario JSON files
 *      to a temp "publisher" directory (`<tmp>/in/`).
 *   2. Run the REAL CLI commands as a publisher would —
 *      `bun scripts/federation-keygen.mjs` then
 *      `bun scripts/federation-publish.mjs` — producing a complete, valid
 *      hosted-source directory (`index.json` + `content/*.json`, Ed25519-signed).
 *   3. Serve that directory from a plain local static file server (real HTTP,
 *      real CORS, a genuinely different origin from the app).
 *   4. Drive the REAL app (Playwright, no mocks): open
 *      `/marketplace/sources`, add the published index as a URL source,
 *      trust it, pin the publisher's key.
 *   5. Browse `/marketplace`, find the two published scenarios (they
 *      round-tripped through the real fetch/verify/merge pipeline), open one's
 *      detail page and assert the provenance panel shows a REAL verified hash
 *      and a REAL verified signature (not a fake ✓ — this is the exact
 *      `deriveEntryProvenance`/`resolveContent` result, unmocked).
 *   6. Click Play — the entry is imported through the same untrusted-input
 *      gate every import uses, saved locally, and the player renders it.
 *
 * Release closeout may invoke this script repeatedly when a three-run stability
 * proof is required; one invocation performs one complete isolated loop.
 */

import { checkFederatedBrowse } from './federation-browse-checks';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { createSampleScenario, createLogicSampleScenario } from '../src/lib/sampleScenario.ts';
import type { Scenario } from '@/types/scenario';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Known-benign console noise — same convention as `scripts/collab-e2e.ts`'s
 * allowlist: a generic "Failed to load resource: 404" with no URL attached
 * (the browser omits the URL on this console line) matches the existing
 * project-wide precedent that a dev-mode favicon/asset 404 is cosmetic, not
 * a defect in the flow this script is actually proving.
 */
const CONSOLE_NOISE_PATTERNS = [
  'Failed to load resource: the server responded with a status of 404',
];
function isIgnorableConsoleNoise(text: string): boolean {
  return CONSOLE_NOISE_PATTERNS.some((p) => text.includes(p));
}

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4361); // distinct from desktop/mobile/collab
const STATIC_PORT = Number(flag('static-port') ?? 4360); // the "publisher's host"
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const KEEP_FILES = hasFlag('keep-files');
const TIMEOUT_MS = 45_000;
const POLL_MS = 400;

const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;
const PUBLISHED_BASE_URL = `http://localhost:${STATIC_PORT}`;

function log(msg: string) {
  console.log(msg);
}

async function poll<T>(label: string, fn: () => Promise<T | undefined | null | false>): Promise<T> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < TIMEOUT_MS) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`timed out waiting for: ${label}${lastErr ? ` (last error: ${lastErr})` : ''}`);
}

async function gotoWithRetry(page: Page, url: string, attempts = 3): Promise<void> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
      return;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// 1. Build the "publisher's" fixture: two distinct scenarios on disk
// ---------------------------------------------------------------------------

/** A tag unique to this run so browse-search finds only these fixtures. */
const FIXTURE_TAG = 'federation-e2e-fixture';
const RUN_STAMP = Date.now();
const PUBLISHER_SOURCE_ID = `federation-e2e-source-${RUN_STAMP}`;
const REVISION_R1 = `R1 <img data-revision-injection="plain-r1"> ${RUN_STAMP}`;
const REVISION_R2 = `R2 <script data-revision-injection="plain-r2"> ${RUN_STAMP}`;
const COVER_A_BYTES = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  )
);
const COVER_B_BYTES = new Uint8Array([...COVER_A_BYTES, 0x00]);

function bundleScenarioWithCover(
  scenario: Scenario,
  bytes: Uint8Array,
  focalPoint: { x: number; y: number }
): { archive: Uint8Array; hash: string } {
  const hash = createHash('sha256').update(bytes).digest('hex');
  scenario.meta.cover = { image: `asset:sha256-${hash}`, focalPoint };
  return {
    hash,
    archive: zipSync({
      'scenario.json': new TextEncoder().encode(JSON.stringify({ cynario: 1, scenario })),
      'manifest.json': new TextEncoder().encode(
        JSON.stringify({ assets: { [hash]: { type: 'image/png', size: bytes.byteLength } } })
      ),
      [`assets/${hash}`]: bytes,
    }),
  };
}

function fixtureScenarios(): Scenario[] {
  // Reuse the app's own canonical, already-tested sample scenarios (proven
  // playable) — but with fresh ids/titles so they never collide with the
  // bundled Examples catalog, which ships the SAME sample under the SAME id.
  const a = structuredClone(createSampleScenario());
  const b = structuredClone(createLogicSampleScenario());
  a.id = `federation-e2e-a-${RUN_STAMP}`;
  a.meta = {
    ...a.meta,
    title: `Federation E2E — ${a.meta.title}`,
    tags: [...(a.meta.tags ?? []), FIXTURE_TAG],
  };
  b.id = `federation-e2e-b-${RUN_STAMP}`;
  b.meta = {
    ...b.meta,
    title: `Federation E2E — ${b.meta.title}`,
    tags: [...(b.meta.tags ?? []), FIXTURE_TAG],
  };
  return [a, b];
}

// ---------------------------------------------------------------------------
// 2. A tiny CORS-enabled static file server — the "publisher's host"
// ---------------------------------------------------------------------------

function startStaticServer(rootDir: string, port: number, requests: string[]): Promise<Server> {
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    requests.push(urlPath);
    const filePath = join(rootDir, urlPath);
    if (!filePath.startsWith(rootDir) || !existsSync(filePath)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    try {
      const body = await readFile(filePath);
      const type =
        {
          '.json': 'application/json',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.webp': 'image/webp',
          '.avif': 'image/avif',
        }[extname(filePath)] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type });
      res.end(body);
    } catch {
      res.writeHead(500);
      res.end('read error');
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolvePromise(server));
  });
}

/** Document overflow alone cannot detect text clipped inside a card. */
async function checkCardFactLayout(page: Page, card: import('playwright').Locator) {
  const failures: string[] = [];
  for (const width of [360, 390, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const zoom of [100, 200]) {
      await page.evaluate((zoom) => {
        document.documentElement.style.fontSize = `${zoom}%`;
      }, zoom);
      const issues = await card.evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        const errors: string[] = [];
        if (bounds.right > innerWidth + 1 || bounds.left < -1) errors.push('card exceeds viewport');
        const tier = el.querySelector('[data-trust-tier]');
        const glyph = tier?.querySelector('svg')?.getBoundingClientRect();
        const label = tier?.querySelector('span');
        if (!glyph || !label) errors.push('Missing tier icon or label');
        else {
          const range = document.createRange();
          range.selectNodeContents(label);
          const first = range.getClientRects()[0];
          if (!first || glyph.bottom <= first.top || glyph.top >= first.bottom)
            errors.push('Tier icon orphaned from its label');
          if (
            [...range.getClientRects()].some(
              (r) => r.left < bounds.left - 1 || r.right > bounds.right + 1
            )
          )
            errors.push('Tier text exceeds card');
        }
        const values = el.querySelectorAll('dd');
        if (values.length < 5) errors.push('Missing expanded facts');
        for (const value of values) {
          const r = value.getBoundingClientRect();
          const font = parseFloat(getComputedStyle(value).fontSize);
          const text = document.createRange();
          text.selectNodeContents(value);
          if (
            r.width < 5 * font ||
            r.left < bounds.left ||
            r.right > bounds.right + 1 ||
            r.height < font ||
            [...text.getClientRects()].some(
              (fragment) => fragment.left < bounds.left - 1 || fragment.right > bounds.right + 1
            )
          ) {
            errors.push(
              `${value.previousElementSibling?.textContent}: ${Math.round(r.width)}px value, left ${Math.round(r.left)}, card right ${Math.round(bounds.right)}`
            );
          }
        }
        return errors;
      });
      if (issues.length) failures.push(`${width}px/${zoom}%: ${issues.join('; ')}`);
    }
  }
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  if (failures.length) throw new Error(`Card facts clipped or unreadable: ${failures.join(' | ')}`);
  log('✓ all fact rectangles readable inside the federated card at 5 widths × 2 text sizes');
}

async function main() {
  // --- 1. Fixtures on disk -------------------------------------------------
  const tmpDir = mkdtempSync(join(tmpdir(), 'cynario-federation-e2e-'));
  const inDir = join(tmpDir, 'in');
  const publishedDir = join(tmpDir, 'published');
  const keyPath = join(tmpDir, 'org.federation-key.json');
  mkdirSync(inDir, { recursive: true });

  const [scenarioA, scenarioB] = fixtureScenarios();
  const coveredA = bundleScenarioWithCover(scenarioA, COVER_A_BYTES, { x: 0.25, y: 0.75 });
  const coveredB = bundleScenarioWithCover(scenarioB, COVER_B_BYTES, { x: 0.75, y: 0.25 });
  writeFileSync(join(inDir, 'a.cynario.zip'), coveredA.archive);
  writeFileSync(join(inDir, 'b.cynario.zip'), coveredB.archive);
  log(`→ wrote 2 portable cover fixtures to ${inDir}`);

  // --- 2. The REAL CLI commands, exactly as a publisher would run them ----
  log('→ bun run federation:keygen …');
  execFileSync('bun', ['scripts/federation-keygen.mjs', '--out', keyPath, '--force'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  const identity = JSON.parse(readFileSync(keyPath, 'utf8')) as { publicKey: string };
  log(`✓ keygen done; public key ${identity.publicKey}`);

  log('→ bun run federation:publish …');
  execFileSync(
    'bun',
    [
      'scripts/federation-publish.mjs',
      '--in',
      inDir,
      '--out',
      publishedDir,
      '--base-url',
      PUBLISHED_BASE_URL,
      '--name',
      'Federation E2E Org',
      '--trust',
      'org',
      '--source-id',
      PUBLISHER_SOURCE_ID,
      '--revision',
      REVISION_R1,
      '--key',
      keyPath,
    ],
    { cwd: REPO_ROOT, stdio: 'inherit' }
  );
  if (!existsSync(join(publishedDir, 'index.json'))) {
    throw new Error('federation:publish did not produce index.json');
  }
  const publishedIndex = JSON.parse(readFileSync(join(publishedDir, 'index.json'), 'utf8')) as {
    entries: Array<{ id: string; published?: string; cover?: { url: string } }>;
  };
  // Date metadata puts both the valid and the tampered cover on the folded New shelf.
  for (const entry of publishedIndex.entries) entry.published = '2026-01-08';
  writeFileSync(join(publishedDir, 'index.json'), JSON.stringify(publishedIndex));
  const tamperedCoverUrl = publishedIndex.entries.find((entry) => entry.id === scenarioB.id)?.cover
    ?.url;
  if (!tamperedCoverUrl) throw new Error('publisher did not emit the second fixture cover');
  const tamperedCoverPath = join(
    publishedDir,
    new URL(tamperedCoverUrl).pathname.replace(/^\/+/, '')
  );
  writeFileSync(tamperedCoverPath, new Uint8Array([...COVER_B_BYTES, 0xff]));
  log(
    `✓ publish done; second cover tampered for fallback proof; served from ${PUBLISHED_BASE_URL}`
  );

  // --- 3. Serve the published directory ------------------------------------
  const staticRequests: string[] = [];
  const staticServer = await startStaticServer(publishedDir, STATIC_PORT, staticRequests);
  log(`✓ static host up at ${PUBLISHED_BASE_URL}`);

  await harness.start();
  const browser: Browser = await chromium.launch();
  let context: BrowserContext | undefined;

  try {
    await checkFederatedBrowse(
      browser,
      BASE_URL,
      PUBLISHED_BASE_URL,
      publishedDir,
      staticRequests,
      COVER_A_BYTES
    );
    log(
      '✓ duplicate catalog labels, paginated verified covers, text scaling and keyboard tag order'
    );
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    // Fresh-profile builder onboarding tour would intercept clicks elsewhere in
    // the app — not relevant here (marketplace/player only), but harmless to mark seen.
    await context.addInitScript(() => {
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
      );
    });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !isIgnorableConsoleNoise(msg.text())) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

    // Warm the dev server (Vite pre-bundling) before measuring anything real.
    log('→ warming dev server…');
    await gotoWithRetry(page, `${BASE_URL}/marketplace/sources`);
    const sourceGuide = page.getByRole('link', { name: 'How sources work', exact: true });
    const guideHref = await sourceGuide.getAttribute('href');
    if (guideHref !== '/docs/sharing#adding-a-marketplace-source') {
      throw new Error('Manage sources must link to the guide for adding a source');
    }
    const guide = await page.request.get(new URL(guideHref, BASE_URL).href);
    if (!guide.ok() || !(await guide.text()).includes('id="adding-a-marketplace-source"')) {
      throw new Error('Manage sources guide must ship the linked section');
    }

    // --- 4. Add the published index as a URL source -----------------------
    const sourceAddDeadline = Date.now() + TIMEOUT_MS;
    const sourceAddRemaining = (): number => {
      const remaining = sourceAddDeadline - Date.now();
      if (remaining <= 0) throw new Error('SOURCE_ADD_BUDGET');
      return remaining;
    };
    const sourceAddStep = async <T>(
      failure: 'SOURCE_ADD_READINESS' | 'SOURCE_ADD_INTERACTION' | 'SOURCE_ADD_OUTCOME',
      operation: (timeout: number) => Promise<T>
    ): Promise<T> => {
      const timeout = sourceAddRemaining();
      try {
        return await operation(timeout);
      } catch {
        throw new Error(failure);
      }
    };

    const submittedSourceUrl = `${PUBLISHED_BASE_URL}/index.json`;
    const sourceName = `Federation E2E Org ${RUN_STAMP}`;
    const sourceUrlInput = page.getByPlaceholder('https://example.com/cynario-index.json', {
      exact: true,
    });
    const sourceForm = sourceUrlInput.locator('xpath=ancestor::form[1]');
    const hydratedSourcesIsland = sourceForm.locator('xpath=ancestor::astro-island[1][not(@ssr)]');
    await sourceAddStep('SOURCE_ADD_READINESS', (timeout) =>
      hydratedSourcesIsland.waitFor({ state: 'attached', timeout })
    );

    log('→ adding the published index as a URL source…');
    await sourceAddStep('SOURCE_ADD_INTERACTION', (timeout) =>
      sourceUrlInput.fill(submittedSourceUrl, { timeout })
    );
    await sourceAddStep('SOURCE_ADD_INTERACTION', (timeout) =>
      sourceForm.getByText('What can I add?', { exact: true }).click({ timeout })
    );
    await sourceAddStep('SOURCE_ADD_INTERACTION', (timeout) =>
      sourceForm.getByPlaceholder('Name (optional)', { exact: true }).fill(sourceName, { timeout })
    );
    await sourceAddStep('SOURCE_ADD_INTERACTION', (timeout) =>
      sourceForm.getByRole('button', { name: 'Add', exact: true }).click({ timeout })
    );

    const row = page
      .getByRole('heading', { name: sourceName, exact: true })
      .locator('xpath=ancestor::*[@data-source-row][1]');
    const sourceError = sourceForm.locator('p.text-failure');
    await sourceAddStep('SOURCE_ADD_OUTCOME', (timeout) =>
      row.or(sourceError).first().waitFor({ state: 'visible', timeout })
    );
    const classificationRemaining = sourceAddRemaining();
    let classificationTimer: ReturnType<typeof setTimeout> | undefined;
    const classificationDeadline = new Promise<never>((_, reject) => {
      classificationTimer = setTimeout(
        () => reject(new Error('SOURCE_ADD_OUTCOME')),
        classificationRemaining
      );
    });
    const classification = Promise.all([row.isVisible(), sourceError.isVisible()]);
    let rowVisible: boolean;
    let sourceErrorVisible: boolean;
    try {
      [rowVisible, sourceErrorVisible] = await Promise.race([
        classification,
        classificationDeadline,
      ]);
    } catch {
      throw new Error('SOURCE_ADD_OUTCOME');
    } finally {
      if (classificationTimer !== undefined) clearTimeout(classificationTimer);
      void classification.catch(() => undefined);
    }
    if (rowVisible === sourceErrorVisible) throw new Error('SOURCE_ADD_AMBIGUOUS');
    if (sourceErrorVisible) throw new Error('SOURCE_ADD_REJECTED');

    await sourceAddStep('SOURCE_ADD_OUTCOME', (timeout) =>
      row
        .locator('[data-source-count]')
        .filter({ hasText: /^2 scenarios$/ })
        .waitFor({ state: 'visible', timeout })
    );
    log('✓ source added, index fetched (2 scenarios found)');

    // --- 5. Trust it --------------------------------------------------------
    log('→ trusting the source…');
    await row.getByRole('button', { name: 'Trust', exact: true }).click();
    await poll(
      'row shows Trusted',
      async () =>
        (await row.getByText('Trusted by you, no publisher key', { exact: true }).count()) > 0
    );
    log('✓ trusted');

    // --- 6. Pin the publisher's key -----------------------------------------
    log('→ opening advanced verification and pinning the publisher key…');
    await row.getByLabel(`Details for ${sourceName}`, { exact: true }).click();
    await row.getByText('Advanced publisher verification', { exact: true }).click();
    await row.getByRole('button', { name: 'Pin a publisher key…' }).click();
    await row.getByPlaceholder('ed25519 public key (64 hex chars)').fill(identity.publicKey);
    await row.getByRole('button', { name: 'Pin key' }).click();
    await poll(
      'row shows the pinned key',
      async () => (await row.getByText('Publisher key pinned').count()) > 0
    );
    log('✓ publisher key pinned');

    // --- 7. Browse: find both published scenarios ---------------------------
    log('→ browsing for the published scenarios…');
    await gotoWithRetry(page, `${BASE_URL}/marketplace`);
    await page
      .locator('input[placeholder="Search titles, topics, publishers…"]:visible')
      .fill('Federation E2E');
    await poll('both fixture cards appear in browse', async () => {
      const count = await page.getByRole('link', { name: /^Open Federation E2E/ }).count();
      return count >= 2;
    });
    const coveredCard = page
      .getByRole('link', { name: `Open ${scenarioA.meta.title}` })
      .locator('..');
    const tamperedCard = page
      .getByRole('link', { name: `Open ${scenarioB.meta.title}` })
      .locator('..');
    await poll(
      'the verified public cover renders from a Blob URL',
      async () =>
        (await coveredCard.locator('[data-cover-kind="custom"] [data-cover-image]').count()) === 1
    );
    const firstBadge = coveredCard.locator('[data-cover-badge]').first();
    await firstBadge.hover();
    const badgeLabel = coveredCard.locator('.badge-label');
    await badgeLabel.waitFor();
    const badgeBounds = await firstBadge.boundingBox();
    const labelBounds = await badgeLabel.boundingBox();
    const coverBounds = await coveredCard.locator('.badge-cover').boundingBox();
    if (!badgeBounds || !labelBounds || !coverBounds) throw new Error('Missing badge geometry');
    const centeredLeft = badgeBounds.x + (badgeBounds.width - labelBounds.width) / 2;
    const expectedLeft = Math.max(coverBounds.x, centeredLeft);
    if (Math.abs(labelBounds.x - expectedLeft) > 3) {
      throw new Error('First badge label shifted away from its badge');
    }
    const browseCover = coveredCard.locator('[data-cover-image]');
    if (!(await browseCover.getAttribute('src'))?.startsWith('blob:')) {
      throw new Error('verified public cover was not rendered from an owned Blob URL');
    }
    if (
      (await browseCover.evaluate((image) => getComputedStyle(image).objectPosition)) !== '25% 75%'
    ) {
      throw new Error('verified public cover did not preserve its focal point');
    }
    await poll(
      'the tampered cover falls back without a broken image',
      async () =>
        (await tamperedCard
          .locator('[data-cover-kind="fallback"][data-cover-failed="true"]')
          .count()) === 1 && (await tamperedCard.locator('[data-cover-image]').count()) === 0
    );
    log('✓ browse renders verified Blob artwork and fails tampered artwork to the shared fallback');

    // A withheld/unverified cover must not cause any publisher contact on disclosure.
    await page.locator('input[type="search"]:visible').fill('Federation E2E');
    await poll(
      'only fixture listings match the hydrated search',
      async () => (await page.locator('[data-shelf="browse"] article').count()) === 2
    );
    const shelf = page.locator('[data-shelf="new"]');
    const beforeOpening = staticRequests.length;
    for (let pass = 0; pass < 2; pass++) {
      await shelf.locator('h2 button').click();
      await shelf.locator('article').first().waitFor();
      await shelf.locator('[data-cover-loading="true"]').first().waitFor({ state: 'detached' });
      if (
        (await shelf.locator('[data-cover-kind="custom"] img').count()) !== 1 ||
        (await shelf.locator('[data-marketplace-cover][data-cover-kind="fallback"]').count()) !== 1
      )
        throw new Error('Expected one verified image and one local fallback on the folded shelf');
      await shelf.locator('h2 button').click();
    }
    const extra = staticRequests.slice(beforeOpening);
    if (extra.length)
      throw new Error(`Opening/reopening New contacted the publisher: ${extra.join(', ')}`);

    log(
      '✓ two shelf opens reused verified bytes, kept the unverified fallback and made zero publisher requests'
    );

    // --- 8. Open one's detail page: assert REAL provenance -------------------
    log('→ opening a scenario detail page…');
    await page.getByRole('link', { name: `Open ${scenarioA.meta.title}` }).click();
    await page.waitForURL(
      (url) =>
        url.pathname === '/scenario' &&
        url.searchParams.has('source') &&
        url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );

    const detailUrl = new URL(page.url());
    if (!detailUrl.searchParams.get('source')) {
      throw new Error('expected Marketplace detail link to retain its source-qualified coordinate');
    }

    const detailCover = page.locator('[data-marketplace-cover]').first();
    await poll(
      'the detail cover renders before Scenario inspection',
      async () => (await detailCover.getAttribute('data-cover-kind')) === 'custom'
    );
    const detailCoverImage = detailCover.locator('[data-cover-image]');
    if (!(await detailCoverImage.getAttribute('src'))?.startsWith('blob:')) {
      throw new Error('detail cover did not render from a verified Blob URL');
    }

    const provenance = page.locator('[data-provenance-basis]');
    await provenance.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const initialBasis = await provenance.getAttribute('data-provenance-basis');
    if (initialBasis !== 'unresolved') {
      throw new Error(
        `expected provenance to stay unresolved before reveal, got "${initialBasis}"`
      );
    }
    if (
      (await page
        .locator('[data-mini-canvas], [data-narrative-outline], [data-topology-node]')
        .count()) !== 0
    ) {
      throw new Error('Scenario structure leaked before the explicit spoiler reveal');
    }

    if (await page.locator('[data-cover-badge="verified"]').count()) {
      throw new Error('Uninspected listing incorrectly claims signature verification');
    }
    const fileCheck = provenance.locator('summary');
    if (
      (await fileCheck.textContent())?.trim() !== 'File check: not run' ||
      (await provenance.getAttribute('open')) !== null
    ) {
      throw new Error('Unopened entry must start with a collapsed, unchecked file check');
    }
    const reveal = page.locator('[data-mp-reveal]');
    const revealHeight = await reveal.evaluate((element) => element.getBoundingClientRect().height);
    if (revealHeight < 44) throw new Error(`spoiler reveal target is only ${revealHeight}px high`);
    await reveal.click();
    await poll(
      'detail provenance updates after explicit inspection',
      async () => (await provenance.getAttribute('data-provenance-basis')) === 'network'
    );
    await provenance
      .getByText('File check: fingerprint and signature matched', { exact: true })
      .waitFor();
    await fileCheck.focus();
    await page.keyboard.press('Enter');
    await poll(
      'hash line shows a REAL verified match',
      async () => await provenance.getByText('Integrity hash verified').isVisible()
    );
    await poll(
      'signature line shows a REAL verified signature (pinned key)',
      async () =>
        await provenance
          .getByText(
            "Signature verified: the file's bytes were signed by the pinned publisher key."
          )
          .isVisible()
    );
    await poll(
      'Scenario topology appears only after reveal',
      async () =>
        (await page.locator('[data-mini-canvas] [data-narrative-outline] ol > li').count()) > 0
    );
    await page.locator('[data-cover-badge="verified"]').waitFor({ timeout: TIMEOUT_MS });
    log('✓ explicit reveal crosses the real hash/signature/import gate before showing structure');

    await page.setViewportSize({ width: 375, height: 812 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (overflow > 1) throw new Error(`Marketplace detail overflows 375px by ${overflow}px`);
    if ((await detailCover.getAttribute('data-cover-kind')) !== 'custom') {
      throw new Error('verified detail cover disappeared at the 375px viewport');
    }

    // --- 9. Save/play R1, preserve an edit, and create an origin-only legacy copy
    log('→ saving and playing plain R1…');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );
    const savedR1Id = new URL(page.url()).searchParams.get('id');
    if (!savedR1Id) throw new Error('plain R1 player URL omitted the local Scenario id');
    const localEditTitle = `Preserved local R1 edit ${RUN_STAMP}`;
    const r1Lineage = await page.evaluate(
      ({ scenarioId, title }) => {
        const scenarioKey = `cynario_scenario_${scenarioId}`;
        const stored = JSON.parse(localStorage.getItem(scenarioKey) ?? 'null');
        if (!stored) throw new Error('saved R1 body missing');
        stored.meta.title = title;
        localStorage.setItem(scenarioKey, JSON.stringify(stored));
        return JSON.parse(
          localStorage.getItem(`cynario_scenario_import_revision_${scenarioId}`) ?? 'null'
        );
      },
      { scenarioId: savedR1Id, title: localEditTitle }
    );
    if (
      r1Lineage?.format !== 'scenario-import-revision/1' ||
      r1Lineage?.publisherSourceId !== PUBLISHER_SOURCE_ID ||
      r1Lineage?.publisherRevision !== REVISION_R1
    ) {
      throw new Error('plain R1 did not persist its exact import-revision companion');
    }
    await page.reload({ waitUntil: 'load' });
    await page.getByRole('heading', { name: localEditTitle }).waitFor({ state: 'visible' });

    // Hold the exact Web Lock as a barrier: both real actions must reach the
    // final save boundary before either can save. A merely sequential browser
    // test could pass even if actions never requested the same lock.
    const peer = await context.newPage();
    const legacyTitle = scenarioB.meta.title;
    const lockName = `cynario:marketplace-save:${JSON.stringify([
      ['url', `${PUBLISHED_BASE_URL}/index.json`],
      scenarioB.id,
    ])}`;
    async function openLegacyCard(tab: Page) {
      await gotoWithRetry(tab, `${BASE_URL}/marketplace`);
      await tab
        .locator('input[placeholder="Search titles, topics, publishers…"]:visible')
        .fill('Federation E2E');
      return tab.getByRole('link', { name: `Open ${legacyTitle}` }).locator('..');
    }
    const legacyCard = await openLegacyCard(page);
    const peerCard = await openLegacyCard(peer);
    const addName = new RegExp(`^Add ${legacyTitle}.* to My scenarios$`);
    const openName = new RegExp(`^Open ${legacyTitle}.* in My scenarios$`);
    const bookmark = legacyCard.getByRole('button', { name: addName });
    const savedBookmark = legacyCard.getByRole('button', { name: openName });
    const confirmation = legacyCard.locator('[data-mp-add-confirmation]');
    const libraryLink = confirmation.getByRole('link', { name: 'Open library', exact: true });
    const bookmarkRect = await bookmark.boundingBox();
    if (!bookmarkRect || bookmarkRect.width < 44 || bookmarkRect.height < 44) {
      throw new Error('Marketplace bookmark target is smaller than 44px');
    }
    const cardRect = await legacyCard.boundingBox();
    if (!cardRect || cardRect.y + cardRect.height - (bookmarkRect.y + bookmarkRect.height) > 16) {
      throw new Error('Idle save confirmation leaves an empty row below the bookmark');
    }
    const heightBefore = cardRect.height;

    async function contend(activatePeer: () => Promise<void>) {
      await page.evaluate(
        (name) =>
          new Promise<void>((acquired) => {
            void navigator.locks.request(
              name,
              () =>
                new Promise<void>((release) => {
                  window.addEventListener('federation-test-release-lock', () => release(), {
                    once: true,
                  });
                  acquired();
                })
            );
          }),
        lockName
      );
      try {
        const waitForQueued = (count: number) =>
          page.waitForFunction(
            async ({ name, count }) =>
              (await navigator.locks.query()).pending?.filter((lock) => lock.name === name)
                .length === count,
            { name: lockName, count },
            { timeout: TIMEOUT_MS }
          );
        await bookmark.focus();
        await page.keyboard.press('Enter');
        // Give the main tab the first queue position for deterministic feedback.
        await waitForQueued(1);
        await activatePeer();
        await waitForQueued(2);
      } finally {
        await page.evaluate(() => window.dispatchEvent(new Event('federation-test-release-lock')));
      }
    }

    async function copiesForLegacyEntry() {
      return page.evaluate((entryId) => {
        const ids = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]') as string[];
        return ids.filter((id) => {
          const origin = JSON.parse(
            localStorage.getItem(`cynario_scenario_origin_${id}`) ?? 'null'
          );
          return origin?.entryId === entryId && origin?.relationship === 'saved-copy';
        });
      }, scenarioB.id);
    }

    await contend(() => peerCard.getByRole('button', { name: addName }).click());
    await savedBookmark.waitFor({ timeout: TIMEOUT_MS });
    await peerCard.getByRole('button', { name: openName, disabled: false }).waitFor();
    await libraryLink.waitFor();
    const firstCopies = await copiesForLegacyEntry();
    if (firstCopies.length !== 1) throw new Error('Two Add actions did not converge on one copy');
    if (
      new URL(page.url()).pathname !== '/marketplace' ||
      !(await savedBookmark.evaluate((button) => document.activeElement === button))
    ) {
      throw new Error('Bookmark add navigated away from Marketplace or lost keyboard focus');
    }
    if (
      (await legacyCard.boundingBox())?.height !== heightBefore ||
      ((await libraryLink.boundingBox())?.height ?? 0) < 44 ||
      !(await confirmation.textContent())?.includes('Added to My scenarios. Open library')
    ) {
      throw new Error(
        'Add confirmation resized the card, lacks a 44px link, or lost the divider space'
      );
    }
    await legacyCard.locator('[data-cover-badge="saved"]').waitFor();
    // The async first click has completed. A second click in the same gesture
    // must still be ignored, even though this button now opens the saved copy.
    await savedBookmark.evaluate((button) =>
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
    );
    await page.waitForFunction(
      () => new Promise<void>((done) => requestAnimationFrame(() => done()))
    );
    if (new URL(page.url()).pathname !== '/marketplace') {
      throw new Error('The second click of the bookmark gesture opened the copy');
    }
    await savedBookmark.click();
    await page.waitForURL(
      (url) =>
        url.pathname === '/scenario' &&
        url.searchParams.get('id') === firstCopies[0] &&
        !url.searchParams.has('source')
    );
    await openLegacyCard(page);
    await savedBookmark.waitFor();
    // Remove only the synthetic test copy, from the other tab, so Chrome
    // delivers real cross-tab StorageEvents without reloading the browse page.
    await peer.evaluate((id) => {
      const key = 'cynario_scenario_index';
      const ids = JSON.parse(localStorage.getItem(key) ?? '[]') as string[];
      localStorage.setItem(key, JSON.stringify(ids.filter((candidate) => candidate !== id)));
      localStorage.removeItem(`cynario_scenario_${id}`);
      localStorage.removeItem(`cynario_scenario_origin_${id}`);
      localStorage.removeItem(`cynario_scenario_import_revision_${id}`);
    }, firstCopies[0]);
    await bookmark.waitFor();
    await legacyCard.locator('[data-cover-badge="saved"]').waitFor({ state: 'hidden' });
    // The writer gets no storage event; re-enter from a fresh document.
    await openLegacyCard(peer);

    await contend(() => peerCard.getByRole('button', { name: `Play: ${legacyTitle}` }).click());
    await savedBookmark.waitFor();
    await peer.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      {
        timeout: TIMEOUT_MS,
      }
    );
    const legacyScenarioId = new URL(peer.url()).searchParams.get('id');
    const secondCopies = await copiesForLegacyEntry();
    if (!legacyScenarioId || secondCopies.length !== 1 || secondCopies[0] !== legacyScenarioId) {
      throw new Error('Concurrent Add and Play did not reuse the same single local copy');
    }
    await peer.close();
    log(
      '✓ two-tab Add/Add and Add/Play converge; bookmark focus, gesture and deletion are correct'
    );
    await page.evaluate((scenarioId) => {
      localStorage.removeItem(`cynario_scenario_import_revision_${scenarioId}`);
    }, legacyScenarioId);
    log('✓ R1 edit preserved and a separate origin-only legacy fixture created');

    // --- 10. Republish the same source/entries as exact opaque R2 -----------
    const scenarioAR2 = structuredClone(scenarioA);
    scenarioAR2.meta.title = `Federation E2E R2 — ${RUN_STAMP}`;
    const coveredAR2 = bundleScenarioWithCover(scenarioAR2, COVER_A_BYTES, { x: 0.25, y: 0.75 });
    writeFileSync(join(inDir, 'a.cynario.zip'), coveredAR2.archive);
    execFileSync(
      'bun',
      [
        'scripts/federation-publish.mjs',
        '--in',
        inDir,
        '--out',
        publishedDir,
        '--base-url',
        PUBLISHED_BASE_URL,
        '--name',
        'Federation E2E Org',
        '--trust',
        'org',
        '--source-id',
        PUBLISHER_SOURCE_ID,
        '--revision',
        REVISION_R2,
        '--key',
        keyPath,
        '--force',
      ],
      { cwd: REPO_ROOT, stdio: 'inherit' }
    );
    log('→ reopened Marketplace after the live R1→R2 publication cutover…');
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoWithRetry(page, `${BASE_URL}/marketplace`);
    await page
      .locator('input[placeholder="Search titles, topics, publishers…"]:visible')
      .fill('Federation E2E');
    const r2Card = page.getByRole('link', { name: `Open ${scenarioAR2.meta.title}` }).locator('..');
    await r2Card.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await poll(
      'the attributable R1 card shows the locked revision sentence',
      async () =>
        (await r2Card
          .getByText('Your saved copy came from a different source revision.', { exact: true })
          .count()) === 1
    );
    const legacyR2Card = page
      .getByRole('link', { name: `Open ${scenarioB.meta.title}` })
      .locator('..');
    if (
      (await legacyR2Card
        .getByText('Your saved copy came from a different source revision.', { exact: true })
        .count()) !== 0
    ) {
      throw new Error('origin-only legacy copy emitted a revision claim');
    }

    const disclosure = r2Card.getByRole('button', { name: 'Details', exact: true });
    if ((await disclosure.getAttribute('aria-expanded')) !== 'false') {
      throw new Error('plain revision Details was open initially');
    }
    const indexRequestsAfterR2Open = staticRequests.filter((path) => path === '/index.json').length;
    await disclosure.click();
    await checkCardFactLayout(page, r2Card);
    for (const [label, expected] of [
      ['Saved revision', REVISION_R1],
      ['Source revision', REVISION_R2],
    ]) {
      const revision = r2Card.locator('dt').filter({ hasText: label }).locator('+ dd bdi');
      if ((await revision.textContent()) !== expected)
        throw new Error(`plain exact ${label} changed`);
    }
    if ((await r2Card.locator('[data-revision-injection]').count()) !== 0) {
      throw new Error('plain opaque revision label created an injected element');
    }
    await page.waitForTimeout(100);
    if (
      staticRequests.filter((path) => path === '/index.json').length !== indexRequestsAfterR2Open
    ) {
      throw new Error('opening plain revision Details refetched the source index');
    }

    await page.setViewportSize({ width: 360, height: 812 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (mobileOverflow > 1)
      throw new Error(`plain revision card overflows 360px by ${mobileOverflow}px`);
    const undersizedRevisionTargets = await r2Card
      .locator(
        '[data-mp-play], [data-mp-save-current-revision], [data-mp-fork], button[aria-expanded], a[href*="scenario-structure"]'
      )
      .evaluateAll((elements) =>
        elements
          .map((element) => ({
            text: element.textContent?.replace(/\s+/g, ' ').trim(),
            height: element.getBoundingClientRect().height,
          }))
          .filter((target) => target.height < 44)
      );
    if (undersizedRevisionTargets.length > 0) {
      throw new Error(
        `plain revision target below 44px: ${JSON.stringify(undersizedRevisionTargets)}`
      );
    }

    // Play must reuse the edited R1 without another index fetch.
    const indexRequestsBeforeR1Play = staticRequests.filter(
      (path) => path === '/index.json'
    ).length;
    await r2Card.getByRole('button', { name: `Play: ${scenarioAR2.meta.title}` }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );
    await page.getByRole('heading', { name: localEditTitle }).waitFor({ state: 'visible' });
    if (
      staticRequests.filter((path) => path === '/index.json').length !== indexRequestsBeforeR1Play
    ) {
      throw new Error('playing preserved plain R1 refetched the source index');
    }

    // Save R2 through the opened snapshot, stay on the card, and select it.
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoWithRetry(page, `${BASE_URL}/marketplace`);
    await page
      .locator('input[placeholder="Search titles, topics, publishers…"]:visible')
      .fill('Federation E2E');
    const currentCard = page
      .getByRole('link', { name: `Open ${scenarioAR2.meta.title}` })
      .locator('..');
    await currentCard
      .getByText('Your saved copy came from a different source revision.', { exact: true })
      .waitFor({ state: 'visible' });
    const indexRequestsBeforeR2Save = staticRequests.filter(
      (path) => path === '/index.json'
    ).length;
    await currentCard.getByRole('button', { name: 'Details', exact: true }).click();
    const saveCurrentRevision = currentCard.getByRole('button', {
      name: 'Save this revision as another copy',
    });
    await saveCurrentRevision.focus();
    await page.keyboard.press('Enter');
    await poll(
      'the exact-current R2 copy becomes the default in place',
      async () =>
        (await currentCard
          .getByText('Your saved copy came from a different source revision.', { exact: true })
          .count()) === 0 &&
        (await currentCard
          .getByRole('button', { name: 'Save this revision as another copy' })
          .count()) === 0
    );
    await currentCard
      .getByRole('status')
      .filter({ hasText: 'Saved another copy. Play is ready.' })
      .waitFor({ state: 'attached', timeout: TIMEOUT_MS });
    const refreshedPlainPlay = currentCard.getByRole('button', {
      name: `Play: ${scenarioAR2.meta.title}`,
    });
    if (!(await refreshedPlainPlay.evaluate((element) => document.activeElement === element))) {
      throw new Error('plain second-copy keyboard save did not focus Play');
    }
    if (new URL(page.url()).pathname !== '/marketplace') {
      throw new Error('plain second-copy save navigated away from its card');
    }
    if (
      staticRequests.filter((path) => path === '/index.json').length !== indexRequestsBeforeR2Save
    ) {
      throw new Error('plain second-copy save refetched the source index');
    }
    const plainCopyState = await page.evaluate(
      ({ entryId, revisionR2 }) => {
        const ids = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]') as string[];
        const direct = ids.flatMap((scenarioId) => {
          const origin = JSON.parse(
            localStorage.getItem(`cynario_scenario_origin_${scenarioId}`) ?? 'null'
          );
          if (origin?.entryId !== entryId || origin?.relationship !== 'saved-copy') return [];
          const lineage = JSON.parse(
            localStorage.getItem(`cynario_scenario_import_revision_${scenarioId}`) ?? 'null'
          );
          return [{ scenarioId, revision: lineage?.publisherRevision ?? null }];
        });
        return {
          direct,
          exactCurrentId: direct.find((copy) => copy.revision === revisionR2)?.scenarioId ?? null,
          total: ids.length,
        };
      },
      { entryId: scenarioA.id, revisionR2: REVISION_R2 }
    );
    if (plainCopyState.direct.length !== 2 || !plainCopyState.exactCurrentId) {
      throw new Error(
        `plain R1/R2 copies were not preserved separately: ${JSON.stringify(plainCopyState)}`
      );
    }
    await currentCard.getByRole('button', { name: `Play: ${scenarioAR2.meta.title}` }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );
    await page.getByRole('heading', { name: scenarioAR2.meta.title }).waitFor({ state: 'visible' });
    if (new URL(page.url()).searchParams.get('id') !== plainCopyState.exactCurrentId) {
      throw new Error('plain exact-current R2 did not become the default Play target');
    }

    // Repeat open creates no third copy, and Scenario detail remains silent.
    await gotoWithRetry(page, `${BASE_URL}/marketplace`);
    await page
      .locator('input[placeholder="Search titles, topics, publishers…"]:visible')
      .fill('Federation E2E');
    const repeatCard = page
      .getByRole('link', { name: `Open ${scenarioAR2.meta.title}` })
      .locator('..');
    if ((await repeatCard.locator('[data-saved-revision-notice]').count()) !== 0) {
      throw new Error('plain exact-current repeat open still showed a revision notice');
    }
    const repeatCount = await page.evaluate(
      () => (JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]') as string[]).length
    );
    if (repeatCount !== plainCopyState.total)
      throw new Error('plain repeat open created a third copy');
    await page.getByRole('link', { name: `Open ${scenarioAR2.meta.title}` }).click();
    await page.waitForURL(/\/scenario\?/, { timeout: TIMEOUT_MS });
    const detailText = await page.locator('main').textContent();
    if (
      detailText?.includes('Your saved copy came from a different source revision.') ||
      detailText?.includes('Source now declares') ||
      (await page.locator('[data-mp-save-current-revision]').count()) > 0
    ) {
      throw new Error('Scenario detail duplicated saved-copy revision UI');
    }
    log('✓ plain R1→R2 comparison, preservation, second-copy save, and silence contracts proven');

    if (consoleErrors.length > 0) {
      log('⚠ console errors observed during the run:');
      for (const e of consoleErrors) log(`   ${e}`);
      throw new Error(`${consoleErrors.length} console error(s) during the federation run`);
    }

    log('');
    log('========================================================================');
    log('FEDERATION E2E — GREEN: publish R1 → save/edit/play → republish R2 →');
    log('compare exact labels → preserve R1 → save/select R2, all real, no mocks.');
    log('========================================================================');
  } finally {
    await context?.close();
    await browser.close();
    harness.stop();
    staticServer.close();
    if (!KEEP_FILES) {
      rmSync(tmpDir, { recursive: true, force: true });
    } else {
      log(`→ fixture files kept at ${tmpDir}`);
    }
  }
}

main().catch((err) => {
  console.error('✗ FEDERATION E2E FAILED:', err);
  process.exitCode = 1;
});
