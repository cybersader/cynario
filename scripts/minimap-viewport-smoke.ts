/** Desktop renderer regression. With the local dev server running: bun scripts/minimap-viewport-smoke.ts [port] */
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';

// Measure what fits in the panel, not the SVG's nominal viewBox. Chromium's
// fill hit-test knows the actual mask path, including its even-odd opening.
async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const panel = box('.svelte-flow__minimap');
    const marker = box('.svelte-flow__minimap-node');
    const mask = document.querySelector<SVGPathElement>('.svelte-flow__minimap-mask')!;
    const inverse = mask.getScreenCTM()!.inverse();
    const y = marker.y + marker.height / 2;
    const opening: number[] = [];
    for (let x = Math.ceil(panel.left + 1); x < panel.right - 1; x++) {
      if (!mask.isPointInFill(new DOMPoint(x, y).matrixTransform(inverse))) opening.push(x);
    }
    if (!opening.length || !marker.width) throw new Error('No measurable minimap opening or node');
    const node = box('.svelte-flow__node');
    const pane = box('.svelte-flow__pane');
    return {
      mapFraction: (marker.x + marker.width / 2 - opening[0]) / opening.length,
      canvasFraction: (node.x + node.width / 2 - pane.x) / pane.width,
      openingInNodeWidths: opening.length / marker.width,
    };
  });
}

const base = `http://127.0.0.1:${Number(process.argv[2] ?? 4321)}`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
  });
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort()
  );
  await page.goto(`${base}/builder?new=1`);
  await page.getByRole('button', { name: /Skip.*explore/i }).click();
  await page.locator('.svelte-flow__minimap-node').waitFor();
  const before = await measure(page);

  const pane = (await page.locator('.svelte-flow__pane').boundingBox())!;
  const x = pane.x + pane.width * 0.65,
    y = pane.y + pane.height * 0.25;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - pane.width * 0.2, y, { steps: 8 });
  await page.mouse.up();
  const panned = await measure(page);
  assert(
    panned.mapFraction < before.mapFraction - 0.15,
    'panning left must move the node left within the opening'
  );

  const priorWidth = (await page.locator('.svelte-flow__node').boundingBox())!.width;
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  // The control animates; wait for the canvas itself, independently of the mask.
  await page.waitForFunction(
    (width) =>
      document.querySelector('.svelte-flow__node')!.getBoundingClientRect().width > width * 1.15,
    priorWidth
  );
  const zoomed = await measure(page);
  assert(
    zoomed.openingInNodeWidths < panned.openingInNodeWidths * 0.9,
    'zooming in must show fewer node widths inside the opening'
  );
  for (const [phase, sample] of Object.entries({ before, panned, zoomed })) {
    console.log(phase, sample);
    assert(
      Math.abs(sample.mapFraction - sample.canvasFraction) < 0.025,
      `${phase}: visible opening must locate the node where the canvas does`
    );
  }
} finally {
  await browser.close();
}
