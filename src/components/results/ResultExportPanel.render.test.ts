import { installSiteTelemetry } from '@/lib/telemetry/startup';
import * as milestones from '@/lib/telemetry/milestones';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import type { PlayLog } from '@/lib/runtime/playLog';
import ResultExportPanel from './ResultExportPanel.svelte';

const START = '11111111-1111-4111-8111-111111111111';
const END = '22222222-2222-4222-8222-222222222222';
const OUTPUT = '33333333-3333-4333-8333-333333333333';
const MODIFIED = '2026-07-23T12:00:00.000Z';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function fixture(): { scenario: Scenario; log: PlayLog } {
  const scenario: Scenario = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: '2.0',
    meta: {
      title: 'Result panel fixture',
      created: '2026-07-20T00:00:00.000Z',
      modified: MODIFIED,
    },
    startNodeId: START,
    nodes: [
      {
        id: START,
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: '',
          outputs: [{ id: OUTPUT, type: 'button', label: 'Finish' }],
        },
      },
      {
        id: END,
        type: 'outcome',
        position: { x: 300, y: 0 },
        data: { title: 'Done', content: '', outputs: [], outcome: { type: 'success' } },
      },
    ],
    edges: [{ id: 'edge', source: START, sourceHandle: OUTPUT, target: END }],
  };
  return {
    scenario,
    log: {
      v: 1,
      scenarioId: scenario.id,
      undoModel: 'linear',
      seed: 1,
      startNodeId: START,
      steps: [{ nodeId: START, choice: OUTPUT }, { nodeId: END }],
      created: '2026-07-23T12:01:00.000Z',
      modified: '2026-07-23T12:02:00.000Z',
      scenarioModified: MODIFIED,
    },
  };
}

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;
let downloadedBlob: Blob | null = null;
let clickedDownload = '';

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: memoryStorage(),
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn((blob: Blob) => {
      downloadedBlob = blob;
      return 'blob:result-test';
    }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    clickedDownload = this.download;
  });
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(ResultExportPanel as never, { target, props: fixture() });
  flushSync();
});

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  vi.restoreAllMocks();
  component = null;
  target = null;
  downloadedBlob = null;
  clickedDownload = '';
});

function text(): string {
  return (target?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function button(label: string): HTMLButtonElement {
  const found = [...(target?.querySelectorAll('button') ?? [])].find((candidate) =>
    candidate.textContent?.includes(label)
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function settleUntil(expected: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    flushSync();
    if (text().includes(expected)) return;
  }
  throw new Error(`Timed out waiting for: ${expected}`);
}

describe('Result export panel', () => {
  it('starts collapsed behind one Save results disclosure, then expands in place', () => {
    const toggle = button('Save results');
    expect(text()).toBe(
      'For your facilitator A signed result file to hand in. It leaves out your answers. Save results'
    );
    expect(target?.querySelectorAll('button')).toHaveLength(1);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(target?.querySelector('[data-result-export-details]')).toBeNull();
    expect(localStorage.length).toBe(0);

    toggle.click();
    flushSync();

    // the same button stays in place and now controls the revealed region
    expect(button('Save results')).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const details = target?.querySelector<HTMLElement>('[data-result-export-details]');
    expect(details).not.toBeNull();
    expect(toggle.getAttribute('aria-controls')).toBe(details?.id);
    expect(details?.id).toBeTruthy();
    expect(text()).toContain('Nothing is uploaded');
    expect(text()).toContain('does not verify identity or prove honest play');
    expect(text()).toContain('Name or participant code (optional, self-asserted)');
    expect(text()).toContain('What’s in the result file?');
    expect(text()).toContain('Learner answers, captured input, or final variables');
    expect(text()).toContain('Scenario prose, media, protected-source details, or passwords');
    expect(button('Download result file')).toBeTruthy();
    expect(target?.querySelector('details')?.open).toBe(false);
    expect(text()).not.toContain('Send to facilitator');
    expect(localStorage.length).toBe(0);
  });

  it('collapses again from the same keyboard-reachable disclosure button', () => {
    const toggle = button('Save results');
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('type')).toBe('button');
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    toggle.click();
    flushSync();
    expect(target?.querySelector('[data-result-export-details]')).not.toBeNull();
    toggle.click();
    flushSync();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(target?.querySelector('[data-result-export-details]')).toBeNull();
    expect(text()).toBe(
      'For your facilitator A signed result file to hand in. It leaves out your answers. Save results'
    );
    expect(document.activeElement).toBe(toggle);
  });

  it('creates the device identity only on explicit download', async () => {
    installSiteTelemetry();
    const completed = vi.spyOn(milestones, 'exportCompleted');
    button('Save results').click();
    flushSync();

    expect(localStorage.getItem('cynario_identity')).toBeNull();
    button('Download result file').click();
    flushSync();
    expect(button('Preparing file…').disabled).toBe(true);
    await settleUntil('Downloaded');

    expect(completed.mock.calls).toEqual([['json', downloadedBlob!.size]]);
    expect(clickedDownload).toMatch(/\.cynario-result$/);
    expect(downloadedBlob).not.toBeNull();
    expect(localStorage.length).toBe(1);
    expect(localStorage.key(0)).toBe('cynario_identity');
  });
});
