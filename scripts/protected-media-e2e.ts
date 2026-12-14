import { chromium, type BrowserContext, type Page } from 'playwright';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { createSampleScenario } from '../src/lib/sampleScenario.ts';
import { hashBlob } from '../src/lib/assets/assetRef.ts';
import { generateIdentity } from '../src/lib/identity.ts';
import { publishProtectedSourceWithMedia } from '../src/lib/encryptedMarketplacePublish.ts';
import { mediaChunkPath } from '../src/lib/encryptedMarketplaceCatalogV2.ts';
import type { ProtectedPackageSink } from '../src/lib/protectedPackage.ts';
import type { Scenario } from '../src/types/scenario.ts';

const PORT = 4391;
const STATIC_PORT = 4392;
const BASE_URL = `http://localhost:${PORT}`;
const SOURCE_BASE_URL = `http://localhost:${STATIC_PORT}/protected/`;
const SOURCE_URL = `${SOURCE_BASE_URL}index.json`;
const PASSPHRASE =
  'ember-harbor-cobalt-willow-raven-fjord-maple-coral-stone-otter-dawn-reef-atlas-pine';
const TIMEOUT_MS = 120_000;
const harness = createDevServerHarness({ port: PORT });

function log(message: string): void {
  console.log(message);
}

function directorySink(rootDir: string): ProtectedPackageSink {
  return {
    async writeFile(path, bytes) {
      const output = resolve(rootDir, path);
      if (!output.startsWith(`${resolve(rootDir)}/`))
        throw new Error(`unsafe package path: ${path}`);
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(output, bytes);
    },
    async close() {},
    async abort() {
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

function mediaScenario(
  assetRef: `asset:sha256-${string}`,
  coverRef: `asset:sha256-${string}`
): Scenario {
  const scenario = structuredClone(createSampleScenario());
  scenario.id = 'protected-media-browser-scenario';
  scenario.meta = {
    ...scenario.meta,
    title: 'Protected Media Browser Scenario',
    description: 'A real catalog-v3 protected source with local WebM media and a cover.',
    cover: { image: coverRef, focalPoint: { x: 0.25, y: 0.75 } },
  };
  scenario.nodes[0].data.sceneMode = 'video';
  scenario.nodes[0].data.video = {
    src: assetRef,
    controls: true,
    autoplay: false,
  };
  return scenario;
}

function startStaticServer(rootDir: string, requests: string[]): Promise<Server> {
  const root = resolve(rootDir);
  const server = createServer((request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Expose-Headers', 'Content-Length');
    const pathname = decodeURIComponent(new URL(request.url ?? '/', SOURCE_BASE_URL).pathname);
    requests.push(pathname);
    const relative = pathname.startsWith('/protected/') ? pathname.slice('/protected/'.length) : '';
    const filePath = resolve(root, relative);
    if (!relative || !filePath.startsWith(`${root}/`)) {
      response.writeHead(404).end('not found');
      return;
    }
    try {
      const body = readFileSync(filePath);
      response.writeHead(200, {
        'content-type': filePath.endsWith('.json')
          ? 'application/json'
          : 'application/octet-stream',
        'content-length': String(body.byteLength),
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  return new Promise((resolveServer, reject) => {
    server.once('error', reject);
    server.listen(STATIC_PORT, () => resolveServer(server));
  });
}

async function seedTrust(context: BrowserContext, publicKey: string): Promise<void> {
  await context.addInitScript(
    ({ sourceUrl, key }) => {
      localStorage.setItem(
        'cynario_marketplace_sources',
        JSON.stringify([
          {
            id: 'protected-media-browser-pin',
            name: 'Protected media browser source',
            url: sourceUrl,
            trust: 'org',
            trusted: true,
            publicKey: key,
            integrityPolicy: 'signature-required',
          },
        ])
      );
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
      );
    },
    { sourceUrl: SOURCE_URL, key: publicKey }
  );
}

async function assertPasswordAbsent(page: Page, consoleMessages: string[]): Promise<void> {
  const state = await page.evaluate(async () => {
    const storage = {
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
      indexedDb: [] as unknown[],
      opfsNames: [] as string[],
    };

    if ('databases' in indexedDB && typeof indexedDB.databases === 'function') {
      for (const info of await indexedDB.databases()) {
        if (!info.name) continue;
        const records = await new Promise<unknown[]>((resolveRecords) => {
          const open = indexedDB.open(info.name!);
          open.onerror = () => resolveRecords([]);
          open.onsuccess = () => {
            const db = open.result;
            const all: unknown[] = [];
            const names = [...db.objectStoreNames];
            if (names.length === 0) {
              db.close();
              resolveRecords(all);
              return;
            }
            let remaining = names.length;
            for (const name of names) {
              const request = db.transaction(name, 'readonly').objectStore(name).getAll();
              request.onsuccess = () => {
                all.push(request.result);
                remaining -= 1;
                if (remaining === 0) {
                  db.close();
                  resolveRecords(all);
                }
              };
              request.onerror = () => {
                remaining -= 1;
                if (remaining === 0) {
                  db.close();
                  resolveRecords(all);
                }
              };
            }
          };
        });
        storage.indexedDb.push({ name: info.name, records });
      }
    }

    const manager = navigator.storage as StorageManager & {
      getDirectory?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (manager.getDirectory) {
      const root = await manager.getDirectory();
      const rootEntries = root as FileSystemDirectoryHandle & {
        entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
      };
      for await (const [name, handle] of rootEntries.entries()) {
        storage.opfsNames.push(name);
        if (handle.kind === 'directory') {
          const nested = handle as FileSystemDirectoryHandle & {
            entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
          };
          for await (const [child] of nested.entries()) storage.opfsNames.push(`${name}/${child}`);
        }
      }
    }
    return storage;
  });

  if (JSON.stringify(state).includes(PASSPHRASE)) {
    throw new Error('protected-media password leaked into URL or browser storage');
  }
  if (consoleMessages.some((message) => message.includes(PASSPHRASE))) {
    throw new Error('protected-media password leaked into browser console');
  }
}

async function assertAssetStored(
  page: Page,
  hash: string,
  size: number,
  type: string
): Promise<void> {
  const record = await page.evaluate(
    ({ expectedHash }) =>
      new Promise<{ hash: string; size: number; type: string } | null>((resolveRecord) => {
        const open = indexedDB.open('cynario-assets');
        open.onerror = () => resolveRecord(null);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('assets')) {
            db.close();
            resolveRecord(null);
            return;
          }
          const request = db
            .transaction('assets', 'readonly')
            .objectStore('assets')
            .get(expectedHash);
          request.onerror = () => {
            db.close();
            resolveRecord(null);
          };
          request.onsuccess = () => {
            const value = request.result as
              | { hash?: string; size?: number; type?: string }
              | undefined;
            db.close();
            resolveRecord(
              value && typeof value.hash === 'string' && typeof value.size === 'number'
                ? { hash: value.hash, size: value.size, type: value.type ?? '' }
                : null
            );
          };
        };
      }),
    { expectedHash: hash }
  );
  if (!record || record.hash !== hash || record.size !== size || record.type !== type) {
    throw new Error(`protected media was not committed correctly: ${JSON.stringify(record)}`);
  }
}

async function assertMobile(page: Page): Promise<void> {
  await page.setViewportSize({ width: 375, height: 812 });
  const metrics = await page.evaluate(() => ({
    viewport: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    critical: Array.from(document.querySelectorAll('button, a'))
      .filter((element) => /Go to My scenarios|Play saved copy/.test(element.textContent ?? ''))
      .map((element) => ({
        text: element.textContent?.trim() ?? '',
        height: element.getBoundingClientRect().height,
      })),
  }));
  if (metrics.scrollWidth > metrics.viewport) {
    throw new Error(`protected-media shelf overflows at 375px`);
  }
  if (metrics.critical.some((target) => target.height < 44)) {
    throw new Error(`protected-media shelf has a critical touch target below 44px`);
  }
}

async function main(): Promise<void> {
  const tmpDir = mkdtempSync(join(tmpdir(), 'cynario-protected-media-e2e-'));
  const publishedDir = join(tmpDir, 'published');
  mkdirSync(publishedDir, { recursive: true });

  const fixtureBytes = readFileSync(
    join(process.cwd(), 'public/test-assets/video-mode-smoke.webm')
  );
  const mediaBytes = Buffer.concat(Array.from({ length: 20 }, () => fixtureBytes));
  const media = new Blob([mediaBytes], { type: 'video/webm' });
  const hash = await hashBlob(media);
  const assetRef = `asset:sha256-${hash}` as const;
  const cover = new Blob(
    [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])],
    { type: 'image/png' }
  );
  const coverHash = await hashBlob(cover);
  const coverRef = `asset:sha256-${coverHash}` as const;
  const scenario = mediaScenario(assetRef, coverRef);
  const identity = await generateIdentity();
  const published = await publishProtectedSourceWithMedia(
    [scenario],
    {
      id: 'protected.media.browser.source',
      revision: 'browser-e2e-r1',
      name: 'Protected Media Browser Source',
      trust: 'org',
    },
    {
      passphrase: PASSPHRASE,
      identity,
      keyId: 'protected-media-browser-key',
      sink: directorySink(publishedDir),
      resolveAsset: async (requestedHash) => {
        if (requestedHash === hash) return media;
        if (requestedHash === coverHash) return cover;
        return null;
      },
    }
  );
  const asset = published.catalog.assets.find((candidate) => candidate.assetRef === assetRef);
  const coverAsset = published.catalog.assets.find((candidate) => candidate.assetRef === coverRef);
  if (!asset || !coverAsset) throw new Error('protected-media fixture omitted a declared asset');
  if (asset.chunkCount < 2) throw new Error('protected-media fixture did not span multiple chunks');
  const finalChunkPath = mediaChunkPath(asset.objectId, asset.chunkCount - 1);
  const finalChunkFile = join(publishedDir, finalChunkPath);
  const originalFinalChunk = readFileSync(finalChunkFile);

  const requests: string[] = [];
  const staticServer = await startStaticServer(publishedDir, requests);
  await harness.start();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await seedTrust(context, identity.publicKey);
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

  try {
    const protectedUrl = new URL('/campaign', BASE_URL);
    protectedUrl.searchParams.set('source', SOURCE_URL);
    log('→ unlocking a signed catalog-v3 source without fetching media or cover bytes…');
    await page.goto(protectedUrl.href, { waitUntil: 'load' });
    const passwordInput = page.getByLabel('Protected source password');
    try {
      await passwordInput.waitFor({ state: 'visible', timeout: 60_000 });
    } catch (error) {
      throw new Error(
        `protected source did not reach unlock; requests=${requests.join(', ')}; body=${(await page.locator('body').innerText()).slice(0, 1600)}; console=${consoleErrors.join(' | ')}`,
        { cause: error }
      );
    }
    await passwordInput.fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Unlock protected source' }).click();
    await page.getByRole('heading', { name: scenario.meta.title }).waitFor({ timeout: TIMEOUT_MS });
    const mediaRequestPrefix = `/protected/${asset.path}/`;
    const coverRequestPrefix = `/protected/${coverAsset.path}/`;
    if (
      requests.some(
        (path) => path.startsWith(mediaRequestPrefix) || path.startsWith(coverRequestPrefix)
      )
    ) {
      throw new Error(
        'protected media or cover bytes were fetched before explicit Scenario selection'
      );
    }

    log('→ tampering the final chunk and proving the add fails closed…');
    const tampered = Buffer.from(originalFinalChunk);
    tampered[tampered.length - 1] ^= 0xff;
    writeFileSync(finalChunkFile, tampered);
    const card = page.locator('article').filter({ hasText: scenario.meta.title });
    await card.getByRole('button', { name: 'Add to My scenarios' }).click();
    await page
      .getByText('This Scenario or its media could not be verified and added. Nothing was saved.')
      .waitFor({ timeout: TIMEOUT_MS });
    if (
      await card
        .getByRole('link', { name: 'Go to My scenarios' })
        .isVisible()
        .catch(() => false)
    ) {
      throw new Error('tampered protected media produced a completed Scenario import');
    }

    log('→ restoring ciphertext, adding media and provenance, then playing from a Blob URL…');
    writeFileSync(finalChunkFile, originalFinalChunk);
    await card.getByRole('button', { name: 'Add to My scenarios' }).click();
    await card.getByRole('link', { name: 'Go to My scenarios' }).waitFor({ timeout: TIMEOUT_MS });
    await assertAssetStored(page, hash, media.size, 'video/webm');
    await assertAssetStored(page, coverHash, cover.size, 'image/png');
    await assertPasswordAbsent(page, consoleMessages);
    await assertMobile(page);
    await card.getByRole('link', { name: 'Play saved copy' }).click();
    await page.waitForURL(
      (url) => /^\/player\/?$/.test(url.pathname) && url.searchParams.has('id'),
      { timeout: TIMEOUT_MS }
    );
    await page.waitForTimeout(2_000);
    await assertAssetStored(page, hash, media.size, 'video/webm');
    await assertAssetStored(page, coverHash, cover.size, 'image/png');
    const directResolution = await page.evaluate(
      async ({ expectedHash, expectedCoverRef }) => {
        const store = await import('/src/lib/assets/assetStore.ts');
        const covers = await import('/src/lib/assets/cover.ts');
        const blob = await store.getAsset(expectedHash);
        const url = await store.assetObjectUrl(expectedHash);
        const resolvedCover = await covers.resolveCoverImage(expectedCoverRef);
        if (url) URL.revokeObjectURL(url);
        resolvedCover?.revoke();
        return {
          blobSize: blob?.size ?? null,
          urlKind: url?.split(':', 1)[0] ?? null,
          coverType: resolvedCover?.type ?? null,
        };
      },
      { expectedHash: hash, expectedCoverRef: coverRef }
    );
    if (
      directResolution.blobSize !== media.size ||
      directResolution.urlKind !== 'blob' ||
      directResolution.coverType !== 'image/png'
    ) {
      throw new Error(
        `direct protected asset resolution failed: ${JSON.stringify(directResolution)}`
      );
    }
    try {
      await page.waitForFunction(
        () =>
          Array.from(document.querySelectorAll('video')).some((video) =>
            video.src.startsWith('blob:')
          ),
        undefined,
        { timeout: TIMEOUT_MS }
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
        `saved protected media did not resolve to a Blob URL; state=${JSON.stringify(playbackState)}; console=${consoleErrors.join(' | ')}`,
        { cause: error }
      );
    }
    await assertPasswordAbsent(page, consoleMessages);

    const requestedChunks = requests.filter((path) => path.startsWith(mediaRequestPrefix));
    if (requestedChunks.length < asset.chunkCount * 2) {
      throw new Error(
        'protected-media E2E did not retrieve every chunk across tamper and success runs'
      );
    }
    if (consoleErrors.length > 0) {
      throw new Error(`browser console errors: ${consoleErrors.join(' | ')}`);
    }

    log('');
    log('========================================================================');
    log(
      'PROTECTED MEDIA E2E — GREEN: signed v3 source → no media/cover prefetch → tamper refusal →'
    );
    log('bounded chunk transfer → asset/cover/provenance commit → Add → Blob URL playback →');
    log('375px, with no password in URL, storage, OPFS names, or browser console.');
    log('========================================================================');
  } finally {
    await context.close();
    await browser.close();
    harness.stop();
    staticServer.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('✗ PROTECTED MEDIA E2E FAILED:', error);
  process.exitCode = 1;
});
