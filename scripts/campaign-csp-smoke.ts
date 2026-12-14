import { chromium } from 'playwright';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { createSampleScenario } from '../src/lib/sampleScenario.ts';
import { hashBlob } from '../src/lib/assets/assetRef.ts';
import { publishProtectedSourceWithMedia } from '../src/lib/encryptedMarketplacePublish.ts';
import type { ProtectedPackageSink } from '../src/lib/protectedPackage.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');
const DIST_ROOT = join(REPO_ROOT, 'dist');
const APP_ORIGIN = 'https://cynario.test';
const CAMPAIGN_BASE_URL = 'https://campaign.test/protected';
const SOURCE_URL = `${CAMPAIGN_BASE_URL}/index.json`;
const PASSPHRASE = 'orbit amber harbor canvas lantern';

function cloudflareCsp(): string {
  const source = readFileSync(join(REPO_ROOT, 'public', '_headers'), 'utf8');
  const match = /^\s*Content-Security-Policy:\s*(.+)$/m.exec(source);
  if (!match) throw new Error('Cloudflare Content-Security-Policy was not found');
  return match[1].trim();
}

function contentType(pathname: string): string {
  switch (extname(pathname)) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.woff2':
      return 'font/woff2';
    default:
      return 'application/octet-stream';
  }
}

function memoryPackageSink(files: Map<string, Uint8Array>): ProtectedPackageSink {
  return {
    async writeFile(path, bytes) {
      files.set(new URL(path, `${CAMPAIGN_BASE_URL}/`).href, new Uint8Array(bytes));
    },
    async close() {},
    async abort() {
      files.clear();
    },
  };
}

function distPath(pathname: string): string | null {
  if (pathname === '/') return join(DIST_ROOT, 'index.html');
  if (pathname === '/campaign' || pathname === '/campaign/') {
    return join(DIST_ROOT, 'campaign', 'index.html');
  }
  if (pathname === '/player' || pathname === '/player/') {
    return join(DIST_ROOT, 'player', 'index.html');
  }
  const candidate = resolve(DIST_ROOT, `.${pathname}`);
  if (
    !candidate.startsWith(`${DIST_ROOT}/`) ||
    !existsSync(candidate) ||
    statSync(candidate).isDirectory()
  ) {
    return null;
  }
  return candidate;
}

async function main(): Promise<void> {
  if (!existsSync(join(DIST_ROOT, 'campaign', 'index.html'))) {
    throw new Error('Production build is missing; run `bun run build` first.');
  }

  const media = new Blob(
    [readFileSync(join(REPO_ROOT, 'public', 'test-assets', 'video-mode-smoke.webm'))],
    { type: 'video/webm' }
  );
  const mediaHash = await hashBlob(media);
  const assetRef = `asset:sha256-${mediaHash}` as const;
  const scenario = structuredClone(createSampleScenario());
  scenario.id = 'campaign-csp-smoke-scenario';
  scenario.meta = {
    ...scenario.meta,
    title: 'Protected Source CSP Smoke',
    description: 'Production-header Argon2id Worker and Blob media proof.',
  };
  scenario.nodes[0].data.sceneMode = 'video';
  scenario.nodes[0].data.video = { src: assetRef, controls: true, autoplay: false };

  const campaignFiles = new Map<string, Uint8Array>();
  await publishProtectedSourceWithMedia(
    [scenario],
    {
      id: 'campaign.csp.smoke',
      revision: '2026-07-23',
      name: 'Protected Source CSP Smoke',
      trust: 'org',
    },
    {
      passphrase: PASSPHRASE,
      sink: memoryPackageSink(campaignFiles),
      resolveAsset: async (hash) => (hash === mediaHash ? media : null),
    }
  );

  const csp = cloudflareCsp();
  const browser = await chromium.launch();
  const context = await browser.newContext();
  let workerRequests = 0;
  const consoleErrors: string[] = [];

  try {
    await context.route(`${APP_ORIGIN}/**`, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/config.json') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'content-security-policy': csp },
          body: '{}',
        });
        return;
      }
      if (url.pathname.includes('marketplaceCrypto.worker-')) workerRequests += 1;
      const filePath = distPath(url.pathname);
      if (!filePath) {
        await route.fulfill({
          status: 404,
          contentType: 'text/plain',
          headers: { 'content-security-policy': csp },
          body: 'not found',
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: contentType(filePath),
        headers: {
          'content-security-policy': csp,
          'cross-origin-opener-policy': 'same-origin',
          'x-content-type-options': 'nosniff',
        },
        body: readFileSync(filePath),
      });
    });

    await context.route('https://campaign.test/**', async (route) => {
      const content = campaignFiles.get(route.request().url());
      if (content === undefined) {
        await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
        return;
      }
      const bytes = typeof content === 'string' ? Buffer.from(content) : Buffer.from(content);
      await route.fulfill({
        status: 200,
        contentType: typeof content === 'string' ? 'application/json' : 'application/octet-stream',
        headers: {
          'access-control-allow-origin': '*',
          'content-length': String(bytes.byteLength),
          'cache-control': 'no-store',
        },
        body: bytes,
      });
    });

    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const location = message.location().url;
      const isOptionalLifecycleMiss =
        location === `${CAMPAIGN_BASE_URL}/lifecycle.json` &&
        message
          .text()
          .includes('Failed to load resource: the server responded with a status of 404');
      if (!isOptionalLifecycleMiss) {
        consoleErrors.push(location ? `${message.text()} (${location})` : message.text());
      }
    });
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

    const campaignUrl = new URL('/campaign', APP_ORIGIN);
    campaignUrl.searchParams.set('source', SOURCE_URL);
    await page.goto(campaignUrl.href, { waitUntil: 'load' });
    await page.getByLabel('Protected source password').fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Unlock protected source' }).click();
    await page
      .getByRole('heading', { level: 1, name: 'Protected Source CSP Smoke' })
      .waitFor({ timeout: 90_000 });
    await page.getByText('Unsigned protected source', { exact: true }).waitFor();

    const card = page.locator('article').filter({ hasText: scenario.meta.title });
    await card.getByRole('button', { name: 'Add to My scenarios' }).click();
    await card.getByRole('link', { name: 'Play saved copy' }).waitFor({ timeout: 90_000 });
    await card.getByRole('link', { name: 'Play saved copy' }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: 90_000 }
    );
    try {
      await page.waitForFunction(
        () =>
          Array.from(document.querySelectorAll('video')).some((video) =>
            video.src.startsWith('blob:')
          ),
        undefined,
        { timeout: 90_000 }
      );
    } catch (error) {
      const playbackState = await page.evaluate(() => ({
        body: document.body.innerText.slice(0, 2_000),
        videos: Array.from(document.querySelectorAll('video')).map((video) => ({
          src: video.src,
          currentSrc: video.currentSrc,
          error: video.error?.message ?? null,
        })),
      }));
      throw new Error(
        `production CSP Blob playback failed; state=${JSON.stringify(playbackState)}; console=${consoleErrors.join(' | ')}`,
        { cause: error }
      );
    }

    if (workerRequests < 1) throw new Error('The production Argon2id Worker was not requested.');
    if (consoleErrors.length > 0) {
      throw new Error(`Production CSP browser errors: ${consoleErrors.join(' | ')}`);
    }

    const leaked = await page.evaluate((passphrase) => {
      const values = [window.location.href];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index) ?? '';
        values.push(key, localStorage.getItem(key) ?? '');
      }
      for (let index = 0; index < sessionStorage.length; index += 1) {
        const key = sessionStorage.key(index) ?? '';
        values.push(key, sessionStorage.getItem(key) ?? '');
      }
      return values.some((value) => value.includes(passphrase));
    }, PASSPHRASE);
    if (leaked) throw new Error('Campaign passphrase leaked into URL or web storage.');

    console.log('✓ production CSP permits the bundled Argon2id Worker without broad unsafe-eval');
    console.log('✓ exact deployed media-src policy permits verified local Blob video playback');
    console.log('✓ protected source unlocked, added, and played through the production build');
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error('✗ CAMPAIGN CSP SMOKE FAILED:', error);
  process.exitCode = 1;
});
