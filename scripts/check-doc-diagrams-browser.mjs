import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '..');
const docsSiteRoot = path.join(projectRoot, 'docs-site');
const port = Number(process.env.DOCS_DIAGRAM_PORT ?? 4537);
const externalBaseUrl = process.env.DOCS_BASE_URL;
const baseUrl = externalBaseUrl ?? `http://127.0.0.1:${port}/cynario`;
const route = `${baseUrl.replace(/\/$/u, '')}/architecture/logic-and-effects/`;
const failures = [];
let server;
let browser;

try {
  if (!externalBaseUrl) {
    const astroBin = path.join(docsSiteRoot, 'node_modules', '.bin', 'astro');
    server = spawn(astroBin, ['preview', '--host', '127.0.0.1', '--port', String(port)], {
      cwd: docsSiteRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForRoute(route, server);
  }

  browser = await chromium.launch({ headless: true });
  for (const width of [900, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const consoleErrors = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await page.goto(route, { waitUntil: 'networkidle' });
    const measurement = await page.evaluate(() => {
      const map = document.querySelector('.logic-effects-map');
      const content = document.querySelector('.logic-effect-node--content');
      const lines = document.querySelector('.logic-effects-map__lines');
      if (!(map instanceof HTMLElement) || !(content instanceof HTMLElement)) {
        return undefined;
      }

      const mapBounds = map.getBoundingClientRect();
      const contentBounds = content.getBoundingClientRect();
      return {
        map: {
          left: mapBounds.left,
          right: mapBounds.right,
          width: mapBounds.width,
          clientWidth: map.clientWidth,
          scrollWidth: map.scrollWidth,
        },
        content: {
          left: contentBounds.left,
          right: contentBounds.right,
          width: contentBounds.width,
        },
        columns: getComputedStyle(map).gridTemplateColumns,
        lineDisplay: lines ? getComputedStyle(lines).display : 'missing',
        overflow: getComputedStyle(map).overflow,
      };
    });

    if (!measurement) {
      failures.push(`${width}px: Logic & Effects diagram was not rendered`);
    } else {
      const tolerance = 1;
      if (
        measurement.content.left < measurement.map.left - tolerance ||
        measurement.content.right > measurement.map.right + tolerance
      ) {
        failures.push(
          `${width}px: Content node exceeds map bounds (${measurement.content.left.toFixed(1)}–${measurement.content.right.toFixed(1)} vs ${measurement.map.left.toFixed(1)}–${measurement.map.right.toFixed(1)})`
        );
      }
      if (measurement.map.scrollWidth > measurement.map.clientWidth + tolerance) {
        failures.push(
          `${width}px: map has horizontal overflow (${measurement.map.scrollWidth}px > ${measurement.map.clientWidth}px)`
        );
      }
      if (measurement.lineDisplay !== 'none') {
        failures.push(`${width}px: horizontal connector SVG remains visible in stacked layout`);
      }
      if (measurement.columns.trim().split(/\s+/u).length !== 1) {
        failures.push(`${width}px: expected stacked one-column layout, got ${measurement.columns}`);
      }
      if (measurement.overflow !== 'visible') {
        failures.push(`${width}px: semantic map content still relies on overflow clipping`);
      }
      console.log(`${width}px ${JSON.stringify(measurement)}`);
    }

    for (const error of consoleErrors) failures.push(`${width}px console error: ${error}`);
    await page.close();
  }
} finally {
  await browser?.close();
  if (server && server.exitCode === null) server.kill('SIGTERM');
}

if (failures.length > 0) {
  throw new Error(`Diagram browser check failed:\n- ${failures.join('\n- ')}`);
}

console.log('Diagram browser check passed at 900px and 1280px desktop viewports.');

async function waitForRoute(url, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Docs preview exited before becoming ready (code ${child.exitCode})`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The preview server has not started accepting connections yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for docs preview at ${url}`);
}
