// Chromium + Poppler. MARKETPLACE_HISTORY_URL can point to an existing loopback server.
// Set MARKETPLACE_HISTORY_PDF_DIR to retain the two PDFs, including on assertion failure.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import tabletop from '../src/lib/publicTabletopScenario.json';
import { createDevServerHarness } from '../src/lib/testing/devServer';

const externalUrl = process.env.MARKETPLACE_HISTORY_URL;
if (externalUrl) assert.ok(['localhost', '127.0.0.1'].includes(new URL(externalUrl).hostname));
const server = createDevServerHarness({ port: 4527, externalUrl });
const out = process.env.MARKETPLACE_HISTORY_PDF_DIR;
if (out) mkdirSync(out, { recursive: true });
const selected = 'Technical: investigation and recovery evidence';
const notes = [
  'Ask which operating constraint the group wants to explore.',
  'Establish the everyday setting before any alert.',
];
const compact = (s: string) => s.replace(/\s+/g, ' ').trim();

function inspect(pdf: Buffer, full: boolean, run: string, other: string) {
  const label = full ? 'full-facilitator' : 'observer-safe';
  if (out) writeFileSync(join(out, `${label}.pdf`), pdf);
  // Use reading order for prose. Separately verify the diagram's physical layout below.
  const text = compact(execFileSync('pdftotext', ['-', '-'], { input: pdf, encoding: 'utf8' }));
  assert.ok(!text.includes('Appendix: unvisited scenes'), `${label}: unselected appendix printed`);
  for (const expected of [
    tabletop.meta.title,
    run,
    'Friday handoff at the Institution',
    'The working day is winding down',
    'How a document reaches a lending case',
    'Customers and BranchLink',
    'Holds uploaded documents temporarily.',
    'Choice made',
    selected,
  ]) {
    assert.ok(
      text.includes(expected),
      `${label}: PDF missing ${expected}. Start of printed fixture: ${JSON.stringify(text.slice(0, 480))}`
    );
  }
  assert.ok(!text.includes(other), `${label}: includes the newer run`);
  for (const note of notes)
    assert.equal(text.includes(note), full, `${label}: note scope: ${note}`);
  if (!full)
    assert.ok(
      !text.includes('Both reports describe attempts that referred to recent lending activity.'),
      `${label}: briefing slide 2 was never shown`
    );
  const source = text.match(
    /<\/?(?:div|p|aside|h[1-6]|svg|dl|dt|dd|path)\b|class=["']briefing-|data:image\/|<!--\s*notes:|theme:\s*briefing-v1|\{%\s*(?:if|else|endif)\b/i
  );
  assert.equal(source?.[0], undefined, `${label}: raw source printed (${source?.[0]})`);
  // A text dump also contains the service names. Require the real printed facts grid:
  // its term and definition must occupy different columns on one baseline in the PDF.
  const bbox = execFileSync('pdftotext', ['-bbox', '-', '-'], { input: pdf, encoding: 'utf8' });
  const pages = [...bbox.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)];
  assert.ok(
    pages.some(([, page]) => {
      const words = [
        ...page.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>([^<]+)<\/word>/g),
      ];
      return words.some(
        ([, x, y, term]) =>
          term === 'Access' &&
          words.some(
            ([, x2, y2, definition]) =>
              definition === 'Workforce' &&
              Number(x2) - Number(x) > 60 &&
              Math.abs(Number(y2) - Number(y)) < 3
          )
      );
    }),
    `${label}: technology fact labels and definitions lost their printed column layout`
  );
  console.log(
    `${label}: ${pages.length} A4 pages, chosen branch, printed facts grid, workflow and both note-scope checks passed`
  );
}

const evidence = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('cynario_')))
  );
const failures: string[] = [];
try {
  await server.start();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 1280, height: 820 },
    });
    ctx.setDefaultTimeout(30_000);
    ctx.on('weberror', (err) => failures.push(err.error().message));
    await ctx.route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === server.baseUrl ? route.continue() : route.abort()
    );
    const p = await ctx.newPage();
    await p.goto(`${server.baseUrl}/scenario?id=${tabletop.id}`);
    await p.locator(`[data-mp-play="${tabletop.id}"]`).click();
    await p.waitForURL((url) => url.pathname.replace(/\/$/, '') === '/player');
    const id = new URL(p.url()).searchParams.get('id');
    assert.ok(id, 'Marketplace play created a local scenario');
    await p.goto(`${server.baseUrl}/presenter?id=${encodeURIComponent(id)}`);
    await p
      .getByRole('button', { name: 'Start presentation and open participant', exact: true })
      .click();
    const controls = p.getByRole('region', { name: 'Presenter controls', exact: true });
    for (const name of [
      selected,
      'Mid-sized: blended response',
      'Core: complete incident decision spine',
      'Facilitated group: discuss and choose together',
      'Begin this exercise',
    ]) {
      await controls.getByRole('button', { name, exact: true }).click();
    }
    const nav = p.locator('[data-slides-navigation]');
    for (let n = 1; n <= 4; n++) {
      await nav.getByText(`Slide ${n} of 4`, { exact: true }).waitFor();
      if (n < 4) await nav.getByRole('button', { name: 'Next slide' }).click();
    }
    await controls
      .getByRole('button', { name: 'Read the first detection and customer reports', exact: true })
      .click();
    await nav.getByText('Slide 1 of 3', { exact: true }).waitFor();
    await nav.locator('button:enabled').first().waitFor();
    const currentKey = `cynario_presentation_current_${id}`;
    const current = () =>
      p.evaluate((key) => JSON.parse(localStorage.getItem(key)!).runId as string, currentKey);
    const run = await current();
    await p.getByRole('button', { name: 'Start new presentation', exact: true }).click();
    await p.getByRole('button', { name: 'Start new', exact: true }).click();
    await p.waitForFunction(
      ({ key, run }) => JSON.parse(localStorage.getItem(key)!).runId !== run,
      { key: currentKey, run }
    );
    const other = await current();
    const review = await ctx.newPage();
    for (const tab of ctx.pages()) if (tab !== review) await tab.close();
    await review.goto(`${server.baseUrl}/scenarios/review?id=${encodeURIComponent(id)}`);
    await review.locator('[data-run-history-page]').waitFor();
    await review.locator(`[data-run-history-review][href*="run=${run}"]`).click();
    assert.equal(new URL(review.url()).searchParams.get('run'), run);
    const before = await evidence(review);
    assert.ok(
      Object.keys(before).some((k) => k.endsWith(`::${run}`)),
      'saved historical evidence exists'
    );
    for (const full of [false, true]) {
      const label = full ? 'full-facilitator' : 'observer-safe';
      const acknowledge = async () => {
        const ack = review.locator('[data-audit-acknowledge]');
        assert.equal(await ack.isChecked(), false, 'private report needs fresh consent');
        await ack.check();
        await review.locator('[data-audit-confirm]').click();
      };
      if (full) {
        await review.locator('[data-run-audience-choice="full-facilitator"]').click();
        await acknowledge();
      }
      const report = review.locator(`[data-run-report="${label}"]`);
      await report.waitFor();
      assert.ok(
        (await report.locator('[data-run-choice]').allTextContents()).some((s) =>
          s.includes(selected)
        )
      );
      const sidebar = review.locator('.export-side');
      const addScenes = sidebar.getByLabel('Add unvisited scenes at the end');
      const mapOption = sidebar.getByLabel('Include narrative map with all scene titles');
      const map = report.locator('[data-run-narrative-map]');
      assert.equal(await map.count(), 0);
      assert.equal(await mapOption.count(), full ? 1 : 0);
      const appendix = report.locator('[data-run-unpresented]');
      assert.equal(await appendix.count(), 0);
      assert.equal(await addScenes.count(), full ? 1 : 0);
      if (full) {
        assert.equal(await addScenes.isChecked(), false);
        await mapOption.check();
        assert.equal(await map.locator('[data-map-visit]').count(), tabletop.nodes.length);
        assert.ok(
          (await map.locator('[data-map-visit=visited]').count()) > 0 &&
            (await map.locator('[data-map-visit=visited]').count()) < tabletop.nodes.length
        );
        assert.equal(await appendix.count(), 0);
        await addScenes.check();
        const detail = sidebar.getByLabel('Appendix detail');
        assert.equal(await detail.inputValue(), 'titles');
        assert.ok((await appendix.locator('li').count()) > 0);
        assert.equal(await appendix.locator('.static-report-visual').count(), 0);
        await detail.selectOption('content');
        await appendix.locator('.static-report-visual').first().waitFor();
        assert.equal(
          await appendix.evaluate((el) => el === el.parentElement?.lastElementChild),
          true
        );
        await addScenes.uncheck();
        await addScenes.check();
        assert.equal(await detail.inputValue(), 'titles');
      }
      // What the old one-page-per-recorded-event layout printed: one page per slide event,
      // one per other visit.
      const expand = report.getByRole('button', { name: 'Expand all' });
      if (await expand.count()) await expand.click();
      const eventPages =
        (await report.locator('.report-slide').count()) +
        (await report.locator('[data-run-step]:not(:has(.report-slide))').count());
      await review.locator('.export-side [data-run-preview]').click();
      const preview = review.getByRole('dialog', { name: 'Print preview' });
      await preview.waitFor();
      // The Full facilitator report on screen was already confirmed: no second prompt.
      assert.equal(await review.locator('[data-audit-acknowledge]').count(), 0);
      const frame = preview.frameLocator('iframe');
      const radio = (name: string) => preview.getByRole('radio', { name, exact: true });
      await preview.locator('[data-print]:enabled').waitFor();
      // Slide audit is the default for both audiences; chosen additions no longer switch layouts.
      assert.equal(await radio('Slide audit').isChecked(), true);
      const where = () => preview.locator('output').innerText();
      assert.equal(await where(), 'Run summary');
      // Arrows turn one printed page by default (Step by: Page); each page is named for the scene
      // it belongs to. Step by: Scene is one click away.
      assert.equal(
        await preview.locator('[data-step="page"]').getAttribute('aria-pressed'),
        'true'
      );
      assert.equal(await preview.locator('[data-next]').getAttribute('aria-label'), 'Next page');
      const pageOf = () => preview.locator('[data-page-of]').innerText();
      assert.match(await pageOf(), /^Page 1 of \d+$/);
      await preview.locator('[data-next]').click();
      assert.match(await pageOf(), /^Page 2 of \d+$/);
      for (let i = 0; i < 8 && (await where()) === 'Run summary'; i++)
        await preview.locator('[data-next]').click();
      // A page can open with several scenes: "Scenes 1 to 3 of 12".
      assert.match(await where(), /^Scenes? 1 (?:to \d+ )?of \d+$/);
      const pagesNow = async () =>
        Number(/(\d+) pages?$/.exec(await preview.locator('[data-summary-line]').innerText())![1]);
      // Compare like with like: the old layout had no summary, map or unvisited list.
      if (full) {
        assert.equal(await preview.getByLabel('Scenes not visited').isChecked(), true);
        await preview.getByLabel('Narrative map').uncheck();
        await preview.getByLabel('Scenes not visited').uncheck();
      }
      const auditPages = await pagesNow();
      if (full) {
        await preview.getByLabel('Narrative map').check();
        await preview.getByLabel('Scenes not visited').check();
        assert.ok((await pagesNow()) > auditPages);
      }
      assert.ok(
        auditPages < eventPages,
        `${label}: Slide audit (${auditPages}) is not shorter than one page per event (${eventPages})`
      );
      if (full) {
        // Map chosen on the review page prints at the end of the Slide audit.
        await preview.locator('iframe').evaluate((el) => {
          (el as HTMLIFrameElement).contentWindow!.print = () => {};
        });
        await preview.getByRole('button', { name: 'Print / Save PDF' }).click();
        assert.ok(
          (await frame.locator('.authorized-print [data-run-narrative-map] svg').count()) > 0,
          'map missing from the Slide audit'
        );
        const all = await frame.locator('body').innerText();
        assert.ok(all.includes('Run summary'));
        assert.equal((await frame.locator('.authorized-print .sheet').count()) >= auditPages, true);
        await preview
          .locator('iframe')
          .evaluate((el) =>
            (el as HTMLIFrameElement).contentWindow!.dispatchEvent(new Event('afterprint'))
          );
      } else {
        // Observer-safe summary: a count of scenes not visited, never their titles.
        await preview.locator('[data-prev]').click();
        const first = compact(await frame.locator('body').innerText());
        assert.match(first, /\d+ of 38 scenes visited/);
        assert.equal(await preview.getByLabel('Scenes not visited').isVisible(), false);
        const onScreen = compact(await report.innerText());
        const unvisited = tabletop.nodes
          .map((n) => compact(n.data.title))
          .filter((t) => t.length > 12 && !onScreen.includes(t));
        assert.ok(unvisited.length > 0);
        for (const title of unvisited)
          assert.ok(!first.includes(title), `Observer-safe summary names ${title}`);
      }
      // Phone: the whole page fits, options open in a sheet, Print stays visible.
      const dim = review.viewportSize()!;
      await review.setViewportSize({ width: 390, height: 844 });
      await review.waitForTimeout(300);
      const fit = await preview.evaluate((dialog) => {
        const stage = dialog.querySelector('[data-stage]')!.getBoundingClientRect();
        const iframe = dialog.querySelector('iframe')!;
        const scale = new DOMMatrix(getComputedStyle(iframe).transform).a;
        const page = iframe.contentDocument!.querySelector('.sheet') as HTMLElement;
        const slot = dialog.querySelector('.pdf-preview-slot')!.getBoundingClientRect();
        const print = dialog.querySelector('[data-print]')!.getBoundingClientRect();
        return {
          width: page.offsetWidth * scale,
          height: page.offsetHeight * scale,
          stageW: stage.width,
          stageH: stage.height,
          left: slot.left - stage.left,
          printBottom: print.bottom,
        };
      });
      assert.ok(
        fit.width <= fit.stageW && fit.height <= fit.stageH && fit.left >= 0,
        `${label}: phone page not fitted ${JSON.stringify(fit)}`
      );
      assert.ok(fit.printBottom <= 844, 'Print / Save PDF is off screen on a phone');
      assert.equal(await preview.locator('[data-rail]').isVisible(), false);
      await preview.getByRole('button', { name: 'Change' }).click();
      assert.equal(await preview.locator('[data-rail]').isVisible(), true);
      if (out && full) await review.screenshot({ path: join(out, 'options-phone.png') });
      await preview.getByRole('button', { name: 'Done' }).click();
      assert.equal(await preview.locator('[data-rail]').isVisible(), false);
      if (out && !full) await review.screenshot({ path: join(out, 'history-preview-phone.png') });
      await review.setViewportSize(dim);
      await radio('One slide per page').check();
      const previewPages = Number(/of (\d+)$/.exec(await pageOf())![1]);
      assert.ok(
        previewPages <= eventPages && previewPages >= 7,
        `one slide per page: ${previewPages}`
      );
      console.log(
        `${label}: ${eventPages} pages before (one per recorded event), Slide audit ${auditPages}, one slide per page ${previewPages}`
      );
      let foundFlow = false;
      for (let i = 0; i < previewPages; i++) {
        if ((await frame.locator('.briefing-flow .briefing-entity').count()) >= 4) {
          foundFlow = true;
          if (out && !full) await review.screenshot({ path: join(out, 'history-preview.png') });
        }
        if (i + 1 < previewPages) await preview.getByLabel('Next page').click();
      }
      assert.ok(foundFlow, `${label}: slide preview lost the actual diagram`);
      await radio('Slides and notes').check();
      const notesBox = preview.getByLabel('Presenter notes');
      assert.equal(await notesBox.isVisible(), full);
      if (full) {
        assert.equal(await notesBox.isChecked(), false, 'presenter notes are opt-in');
        await notesBox.check();
      }
      const notesPages = Number(/of (\d+)$/.exec(await pageOf())![1]);
      let seenNote = false;
      for (let n = 0; n < notesPages; n++) {
        const area = await frame.locator('body').evaluate((b) => b.textContent ?? '');
        if (notes.some((note) => area.includes(note))) seenNote = true;
        if (!full) assert.ok(area.includes('Notes'));
        if (n + 1 < notesPages) await preview.getByLabel('Next page').click();
      }
      assert.equal(seenNote, full);
      await radio('Full report').check();
      await preview.locator('iframe').evaluate((el) => {
        (el as HTMLIFrameElement).contentWindow!.print = () => {};
      });
      await preview.getByRole('button', { name: 'Print / Save PDF' }).click();
      const shown = await frame.locator('body').innerText();
      assert.equal(shown.includes('Appendix: unvisited scenes'), full);
      assert.equal(await frame.locator('[data-run-narrative-map]').count(), full ? 1 : 0);
      if (full)
        assert.ok(
          (await frame.locator('.sheet:last-of-type [data-run-unpresented] li').count()) > 0
        );
      assert.ok(shown.includes(selected));
      assert.equal(shown.includes(other), false);
      assert.equal((await frame.locator('[data-run-facilitator-only]').count()) > 0, full);
      await preview
        .locator('iframe')
        .evaluate((el) =>
          (el as HTMLIFrameElement).contentWindow!.dispatchEvent(new Event('afterprint'))
        );
      // The sheet closed: printing is revoked, the preview and its choices stay.
      assert.equal(await preview.isVisible(), true);
      assert.equal(await frame.locator('.authorized-print').count(), 0);
      assert.equal(await radio('Full report').isChecked(), true);
      await preview.getByRole('button', { name: 'Close preview' }).click();
      await preview.waitFor({ state: 'detached' });
      assert.equal(
        await review.evaluate(() => document.activeElement?.hasAttribute('data-run-preview')),
        true,
        'focus did not return to Preview PDF layouts'
      );
      if (full) {
        await addScenes.uncheck();
        await mapOption.uncheck();
      }
      await review.evaluate(() => {
        window.print = () => {
          Reflect.set(window, '__marketplacePrint', true);
        };
      });
      await review.locator('.export-side [data-run-export-choice="report"]').click();
      if (full) await acknowledge();
      await review.waitForFunction(() => Reflect.get(window, '__marketplacePrint') === true);
      if (full) {
        const bodies = await report.locator('.report-slide').evaluateAll((slides) =>
          slides.map((s) => ({
            position: s.querySelector('figcaption')?.textContent,
            content: s.querySelector('[data-run-slide-visual]')?.textContent?.trim(),
          }))
        );
        assert.ok(bodies.length > 1);
        assert.deepEqual(
          bodies.filter((x) => !x.content),
          [],
          'Every recorded slide in this matching tabletop run needs a body, not just its title'
        );
        console.log(`Full facilitator: inspected ${bodies.length} recorded slide bodies.`);
      }
      // During print the report opens every recorded visit, even when collapsed on screen.
      const entities = await report
        .locator('[data-run-slide-visual] .briefing-flow .briefing-entity')
        .allTextContents();
      for (const title of [
        'Customers and BranchLink',
        'RelayVault',
        'Document Staging',
        'LendFlow',
      ]) {
        assert.ok(
          entities.some((s) => s.startsWith(title)),
          `${label}: printed workflow missing ${title}`
        );
      }
      await review.evaluate(() => document.fonts.ready);
      const pdf = await review.pdf({ format: 'A4', printBackground: true });
      try {
        inspect(pdf, full, run, other);
      } catch (err) {
        failures.push(String(err));
      }
      if (full) {
        await mapOption.check(); // No text appendix: the map must stand on its own.
        await review.evaluate(() => Reflect.set(window, '__marketplacePrint', false));
        await sidebar.locator('[data-run-export-choice="report"]').click();
        await acknowledge();
        await review.waitForFunction(() => Reflect.get(window, '__marketplacePrint') === true);
        const chapterCount = await map.locator('.run-map-chapter').count();
        assert.ok(chapterCount > 1);
        assert.ok((await map.locator('.run-map-diagram text').count()) > 0);
        const bytes = await review.pdf({ format: 'A4', printBackground: true });
        const text = compact(
          execFileSync('pdftotext', ['-', '-'], { input: bytes, encoding: 'utf8' })
        );
        const mapText = text.slice(text.indexOf('Narrative Map'));
        assert.match(mapText, /of 38 scenes visited/);
        assert.ok(!text.includes('Appendix: unvisited scenes'));
        for (const scene of tabletop.nodes)
          assert.ok(
            mapText.includes(compact(scene.data.title)),
            `Missing map scene: ${scene.data.title}`
          );
        if (out) writeFileSync(join(out, 'full-facilitator-map.pdf'), bytes);
        console.log(
          `Physical facilitator PDF: all 38 scene titles across ${chapterCount} Narrative Map chapters, no unvisited-scene appendix.`
        );
      }
      assert.deepEqual(await evidence(review), before, `${label}: exporting changed saved records`);
      await review.reload();
    }
    assert.deepEqual(failures, []);
  } finally {
    await browser.close();
  }
} finally {
  server.stop();
}
