import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const PORT = 4397;
const harness = createDevServerHarness({ port: PORT });
const BASE_URL = harness.baseUrl;

async function dismissOnboarding(page: Page): Promise<void> {
  try {
    await page.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2000 });
  } catch {
    // The tour only appears in a fresh Builder profile.
  }
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const builder = await context.newPage();

  await builder.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 45_000 });
  await dismissOnboarding(builder);

  const testButton = builder.getByRole('button', { name: 'Test scenario' });
  await testButton.waitFor({ state: 'visible', timeout: 15_000 });

  const firstPopupPromise = builder.waitForEvent('popup');
  await testButton.click();
  const firstPlayer = await firstPopupPromise;
  await firstPlayer.waitForLoadState('networkidle');

  const destination = firstPlayer.url();
  const nonce = new URL(destination).searchParams.get('testTicket');
  assert.ok(nonce, 'Builder test launch must include a ticket nonce');
  const storageKey = `cynario:player-test-ticket:${nonce}`;

  await firstPlayer.getByText('Test Mode', { exact: true }).waitFor({ state: 'visible' });
  assert.equal(
    await builder.evaluate((key) => sessionStorage.getItem(key), storageKey),
    null,
    'Builder must release its ticket after the first Player receives a clone'
  );
  await firstPlayer.close();

  const secondPopupPromise = builder.waitForEvent('popup');
  await builder.evaluate((url) => window.open(url, '_blank'), destination);
  const secondPlayer = await secondPopupPromise;
  await secondPlayer.waitForLoadState('networkidle');

  assert.equal(
    await secondPlayer.getByText('Test Mode', { exact: true }).count(),
    0,
    'Opening the identical URL again from the same Builder tab must use normal play'
  );
  await secondPlayer.getByRole('heading', { level: 1 }).waitFor({ state: 'visible' });

  await context.close();
  console.log('✓ Player test ticket is not replayable from the issuing Builder tab.');
} finally {
  await browser?.close();
  harness.stop();
}
