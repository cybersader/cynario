/**
 * Screenshot capture for the mobile beginning-page design review
 * (dd-2026-07-12) — the THREE live Scenes-tab landing variants (Notebook /
 * Cards / Outline, `settings.mobileLandingVariant`), each in light AND dark,
 * at the 390px profile (iPhone-13-class — the median modern width). Frames
 * are committed to the repo (not gitignored) so the owner can review them as
 * images alongside A/B-ing the real app on a phone.
 *
 * Output: design-review/mobile-landing-variants/{a,b,c}-{light,dark}.png
 *
 *   bun scripts/capture-mobile-landing-variants.ts
 *   bun scripts/capture-mobile-landing-variants.ts --url http://localhost:4321
 */

import { chromium } from 'playwright';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const PORT = Number(flag('port') ?? 4351);
const EXTERNAL_URL = flag('url');

const OUT_DIR = path.join(process.cwd(), 'design-review', 'mobile-landing-variants');
fs.mkdirSync(OUT_DIR, { recursive: true });

const VARIANTS = ['a', 'b', 'c'] as const;
const THEMES = ['light', 'dark'] as const;

async function main(): Promise<void> {
  const server = createDevServerHarness({ port: PORT, externalUrl: EXTERNAL_URL });
  await server.start();

  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    });
    const page = await context.newPage();

    for (const theme of THEMES) {
      for (const variant of VARIANTS) {
        await page.goto(`${server.baseUrl}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
        await page.evaluate(
          ({ v, t }) => {
            try {
              const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
              localStorage.setItem(
                'cynario_settings',
                JSON.stringify({ ...existing, mobileMode: 'lite', mobileLandingVariant: v })
              );
              localStorage.setItem('cynario_theme', t);
            } catch {
              /* best-effort */
            }
          },
          { v: variant, t: theme }
        );
        await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
        await page.waitForTimeout(600); // let fonts/layout settle

        const file = path.join(OUT_DIR, `${variant}-${theme}.png`);
        await page.screenshot({ path: file, fullPage: false });
        console.log(`✓ ${path.relative(process.cwd(), file)}`);
      }
    }

    await context.close();
  } finally {
    await browser.close();
    server.stop();
  }
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
