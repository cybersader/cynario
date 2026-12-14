// Render the social preview card (og:image) from scripts/og-image/template.html
// to public/og-image.png at 1200x630. Run after editing the template:
//   bun scripts/render-og-image.ts
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const template = new URL('./og-image/template.html', import.meta.url);
const output = fileURLToPath(new URL('../public/og-image.png', import.meta.url));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(template.href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: output, type: 'png' });
  console.log(`Wrote ${output}`);
} finally {
  await browser.close();
}
