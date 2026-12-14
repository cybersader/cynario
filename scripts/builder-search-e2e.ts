// Run with bun run test:builder-search. An optional local URL reuses an existing server.
import assert from 'node:assert/strict';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const harness = createDevServerHarness({ port: 4436, externalUrl: process.argv[2] });
const origin = new URL(harness.baseUrl).origin;
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));

const scenario: Scenario = {
  id: '9d1bd81a-4fac-4119-854b-6b77d1a1b716',
  version: '3.0',
  meta: {
    title: 'Search test fixture',
    created: '2026-11-26T00:00:00Z',
    modified: '2026-11-26T00:00:00Z',
  },
  nodes: [
    {
      id: 'inbox',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Inbox review',
        content: 'notebook code-11 notebook.\n\nStatus is **green** today.',
        outputs: [{ id: 'escalate', type: 'button', label: 'Escalate request' }],
      },
    },
    {
      id: 'analyst',
      type: 'node',
      position: { x: 200, y: 0 },
      data: { title: 'Analyst notes', content: 'notebook code-22', outputs: [] },
    },
    {
      id: 'draft',
      type: 'node',
      position: { x: 400, y: 0 },
      data: { title: 'Draft review', content: 'notebook', outputs: [] },
    },
    {
      id: 'archive',
      type: 'node',
      position: { x: 600, y: 0 },
      data: { title: 'Archive review', content: 'notebook', outputs: [] },
    },
  ],
  edges: [],
};

let count = 0;
function pass(name: string) {
  count++;
  console.log(`✓ ${name}`);
}
async function focused(locator: Locator) {
  assert.ok(await locator.evaluate((el) => el === document.activeElement));
}
async function selectionInInput(locator: Locator) {
  return locator.evaluate((el: HTMLInputElement) =>
    el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
  );
}
async function waitForSource(page: Page, text: string) {
  await page
    .locator('[data-testid="scene-prose-editor"] .cm-content')
    .getByText(text, { exact: false })
    .first()
    .waitFor();
}

let browser: Browser | undefined;
let testPage: Page | undefined;
const errors: string[] = [];
try {
  await harness.start();
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await context.addInitScript(
    ({ scenario, origin }) => {
      if (
        window !== window.top ||
        location.origin !== origin ||
        localStorage.getItem(`cynario_scenario_${scenario.id}`)
      )
        return;
      localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
    },
    { scenario, origin }
  );
  const page = (testPage = await context.newPage());
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`${origin}/builder?id=${scenario.id}`);
  await page
    .getByRole('group', { name: 'Inbox review' })
    .getByRole('button', { name: /^Inbox review/ })
    .click();
  const source = page.locator('[data-testid="scene-prose-editor"] .cm-content');
  await source.focus();
  await focused(source);
  await page.keyboard.press('ControlOrMeta+f');
  const editorSearch = page.locator('.cm-panels-top .cm-search');
  const find = editorSearch.getByRole('textbox', { name: 'Find', exact: true });
  await find.waitFor();
  await focused(find);
  await find.fill('code-11');
  const editorReplace = editorSearch.getByRole('textbox', { name: 'Replace', exact: true });
  await editorReplace.fill('local-tag');
  await editorSearch.getByRole('button', { name: 'replace all', exact: true }).click();
  await waitForSource(page, 'local-tag');
  pass('Cmd/Ctrl+F opens the top CodeMirror bar; replace all edits the Scene');
  await editorSearch.getByRole('button', { name: 'close' }).click();
  await source.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await waitForSource(page, 'code-11');
  pass('Editor undo restores the original Scene source');

  await page.keyboard.press('ControlOrMeta+Shift+F');
  const panel = page.getByRole('region', { name: 'Search scenario', exact: true });
  const query = panel.getByRole('searchbox', { name: 'Search scenario text' });
  await query.waitFor();
  await focused(query);
  pass('Cmd/Ctrl+Shift+F opens Explorer search from inside CodeMirror');

  await query.fill('notebok');
  await panel.getByRole('heading', { name: 'Close matches' }).waitFor();
  assert.equal(
    await panel.getByRole('list', { name: 'Close matches' }).getByRole('listitem').count(),
    3
  );
  await query.fill('notebook');
  await panel.getByText('5 matches', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('heading', { name: 'Close matches' }).count(), 0);
  pass('Close matches are capped at three and disappear when an exact hit exists');

  await query.fill('Analyst');
  await panel.getByRole('button', { name: /Analyst notes/ }).click();
  const title = page.getByRole('textbox', { name: 'Scene name' });
  await title.waitFor();
  await focused(title);
  assert.equal(await selectionInInput(title), 'Analyst');
  pass('Title matches open the Scene and select only the matching title text');

  await query.fill('Escalate');
  await panel.getByRole('button', { name: /Inbox review/ }).click();
  const choice = page.getByRole('textbox', { name: 'Path label' }).first();
  await choice.waitFor();
  await focused(choice);
  assert.equal(await selectionInInput(choice), 'Escalate');
  pass('Choice matches open the relevant Path label and select the match');

  await query.fill('green today');
  await panel.getByRole('button', { name: /Inbox review/ }).click();
  await page.waitForFunction(() => window.getSelection()?.toString() === 'green today');
  pass('Text split by markup opens and highlights the actual rendered phrase');

  await query.fill('code-22');
  await panel.getByRole('button', { name: /Analyst notes/ }).click();
  await source.locator('.cm-flash').filter({ hasText: 'code-22' }).waitFor();
  await focused(source);
  pass('Source results reveal and highlight the exact span in the target editor');

  await panel.getByRole('button', { name: 'Replace', exact: true }).click();
  const replacement = panel.getByRole('textbox', { name: 'Replacement text' });
  await replacement.fill('single');
  await panel
    .getByRole('button', { name: 'Preview replacing this match in Analyst notes' })
    .click();
  await panel.getByRole('heading', { name: 'Replacement preview' }).waitFor();
  assert.equal(await panel.locator('del').textContent(), 'code-22');
  assert.equal(await panel.locator('ins').textContent(), 'single');
  await waitForSource(page, 'code-22');
  await panel.getByRole('button', { name: 'Apply replacement', exact: true }).click();
  await waitForSource(page, 'single');
  await page.keyboard.press('ControlOrMeta+z');
  await waitForSource(page, 'code-22');
  pass('Replace one preserves source until approval and is undoable');

  await panel.getByRole('button', { name: 'Regex', exact: true }).click();
  await query.fill('[');
  await panel.getByText('Enter a valid regular expression.').waitFor();
  await query.fill('code-([0-9]+)');
  await panel.getByText('2 matches', { exact: true }).waitFor();
  await replacement.fill('item-$1');
  await panel.getByRole('button', { name: 'Preview replace all' }).click();
  await panel.getByText('2 changes in 2 Scenes.', { exact: true }).waitFor();
  assert.deepEqual(await panel.locator('ins').allTextContents(), ['item-11', 'item-22']);
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await waitForSource(page, 'code-22');
  await panel.getByRole('button', { name: 'Preview replace all' }).click();
  await panel.getByRole('button', { name: 'Apply all replacements' }).click();
  await waitForSource(page, 'item-22');
  pass('Regex errors recover and replace-all previews concrete capture substitutions');

  await page.keyboard.press('ControlOrMeta+z');
  await panel.getByText('2 matches', { exact: true }).waitFor();
  await waitForSource(page, 'code-22');
  await page.keyboard.press(
    process.platform === 'darwin' ? 'ControlOrMeta+Shift+Z' : 'ControlOrMeta+y'
  );
  await panel.getByText('No exact matches.', { exact: true }).waitFor();
  await waitForSource(page, 'item-22');
  pass('One Builder undo restores both Scenes, and one redo replaces both again');

  await query.focus();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  const trigger = page.getByRole('button', { name: 'Search scenario', exact: true });
  await focused(trigger);
  pass('Escape closes Explorer search and restores keyboard focus');
  assert.deepEqual(errors, []);
  pass('No uncaught browser errors');
  console.log(`${count} Builder search checks passed.`);
} catch (error) {
  if (errors.length) console.error('Browser errors:', errors);
  const snapshot = await testPage
    ?.locator('body')
    .ariaSnapshot({ timeout: 2000 })
    .catch(() => 'Unavailable');
  if (snapshot) console.error('Builder state:', snapshot.slice(0, 3000));
  if (testPage)
    console.error(
      'Search diagnostics:',
      await testPage
        .evaluate(() => ({
          active: document.activeElement?.className,
          panels: Array.from(document.querySelectorAll('.cm-search')).map((el) => ({
            parent: el.parentElement?.className,
            text: el.textContent,
          })),
        }))
        .catch(() => 'Unavailable')
    );
  throw error;
} finally {
  await browser?.close();
  harness.stop();
}
