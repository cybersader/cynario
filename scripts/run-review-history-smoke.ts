// Local Chromium proof. RUN_REVIEW_URL may point to a loopback production preview.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';

import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';
import type { Scenario } from '../src/types/scenario';

const id = 'north-quay-run-review';
const sentinel = 'PRIVATE-DESK-NOTE-761';
const titleCanary = 'PRIVATE-TITLE-623';
const fixture: Scenario = {
  id,
  version: '3',
  startNodeId: 'desk',
  meta: {
    title: 'North Quay clinic outage',
    created: '2026-11-20T09:00:00.000Z',
    modified: '2026-11-20T09:00:00.000Z',
  },
  nodes: [
    {
      id: 'desk',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: `The waiting room {% if false %}${titleCanary}{% endif %}`,
        content: 'The scheduling desk is offline. Six patients are waiting to check in.',
        sceneMode: 'decision',
        presenterNotes: sentinel,
        outputs: [{ id: 'paper', type: 'button', label: 'Switch to paper intake', order: 0 }],
      },
    },
    {
      id: 'handoff',
      type: 'outcome',
      position: { x: 300, y: 0 },
      data: {
        title: 'Paper intake activated',
        content: 'The ward desk is accepting numbered paper forms.',
        sceneMode: 'decision',
        outputs: [],
      },
    },
  ],
  edges: [{ id: 'go', source: 'desk', sourceHandle: 'paper', target: 'handoff' }],
};
const externalUrl = process.env.RUN_REVIEW_URL;
if (externalUrl) assert.ok(['127.0.0.1', 'localhost'].includes(new URL(externalUrl).hostname));
const server = createDevServerHarness({ port: 4498, externalUrl, preview: true });
const dir = await mkdtemp('/tmp/cynario-review-proof-');
console.log(`Screenshots: ${dir}`);
try {
  await server.start();
  const browser = await chromium.launch({
    channel: 'chromium',
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const network: string[] = [];
    await ctx.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === server.baseUrl) return route.continue();
      network.push(route.request().url());
      return route.abort();
    });
    const presenter = await ctx.newPage();
    await presenter.goto(server.baseUrl + '/scenarios/');
    await presenter.evaluate(
      ({ fixture }) => {
        localStorage.setItem(`cynario_scenario_${fixture.id}`, JSON.stringify(fixture));
        localStorage.setItem('cynario_scenario_index', JSON.stringify([fixture.id]));
      },
      { fixture }
    );
    await presenter.goto(`${server.baseUrl}/presenter?id=${id}`);
    await presenter
      .getByRole('button', { name: /Start presentation and open participant/ })
      .click();
    await presenter
      .getByRole('button', { name: 'Switch to paper intake', exact: true })
      .click({ timeout: 15000 })
      .catch(async (e) => {
        console.error(await presenter.locator('body').innerText());
        throw e;
      });
    const current = presenter.getByRole('link', { name: 'Review this run' });
    await current.waitFor();
    const href = await current.getAttribute('href');
    assert.ok(href);
    const a = new URL(href, server.baseUrl).searchParams.get('expectedrun')!;
    async function screenshots(page: Page, name: string, focus?: string) {
      for (const [width, height] of [
        [1280, 800],
        [390, 844],
      ])
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.setViewportSize({ width, height });
          await page.emulateMedia({ colorScheme });
          if (page === presenter)
            await page.evaluate(
              (dark) => document.documentElement.classList.toggle('dark', dark),
              colorScheme === 'dark'
            );
          await page.evaluate(() => window.scrollTo(0, 0));
          if (focus) {
            const anchor = page.locator(focus);
            if (name === 'long-at-rest' || name === 'all-expanded' || name === 'path-context')
              await anchor.evaluate((el) => el.scrollIntoView({ block: 'start' }));
            else if (name === 'one-expanded')
              await anchor.evaluate((el) => el.scrollIntoView({ block: 'center' }));
            else await anchor.scrollIntoViewIfNeeded();
          }
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Overflow at ${name}/${width}`
          );
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            );
          });
          await page.screenshot({
            animations: 'disabled',
            path: join(dir, `${name}-${width}x${height}-${colorScheme}.png`),
          });
        }
    }
    const storedRun = () =>
      presenter.evaluate(
        (runId) =>
          Object.fromEntries(
            Object.entries(localStorage).filter(([key]) => key.endsWith('::' + runId))
          ),
        a
      );
    await presenter.getByRole('button', { name: 'Start', exact: true }).click();
    const timerKey = `cynario_presentation_timer_run_${id}::${a}`;
    const beforeReview = await storedRun();
    const timer = JSON.parse(beforeReview[timerKey]);
    assert.ok(timer.runningSince);
    await screenshots(presenter, 'completion');
    assert.equal(await current.getAttribute('target'), '_blank');
    assert.match((await current.getAttribute('rel')) ?? '', /noopener/);
    const opened = ctx.waitForEvent('page');
    await current.click();
    const review = await opened;
    await review.waitForURL(
      (url) =>
        url.pathname.replace(/\/$/, '') === '/scenarios/review' &&
        url.search === new URL(href, server.baseUrl).search
    );
    assert.equal(await review.evaluate(() => window.opener === null), true);
    const wholeDoc = () =>
      review.evaluate(() =>
        [
          document.body.textContent ?? '',
          ...Array.from(document.querySelectorAll('*')).flatMap((el) =>
            Array.from(el.attributes, (attr) => attr.value)
          ),
        ].join('\n')
      );
    const failures: string[] = [];
    function verify(label: string, condition: unknown) {
      if (!condition) {
        failures.push(label);
        console.error('FAIL:', label);
      }
    }
    let foreign: string[] = [];
    const assertSafe = async () => {
      const text = await wholeDoc();
      assert.ok(!text.includes(titleCanary));
      assert.ok(!text.includes(sentinel));
      for (const other of foreign)
        verify('other run absent from text and attributes', !text.includes(other));
    };
    const observer = review.locator('[data-audit-report-view="observer-safe"]');
    await observer.waitFor();
    assert.equal(await observer.locator('[data-audit-report-visit]').count(), 2);
    await assertSafe();
    assert.deepEqual(await storedRun(), beforeReview);
    assert.notEqual(
      await review.evaluate(() => document.activeElement?.id),
      'audit-report-heading'
    );
    const toggles = review.locator('.visit-toggle');
    assert.equal(await toggles.count(), 2);
    assert.equal(await review.locator('.visit-toggle[aria-expanded="true"]').count(), 2);
    await screenshots(review, 'current');
    verify(
      'withheld visit has a short heading',
      (await observer.locator('h4').first().innerText()) === 'Visit 1: Title withheld'
    );
    await screenshots(review, 'withheld-title', '[data-audit-report-visit]:first-of-type');
    // The separate facilitator recovery route may show ordinary diagnostics, but never
    // alongside an observer projection or after a failed freshness check.
    const recovery = await ctx.newPage();
    await recovery.goto(`${server.baseUrl}/scenarios/recovery?id=${id}&expectedrun=${a}`);
    await recovery.locator('[data-audit-report-open]').click();
    await recovery.locator('[data-audit-report-view="observer-safe"]').waitFor();
    const recoveryText = () =>
      recovery
        .locator('body')
        .textContent()
        .then((t) => t ?? '');
    assert.ok(!(await recoveryText()).includes(titleCanary));
    assert.ok(!(await recoveryText()).includes(sentinel));
    await recovery.evaluate(
      (id) => localStorage.setItem(`cynario_scenario_provenance_${id}`, 'unverified'),
      id
    );
    await recovery.locator('[data-audit-report-download]').click();
    await recovery.getByRole('heading', { name: 'Capture unavailable' }).waitFor();
    assert.ok(!(await recoveryText()).includes('Paper intake activated'));
    assert.ok(!(await recoveryText()).includes(titleCanary));
    await recovery.evaluate(
      (id) => localStorage.removeItem(`cynario_scenario_provenance_${id}`),
      id
    );
    await recovery.close();
    // Capture the document synchronously at the actual authorized print sink. Render that exact
    // markup + stylesheet set without hydration, so Chromium can produce a PDF in headless CI.
    const printKey = '__runReviewPrintMarkup';
    const interceptPrint = () =>
      review.evaluate((key) => {
        window.print = () => {
          const copy = document.documentElement.cloneNode(true) as HTMLElement;
          for (const script of copy.querySelectorAll('script')) script.remove();
          Reflect.set(window, key, '<!doctype html>' + copy.outerHTML);
        };
      }, printKey);
    await interceptPrint();
    async function checkPrint(full: boolean, longBodies?: string[]) {
      await review.getByRole('button', { name: 'Print / PDF' }).click();
      if (full) {
        await review.locator('[data-audit-confirmation="report"]').waitFor();
        assert.equal(await review.locator('[data-audit-acknowledge]').isChecked(), false);
        await review.locator('[data-audit-acknowledge]').check();
        await review.locator('[data-audit-confirm]').click();
      }
      await review.waitForFunction((key) => Reflect.has(window, key), printKey);
      const html = await review.evaluate((key) => {
        const value = Reflect.get(window, key) as string;
        Reflect.deleteProperty(window, key);
        return value;
      }, printKey);
      const snapshot = await ctx.newPage();
      const address = server.baseUrl + '/__review_print_snapshot';
      await snapshot.route(address, (route) =>
        route.fulfill({ body: html, contentType: 'text/html' })
      );
      await snapshot.goto(address);
      const pdf = await snapshot.pdf({
        format: 'A4',
        path: join(
          dir,
          longBodies ? 'eight-visits.pdf' : full ? 'facilitator.pdf' : 'observer.pdf'
        ),
      });
      await snapshot.close();
      const text = execFileSync('pdftotext', ['-', '-'], { input: pdf, encoding: 'utf8' }).replace(
        /\s+/g,
        ' '
      );
      if (longBodies) {
        for (const body of longBodies) assert.ok(text.includes(body), `Missing from PDF: ${body}`);
        assert.ok(!text.includes(sentinel) && !text.includes(titleCanary));
        assert.ok(!/Collapse all|Expand all|Path at a glance/.test(text));
        return;
      }
      assert.ok(
        text.includes('North Quay clinic outage') &&
          text.includes('Paper intake activated') &&
          text.includes(a)
      );
      assert.equal(text.includes(sentinel), full);
      if (!full)
        verify(
          'PDF names withheld title and explains why',
          /Visit 1: Title withheld/.test(text) &&
            text.includes('possible engines would show different text') &&
            !text.includes(titleCanary)
        );
      for (const chrome of [
        'Scenario Home',
        'Capture diagnostics',
        'Print / PDF',
        'Download Markdown',
        'Change audience',
        'Run history',
      ])
        assert.ok(!text.includes(chrome), `Unwanted print control: ${chrome}`);
    }
    await review.getByRole('button', { name: 'Collapse all' }).click();
    await assertSafe();
    await checkPrint(false);
    async function switchAudience(label: 'Full facilitator report' | 'Observer-safe debrief') {
      const button = review.getByRole('button', {
        name: new RegExp(`^${label}\\s+Change audience`),
      });
      assert.equal(
        await button.count(),
        1,
        `Audience switch must be named by its visible label: ${label}`
      );
      await button.click();
    }
    await switchAudience('Full facilitator report');
    await review.getByRole('button', { name: 'Open full report' }).click();
    await review.locator('[data-audit-confirmation="report"]').waitFor();
    assert.equal(await observer.count(), 0);
    verify(
      'confirmation leads with the disclosure consequence',
      (await review.locator('.protected-message').innerText()).startsWith(
        'This copy can include material participants never saw. Anyone with it can redistribute it.'
      )
    );
    await screenshots(review, 'confirmation', '[data-audit-confirmation="report"]');
    await switchAudience('Observer-safe debrief');
    assert.equal(await review.locator('[data-audit-confirmation]').count(), 0);
    await switchAudience('Full facilitator report');
    await review.getByRole('button', { name: 'Open full report' }).click();
    await review.getByRole('button', { name: 'Cancel report' }).click();
    await review.waitForFunction(() =>
      document.activeElement?.hasAttribute('data-audit-report-open')
    );
    await review.getByRole('button', { name: 'Open full report' }).click();
    await review.locator('[data-audit-acknowledge]').check();
    await review.locator('[data-audit-confirm]').click();
    await review.locator('[data-audit-report-view="full-facilitator"]').waitFor();
    assert.equal(await review.evaluate(() => document.activeElement?.id), 'audit-report-heading');
    await review.getByRole('button', { name: 'Collapse all' }).click();
    assert.ok(!(await wholeDoc()).includes(sentinel));
    await checkPrint(true);
    assert.ok((await wholeDoc()).includes(sentinel));
    await review.getByText('Raw evidence JSON', { exact: true }).click();
    await review.locator('#audit-occurrence').waitFor({ state: 'detached' });
    assert.equal(await review.locator('#audit-occurrence').count(), 0);
    await review.locator('[data-audit-download]').click();
    await review.locator('[data-audit-confirmation="scope"]').waitFor();
    await assertSafe();
    await review.getByRole('button', { name: 'Cancel download' }).click();
    assert.deepEqual(await storedRun(), beforeReview);

    // B is genuinely created. A blocked participant popup leaves B with no visits.
    await presenter.evaluate(() => {
      window.open = () => null;
    });
    await presenter.getByRole('button', { name: 'Start new presentation', exact: true }).click();
    await presenter
      .getByText(/starting a new presentation saves its elapsed time to the previous run/)
      .waitFor();
    await presenter.getByRole('button', { name: 'Start new', exact: true }).click();
    const key = `cynario_presentation_current_${id}`;
    await presenter.waitForFunction(
      ({ key, a }) => JSON.parse(localStorage.getItem(key)!).runId !== a,
      { key, a }
    );
    const b = await presenter.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).runId as string,
      key
    );
    const afterStart = await storedRun();
    const stopped = JSON.parse(afterStart[timerKey]);
    assert.equal(stopped.revision, timer.revision + 1);
    assert.ok(stopped.accumulatedMs > timer.accumulatedMs);
    assert.deepEqual({ ...afterStart, [timerKey]: beforeReview[timerKey] }, beforeReview);
    await review.goto(`${server.baseUrl}/scenarios/detail?id=${id}`);
    await review.getByRole('link', { name: 'Review local runs' }).click();
    await review.getByRole('heading', { name: 'No recorded visits' }).waitFor();
    assert.equal(
      await review.getByRole('button', { name: 'Read saved evidence again' }).count(),
      0
    );
    foreign = [a];
    await assertSafe();
    await screenshots(review, 'empty');
    await review.getByText('Review another recorded run', { exact: true }).click();
    verify(
      'empty shortcut opens picker without navigating',
      new URL(review.url()).searchParams.get('expectedrun') === b &&
        (await review.locator('nav .entry').first().isVisible())
    );
    // Return to the empty view for the independent open/close check.
    await review.goto(`${server.baseUrl}/scenarios/review?id=${id}&expectedrun=${b}`);
    await review.getByRole('heading', { name: 'No recorded visits' }).waitFor();
    await review.getByText('Run history', { exact: false }).first().click();
    const prior = review.locator(`nav a[href*="run=${a}"]`);
    await prior.waitFor();
    assert.equal(await review.locator('nav .entry').count(), 2);
    assert.match(
      await review.locator('nav .entry').first().innerText(),
      /Current.*no recorded visits/i
    );
    await screenshots(review, 'history');
    const before = await review.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
    await prior.click();
    await observer.waitFor();
    foreign = [b];
    await screenshots(review, 'history-closed');
    const digest = await observer.locator('[data-audit-report-digest]').textContent();
    assert.ok(digest);
    assert.ok(!(await observer.innerText()).includes(sentinel));
    await assertSafe();
    await review.getByRole('button', { name: 'Collapse all' }).click();
    await assertSafe();
    await review.getByRole('button', { name: 'Expand all' }).click();
    await assertSafe();
    await review.getByRole('button', { name: 'Collapse all' }).click();
    const mdReady = review.waitForEvent('download');
    await review.getByRole('button', { name: 'Download Markdown' }).click();
    const md = await readFile((await (await mdReady).path())!, 'utf8');
    assert.ok(md.includes(a));
    assert.ok(!md.includes(b));
    assert.ok(!md.includes(sentinel));
    assert.ok(md.includes('Paper intake activated'));
    assert.ok(md.includes(digest));
    verify(
      'Markdown has short withheld heading and reason',
      /^### Visit 1: Title withheld$/m.test(md) &&
        md.includes('possible engines would show different text') &&
        !md.includes(titleCanary)
    );
    verify(
      'Markdown keeps observer and focus',
      (await observer.isVisible()) &&
        (await review.evaluate(
          () => document.activeElement?.textContent?.trim() === 'Download Markdown'
        ))
    );

    await review.getByText('Raw evidence JSON', { exact: true }).click();
    const jsonReady = review.waitForEvent('download');
    await review.locator('[data-audit-download]').click();
    await review.locator('[data-audit-acknowledge]').check();
    await review.locator('[data-audit-confirm]').click();
    const bytes = await readFile((await (await jsonReady).path())!);
    assert.equal(`sha256-${createHash('sha256').update(bytes).digest('hex')}`, digest);
    assert.ok(!bytes.toString().includes(b));
    assert.deepEqual(
      await review.evaluate(() => Object.fromEntries(Object.entries(localStorage))),
      before
    );
    // Back/Forward must exercise Chromium's actual page cache, not just cold navigation.
    const historicalUrl = review.url();
    const currentUrl = new URL(`?id=${id}&expectedrun=${b}`, historicalUrl).href;
    const watchRestore = () =>
      review.evaluate(() =>
        window.addEventListener('pageshow', (e) => {
          if (e.persisted) sessionStorage.setItem('proof-restored-' + location.search, 'yes');
        })
      );
    const seenRestore = () =>
      review.evaluate(() => sessionStorage.getItem('proof-restored-' + location.search) === 'yes');
    await review.reload();
    await observer.waitFor();
    const historyButton = () => review.getByText('Run history', { exact: false }).first();
    await historyButton().click();
    await review.locator('nav .entry').first().waitFor();
    await historyButton().click();
    await assertSafe();
    await switchAudience('Full facilitator report');
    await review.getByRole('button', { name: 'Open full report' }).click();
    await assertSafe();
    await review.locator('[data-audit-acknowledge]').check();
    await review.locator('[data-audit-confirm]').click();
    await review.locator('[data-audit-report-view="full-facilitator"]').waitFor();
    await review.getByText('Capture diagnostics', { exact: true }).click();
    const selector = review.locator('#audit-occurrence');
    await selector.waitFor({ state: 'visible' });
    verify(
      'authorized historical diagnostics',
      (await selector.isVisible()) && (await review.locator('[data-audit-checkpoint]').isVisible())
    );
    if (await selector.isVisible()) {
      await selector.selectOption({ index: 1 });
      assert.match(await review.locator('ol.events').innerText(), /Sequence \d+/);
    }
    await watchRestore();
    await review.goto(currentUrl);
    await review.getByRole('heading', { name: 'No recorded visits' }).waitFor();
    await watchRestore();
    await review.goBack({ waitUntil: 'commit' });
    await review.waitForURL(historicalUrl, { waitUntil: 'commit' });
    verify(
      'Back persisted and reopens observer only',
      (await observer.waitFor({ timeout: 4000 }).then(
        () => true,
        () => false
      )) && (await seenRestore())
    );
    verify(
      'Back cleared consent and diagnostics',
      !(await selector.count()) && !(await review.locator('[data-audit-confirmation]').count())
    );
    await assertSafe();
    await review.goForward({ waitUntil: 'commit' });
    await review.waitForURL(currentUrl, { waitUntil: 'commit' });
    verify(
      'Forward persisted and opens exact empty B',
      (await review
        .getByRole('heading', { name: 'No recorded visits' })
        .waitFor({ timeout: 4000 })
        .then(
          () => true,
          () => false
        )) && (await seenRestore())
    );
    await review.goto(historicalUrl);
    await observer.waitFor();
    // Leave the intentionally popup-blocked B launch before starting C in Presenter.
    const otherPicker = await ctx.newPage();
    await otherPicker.goto(historicalUrl);
    await otherPicker.locator('[data-audit-report-view="observer-safe"]').waitFor();
    await presenter.reload();
    await presenter.getByRole('button', { name: 'Start new presentation', exact: true }).click();
    await presenter.getByRole('button', { name: 'Start new', exact: true }).click();
    await presenter.waitForFunction(
      ({ key, b }) => JSON.parse(localStorage.getItem(key)!).runId !== b,
      { key, b }
    );
    const c = await presenter.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).runId as string,
      key
    );
    foreign.push(c);
    await review.getByRole('button', { name: 'Download Markdown' }).click();
    await review.locator('[data-audit-recapture]').waitFor();
    await assertSafe();
    await otherPicker.getByRole('button', { name: /Run history/ }).click();
    verify(
      'opening alone refreshes navigation',
      (await otherPicker.locator('nav .entry').count()) === 3
    );
    await otherPicker.close();
    await review.locator('[data-audit-recapture]').click();
    await observer.waitFor();
    verify('recapture refreshes closed count', /3/.test(await historyButton().innerText()));
    await historyButton().click();
    verify(
      'picker marks only C current',
      (await review.locator(`nav a[href*="expectedrun=${c}"]`).count()) === 1 &&
        (await review.locator(`nav a[href*="run=${b}"]`).count()) === 1
    );
    await historyButton().click();
    await assertSafe();
    await review.getByText('Raw evidence JSON', { exact: true }).click();
    await review.locator('[data-audit-download]').click();
    await review.locator('[data-audit-confirmation="scope"]').waitFor();
    await assertSafe();
    await review.getByRole('button', { name: 'Cancel download' }).click();
    await assertSafe();
    // Missing A checkpoint is not permission to borrow B's, or infer a choice from the ending.
    await review.evaluate(
      ({ id, a }) => localStorage.removeItem(`cynario_facilitated_play_run_${id}::${a}`),
      { id, a }
    );
    await review.reload();
    await observer.waitFor();
    assert.equal(await observer.locator('[data-audit-report-choice="recorded"]').count(), 0);
    await observer.locator('[data-audit-report-choice="not-established"]').first().waitFor();
    // A protected source never auto-opens the observer report, even for read-only history.
    await review.evaluate(
      (id) =>
        localStorage.setItem(
          `cynario_scenario_provenance_${id}`,
          JSON.stringify({
            format: 'scenario-provenance/1',
            classification: 'protected-source',
            scenarioId: id,
            sourceUrl: 'https://protected.example/scenario.json',
            sourceId: 'fixture',
            revision: 'one',
            originalScenarioId: 'original',
            importedAt: '2026-11-20T09:00:00.000Z',
            publisher: { status: 'unsigned' },
          })
        ),
      id
    );
    await review.reload();
    await review.getByRole('button', { name: 'Open observer-safe debrief' }).click();
    await review.locator('[data-audit-confirmation="protected"]').waitFor();
    assert.equal(await observer.count(), 0);
    await review.locator('[data-audit-acknowledge]').check();
    await review.locator('[data-audit-confirm]').click();
    await observer.waitFor();
    await review.getByRole('button', { name: 'Download Markdown' }).click();
    await review.locator('[data-audit-confirmation="protected"]').waitFor();
    assert.equal(await review.locator('[data-audit-acknowledge]').isChecked(), false);
    await review.getByRole('button', { name: 'Cancel report' }).click();
    await assertSafe();
    // A changed classification clears the entire on-screen capture, not just its export handle.
    const provenanceKey = `cynario_scenario_provenance_${id}`;
    await review.evaluate((key) => localStorage.removeItem(key), provenanceKey);
    await review.reload();
    await observer.waitFor();
    await review.evaluate((key) => localStorage.setItem(key, 'unverified'), provenanceKey);
    await review.getByRole('button', { name: 'Download Markdown' }).click();
    await review
      .locator('[data-audit-status]')
      .filter({ hasText: /changed|verified/i })
      .waitFor();
    await assertSafe();
    assert.ok(!(await wholeDoc()).includes('Paper intake activated'));
    await review.evaluate(
      ({ id, a }) =>
        localStorage.setItem(
          `cynario_facilitated_play_run_${id}::${a}`,
          ' '.repeat(1024 * 1024 + 1)
        ),
      { id, a }
    );
    await review.reload();
    await review.getByText('Capture diagnostics', { exact: true }).click();
    await assertSafe();
    assert.ok(!(await wholeDoc()).includes('Paper intake activated'));
    // A mismatched envelope is omitted completely, including its digest.
    await review.evaluate(
      ({ provenanceKey, id, a, b }) => {
        localStorage.removeItem(provenanceKey);
        localStorage.setItem(
          `cynario_facilitated_play_run_${id}::${a}`,
          localStorage.getItem(`cynario_facilitated_play_run_${id}::${b}`)!
        );
      },
      { provenanceKey, id, a, b }
    );
    await review.reload();
    await observer.waitFor();
    await review.getByText('Raw evidence JSON', { exact: true }).click();
    const fileReady = review.waitForEvent('download');
    await review.locator('[data-audit-download]').click();
    await review.locator('[data-audit-acknowledge]').check();
    await review.locator('[data-audit-confirm]').click();
    const bundle = JSON.parse(await readFile((await (await fileReady).path())!, 'utf8'));
    const artifact = bundle.artifacts.find((r: { artifact: string }) => r.artifact === 'play');
    assert.equal(artifact.coverage.issue, 'binding-mismatch');
    assert.equal(artifact.sourceDigest, null);
    assert.equal(artifact.raw, undefined);
    // A second, fully played fixture establishes eight distinct visits and seven choices.
    const stages = [
      ['Waiting room', 'Six patients are waiting for intake.', 'Open paper intake'],
      ['Paper intake', 'Reception switches to numbered forms.', 'Assign a runner'],
      ['Runner assigned', 'A runner collects the first batch.', 'Check the roster'],
      ['Roster check', 'The ward desk checks the paper roster.', 'Brief the ward'],
      ['Ward briefing', 'The charge nurse briefs the ward.', 'Reconcile forms'],
      ['Reconciliation', 'Reception reconciles the intake forms.', 'Call the desk'],
      ['Desk callback', 'The ward desk confirms the count.', 'Complete handoff'],
      ['Handoff complete', 'All six patients are accounted for.', ''],
    ];
    const long: Scenario = {
      ...fixture,
      id: 'north-quay-handoff',
      meta: { ...fixture.meta, title: 'North Quay, Shift handoff' },
      startNodeId: 'step-1',
      nodes: stages.map(([title, content, label], i) => ({
        id: `step-${i + 1}`,
        type: i === 0 ? 'start' : label ? 'decision' : 'outcome',
        position: { x: i * 200, y: 0 },
        data: {
          title: i === 3 ? `${title} {% if false %}${titleCanary}{% endif %}` : title,
          content,
          sceneMode: 'decision',
          presenterNotes: sentinel,
          outputs: label ? [{ id: 'next', type: 'button', label, order: 0 }] : [],
        },
      })),
      edges: stages.slice(1).map((_, i) => ({
        id: `edge-${i}`,
        source: `step-${i + 1}`,
        sourceHandle: 'next',
        target: `step-${i + 2}`,
      })),
    };
    await presenter.evaluate((s) => {
      localStorage.setItem(`cynario_scenario_${s.id}`, JSON.stringify(s));
      localStorage.setItem(
        'cynario_scenario_index',
        JSON.stringify([...JSON.parse(localStorage.getItem('cynario_scenario_index')!), s.id])
      );
    }, long);
    await presenter.goto(`${server.baseUrl}/presenter?id=${long.id}`);
    await presenter
      .getByRole('button', { name: /Start presentation and open participant/ })
      .click();
    for (const [, , label] of stages.slice(0, -1))
      await presenter.getByRole('button', { name: label, exact: true }).click();
    await current.waitFor();
    await review.goto(new URL((await current.getAttribute('href'))!, server.baseUrl).href);
    await observer.waitFor();
    foreign = [a, b, c];
    const expandedRows = () =>
      review
        .locator('.visit-toggle[aria-expanded="true"]')
        .evaluateAll((els) => els.map((el) => el.id));
    assert.deepEqual(await expandedRows(), ['visit-toggle-0', 'visit-toggle-7']);
    await assertSafe();
    await screenshots(review, 'long-at-rest', '#audit-report-visits');
    await review.getByRole('button', { name: 'Collapse all' }).click();
    await screenshots(review, 'path-context', '#audit-report-visits');
    await review.getByRole('button', { name: 'Collapse all' }).click();
    await assertSafe();
    assert.deepEqual(await expandedRows(), []);
    const fourth = toggles.nth(3);
    await fourth.focus();
    await fourth.press('Space');
    assert.deepEqual(await expandedRows(), ['visit-toggle-3']);
    assert.ok(await fourth.evaluate((el) => el === document.activeElement));
    await assertSafe();
    await screenshots(review, 'one-expanded', '#visit-toggle-3');
    await fourth.press('Enter');
    assert.deepEqual(await expandedRows(), []);
    await review.setViewportSize({ width: 1280, height: 800 });
    await review.getByRole('button', { name: 'Jump to visit 05', exact: true }).press('Enter');
    assert.deepEqual(await expandedRows(), ['visit-toggle-4']);
    assert.ok(await toggles.nth(4).evaluate((el) => el === document.activeElement));
    await review.getByRole('button', { name: 'Expand all' }).click();
    assert.equal((await expandedRows()).length, 8);
    await assertSafe();
    await screenshots(review, 'all-expanded', '#audit-report-visits');
    await review.setViewportSize({ width: 360, height: 800 });
    await review.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    assert.ok(
      await review.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Overflow at 360px and 200% text'
    );
    await review.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    await review.getByRole('button', { name: 'Collapse all' }).click();
    const longDownload = review.waitForEvent('download');
    await review.getByRole('button', { name: 'Download Markdown' }).click();
    const longMd = await readFile((await (await longDownload).path())!, 'utf8');
    for (const [, body] of stages) assert.ok(longMd.includes(body));
    assert.ok(!longMd.includes(titleCanary) && !longMd.includes(sentinel));
    assert.deepEqual(await expandedRows(), []);
    await interceptPrint();
    await checkPrint(
      false,
      stages.map(([, body]) => body)
    );
    await review.reload();
    await observer.waitFor();
    assert.deepEqual(await expandedRows(), ['visit-toggle-0', 'visit-toggle-7']);
    assert.deepEqual(network, []);
    assert.deepEqual(failures, []);
    console.log(
      'PASS: completed A, created empty B, selected A from local history, exported observer Markdown and byte-matched JSON without mutating storage or making external requests.'
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.stop();
}
