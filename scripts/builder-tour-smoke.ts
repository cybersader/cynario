/**
 * Builder walkthrough smoke — proves the guided-do is usable through real
 * author actions instead of merely registering anchors and predicates.
 *
 *   bun run test:tour
 *   bun scripts/builder-tour-smoke.ts --url http://127.0.0.1:4321
 */
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/desktopSmoke.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const harness = createDevServerHarness({
  port: Number(flag('port') ?? 4351),
  externalUrl: flag('url'),
  keepServer: hasFlag('keep-server'),
});
const BASE_URL = harness.baseUrl;
const WIDTHS = [1280, 900, 700] as const;

async function actionable(locator: Locator, label: string): Promise<void> {
  await locator.waitFor({ state: 'visible', timeout: 8000 });
  const box = await locator.boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error(`${label} is not actionable (${box?.width ?? 0}×${box?.height ?? 0})`);
  }
}

async function waitForTourCopy(page: Page, copy: RegExp): Promise<void> {
  await page
    .getByRole('dialog', { name: 'Builder tour' })
    .getByText(copy)
    .waitFor({ state: 'visible', timeout: 8000 });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (text.includes('Failed to load resource')) return;
    if (!isIgnoredConsole(text)) errors.push(`console: ${text}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && !isIgnoredResource(response.url())) {
      errors.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
  return errors;
}

async function enterTour(page: Page, width: number): Promise<void> {
  const welcome = page.getByText(/Let's build a tiny scenario together/);
  if (await welcome.isVisible().catch(() => false)) return;

  if (width >= 768) throw new Error('first-run walkthrough did not auto-start');

  // The narrow default is the Lightweight reader, which has no canvas anchors.
  // Replay must hand off to the Full editor before the tour starts.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: 'Replay tour', exact: true }).click();
  await welcome.waitFor({ state: 'visible', timeout: 8000 });
}

async function runJourney(browser: Browser, width: number): Promise<void> {
  const context: BrowserContext = await browser.newContext({ viewport: { width, height: 820 } });
  const page = await context.newPage();
  const errors = watchErrors(page);
  let popup: Page | null = null;

  try {
    await page.goto(`${BASE_URL}/builder?new=1`, { waitUntil: 'networkidle', timeout: 45_000 });
    await enterTour(page, width);

    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await waitForTourCopy(page, /Everything in Cynario is a scene/);
    const startNode = page.locator('.svelte-flow__node').filter({ hasText: 'Start' }).first();
    await actionable(startNode, 'Start Scene');
    await startNode.dblclick();

    await waitForTourCopy(page, /Type what the learner reads/);
    const editor = page.locator('[data-testid="scene-prose-editor"] .cm-content').first();
    await actionable(editor, 'Scene editor');
    await editor.click();
    await page.keyboard.type('A suspicious request arrives.');

    await waitForTourCopy(page, /Press \+ Add path here/);
    const addPath = page.locator('[data-tour="add-path"]').first();
    await actionable(addPath, '+ Add path');
    await addPath.click();

    await waitForTourCopy(page, /point your choice at a new scene/);
    const connect = page.locator('[data-tour="connect-choice"]').first();
    await actionable(connect, 'connect choice');
    await connect.click();
    const newScene = page.getByRole('button', { name: /New scene/ }).last();
    await actionable(newScene, 'New scene target');
    await newScene.click();

    await waitForTourCopy(page, /Play just this scene/);
    const testScene = page.locator('[data-tour="test-scene"]').first();
    await actionable(testScene, 'Test this scene');
    await testScene.click();
    const launch = page.getByRole('button', { name: 'Launch test' });
    await actionable(launch, 'Launch test');
    const popupPromise = context.waitForEvent('page', { timeout: 8000 }).catch(() => null);
    await launch.click();
    popup = await popupPromise;

    await waitForTourCopy(page, /That's the whole loop/);
    if (!popup) throw new Error('Launch test did not open the ephemeral Player');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    if (await page.getByRole('dialog', { name: 'Builder tour' }).count()) {
      throw new Error('Done did not close the walkthrough');
    }
    if (errors.length) throw new Error(errors.join('\n'));

    console.log(`  ✓ ${width}px — complete real-click walkthrough`);
  } finally {
    await popup?.close().catch(() => {});
    await context.close();
  }
}

async function warm(browser: Browser): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 45_000 });
  await page.waitForTimeout(800);
  await context.close();
}

async function main(): Promise<void> {
  await harness.start();
  const browser: Browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  try {
    console.log('BUILDER WALKTHROUGH SMOKE');
    await warm(browser);
    for (const width of WIDTHS) await runJourney(browser, width);
    console.log('✓ GREEN — the walkthrough completes at every supported width.');
  } finally {
    await browser.close();
    harness.stop();
  }
}

main().catch((error) => {
  console.error('✗ BUILDER WALKTHROUGH FAILED');
  console.error(error instanceof Error ? error.stack : error);
  harness.stop();
  process.exit(1);
});
