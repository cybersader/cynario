// Desktop Player proof: every presentation-software key (and the on-screen Next and
// Previous buttons) reveals the next build step before it changes slide, and every
// back key hides the latest step first, like PowerPoint, Keynote and Google Slides.
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const PORT = 4427;
const TIMEOUT_MS = 60_000;
const SCENARIO_ID = 'slides-step-keys-browser-proof';
const harness = createDevServerHarness({ port: PORT });

const fixture: Scenario = {
  id: SCENARIO_ID,
  version: '3',
  startNodeId: 'deck',
  meta: {
    title: 'Slides step keys proof',
    created: '2026-11-30T00:00:00.000Z',
    modified: '2026-11-30T00:00:00.000Z',
  },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'deck',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Deck',
        content: [
          '# Build slide',
          '',
          '<p class="fragment">Build one</p>',
          '<p class="fragment">Build two</p>',
          '<p class="fragment">Build three</p>',
          '',
          '---',
          '',
          '# Second slide',
          '',
          '---',
          '',
          '# Third slide',
        ].join('\n'),
        sceneMode: 'slides',
        outputs: [{ id: 'done', type: 'button', label: 'Done' }],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 100, y: 0 },
      data: { title: 'End', content: 'End.', outputs: [] },
    },
  ],
  edges: [{ id: 'done-edge', source: 'deck', sourceHandle: 'done', target: 'end' }],
};

const BUILDS = ['Build one', 'Build two', 'Build three'];
const FORWARD = ['ArrowRight', 'ArrowDown', 'PageDown', 'Space', 'Enter', 'n', 'button'];
const BACK = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Shift+Space', 'Backspace', 'p', 'button'];

interface View {
  slide: string;
  builds: number;
}

/** Reads the visible slide through Playwright, since the slide frame is opaque to the page. */
async function readView(page: Page): Promise<{ title: string; text: string } | null> {
  const frames = page.locator('iframe[data-host-controlled]');
  if ((await frames.count()) !== 1) return null;
  const frame = frames.first();
  const title = (await frame.getAttribute('title')) ?? '';
  const body = frame.contentFrame().locator('body');
  if (!(await frame.contentFrame().locator('.reveal.ready').count())) return null;
  return { title, text: await body.innerText({ timeout: 1_000 }) };
}

/** Waits for the host to show exactly the expected slide and step. */
async function expectView(page: Page, want: View, label: string): Promise<void> {
  const ordinal = want.slide === 'Build slide' ? 1 : want.slide === 'Second slide' ? 2 : 3;
  let seen: unknown = null;
  const deadline = Date.now() + 10_000;
  for (;;) {
    const view = await readView(page).catch(() => null);
    seen = view;
    if (
      view &&
      view.title === `Slide ${ordinal} of 3` &&
      view.text.toLowerCase().includes(want.slide.toLowerCase()) &&
      BUILDS.filter((b) => view.text.includes(b)).length === want.builds
    )
      break;
    if (Date.now() > deadline)
      throw new Error(`${label}: expected ${JSON.stringify(want)}, saw ${JSON.stringify(seen)}`);
    await page.waitForTimeout(100);
  }
  if (want.slide === 'Build slide')
    assert.equal(
      await page.getByText(`Step ${want.builds + 1} of 4`, { exact: true }).count(),
      1,
      `${label}: step indicator`
    );
}

async function press(page: Page, key: string, forward: boolean): Promise<void> {
  if (key === 'button')
    await page
      .getByRole('button', { name: forward ? 'Next slide' : 'Previous slide', exact: true })
      .click();
  else await page.keyboard.press(key);
}

async function verify(browser: Browser): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript((scenario) => {
    try {
      localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
    } catch {
      // The init script also runs against Chromium's initial opaque document.
    }
  }, fixture);
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  await page.goto(`${harness.baseUrl}/player?id=${encodeURIComponent(SCENARIO_ID)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  const stage = page.locator('[data-slides-stage]');
  await stage.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await expectView(page, { slide: 'Build slide', builds: 0 }, 'start');

  for (let i = 0; i < FORWARD.length; i++) {
    const fwd = FORWARD[i];
    const back = BACK[i];
    // Start each round from the slide itself, as a presenter or clicker would.
    if (fwd !== 'button') await stage.focus();
    for (let n = 1; n <= BUILDS.length; n++) {
      await press(page, fwd, true);
      await expectView(page, { slide: 'Build slide', builds: n }, `${fwd} #${n}`);
    }
    await press(page, fwd, true);
    await expectView(page, { slide: 'Second slide', builds: 0 }, `${fwd} past the last step`);

    // Back lands on the build slide fully revealed, then hides one step at a time.
    await press(page, back, false);
    await expectView(page, { slide: 'Build slide', builds: 3 }, `${back} onto the build slide`);
    for (let n = 2; n >= 0; n--) {
      await press(page, back, false);
      await expectView(page, { slide: 'Build slide', builds: n }, `${back} to ${n}`);
    }
    console.log(`  ✓ ${fwd} steps forward, ${back} steps back`);
  }

  // Escape stays an ordinary key: no movement.
  await stage.focus();
  await page.keyboard.press('Escape');
  await expectView(page, { slide: 'Build slide', builds: 0 }, 'Escape');

  assert.deepEqual(failures, []);
  await context.close();
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  await verify(browser);
  console.log('✓ Slides step keys browser checkpoint passed.');
} finally {
  await browser?.close();
  harness.stop();
}
