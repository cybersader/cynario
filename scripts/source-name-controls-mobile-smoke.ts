import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';

const args = process.argv.slice(2);
const valueAfter = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const port = Number(valueAfter('port') ?? 4337);
const externalUrl = valueAfter('url');
const server = createDevServerHarness({ port, externalUrl });

const longName = 'W'.repeat(200);
const fixtureSources = [
  { id: 'mobile-long-name', name: longName, trust: 'community', bundledEntries: [] },
  {
    id: 'mobile-key',
    name: 'Verification fixture',
    sourceKind: 'marketplace',
    trust: 'community',
    trusted: false,
    url: 'https://source-name.test/index.json',
  },
  {
    id: 'mobile-set-name',
    name: 'Publisher fallback one',
    sourceKind: 'marketplace',
    trust: 'community',
    trusted: false,
    bundledEntries: [],
  },
  {
    id: 'mobile-edit-name',
    name: 'Publisher fallback two',
    localAlias: 'Existing local name',
    sourceKind: 'marketplace',
    trust: 'community',
    trusted: false,
    bundledEntries: [],
  },
  {
    id: 'mobile-open-name',
    name: 'Publisher fallback three',
    localAlias: 'Open local name',
    sourceKind: 'marketplace',
    trust: 'community',
    trusted: false,
    bundledEntries: [],
  },
];

async function main(): Promise<void> {
  await server.start();
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });

  try {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    await page.route('https://source-name.test/**', (route) =>
      route.fulfill({ json: { entries: [] } })
    );
    await page.goto(server.baseUrl, { waitUntil: 'networkidle', timeout: 45_000 });
    await page.evaluate((sources) => {
      localStorage.setItem('cynario_marketplace_sources', JSON.stringify(sources));
    }, fixtureSources);
    await page.goto(`${server.baseUrl}/marketplace/sources`, {
      waitUntil: 'networkidle',
      timeout: 45_000,
    });
    await page
      .locator('[data-source-row="mobile-set-name"] [data-source-name-control="toggle"]')
      .waitFor();
    for (const [id, expected] of [
      ['examples', 'Ships with the app'],
      ['mobile-key', 'Source origin'],
      ['mobile-set-name', 'File fingerprints and publisher signatures'],
    ]) {
      const row = page.locator(`[data-source-row="${id}"]`);
      const toggle = row.locator(':scope > details > summary');
      await toggle.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const box = await toggle.boundingBox();
      if (!box) throw new Error(`Missing Details for ${id}`);
      const click = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      const content = row.getByText(expected, { exact: false });
      await click();
      await content.waitFor({ state: 'visible' });
      // Reuse the coordinates: locating the summary again would mask a moving hit target.
      await click();
      await content.waitFor({ state: 'hidden' });
      await toggle.press('Enter');
      await content.waitFor({ state: 'visible' });
      await toggle.press('Space');
      await content.waitFor({ state: 'hidden' });
    }
    await page
      .locator('[data-source-row="mobile-open-name"] [data-source-name-control="toggle"]')
      .click();

    await page.getByLabel('Details for Verification fixture', { exact: true }).click();
    const verification = page.locator(
      '[data-source-row="mobile-key"] [data-source-name-control="publisher-verification"]'
    );
    if (!(await verification.isVisible()))
      throw new Error('URL source must expose publisher verification in Details');
    const result = await page.evaluate(() => {
      const minimum = 44;
      const controls = Array.from(
        document.querySelectorAll<HTMLElement>('[data-source-name-control]')
      )
        .filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            rect.width > 0 &&
            rect.height > 0
          );
        })
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            label:
              element.getAttribute('aria-label') ??
              element.textContent?.trim().replace(/\s+/g, ' ') ??
              '',
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
          };
        });
      const requiredLabels = [
        'Rename Publisher fallback one on this device',
        'Rename Existing local name on this device',
        'Use original name',
        'Save',
        'Cancel',
        'Advanced publisher verification',
      ];
      const missing = requiredLabels.filter(
        (label) => !controls.some((control) => control.label === label)
      );
      const undersized = controls.filter(
        (control) => control.width < minimum - 0.5 || control.height < minimum - 0.5
      );
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      return {
        coarsePointer: matchMedia('(pointer: coarse)').matches,
        controls,
        missing,
        undersized,
        overflow,
      };
    });

    if (!result.coarsePointer) {
      throw new Error('375px browser context did not activate coarse-pointer styles');
    }
    if (result.missing.length > 0) {
      throw new Error(`missing source-name controls: ${result.missing.join(', ')}`);
    }
    if (result.undersized.length > 0) {
      throw new Error(
        `source-name controls below 44px: ${result.undersized
          .map((control) => `${control.label} (${control.width}x${control.height})`)
          .join(', ')}`
      );
    }
    if (result.overflow > 2) {
      throw new Error(`source manager overflows the 375px viewport by ${result.overflow}px`);
    }

    const retry = page
      .locator('[data-source-row="mobile-key"]')
      .getByRole('button', { name: 'Retry', exact: true });
    const retryLines = await retry.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((r) => r.top)).size;
    });
    if (retryLines !== 1) throw new Error(`Retry label wraps across ${retryLines} lines`);
    console.log(
      `PASS: ${result.controls.length} source-name controls are at least 44x44px at 375px with no horizontal overflow.`
    );
    await page.getByRole('button', { name: 'More actions for Existing local name' }).click();
    await page.getByRole('menuitem', { name: 'Remove source' }).click();
    const dialog = page.getByRole('dialog', { name: 'Remove Existing local name?' });
    for (const name of ['Cancel', 'Remove source']) {
      const box = await dialog.getByRole('button', { name, exact: true }).boundingBox();
      if (!box || box.width < 44 || box.height < 44)
        throw new Error(`Undersized dialog button ${name}: ${JSON.stringify(box)}`);
    }
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    const longRow = page.locator('[data-source-row="mobile-long-name"]');
    const heading = longRow.getByRole('heading', { name: longName, exact: true });
    if (
      !(await heading.evaluate(
        (h) =>
          h.getBoundingClientRect().height <= 2 * parseFloat(getComputedStyle(h).lineHeight) + 1 &&
          h.scrollHeight > h.clientHeight
      ))
    )
      throw new Error('Long source heading is not visually clamped to two lines');
    await longRow.getByLabel(`Details for ${longName}`, { exact: true }).click();
    if (!(await longRow.locator('.panel').getByText(longName, { exact: false }).isVisible()))
      throw new Error('Full source name not visible in Details');
    await longRow.getByRole('button', { name: `More actions for ${longName}` }).click();
    await longRow.getByRole('menuitem', { name: 'Remove source' }).click();
    await page.getByRole('dialog', { name: `Remove ${longName}?`, exact: true }).waitFor();
    await context.close();
  } finally {
    await browser.close();
    server.stop();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  server.stop();
  process.exit(1);
});
