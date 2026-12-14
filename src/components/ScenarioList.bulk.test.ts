import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';

const storageApi = vi.hoisted(() => ({
  downloadScenario: vi.fn(
    async (_scenario: Scenario, _options?: unknown): Promise<'downloaded' | 'cancelled'> =>
      'downloaded'
  ),
}));

vi.mock('@/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage')>();
  return { ...actual, downloadScenario: storageApi.downloadScenario };
});

import ScenarioList from './ScenarioList.svelte';
import { saveScenario } from '@/lib/storage';
import { scenarios } from '@/stores/scenarioStore';
import { activeConfirm } from '@/stores/confirmStore';

function makeScenario(id: string, title: string): Scenario {
  return {
    id,
    version: '2.0',
    meta: {
      title,
      created: '2026-08-01T00:00:00.000Z',
      modified: '2026-08-01T00:00:00.000Z',
    },
    nodes: [
      {
        id: `${id}-scene`,
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Scene', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [],
  };
}

let cleanup: (() => void) | null = null;
let target: HTMLDivElement | null = null;
/** Every confirm request raised while a test runs — bulk delete must raise ONE. */
let confirmTitles: string[] = [];
let stopWatchingConfirms: (() => void) | null = null;

function render(): HTMLDivElement {
  target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioList as never, { target, props: { variant: 'full' } });
  cleanup = () => unmount(component);
  flushSync();
  return target;
}

function buttons(root: ParentNode): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('button')];
}

function byLabel(root: ParentNode, label: string): HTMLButtonElement {
  const found = buttons(root).find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === label
  );
  if (!found) throw new Error(`No button labelled "${label}"`);
  return found;
}

function bar(): HTMLElement {
  const found = target?.querySelector<HTMLElement>('[data-bulk-bar]');
  if (!found) throw new Error('Bulk action bar is not rendered');
  return found;
}

function cardTitles(): string[] {
  return [...(target?.querySelectorAll<HTMLElement>('.scenario-card h3') ?? [])].map(
    (h) => h.textContent?.trim() ?? ''
  );
}

function click(el: HTMLElement): void {
  el.click();
  flushSync();
}

beforeEach(() => {
  storageApi.downloadScenario.mockReset().mockResolvedValue('downloaded');
  confirmTitles = [];
  const unsub = activeConfirm.subscribe((c) => {
    if (c) confirmTitles.push(c.title);
  });
  stopWatchingConfirms = unsub;
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  stopWatchingConfirms?.();
  stopWatchingConfirms = null;
  target?.remove();
  target = null;
  activeConfirm.set(null);
  scenarios.set([]);
  localStorage.clear();
  storageApi.downloadScenario.mockClear();
  document.body.innerHTML = '';
});

describe('My Scenarios bulk selection', () => {
  it('deletes two selected scenarios behind ONE confirmation and clears the selection', async () => {
    saveScenario(makeScenario('one', 'Alpha drill'));
    saveScenario(makeScenario('two', 'Bravo drill'));
    saveScenario(makeScenario('three', 'Charlie drill'));

    const view = render();
    await vi.waitFor(() => expect(view.querySelectorAll('.scenario-card')).toHaveLength(3));
    expect(view.querySelector('[data-bulk-bar]')).toBeNull();

    click(view.querySelector<HTMLInputElement>('[data-select-toggle="one"]')!);
    click(view.querySelector<HTMLInputElement>('[data-select-toggle="two"]')!);

    expect(view.querySelector('[data-bulk-count]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '2 selected'
    );
    expect(view.querySelector<HTMLInputElement>('[data-select-toggle="one"]')?.checked).toBe(true);

    click(byLabel(bar(), 'Delete selected'));

    const dialog = view.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('h2')?.textContent).toBe('Delete 2 scenarios?');
    click(byLabel(dialog, 'Delete'));

    await vi.waitFor(() => expect(view.querySelectorAll('.scenario-card')).toHaveLength(1));
    expect(cardTitles()).toEqual(['Charlie drill']);
    // ONE confirmation for N scenarios, and no selection survives the delete.
    expect(confirmTitles).toEqual(['Delete 2 scenarios?']);
    expect(view.querySelector('[role="dialog"]')).toBeNull();
    expect(view.querySelector('[data-bulk-bar]')).toBeNull();
  });

  it('names a single selected scenario in the delete confirmation', async () => {
    saveScenario(makeScenario('only', 'Solo drill'));
    const view = render();
    await vi.waitFor(() => expect(view.querySelectorAll('.scenario-card')).toHaveLength(1));

    click(view.querySelector<HTMLInputElement>('[data-select-toggle="only"]')!);
    click(byLabel(bar(), 'Delete selected'));

    expect(view.querySelector('[role="dialog"] h2')?.textContent).toBe('Delete “Solo drill”?');
    click(byLabel(view.querySelector<HTMLElement>('[role="dialog"]')!, 'Delete'));

    await vi.waitFor(() => expect(view.querySelectorAll('.scenario-card')).toHaveLength(0));
    // An emptied library does not strand the bar.
    expect(view.querySelector('[data-bulk-bar]')).toBeNull();
  });

  it('explains both file actions and opens the source sheet with just the selected scenarios', () => {
    saveScenario(makeScenario('one', 'Alpha drill'));
    saveScenario(makeScenario('two', 'Bravo drill'));
    const view = render();
    click(view.querySelector<HTMLInputElement>('[data-select-toggle="one"]')!);
    expect(bar().textContent?.replace(/\s+/g, ' ')).toContain(
      'Download saves each scenario as its own file. A source is one file others add under Marketplace → Sources.'
    );
    click(byLabel(bar(), 'Make a source…'));
    const sheet = view.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Make a Marketplace source"]'
    )!;
    expect(sheet.querySelector('h2')?.textContent?.trim()).toBe('Make a Marketplace source');
    expect(sheet.textContent).toContain('1 selected scenario in one file');
    expect(sheet.textContent).toContain('Alpha drill');
    expect(sheet.textContent).not.toContain('Bravo drill');
    expect(byLabel(sheet, 'Download source').disabled).toBe(false);
    click(byLabel(sheet, 'Cancel'));
    expect(view.querySelector('[role="dialog"]')).toBeNull();
    expect(bar().querySelector('[data-bulk-count]')?.textContent).toContain('1 selected');
  });

  it('exports one file per selected scenario and closes the tray', async () => {
    saveScenario(makeScenario('one', 'Alpha drill'));
    saveScenario(makeScenario('two', 'Bravo drill'));

    const view = render();
    await vi.waitFor(() => expect(view.querySelectorAll('.scenario-card')).toHaveLength(2));

    click(view.querySelector<HTMLInputElement>('[data-select-toggle]')!);
    click(byLabel(bar(), 'Select all'));
    expect(view.querySelector('[data-bulk-count]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '2 selected'
    );

    click(byLabel(bar(), 'Download'));

    await vi.waitFor(() => expect(storageApi.downloadScenario).toHaveBeenCalledTimes(2));
    expect(storageApi.downloadScenario.mock.calls.map((call) => call[0].id).sort()).toEqual([
      'one',
      'two',
    ]);
    // No plaintext-disclosure prompt for ordinary (non protected-source) scenarios.
    expect(confirmTitles).toEqual([]);
    await vi.waitFor(() => expect(view.querySelector('[data-bulk-bar]')).toBeNull());
    expect(view.querySelectorAll('.scenario-card')).toHaveLength(2);
  });

  it.each([false, true])(
    'preserves the aggregate size warning without buffering media (continue=%s)',
    async (continueExport) => {
      const bundles = await import('@/lib/assets/scenarioBundle');
      const estimate = vi.spyOn(bundles, 'estimateBundleBytes').mockResolvedValue(16 * 1024 * 1024);
      try {
        for (const [id, title] of [
          ['one', 'Alpha drill'],
          ['two', 'Bravo drill'],
        ]) {
          const scenario = makeScenario(id, title);
          scenario.meta.cover = { image: `asset:sha256-${'a'.repeat(64)}` };
          saveScenario(scenario);
        }
        const view = render();
        click(view.querySelector<HTMLInputElement>('[data-select-toggle]')!);
        click(byLabel(bar(), 'Select all'));
        click(byLabel(bar(), 'Download'));
        await vi.waitFor(() =>
          expect(view.querySelector('[role="dialog"]')?.textContent).toContain(
            'This export includes media'
          )
        );
        expect(storageApi.downloadScenario).not.toHaveBeenCalled();
        const dialog = view.querySelector<HTMLElement>('[role="dialog"]')!;
        click(byLabel(dialog, continueExport ? 'Export anyway' : 'Cancel'));
        if (continueExport) {
          await vi.waitFor(() => expect(view.querySelector('[data-bulk-bar]')).toBeNull());
          expect(storageApi.downloadScenario).toHaveBeenCalledTimes(2);
          expect(storageApi.downloadScenario.mock.calls[0][1]).toMatchObject({
            largeSizeAcknowledged: true,
          });
        } else {
          await vi.waitFor(() =>
            expect(view.textContent).toContain('0 scenarios downloaded; selection retained.')
          );
          expect(view.querySelector('[data-bulk-count]')?.textContent).toContain('2 selected');
          expect(storageApi.downloadScenario).not.toHaveBeenCalled();
        }
        expect(confirmTitles).toEqual(['This export includes media']);
      } finally {
        estimate.mockRestore();
      }
    }
  );

  it.each(['cancelled', 'error'] as const)(
    'stops sequential bulk export on %s and reports partial downloads while retaining selection',
    async (outcome) => {
      for (const [id, title] of [
        ['one', 'Alpha drill'],
        ['two', 'Bravo drill'],
        ['three', 'Charlie drill'],
      ])
        saveScenario(makeScenario(id, title));
      storageApi.downloadScenario.mockResolvedValueOnce('downloaded');
      if (outcome === 'cancelled') storageApi.downloadScenario.mockResolvedValueOnce('cancelled');
      else storageApi.downloadScenario.mockRejectedValueOnce(new Error('failed'));
      const view = render();
      click(view.querySelector<HTMLInputElement>('[data-select-toggle]')!);
      click(byLabel(bar(), 'Select all'));
      click(byLabel(bar(), 'Download'));
      await vi.waitFor(() =>
        expect(view.textContent).toContain('1 of 3 scenarios downloaded; selection retained.')
      );
      expect(storageApi.downloadScenario).toHaveBeenCalledTimes(2);
      expect(view.querySelector('[data-bulk-count]')?.textContent).toContain('3 selected');
      expect(byLabel(bar(), 'Download').disabled).toBe(false);
    }
  );

  it('single cancellation is not reported as a download', async () => {
    saveScenario(makeScenario('one', 'Alpha drill'));
    storageApi.downloadScenario.mockResolvedValue('cancelled');
    const view = render();
    click(view.querySelector<HTMLButtonElement>('[aria-label="Export scenario"]')!);
    await vi.waitFor(() => expect(view.textContent).toContain('Export cancelled.'));
    expect(view.textContent).not.toContain('Scenario downloaded.');
  });

  it('clears the tray and returns focus to the last checkbox', async () => {
    saveScenario(makeScenario('one', 'Alpha drill'));
    const view = render();
    const check = view.querySelector<HTMLInputElement>('[data-select-toggle="one"]')!;
    click(check);
    click(byLabel(bar(), 'Clear'));
    await vi.waitFor(() => expect(document.activeElement).toBe(check));
    expect(check.checked).toBe(false);
    expect(view.querySelector('[data-bulk-bar]')).toBeNull();
  });

  it('removes hidden cards from the selection when searching', () => {
    saveScenario(makeScenario('one', 'Alpha drill'));
    saveScenario(makeScenario('two', 'Bravo drill'));
    const view = render();
    click(view.querySelector<HTMLInputElement>('[data-select-toggle]')!);
    click(byLabel(bar(), 'Select all'));
    const search = view.querySelector<HTMLInputElement>('input[placeholder]')!;
    search.value = 'Bravo';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(bar().querySelector('[data-bulk-count]')?.textContent).toContain('1 selected');
    click(byLabel(bar(), 'Delete selected'));
    expect(view.querySelector('[role="dialog"] h2')?.textContent).toBe('Delete “Bravo drill”?');
  });
});
