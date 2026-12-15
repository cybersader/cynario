/**
 * One-shot browser proof for the intent-gateway Share modal (owner-decided
 * 2026-08-02). Not a permanent gate — the permanent contracts live in
 * shareAffordance.render.test.ts and the collab E2Es. This script exists so
 * the owner can SEE the new flow: it walks gateway → copy → back → live →
 * start session → QR → fullscreen QR at desktop and 375px, light and dark,
 * asserting the load-bearing structure and saving screenshots to
 * .share-gateway-proof/.
 *
 * Usage: bun scripts/share-gateway-proof.ts [--url http://localhost:4321]
 */
import { chromium, type Page } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { createDevServerHarness } from '../src/lib/testing/devServer';

const OUT_DIR = path.join(process.cwd(), '.share-gateway-proof');
const externalUrl = (() => {
  const i = process.argv.indexOf('--url');
  return i >= 0 ? process.argv[i + 1] : undefined;
})();

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage: false });
}

async function dismissOnboardingTour(page: Page): Promise<void> {
  try {
    const skip = page.getByRole('button', { name: 'Skip and explore' });
    await skip.waitFor({ state: 'visible', timeout: 1500 });
    await skip.click({ timeout: 2000 });
  } catch {
    /* tour wasn't showing — nothing to dismiss */
  }
}

async function openShare(page: Page, mobile: boolean) {
  if (mobile) {
    // The 375px Lite shell reaches Share through the More tab.
    await page.getByRole('button', { name: 'More', exact: true }).first().click({ timeout: 8000 });
    await page.waitForTimeout(400);
  }
  await page.getByRole('button', { name: 'Share this scenario' }).first().click();
}

async function walk(page: Page, tag: string, width: number) {
  const mobile = width < 500;
  await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
  // Dev-only element-picker pill can overlay click points (same workaround the
  // capture scripts use).
  await page.addStyleTag({ content: '#__pkbar{display:none!important}' }).catch(() => undefined);
  if (mobile) {
    await page.getByRole('button', { name: 'More', exact: true }).first().waitFor({
      state: 'visible',
      timeout: 20_000,
    });
  } else {
    await page.getByPlaceholder('Scenario title...').waitFor({ state: 'visible', timeout: 20_000 });
  }
  await dismissOnboardingTour(page);

  // Open Share → gateway with exactly two intents.
  await openShare(page, mobile);
  const liveIntent = page.getByRole('button', { name: 'Work on this together, live' });
  const copyIntent = page.getByRole('button', { name: 'Send someone a copy' });
  await liveIntent.waitFor({ state: 'visible', timeout: 8000 });
  check(`[${tag}] gateway shows both intents`, await copyIntent.isVisible());
  check(
    `[${tag}] gateway does not pre-encrypt`,
    !(await page
      .getByLabel('Encrypted share link')
      .isVisible()
      .catch(() => false))
  );
  const dialog = page.getByRole('dialog', { name: 'Share this scenario' });
  const overflow = await dialog.evaluate(
    (el) => el.scrollWidth > el.clientWidth + 1 || document.body.scrollWidth > window.innerWidth + 1
  );
  check(`[${tag}] no horizontal overflow at ${width}px`, !overflow);
  await shot(page, `${tag}-1-gateway`);

  // Copy screen: encrypted link, file button, QR icon, prose behind a reveal.
  await copyIntent.click();
  await page.getByLabel('Encrypted share link').waitFor({ state: 'visible', timeout: 15_000 });
  check(
    `[${tag}] copy screen has the file action`,
    await page.getByRole('button', { name: /Download as a \.cynario file/ }).isVisible()
  );
  const reveal = page.locator('summary', { hasText: 'How this link works' });
  check(`[${tag}] security prose is behind a reveal`, await reveal.isVisible());
  await shot(page, `${tag}-2-copy`);

  // Snapshot QR on demand → fullscreen → Escape returns to the modal.
  const qrButton = page.getByRole('button', { name: 'Show QR code for this link' });
  if (await qrButton.isVisible().catch(() => false)) {
    await qrButton.click();
    const fsQr = page.getByRole('button', { name: 'Close fullscreen QR code' });
    await fsQr.waitFor({ state: 'visible', timeout: 5000 });
    const size = await fsQr.locator('img').evaluate((el) => el.getBoundingClientRect().width);
    check(
      `[${tag}] fullscreen snapshot QR is large`,
      size >= Math.min(width, 600) * 0.5,
      `${Math.round(size)}px`
    );
    await shot(page, `${tag}-3-copy-qr-fullscreen`);
    await page.keyboard.press('Escape');
    check(
      `[${tag}] Escape closes only the QR overlay`,
      await page.getByLabel('Encrypted share link').isVisible()
    );
  }

  // Back → gateway → live screen → start a session.
  await page.getByRole('button', { name: 'Back to share options' }).click();
  await liveIntent.waitFor({ state: 'visible', timeout: 5000 });
  await liveIntent.click();
  const startButton = page.getByRole('button', { name: 'Start live session' });
  await startButton.waitFor({ state: 'visible', timeout: 8000 });
  check(
    `[${tag}] pre-session live screen lists participants`,
    await page.getByRole('list', { name: 'Participants in this live session' }).isVisible()
  );
  await shot(page, `${tag}-4-live-idle`);

  await startButton.click();
  const liveQr = page.getByRole('button', { name: 'Show live session QR code fullscreen' });
  await liveQr.waitFor({ state: 'visible', timeout: 20_000 });
  check(
    `[${tag}] live link input present`,
    await page.getByRole('textbox', { name: 'Live session link', exact: true }).isVisible()
  );
  const liveUrl = await page
    .getByRole('textbox', { name: 'Live session link', exact: true })
    .inputValue();
  check(
    `[${tag}] live QR encodes the LIVE link (not the snapshot)`,
    /\/live#/.test(liveUrl),
    liveUrl.slice(0, 40)
  );
  await shot(page, `${tag}-5-live-session`);

  // Live QR fullscreen.
  await liveQr.click();
  const fsLive = page.getByRole('button', { name: 'Close fullscreen QR code' });
  await fsLive.waitFor({ state: 'visible', timeout: 5000 });
  await shot(page, `${tag}-6-live-qr-fullscreen`);
  await page.keyboard.press('Escape');

  // Close and reopen: with a session open, Share must SKIP the gateway.
  await page.keyboard.press('Escape');
  await openShare(page, mobile);
  await page
    .getByRole('textbox', { name: 'Live session link', exact: true })
    .waitFor({ state: 'visible', timeout: 8000 });
  check(
    `[${tag}] reopen with open session skips the gateway`,
    !(await liveIntent.isVisible().catch(() => false))
  );
  await shot(page, `${tag}-7-reopen-skips-gateway`);

  // End the session so the next walk starts clean.
  await page.getByRole('button', { name: 'End live session' }).click();
  await page.keyboard.press('Escape');
}

const server = createDevServerHarness({ port: 4329, externalUrl });
const BASE_URL = server.baseUrl;

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

await server.start();
const browser = await chromium.launch();
try {
  for (const [tag, width, dark] of [
    ['desktop-light', 1280, false],
    ['mobile-dark', 375, true],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width, height: width < 500 ? 812 : 800 },
      colorScheme: dark ? 'dark' : 'light',
      hasTouch: width < 500,
    });
    const page = await context.newPage();
    await walk(page, tag, width);
    await context.close();
  }
} finally {
  await browser.close();
  await server.stop();
}

console.log(
  failures === 0
    ? `\nAll checks passed. Screenshots: ${path.relative(process.cwd(), OUT_DIR)}/`
    : `\n${failures} check(s) FAILED. Screenshots: ${path.relative(process.cwd(), OUT_DIR)}/`
);
process.exit(failures === 0 ? 0 : 1);
