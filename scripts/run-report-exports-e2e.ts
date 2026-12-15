// Browser gate: the run review page, its Export area and print, under the production code path.
// Plays a synthetic Scenario through the Presenter, then checks the readable report on desktop and
// phone widths, the Observer-safe and Full facilitator settings, the Run data (JSON) and Spreadsheet
// (CSV) downloads, the phone Export sheet and the printed PDF. Synthetic data only.
// Run: bun scripts/run-report-exports-e2e.ts
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario';

const PORT = 4441;
const id = 'northwind-clinic-ransomware';
const scenario: Scenario = {
  id,
  version: '3',
  startNodeId: 'alert',
  meta: {
    title: 'Ransomware at Northwind Clinic',
    contentVersion: '2',
    description:
      'A fictional tabletop exercise. A small clinic finds its imaging server encrypted overnight.',
    author: 'Sample facilitator',
    tags: ['tabletop', 'ransomware', 'healthcare'],
    created: '2026-11-20T09:00:00.000Z',
    modified: '2026-11-28T16:30:00.000Z',
  },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  variables: [
    { id: 'containment', label: 'Containment', type: 'number', initial: 0 },
    { id: 'downtime_hours', label: 'Downtime hours', type: 'number', initial: 0 },
    { id: 'backup_roll', label: 'Backup restore roll', type: 'number', initial: 0 },
    { id: 'paid_ransom', label: 'Ransom paid', type: 'boolean', initial: false },
  ],
  outcomeRules: [
    {
      id: 'ready',
      when: { '>=': [{ var: 'containment' }, 3] },
      ending: 'Contained with paper fallback',
      scoreBand: 'Ready',
      feedback: 'The team isolated early and kept patients moving on paper.',
    },
    { id: 'else', ending: 'Extended outage', scoreBand: 'Needs practice' },
  ],
  facilitation: {
    v: 1,
    supportDocuments: [
      {
        id: '0a6f1c52-3b7e-4c1d-9e55-1d2f3a4b5c6d',
        title: 'Downtime procedure',
        content:
          '# Downtime procedure\n\n**Owner:** Clinic manager\n\n1. Announce downtime on the front desk radio.\n2. Switch intake to numbered paper forms.\n3. Call the imaging vendor support line.\n\n| Role | First action |\n| --- | --- |\n| Front desk | Paper intake |\n| IT on call | Isolate the server |\n| Clinic manager | Notify leadership |\n',
      },
    ],
  },
  nodes: [
    {
      id: 'alert',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Overnight alert',
        content:
          '## 02:10, imaging server\n\nThe night nurse reports that **X-ray files will not open**. A text file on the desktop demands payment.\n\n- 6 patients are booked for imaging at 08:00\n- The IT contractor is not on site until 07:30\n\nWhat does the team do first?',
        sceneMode: 'decision',
        presenterNotes:
          '**Ask the room:** who owns this call at 02:10?\n\n- Give the group 3 minutes\n- Inject if they stall: *the nurse calls back, a second PC shows the same note*\n\n> Watch for anyone suggesting a reboot.',
        outputs: [
          { id: 'isolate', type: 'button', label: 'Isolate the imaging server now', order: 0 },
          { id: 'wait', type: 'button', label: 'Wait for the morning IT shift', order: 1 },
        ],
      },
    },
    {
      id: 'scope',
      type: 'info',
      position: { x: 300, y: 0 },
      data: {
        title: 'Scope the damage',
        content:
          '# What we know at 03:00\n\n- Imaging server encrypted\n- Two reception PCs show the note\n\n---\n\n# What we do not know\n\n- Whether patient records left the building\n- How the attacker got in\n\n---\n\n# Who needs to hear\n\n- Clinic manager\n- Imaging vendor\n- Insurer hotline',
        sceneMode: 'slides',
        presenterNotes: 'Keep this short. The **unknowns** slide is the one to dwell on.',
        outputs: [{ id: 'next', type: 'button', label: 'Continue to recovery', order: 0 }],
      },
    },
    {
      id: 'restore',
      type: 'decision',
      position: { x: 600, y: 0 },
      data: {
        title: 'Restore from backup',
        content:
          'The last backup ran **4 days ago**. Nobody has tested a restore this year.\n\nRoll for the restore, then decide how to respond to the ransom note.',
        sceneMode: 'decision',
        presenterNotes:
          'A roll of **1 or 2** means the backup is corrupt. Read the number aloud. PRIVATE-NOTE-4417',
        logic: {
          onExit: [{ type: 'roll', var: 'backup_roll', min: 1, max: 6, id: 'restore-roll' }],
        },
        outputs: [
          { id: 'refuse', type: 'button', label: 'Refuse to pay and restore', order: 0 },
          { id: 'negotiate', type: 'button', label: 'Open a negotiation', order: 1 },
        ],
      },
    },
    {
      id: 'reopen',
      type: 'outcome',
      position: { x: 900, y: 0 },
      data: {
        title: 'Clinic reopens on paper',
        content:
          'Imaging restarts at **11:40** from the restored backup. Reception ran on paper forms for the morning.',
        sceneMode: 'decision',
        outputs: [],
        outcome: { type: 'success', score: 80, feedback: 'Early isolation limited the spread.' },
      },
    },
    {
      id: 'stalled',
      type: 'outcome',
      position: { x: 900, y: 200 },
      data: {
        title: 'Negotiation stalls',
        content: 'Two days pass with imaging offline.',
        sceneMode: 'decision',
        outputs: [],
        outcome: { type: 'failure', score: 30 },
      },
    },
  ],
  edges: [
    {
      id: 'e1',
      source: 'alert',
      sourceHandle: 'isolate',
      target: 'scope',
      data: { logic: { onChoice: [{ type: 'inc', var: 'containment', value: 3 }] } },
    },
    {
      id: 'e2',
      source: 'alert',
      sourceHandle: 'wait',
      target: 'scope',
      data: { logic: { onChoice: [{ type: 'inc', var: 'downtime_hours', value: 5 }] } },
    },
    { id: 'e3', source: 'scope', sourceHandle: 'next', target: 'restore' },
    {
      id: 'e4',
      source: 'restore',
      sourceHandle: 'refuse',
      target: 'reopen',
      data: { logic: { onChoice: [{ type: 'inc', var: 'downtime_hours', value: 9 }] } },
    },
    {
      id: 'e5',
      source: 'restore',
      sourceHandle: 'negotiate',
      target: 'stalled',
      data: { logic: { onChoice: [{ type: 'setFlag', var: 'paid_ransom' }] } },
    },
  ],
};

const harness = createDevServerHarness({ port: PORT });
const IPHONE = { width: 393, height: 852 };
const DESKTOP = { width: 1366, height: 900 };
const PRIVATE = ['PRIVATE-NOTE-4417', 'Downtime procedure', 'Negotiation stalls'];

async function step(name: string, action: () => Promise<void>) {
  const started = Date.now();
  await action();
  console.log(`ok ${name} (${Date.now() - started} ms)`);
}

/** Names typed on the review page; they are in the exports but never in a filename. */
const TYPED = { facilitator: 'Pat Typedname', roles: 'Alex Rolename, Sam Rolename' };
const DATE = '\\d{4}-\\d{2}-\\d{2}';
/** The approved descriptive stem: title, version, UTC date, kind, audience, run id's last 6. */
function stemPattern(prefix: string, kind: string, label: string, runId: string): RegExp {
  return new RegExp(`^${prefix}-${DATE}-${kind}-${label}-${runId.slice(-6)}$`);
}
function assertSafeName(name: string): void {
  assert.match(name, /^[a-z0-9-]+\.[a-z]+$/, `path-safe name: ${name}`);
  for (const secret of [...PRIVATE, 'typedname', 'rolename'])
    assert.ok(!name.includes(secret.toLowerCase().replaceAll(' ', '-')), `${name} hides ${secret}`);
}

async function download(page: Page, selector: string): Promise<{ name: string; text: string }> {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  const path = await file.path();
  return { name: file.suggestedFilename(), text: await readFile(path!, 'utf8') };
}

await harness.start();
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: DESKTOP, acceptDownloads: true });
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === harness.baseUrl ? route.continue() : route.abort()
  );
  const errors: string[] = [];
  context.on('weberror', (error) => errors.push(error.error().message));
  const presenter = await context.newPage();
  await presenter.goto(`${harness.baseUrl}/scenarios/`);
  await presenter.evaluate((value) => {
    localStorage.setItem(`cynario_scenario_${value.id}`, JSON.stringify(value));
    localStorage.setItem('cynario_scenario_index', JSON.stringify([value.id]));
  }, scenario);
  let reviewHref = '';
  await step('present the run', async () => {
    await presenter.goto(`${harness.baseUrl}/presenter?id=${id}`);
    await presenter
      .getByRole('button', { name: /Start presentation and open participant/ })
      .click({ timeout: 90_000 });
    const choose = async (name: string) => {
      try {
        await presenter
          .getByRole('button', { name, exact: true })
          .first()
          .click({ timeout: 30_000 });
      } catch (error) {
        // Synthetic fixture only. Report both windows; a room startup failure otherwise looks like a missing button.
        console.error('Run setup failed:', name, errors);
        for (const window of context.pages())
          console.error(
            new URL(window.url()).pathname,
            (await window.locator('body').innerText()).slice(0, 1800)
          );
        throw error;
      }
      await presenter.waitForTimeout(700);
    };
    await choose('Isolate the imaging server now');
    for (let i = 0; i < 2; i++) {
      await presenter.keyboard.press('ArrowRight');
      await presenter.waitForTimeout(600);
    }
    await choose('Continue to recovery');
    await choose('Refuse to pay and restore');
    const link = presenter.getByRole('link', { name: 'Review this run' });
    await link.waitFor({ timeout: 30_000 });
    reviewHref = new URL((await link.getAttribute('href'))!, harness.baseUrl).toString();
  });

  const page = await context.newPage();
  await step('Observer-safe report on desktop', async () => {
    await page.goto(reviewHref);
    const report = page.locator('[data-run-report="observer-safe"]');
    await report.waitFor({ timeout: 60_000 });
    const text = await report.innerText();
    for (const expected of [
      'Ransomware at Northwind Clinic',
      'Contained with paper fallback',
      'Successful outcome',
      'Slide 1 of 3',
      'Slide 3 of 3',
      'Choice made',
      'Isolate the imaging server now',
      'Not in this view',
    ])
      assert.ok(text.includes(expected), `report shows ${expected}`);
    for (const secret of PRIVATE)
      assert.ok(!text.includes(secret), `observer report hides ${secret}`);
    assert.equal(await report.locator('img, iframe, script, a[href]').count(), 0);
    // The formatted "What was shown" keeps structure, never raw Markdown.
    assert.ok((await report.locator('[data-run-shown] .prose strong').count()) > 0);
    assert.ok(!text.includes('**'), 'no raw Markdown emphasis in the report');
    assert.ok(await page.locator('.export-side [data-run-export]').isVisible());
    assert.equal(await page.locator('[data-run-export-open]').isVisible(), false);
  });

  await step('type facilitator and participant details (kept out of file names)', async () => {
    await page.locator('[data-run-details-edit]').first().click();
    await page.locator('[data-run-details-name]').fill(TYPED.facilitator);
    await page.locator('[data-run-details-count]').fill('2');
    await page.locator('[data-run-details-roles]').fill(TYPED.roles);
    await page.locator('[data-run-details-save]').click();
  });

  let presentedRunId = '';
  const presentedNames: string[] = [];
  await step('Observer-safe run data and spreadsheet', async () => {
    const json = await download(page, '.export-side [data-run-export-choice="json"]');
    const data = JSON.parse(json.text);
    presentedRunId = data.run.id;
    assert.equal(data.scenario.contentVersion, '2');
    assert.equal(data.run.facilitator, TYPED.facilitator, 'typed details are in the file');
    const stem = json.name.replace(/\.json$/, '');
    assert.match(
      stem,
      stemPattern('ransomware-at-northwind-clinic-v2', 'presented', 'observer-safe', presentedRunId)
    );
    assert.equal(stem.match(/\d{4}-\d{2}-\d{2}/)?.[0], data.run.startedAt.slice(0, 10), 'UTC date');
    assertSafeName(json.name);
    presentedNames.push(json.name);
    assert.equal(data.format, 'cynario-run-export/1');
    assert.equal(data.audience, 'observer-safe');
    assert.equal(data.outcome.score, 80);
    assert.deepEqual(
      data.steps[1].slides.map((slide: { number: string }) => slide.number),
      ['1', '2', '3']
    );
    assert.equal(data.variables, null);
    assert.equal(data.missing.variables, 'facilitator-only');
    for (const secret of PRIVATE) assert.ok(!json.text.includes(secret), `JSON hides ${secret}`);
    const csv = await download(page, '.export-side [data-run-export-choice="csv"]');
    assert.equal(csv.name, `${stem}.csv`, 'spreadsheet shares the JSON stem');
    presentedNames.push(csv.name);
    assert.ok(csv.text.startsWith('step,scene_id,scene,mode,entered_at,duration_seconds,row_type'));
    assert.ok(csv.text.includes('Slide 2 of 3'));
    for (const secret of PRIVATE) assert.ok(!csv.text.includes(secret), `CSV hides ${secret}`);
  });

  await step('raw evidence bundle has its own distinct descriptive name', async () => {
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      (async () => {
        await page.locator('.export-side [data-run-export-choice="bundle"]').click();
        await page.locator('[data-audit-confirmation]').waitFor({ timeout: 30_000 });
        const acknowledge = page.locator('[data-audit-acknowledge]');
        if (await acknowledge.isVisible()) await acknowledge.check();
        await page.locator('[data-audit-confirm]').click();
      })(),
    ]);
    const name = file.suggestedFilename();
    assert.match(
      name.replace(/\.json$/, ''),
      stemPattern('ransomware-at-northwind-clinic', 'presented', 'raw-evidence', presentedRunId)
    );
    assertSafeName(name);
    assert.ok(!presentedNames.includes(name));
    presentedNames.push(name);
    const bundle = JSON.parse(await readFile((await file.path())!, 'utf8'));
    assert.equal(bundle.format, 'cynario-presentation-audit/1', 'bundle format unchanged');
    // The bundle confirmation replaces the review state; start the next steps from a fresh view.
    await page.goto(reviewHref);
    await page.locator('[data-run-report="observer-safe"]').waitFor({ timeout: 60_000 });
  });

  await step('Full facilitator asks first, then adds private detail', async () => {
    await page.locator('[data-run-audience-choice="full-facilitator"]').click();
    await page.locator('[data-audit-confirmation="report"]').waitFor();
    await page.locator('[data-audit-acknowledge]').check();
    await page.locator('[data-audit-confirm]').click();
    const report = page.locator('[data-run-report="full-facilitator"]');
    await report.waitFor({ timeout: 30_000 });
    const text = await report.innerText();
    for (const expected of [
      'Final variables',
      'Downtime procedure',
      'Negotiation stalls',
      'Backup restore roll',
    ])
      assert.ok(text.includes(expected), `full report shows ${expected}`);
    let fullName = '';
    const json = await (async () => {
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        (async () => {
          await page.locator('.export-side [data-run-export-choice="json"]').click();
          await page.locator('[data-audit-confirmation="report"]').waitFor();
          await page.locator('[data-audit-acknowledge]').check();
          await page.locator('[data-audit-confirm]').click();
        })(),
      ]);
      fullName = file.suggestedFilename();
      return JSON.parse(await readFile((await file.path())!, 'utf8'));
    })();
    assert.equal(json.audience, 'full-facilitator');
    assert.match(
      fullName.replace(/\.json$/, ''),
      stemPattern(
        'ransomware-at-northwind-clinic-v2',
        'presented',
        'full-facilitator',
        presentedRunId
      )
    );
    assertSafeName(fullName);
    presentedNames.push(fullName);
    assert.ok(
      json.variables.some(
        (v: { id: string; final: number }) => v.id === 'containment' && v.final === 3
      )
    );
  });

  await step('print gives paged output with a running header and footer', async () => {
    const reviewTitle = await page.title();
    await page.evaluate(() => {
      window.print = () => {
        Reflect.set(window, '__printTitle', document.title);
        // Simulate a browser which captures the page after print() returns.
        setTimeout(() => {
          const copy = document.documentElement.cloneNode(true) as HTMLElement;
          for (const script of copy.querySelectorAll('script')) script.remove();
          Reflect.set(window, '__printMarkup', '<!doctype html>' + copy.outerHTML);
        }, 0);
      };
    });
    await page.locator('.export-side [data-run-export-choice="report"]').click();
    await page.locator('[data-audit-confirmation="report"]').waitFor();
    await page.locator('[data-audit-acknowledge]').check();
    await page.locator('[data-audit-confirm]').click();
    await page.waitForFunction(() => Reflect.has(window, '__printMarkup'), null, {
      timeout: 30_000,
    });
    const markup = await page.evaluate(() => Reflect.get(window, '__printMarkup') as string);
    await page.emulateMedia({ media: 'print' });
    assert.ok(
      await page.locator('[data-run-report]').isVisible(),
      'report printable after print returns'
    );
    assert.ok(markup.includes('counter(pages)'), 'page numbers in the print style');
    // Save as PDF suggests the page title: the same stem as the JSON and CSV, audience included.
    assert.equal(
      `${await page.evaluate(() => Reflect.get(window, '__printTitle'))}.json`,
      presentedNames[3],
      'Save as PDF name matches the Full facilitator JSON'
    );
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await page.title(), reviewTitle, 'tab title restored after printing');
    assert.equal(
      await page.locator('[data-run-report]').isVisible(),
      false,
      'authorization cleared'
    );
    await page.emulateMedia({ media: 'screen' });
    const snapshot = await context.newPage();
    const address = `${harness.baseUrl}/__run_report_print`;
    await snapshot.route(address, (route) =>
      route.fulfill({ body: markup, contentType: 'text/html' })
    );
    await snapshot.goto(address);
    for (const format of ['A4', 'Letter'] as const) {
      const pdf = (await snapshot.pdf({ format })).toString('latin1');
      const pages = pdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
      assert.ok(pages >= 2, `${format} has at least two pages (got ${pages})`);
    }
    await snapshot.emulateMedia({ media: 'print' });
    assert.equal(await snapshot.locator('.export-side').isVisible(), false);
    assert.equal(await snapshot.locator('nav[aria-label="Run navigation"]').isVisible(), false);
    await snapshot.close();
  });

  await step('phone width uses the Export sheet', async () => {
    await page.setViewportSize(IPHONE);
    await page.reload();
    await page.locator('[data-run-report]').waitFor({ timeout: 60_000 });
    assert.equal(await page.locator('.export-side').isVisible(), false);
    await page.locator('[data-run-export-open]').click();
    const sheet = page.locator('#run-export-sheet');
    await sheet.waitFor();
    assert.equal(await sheet.locator('[data-run-export-choice]').count(), 4);
    const box = await sheet.boundingBox();
    assert.ok(box && box.width <= IPHONE.width + 1, 'sheet fits the phone width');
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    assert.ok(overflow <= 1, `no sideways scroll on a phone (${overflow}px)`);
  });

  await step('solo run is recorded, exported and listed with presented runs', async () => {
    const player = await context.newPage();
    await player.setViewportSize(IPHONE);
    await player.goto(`${harness.baseUrl}/player?id=${id}`);
    const choose = async (name: string) => {
      await player.getByRole('button', { name }).first().click({ timeout: 30_000 });
      await player.waitForTimeout(500);
    };
    await choose('Isolate the imaging server now');
    for (let i = 0; i < 3; i++) await player.keyboard.press('ArrowRight');
    await choose('Continue to recovery');
    await choose('Refuse to pay and restore');
    const exports = player.locator('[data-solo-run-exports]');
    await exports.waitFor({ timeout: 30_000 });
    assert.ok(await player.locator('[data-result-export-toggle]').isVisible(), 'signed file kept');
    assert.ok((await exports.innerText()).includes('include what you typed'));
    const records = exports.getByRole('button', { name: 'Download a copy', exact: true });
    const formats = exports.locator('[data-solo-export]');
    assert.equal(await records.getAttribute('aria-expanded'), 'false');
    assert.equal(await formats.count(), 0);
    await records.click();
    assert.equal(await records.getAttribute('aria-expanded'), 'true');
    assert.equal(await formats.count(), 3);
    assert.ok((await exports.innerText()).includes('Nothing is uploaded.'));
    assert.equal(
      await player.locator('[data-result-export-toggle]').getAttribute('aria-expanded'),
      'false'
    );
    const json = await download(player, '[data-solo-export="json"]');
    const data = JSON.parse(json.text);
    assert.equal(data.run.kind, 'solo');
    assert.equal(data.audience, 'participant');
    assert.ok(
      data.steps.every((s: { enteredAt: string | null }) => typeof s.enteredAt === 'string')
    );
    assert.equal(data.outcome.score, 80);
    assert.match(
      json.name.replace(/\.json$/, ''),
      stemPattern('ransomware-at-northwind-clinic-v2', 'solo', 'participant', data.run.id)
    );
    assertSafeName(json.name);
    presentedNames.push(json.name);

    // Edit the Scenario's version after the run: the solo export no longer vouches for a
    // version (scenario-not-matching), so its names drop it rather than borrow the new one.
    await player.evaluate((key) => {
      const stored = JSON.parse(localStorage.getItem(key)!);
      stored.meta.contentVersion = '3';
      stored.meta.modified = new Date().toISOString(); // as a Builder edit records it
      localStorage.setItem(key, JSON.stringify(stored));
    }, `cynario_scenario_${id}`);

    await player.goto(`${harness.baseUrl}/scenarios/review?id=${id}`);
    await player.locator('[data-run-history-page]').waitFor({ timeout: 60_000 });
    assert.equal(await player.locator('[data-run-history-entry="presented"]').count(), 1);
    assert.equal(await player.locator('[data-run-history-entry="solo"]').count(), 1);
    await player.locator('[data-run-history-entry="solo"] [data-run-history-review]').click();
    await player.locator('[data-run-report="participant"]').waitFor({ timeout: 60_000 });
    const report = await player.locator('[data-run-report]').innerText();
    assert.ok(report.includes('Played solo') || report.includes('PLAYED SOLO'));
    assert.ok(!report.includes('PRIVATE-NOTE-4417'), 'participant record hides facilitator notes');

    // Save as PDF for the solo run suggests the JSON name's stem; the title comes back on a
    // delayed afterprint (phones return from print() before the sheet closes).
    await player.locator('[data-run-export-open]').click();
    await player.locator('#run-export-sheet [data-run-preview]').click();
    const preview = player.getByRole('dialog', { name: 'Print preview' });
    await preview.locator('[data-print]:enabled').waitFor();
    const pageText = await preview.frameLocator('iframe').locator('body').innerText();
    assert.match(pageText, /Historical page unavailable/);
    assert.doesNotMatch(pageText, /PRIVATE-NOTE-4417/);
    await preview.getByRole('button', { name: 'Close preview' }).click();
    const reviewTitle = await player.title();
    await player.evaluate(() => {
      window.print = () => Reflect.set(window, '__printTitle', document.title);
    });
    await player.locator('[data-run-export-open]').click();
    await player.locator('#run-export-sheet [data-run-export-choice="report"]').click();
    await player.waitForFunction(() => Reflect.has(window, '__printTitle'), null, {
      timeout: 30_000,
    });
    const printTitle = await player.evaluate(() => Reflect.get(window, '__printTitle') as string);
    assert.match(
      printTitle,
      stemPattern('ransomware-at-northwind-clinic', 'solo', 'participant', data.run.id)
    );
    assert.ok(!/-v[23]-/.test(printTitle), 'no version the export does not vouch for');
    presentedNames.push(`${printTitle}.pdf (Save as PDF)`);
    assert.equal(await player.title(), printTitle, 'title held while the print sheet is open');
    await player.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await player.title(), reviewTitle, 'tab title restored after cancel');
    // The same review's run data and spreadsheet share the PDF's exact stem.
    for (const kind of ['json', 'csv']) {
      if (!(await player.locator('#run-export-sheet').isVisible()))
        await player.locator('[data-run-export-open]').click();
      const file = await download(player, `#run-export-sheet [data-run-export-choice="${kind}"]`);
      assert.equal(file.name, `${printTitle}.${kind}`, `solo ${kind} matches the PDF name`);
      presentedNames.push(file.name);
      if (kind === 'json') {
        const reviewed = JSON.parse(file.text);
        assert.equal(reviewed.scenario.contentVersion, null);
        assert.equal(reviewed.scenario.missing.contentVersion, 'scenario-not-matching');
      }
    }

    await player.goto(`${harness.baseUrl}/scenarios/review?id=${id}`);
    await player.locator('[data-run-history-entry="solo"] [data-run-history-delete]').click();
    await player.locator('[data-run-delete-confirm]').click();
    await player.locator('[data-run-history-entry="solo"]').waitFor({ state: 'detached' });
    assert.equal(await player.locator('[data-run-history-entry="presented"]').count(), 1);
    await player.close();
  });

  assert.deepEqual(errors, [], 'no page errors');
  console.log(`downloaded names:\n  ${presentedNames.join('\n  ')}`);
  console.log('run report exports: all checks passed');
} finally {
  await browser.close();
  harness.stop();
}
