import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import type { PlayLog } from '@/lib/runtime/playLog';
import { canonicalJson } from '@/lib/canonicalJson';
import { generateIdentity, signBytes, type Identity } from '@/lib/identity';
import { SCHEMA_VERSION } from '@/lib/storage';
import { sha256Hex } from '@/lib/marketplace';
import {
  buildPortableResult,
  serializePortableResult,
  type PortableResultEvidence,
} from '@/lib/resultEvidence';
import ResultsWorkspace from './ResultsWorkspace.svelte';

const START = '11111111-1111-4111-8111-111111111111';
const END = '22222222-2222-4222-8222-222222222222';
const OUTPUT = '33333333-3333-4333-8333-333333333333';
const MODIFIED = '2026-07-23T12:00:00.000Z';
const signatureDomain = new TextEncoder().encode('cynario\0result-evidence-signature\0v1\0');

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

function scenarioFixture(title = 'Facilitator fixture'): Scenario {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: SCHEMA_VERSION,
    meta: {
      title,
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
        data: {
          title: 'Done',
          content: '',
          outputs: [],
          outcome: { type: 'success', score: 87 },
        },
      },
    ],
    edges: [{ id: 'edge', source: START, sourceHandle: OUTPUT, target: END }],
  };
}

function completedLog(scenario: Scenario, minute: number): PlayLog {
  return {
    v: 1,
    scenarioId: scenario.id,
    undoModel: 'linear',
    seed: 1,
    startNodeId: START,
    steps: [{ nodeId: START, choice: OUTPUT }, { nodeId: END }],
    created: `2026-07-23T12:${String(minute).padStart(2, '0')}:00.000Z`,
    modified: `2026-07-23T12:${String(minute + 1).padStart(2, '0')}:00.000Z`,
    scenarioModified: scenario.meta.modified,
  };
}

async function resignInvalidRoute(
  source: PortableResultEvidence,
  identity: Identity
): Promise<PortableResultEvidence> {
  const result = structuredClone(source);
  result.body.run.trace[0].choice = 'fabricated-choice';
  const { resultId: _resultId, ...withoutId } = result.body;
  const idHash = await sha256Hex(canonicalJson(withoutId));
  if (!idHash) throw new Error('Missing SHA-256');
  result.body.resultId = `sha256-${idHash}`;
  const bodyHash = await sha256Hex(canonicalJson(result.body));
  if (!bodyHash) throw new Error('Missing SHA-256');
  result.integrity.bodySha256 = `sha256-${bodyHash}`;
  const bodyBytes = new TextEncoder().encode(canonicalJson(result.body));
  const signedBytes = new Uint8Array(signatureDomain.byteLength + bodyBytes.byteLength);
  signedBytes.set(signatureDomain, 0);
  signedBytes.set(bodyBytes, signatureDomain.byteLength);
  result.integrity.signature.value = await signBytes(signedBytes, identity.privateKey);
  return result;
}

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;
let downloadedBlob: Blob | null = null;
let clickedDownload = '';
let writeClipboard = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeClipboard = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: writeClipboard },
  });
  const storage = memoryStorage();
  const scenario = scenarioFixture();
  storage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
  storage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn((blob: Blob) => {
      downloadedBlob = blob;
      return 'blob:results-csv';
    }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    clickedDownload = this.download;
  });
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(ResultsWorkspace as never, { target });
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

function button(label: string, index = 0): HTMLButtonElement {
  const matches = [...(target?.querySelectorAll('button') ?? [])].filter((candidate) =>
    candidate.textContent?.includes(label)
  );
  const found = matches[index];
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function settleUntil(expected: string): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    flushSync();
    if (text().includes(expected)) return;
  }
  throw new Error(`Timed out waiting for: ${expected}`);
}

function importFiles(files: File[]) {
  const input = target?.querySelector('input[type="file"]') as HTMLInputElement | null;
  if (!input) throw new Error('Missing result file input');
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function groupText(index: number): string {
  const group = target?.querySelectorAll('[data-result-group]')[index];
  if (!group) throw new Error(`Missing result group ${index}`);
  return (group.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('facilitator result workspace', () => {
  it('explains the participant handoff and copies instructions with a manual fallback', async () => {
    expect(text()).toContain('Review result files');
    expect(text()).toContain(
      'complete the Scenario, choose Save results, download the result file, and send it through your agreed channel'
    );
    expect(button('Copy participant instructions').className).toContain('min-h-[44px]');

    button('Copy participant instructions').click();
    await settleUntil('Participant instructions copied.');
    expect(writeClipboard).toHaveBeenCalledWith(
      'Complete the Scenario, choose Save results, download the result file, and send it to me through our agreed channel.'
    );
    expect(target?.querySelector('#participant-copy-fallback')).toBeNull();

    writeClipboard.mockRejectedValueOnce(new Error('blocked'));
    button('Copy participant instructions').click();
    await settleUntil('Clipboard access was blocked.');
    const fallback = target?.querySelector(
      '#participant-copy-fallback'
    ) as HTMLTextAreaElement | null;
    expect(fallback?.value).toBe(
      'Complete the Scenario, choose Save results, download the result file, and send it to me through our agreed channel.'
    );
    expect(button('Select all').className).toContain('min-h-[44px]');
  });

  it('imports independently, separates trust facts, de-duplicates, reviews, and exports CSV', async () => {
    expect(text()).toContain('nothing is uploaded');
    expect(text()).toContain('clear when this page reloads');
    expect(text()).not.toMatch(/leaderboard|ranked/i);

    const scenario = scenarioFixture();
    const identity = await generateIdentity();
    const labeled = await buildPortableResult(
      scenario,
      completedLog(scenario, 1),
      identity,
      '=Analyst 7'
    );
    const anonymous = await buildPortableResult(scenario, completedLog(scenario, 3), identity);
    const invalidRoute = await resignInvalidRoute(
      await buildPortableResult(scenario, completedLog(scenario, 5), identity, 'Route check'),
      identity
    );
    const otherScenario = scenarioFixture('Unavailable Scenario');
    const unavailable = await buildPortableResult(
      otherScenario,
      completedLog(otherScenario, 7),
      identity,
      'Remote learner'
    );
    const tampered = serializePortableResult(labeled).replace(
      'Facilitator fixture',
      'Changed title'
    );
    const storageSize = localStorage.length;

    importFiles([
      new File([serializePortableResult(labeled)], 'labeled.cynario-result'),
      new File([serializePortableResult(anonymous)], 'anonymous.cynario-result'),
      new File([serializePortableResult(invalidRoute)], 'invalid-route.cynario-result'),
      new File([serializePortableResult(unavailable)], 'unavailable.cynario-result'),
      new File([serializePortableResult(labeled)], 'duplicate.cynario-result'),
      new File([tampered], 'tampered.cynario-result'),
    ]);
    await settleUntil('tampered.cynario-result');

    expect(text()).toContain('4 accepted');
    expect(groupText(0)).toContain(
      'Accepted 3 Scored 3 Average score 87 Outcomes Success 3 Reviewed 0 Needs attention 1'
    );
    expect(groupText(1)).toContain(
      'Accepted 1 Scored 1 Average score 87 Outcomes Success 1 Reviewed 0 Needs attention 1'
    );
    expect(text()).toContain('1 duplicate file was skipped');
    expect(text()).toContain('result ID does not match its evidence body');
    expect(text()).toContain('=Analyst 7 Self-asserted');
    expect(text()).toContain('Anonymous participant Anonymous');
    expect(text()).toContain('Device signature valid');
    expect(text()).toContain('Scenario matched');
    expect(text()).toContain('Scenario unavailable');
    expect(text()).toContain('Terminal route valid');
    expect(text()).toContain('Route mismatch');
    expect(text()).toContain('signed recorded summary');
    expect(text()).not.toMatch(/verified learner|authenticated completion|tamper-proof/i);
    expect(localStorage.length).toBe(storageSize);

    button('Mark reviewed').click();
    flushSync();
    expect(text()).toContain('1 reviewed');
    expect(groupText(0)).toContain('Reviewed 1');
    expect(text()).toContain('Reviewed ✓');

    button('Download CSV').click();
    expect(clickedDownload).toMatch(/^[a-z0-9-]+-session-results-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(downloadedBlob).not.toBeNull();
    const csv = await downloadedBlob!.text();
    expect(csv).toContain("'=Analyst 7");
    expect(csv).toContain('reviewed');
    expect(csv).toContain('"matched","invalid"');

    button('Clear all').click();
    flushSync();
    expect(text()).toContain('No results opened yet');
  });

  it('refuses an oversized file before reading it', async () => {
    const file = new File(['{}'], 'oversized.cynario-result');
    Object.defineProperty(file, 'size', { value: 2_000_001 });
    const read = vi.spyOn(file, 'text');

    importFiles([file]);
    await settleUntil('too large to inspect safely');

    expect(read).not.toHaveBeenCalled();
    expect(text()).toContain('oversized.cynario-result');
  });
});
