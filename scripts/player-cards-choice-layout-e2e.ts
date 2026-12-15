import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const harness = createDevServerHarness({ port: 4413, externalUrl: process.env.PLAYER_SMOKE_URL });
const labels = [
  'Review the available evidence before deciding how to contain the incident.',
  'Escalate to the incident response team and explain the current situation.',
  `Check the unusually long identifier: ${'incident'.repeat(30)}`,
  'Continue monitoring.',
];
const fixture = {
  id: 'cards-choice-proof',
  version: '3',
  startNodeId: 'start',
  meta: {
    title: 'Cards choice proof',
    created: '2026-10-01T00:00:00Z',
    modified: '2026-10-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Choose a response',
        content: 'Select the next response.',
        sceneMode: 'decision',
        outputs: labels.map((label, order) => ({
          id: `choice-${order}`,
          type: 'button',
          label,
          order,
        })),
      },
    },
    {
      id: 'finish',
      type: 'outcome',
      position: { x: 200, y: 0 },
      data: { title: 'Finished', content: 'Complete.', outputs: [] },
    },
  ],
  edges: labels.map((_, order) => ({
    id: `edge-${order}`,
    source: 'start',
    target: 'finish',
    sourceHandle: `choice-${order}`,
  })),
};

async function displayChoices(page: Page, label: 'Cards' | 'List'): Promise<void> {
  await page.getByRole('button', { name: 'View', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'View', exact: true });
  const choices = panel.getByRole('group', { name: 'Choices', exact: true });
  await choices.getByRole('button', { name: label, exact: true }).click();
  await panel.getByRole('button', { name: 'Close View', exact: true }).click();
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true });
  for (const theme of ['light', 'dark'] as const) {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      colorScheme: theme,
    });
    await context.addInitScript(
      ({ scenario, theme }) => {
        localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
        if (!localStorage.getItem('cynario_settings')) {
          localStorage.setItem(
            'cynario_settings',
            JSON.stringify({ theme, participantComfort: { v: 1, enabled: false } })
          );
        }
      },
      { scenario: fixture, theme }
    );
    const page = await context.newPage();
    await page.goto(`${harness.baseUrl}/player?id=${fixture.id}`, { waitUntil: 'networkidle' });
    await page.locator('[data-choice-layout="list"]').waitFor();
    assert.equal(await page.locator('[data-choice-number]').count(), 0);
    await displayChoices(page, 'Cards');
    const grid = page.locator('[data-choice-layout="cards"]');
    await grid.waitFor();
    assert.deepEqual(await grid.locator('[data-choice-number]').allTextContents(), [
      '1',
      '2',
      '3',
      '4',
    ]);
    const buttons = grid.locator('[data-standard-choice]');
    assert.deepEqual(await buttons.locator('span.text-fg').allTextContents(), labels);
    assert.equal(await buttons.locator('[aria-keyshortcuts]').count(), 0);
    for (const width of [375, 900]) {
      await page.setViewportSize({ width, height: 812 });
      const boxes = await buttons.evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        })
      );
      assert.ok(
        boxes.every((box) => box.width >= 44 && box.height >= 44),
        '44px choice tap targets'
      );
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        'no horizontal page overflow'
      );
      assert.ok(
        await buttons.evaluateAll((elements) =>
          elements.every((element) => element.scrollWidth <= element.clientWidth)
        ),
        'long labels wrap inside choices'
      );
      if (width === 375) assert.ok(boxes[1].y > boxes[0].y, 'mobile grid is one column');
      else {
        assert.equal(boxes[1].y, boxes[0].y, 'wide grid reads left to right');
        assert.ok(boxes[1].x > boxes[0].x);
      }
      await buttons.first().focus();
      await page.keyboard.press('Tab');
      assert.equal(
        await buttons.nth(1).evaluate((element) => element === document.activeElement),
        true,
        'Tab order equals reading order'
      );
      const afterFocus = await buttons.evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        })
      );
      assert.deepEqual(afterFocus, boxes, 'choices do not move while focusing');
    }
    await page.reload({ waitUntil: 'networkidle' });
    await grid.waitFor();
    assert.equal(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('cynario_settings')!).participantComfort.decision
            .choiceLayout
      ),
      'cards',
      'Cards survives reload'
    );
    await displayChoices(page, 'List');
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-choice-layout="list"]').waitFor();
    assert.equal(
      await page.locator('[data-choice-number]').count(),
      0,
      'List reset survives reload'
    );
    await context.close();
    console.log(
      `PASS ${theme}: default List, Cards order, 375/900px geometry, wrapping, tap targets, focus stability, reload persistence and reset`
    );
  }
} finally {
  await browser?.close();
  harness.stop();
}
