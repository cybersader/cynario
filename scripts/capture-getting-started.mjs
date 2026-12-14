// From the repository root: node scripts/capture-getting-started.mjs
import './generate-reveal-assets.mjs'; // Same prerequisite as the Builder dev server.
import { dev } from 'astro';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import scenario from './fixtures/first-response.scenario.json' with { type: 'json' };

const server = await dev({ server: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      deviceScaleFactor: 2,
      colorScheme: 'light',
      reducedMotion: 'reduce',
    });
    await page.addInitScript((example) => {
      localStorage.setItem('cynario_scenario_index', JSON.stringify([example.id]));
      localStorage.setItem(`cynario_scenario_${example.id}`, JSON.stringify(example));
    }, scenario);
    await page.goto(`http://127.0.0.1:${server.address.port}/builder?id=${scenario.id}`);
    const nodes = page.locator('.svelte-flow__node');
    await nodes.nth(2).waitFor();
    await page.locator('.svelte-flow__edge-path').nth(1).waitFor();
    await page.evaluate(() => document.fonts.ready);
    // The initial fit-to-view animation must finish before measuring the graph.
    await nodes.first().waitFor({ state: 'visible' });
    await nodes.first().click({ trial: true });
    const clip = await nodes.evaluateAll((elements) => {
      const boxes = elements.map((node) => node.getBoundingClientRect());
      const x = Math.floor(Math.min(...boxes.map((r) => r.left))) - 16;
      const y = Math.floor(Math.min(...boxes.map((r) => r.top))) - 16;
      return {
        x,
        y,
        width: Math.ceil(Math.max(...boxes.map((r) => r.right))) - x + 16,
        height: Math.ceil(Math.max(...boxes.map((r) => r.bottom))) - y + 16,
      };
    });
    console.log(
      'Node rectangles in output pixels:',
      await nodes.evaluateAll(
        (els, clip) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return {
              id: el.dataset.id,
              x: Math.round((r.x - clip.x) * devicePixelRatio),
              y: Math.round((r.y - clip.y) * devicePixelRatio),
              width: Math.round(r.width * devicePixelRatio),
              height: Math.round(r.height * devicePixelRatio),
            };
          }),
        clip
      )
    );
    await page.mouse.move(0, 0);
    const capture = await page.screenshot({ clip, animations: 'disabled' });
    await mkdir('public/guide-images', { recursive: true });
    await sharp(capture)
      .png({ palette: true, compressionLevel: 9 })
      .toFile('public/guide-images/first-branch.png');
  } finally {
    await browser.close();
  }
} finally {
  await server.stop();
}
