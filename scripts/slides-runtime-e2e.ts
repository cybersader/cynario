import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { JSDOM } from 'jsdom';
import { SLIDES_RUNTIME_ASSETS } from '../src/lib/slides/revealAssets.generated.ts';

// Surface projection and the sanitizer require an inert DOM while building the fixtures.
const dom = new JSDOM('');
for (const key of ['window', 'document', 'DOMParser'] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
const { parseDeck } = await import('../src/lib/slides/parseDeck.ts');
const { renderDeckHtml, renderDeckSurfaceHtml } = await import('../src/lib/slides/renderDeck.ts');
const root = resolve(import.meta.dirname, '..');
const appPolicy = /^\s*Content-Security-Policy:\s*(.+)$/m.exec(
  readFileSync(resolve(root, 'public/_headers'), 'utf8')
)?.[1];
const packagePolicy = /content="(default-src[^"\n]+)"/.exec(
  readFileSync(resolve(root, 'public/scorm12-runtime/index.html'), 'utf8')
)?.[1];
assert.ok(appPolicy);
assert.ok(packagePolicy);

const files = new Set(Object.values(SLIDES_RUNTIME_ASSETS));
const deck = parseDeck(
  '# First surface\n\n<p data-step="1" data-motion="rise">Checkpoint</p>\n\n---\n\n# Second surface'
);
const diagram = parseDeck(
  '# First surface\n\n<svg width="1600" height="900" viewBox="0 0 1600 900" role="img" aria-label="Synthetic diagram"><rect data-step="1" data-motion="pop" width="1600" height="900" fill="blue"/></svg>'
);
const documents = new Map<string, { html: string; policy: string }>();
for (const [base, policy] of [
  ['app', appPolicy],
  ['package', packagePolicy],
] as const) {
  // The app build uses /, while the offline package is built with Vite base ./.
  process.env.BASE_URL = base === 'app' ? '/' : './';
  for (const kind of ['deck', 'ordinary', 'facilitated', 'briefing', 'graphic'] as const) {
    const external = kind === 'deck' || kind === 'ordinary' || kind === 'graphic';
    const opts = {
      transition: 'zoom',
      embedded: false,
      runtimeDelivery: external ? ('external' as const) : ('inline' as const),
    };
    const srcdoc =
      kind === 'deck'
        ? renderDeckHtml(deck, opts)
        : renderDeckSurfaceHtml(
            kind === 'graphic' ? diagram : deck,
            { horizontal: 0, vertical: 0, step: 1 },
            {
              ...opts,
              animateStep: true,
              surfacePolicy: external ? 'ordinary' : 'facilitated',
              theme: kind === 'briefing' || kind === 'graphic' ? 'briefing-v1' : 'black',
            }
          );
    if (external) assert.doesNotMatch(srcdoc, /<style\b|<script(?!\s+src=)/i);
    else assert.doesNotMatch(srcdoc, /<(?:script|link)[^>]+(?:src|href)=/i);
    const attribute = srcdoc.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    documents.set(`/${base}/${kind}.html`, {
      html: `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><iframe title="Slides" sandbox="allow-scripts" width="1000" height="650" srcdoc="${attribute}"></iframe></body></html>`,
      policy,
    });
  }
}

dom.window.close();
for (const key of ['window', 'document', 'DOMParser']) Reflect.deleteProperty(globalThis, key);

const server = createServer((request, response) => {
  const path = request.url ?? '';
  const document = documents.get(path);
  if (document) {
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': document.policy,
    });
    response.end(document.html);
    return;
  }
  const match = /^\/(package\/)?runtime\/(slides-[A-Za-z0-9_-]+\.(js|css))$/.exec(path);
  if (
    match &&
    files.has(match[2] as (typeof SLIDES_RUNTIME_ASSETS)[keyof typeof SLIDES_RUNTIME_ASSETS])
  ) {
    const directory = match[1] ? 'public/scorm12-runtime/runtime' : 'public/runtime';
    response.writeHead(200, {
      'Content-Type': match[3] === 'js' ? 'text/javascript' : 'text/css',
    });
    response.end(readFileSync(resolve(root, directory, match[2])));
    return;
  }
  response.writeHead(404);
  response.end();
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  for (const path of documents.keys()) {
    const page = await browser.newPage();
    const failures: string[] = [];
    const requests: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') failures.push(message.text());
    });
    page.on('pageerror', (error) => failures.push(error.message));
    page.on('requestfailed', (request) =>
      failures.push(`${request.url()}: ${request.failure()?.errorText}`)
    );
    page.on('request', (request) => requests.push(request.url()));
    await page.goto(`${origin}${path}`);
    const frame = page.frameLocator('iframe');
    try {
      await frame.locator('.reveal.ready').waitFor({ timeout: 15000 });
    } catch (error) {
      assert.deepEqual(failures, [], `Runtime diagnostics for ${path}`);
      throw error;
    }
    const state = await frame.locator('html').evaluate(() => {
      const reveal = (
        window as typeof window & {
          Reveal: { isReady(): boolean; getConfig(): Record<string, unknown> };
        }
      ).Reveal;
      return {
        ready: reveal.isReady(),
        config: reveal.getConfig(),
        sections: document.querySelectorAll('.slides > section').length,
        text: document.body.textContent,
      };
    });
    assert.equal(state.ready, true);
    assert.equal(state.config.transition, 'zoom');
    assert.equal(state.config.embedded, false);
    assert.equal(state.config.scrollActivationWidth, null);
    assert.equal(state.config.controls, path.includes('/deck.'));
    assert.equal(state.sections, path.includes('/deck.') ? 2 : 1);
    assert.ok(state.text?.includes('First surface'));
    if (!path.includes('/deck.')) {
      assert.equal(
        await frame
          .locator('[data-cynario-enter]')
          .evaluate((el) => getComputedStyle(el).animationName),
        path.includes('/graphic.') ? 'cy-pop' : 'cy-rise'
      );
    }
    if (path.includes('/graphic.')) {
      const svg = frame.getByRole('group', { name: 'Synthetic diagram' });
      const iframe = page.locator('iframe');
      const resize = (h: number) =>
        iframe.evaluate((el, height) => el.setAttribute('height', String(height)), h);
      await resize(420);
      await frame.locator('html[data-slide-overflow]').waitFor();
      const natural = await svg.evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(natural > 0);
      assert.ok(await svg.evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
      assert.equal(
        await svg.getAttribute('data-slide-fit-media'),
        null,
        'Large overflow stays scrollable'
      );
      await resize(580);
      await frame.locator('[data-slide-fit-media]').waitFor();
      await frame.locator('html[data-slide-overflow]').waitFor({ state: 'detached' });
      const fitted = await svg.evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(
        fitted < natural && fitted >= natural * 0.75,
        `Expected bounded shrink: ${fitted} from ${natural}`
      );
      await resize(850);
      await frame.locator('[data-slide-fit-media]').waitFor({ state: 'detached' });
      assert.ok((await svg.evaluate((el) => el.getBoundingClientRect().height)) >= natural);
    }
    assert.deepEqual(failures, []);
    assert.ok(requests.every((url) => url.startsWith(`${origin}/`)));
    const resources = requests.filter((url) => url !== `${origin}${path}`);
    const external =
      path.includes('/deck.') || path.includes('/ordinary.') || path.includes('/graphic.');
    if (external) {
      assert.equal(resources.length, path.includes('/deck.') ? 6 : 5);
      assert.ok(resources.every((url) => /\/runtime\/slides-/.test(url)));
    } else {
      assert.deepEqual(resources, [], 'Facilitated Slides must make zero resource requests');
    }
    if (path.includes('/graphic.')) {
      const host = page.locator('iframe');
      const body = frame.locator('[data-slide-content]');
      const settle = () =>
        body.evaluate(async () => {
          for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        });
      const resize = async (height: number) => {
        await host.evaluate((el, h) => el.setAttribute('height', String(h)), height);
        await settle();
      };
      await body.evaluate((el) => {
        el.innerHTML = '<svg width="100%" height="200" viewBox="0 0 100 100"></svg>';
      });
      await resize(800);
      assert.equal(
        await body.locator('svg').evaluate((el) => el.getBoundingClientRect().height),
        200
      );
      const resizeForSmallOverflow = async () => {
        await resize(160);
        const natural = await frame
          .locator('[data-slide-scroll]')
          .evaluate((el) => el.scrollHeight);
        await resize(natural - 20);
      };
      await body.evaluate((el) => {
        el.innerHTML =
          '<svg width="1600" height="900" viewBox="0 0 1600 900" transform="scale(0.5)"></svg>';
      });
      await resize(820);
      const transformed = body.locator('svg');
      const capped = await transformed.boundingBox();
      assert.ok(capped && capped.width > 0 && capped.width < 800);
      assert.ok(
        Math.abs(capped.height - (capped.width * 9) / 16) < 0.1,
        `Width cap applied the transform twice: ${JSON.stringify(capped)}`
      );
      assert.equal(await transformed.getAttribute('data-slide-fit-media'), null);
      await resizeForSmallOverflow();
      assert.notEqual(await transformed.getAttribute('data-slide-fit-media'), null);
      const shrunk = await transformed.boundingBox();
      assert.ok(
        shrunk && shrunk.height < capped.height && shrunk.height >= capped.height * 0.75,
        'Fit shrinks the layout box by at most a quarter before applying the transform'
      );
      assert.ok(Math.abs(shrunk.height - (shrunk.width * 9) / 16) < 0.1);
      await body.evaluate((el) => {
        el.innerHTML =
          '<p><svg width="300" height="240" viewBox="0 0 300 240"></svg> <svg width="300" height="240" viewBox="0 0 300 240"></svg></p>';
      });
      await resizeForSmallOverflow();
      const pair = await body.locator('svg').evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top, height: r.height, width: r.width };
        })
      );
      assert.deepEqual(pair[0], pair[1], 'Side-by-side peers remain inline at their natural sizes');
      assert.equal(pair[0].height, 240);
      assert.equal(
        await body.locator('[data-slide-fit-media]').count(),
        0,
        'No benefit from shrinking one peer'
      );
      await body.evaluate(async (el) => {
        const img = new Image(300, 240);
        img.src = document.createElement('canvas').toDataURL('image/png');
        await img.decode();
        el.replaceChildren(img);
      });
      await resizeForSmallOverflow();
      const raster = await body.locator('img[data-slide-fit-media]').boundingBox();
      assert.ok(raster && raster.height < 240 && raster.height >= 180);
      assert.ok(
        Math.abs(raster.width / raster.height - 300 / 240) < 0.001,
        'Explicit raster dimensions scale together'
      );
      assert.deepEqual(failures, []);
    }
    await page.close();
    console.log(
      `PASS ${path}: Reveal ready under unchanged CSP, opaque sandbox, ${external ? 'local runtime files' : 'zero resource requests'}`
    );
  }
} finally {
  await browser.close();
  await new Promise<void>((done, fail) => server.close((error) => (error ? fail(error) : done())));
}
