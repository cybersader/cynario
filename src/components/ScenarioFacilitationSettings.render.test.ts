import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import BuilderSettingsSheet from './BuilderSettingsSheet.svelte';
import { activeConfirm } from '@/stores/confirmStore';
import { currentScenario, hasUnsavedChanges, save } from '@/stores/scenarioStore';
import { getScenario } from '@/lib/storage';
import { clearHistory, historyStore, redo, undo } from '@/stores/historyStore';
import type { Scenario } from '@/types/scenario';

let cleanup: (() => void) | null = null;
const guideId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';

function fixture(): Scenario {
  return {
    id: 'scenario-facilitation-settings',
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'Facilitation settings',
      created: '2026-08-27T00:00:00.000Z',
      modified: '2026-08-27T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
    ],
    edges: [],
  };
}

function button(target: HTMLElement, name: string): HTMLButtonElement {
  const control = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent?.trim()) === name
  );
  expect(control, name).toBeDefined();
  return control!;
}

function click(target: HTMLElement, name: string) {
  button(target, name).click();
  flushSync();
}

function editDraft(element: HTMLInputElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

function mountSheet(scenario = fixture(), kind: 'root' | 'facilitation' = 'facilitation') {
  currentScenario.set(scenario);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const onpin = vi.fn();
  const sheet = mount(BuilderSettingsSheet as never, {
    target,
    props: {
      target: { kind },
      requestNonce: 0,
      saveStatus: 'saved',
      pinnedId: null,
      positions: new Map(),
      onclose: vi.fn(),
      onreplaytour: vi.fn(),
      onpin,
      onactivatepinned: vi.fn(),
    },
  });
  cleanup = () => unmount(sheet);
  flushSync();
  return { target, sheet: sheet as { prepareToClose: () => boolean }, onpin };
}

function viewOf(target: HTMLElement): EditorView {
  const editor = target.querySelector<HTMLElement>('[data-support-document-content]')!;
  const view = EditorView.findFromDOM(editor);
  expect(view).toBeTruthy();
  return view!;
}

function titleOf(target: HTMLElement): HTMLInputElement {
  return target.querySelector<HTMLInputElement>('[aria-label="Document title"]')!;
}

function append(view: EditorView, insert: string, action = 'input.type') {
  view.dispatch({ changes: { from: view.state.doc.length, insert }, userEvent: action });
  flushSync();
}

function mountDocument(content: string, otherContent = '') {
  const scenario = fixture();
  scenario.facilitation = {
    v: 1,
    supportDocuments: [
      { id: guideId, title: 'Guide', content },
      { id: otherId, title: 'Other', content: otherContent },
    ],
  };
  const { target, sheet, onpin } = mountSheet(scenario);
  target.querySelector<HTMLButtonElement>(`[data-facilitation-document="${guideId}"]`)!.click();
  flushSync();
  click(target, 'Edit');
  return {
    scenario,
    target,
    view: viewOf(target),
    sheet,
    onpin,
    stored: () => get(currentScenario)?.facilitation?.supportDocuments?.[0].content,
  };
}

function answerConfirm(ok: boolean) {
  const confirmation = get(activeConfirm);
  expect(confirmation?.danger).toBe(true);
  confirmation?.resolve(ok);
  activeConfirm.set(null);
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  get(activeConfirm)?.resolve(false);
  activeConfirm.set(null);
  clearHistory();
  hasUnsavedChanges.set(false);
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('Builder Settings sheet and facilitation documents', () => {
  it('renders sanitized Markdown lists, emphasis and links only in Read mode', () => {
    const source = [
      '- **Confirm** the departure',
      '- *Mark* the [tide chart][chart]',
      '',
      '7. Check the ledger',
      '8. Notify the watch',
      '',
      '[chart]: https://example.com/tides',
      '',
      'Keep <span id="raw-markup">this text</span>. [Unsafe](javascript:void(0))',
      '![Not loaded](/local-image.png)',
    ].join('\r\n');
    const { target, view, stored } = mountDocument(source);
    expect(view.contentDOM.textContent).toContain('- **Confirm**');

    click(target, 'Read');
    const list = view.contentDOM.querySelector('ul')!;
    expect([...list.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      'Confirm the departure',
      'Mark the tide chart',
    ]);
    expect(list.querySelector('strong')?.textContent).toBe('Confirm');
    expect(list.querySelector('em')?.textContent).toBe('Mark');
    expect(list.querySelector('a')?.getAttribute('href')).toBe('https://example.com/tides');
    expect(view.contentDOM.querySelector('ol')?.getAttribute('start')).toBe('7');
    expect(view.contentDOM.querySelectorAll('ol li')).toHaveLength(2);
    expect(view.contentDOM.querySelector('#raw-markup, img, a[href^="javascript:"]')).toBeNull();
    expect(view.contentDOM.textContent).toContain('Keep this text.');
    expect(view.contentDOM.textContent).not.toContain('**Confirm**');
    expect(view.state.doc.toString()).toBe(source);
    expect(stored()).toBe(source);

    click(target, 'Edit');
    expect(view.contentDOM.querySelector('ul, ol')).toBeNull();
    expect(view.contentDOM.textContent).toContain('7. Check the ledger');
  });

  it('shows all 15 settings groups and navigates from a setting keyword', () => {
    const { target } = mountSheet(fixture(), 'root');
    const nav = target.querySelector('[aria-label="Settings sections"]')!;
    expect(nav.textContent).toContain('This scenario');
    expect(nav.textContent).toContain('This browser');
    expect(nav.querySelectorAll('[data-settings-section]')).toHaveLength(15);
    const search = target.querySelector<HTMLInputElement>('[type="search"]')!;
    editDraft(search, 'markdown reference');
    expect(nav.querySelectorAll('[data-settings-section]')).toHaveLength(1);
    expect(nav.querySelector('[data-settings-section="facilitation"]')).toBeTruthy();
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    flushSync();
    expect(target.querySelector('[data-facilitation-settings]')).toBeTruthy();
    expect(nav.querySelectorAll('[data-settings-section]')).toHaveLength(15);
  });

  it('resolves the absent runtime default without writing it and authors documents through operations', () => {
    const { target } = mountSheet();
    expect(get(currentScenario)?.facilitation).toBeUndefined();
    expect(button(target, 'Participant-visible').getAttribute('aria-pressed')).toBe('true');
    expect(target.textContent).toContain('Not confidential.');
    expect(target.textContent).toContain('0 of 32');
    expect(target.querySelector('input[type="file"]')).toBeNull();

    click(target, 'Add document');
    const supportDocument = get(currentScenario)?.facilitation?.supportDocuments?.[0];
    expect(supportDocument?.title).toBe('New support document');
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('facilitation-document:add');
    editDraft(titleOf(target), 'Incident chronology');
    const content = 'Synthetic, publication-safe chronology content.';
    append(viewOf(target), content);
    click(target, 'Return to support documents');
    expect(get(currentScenario)?.facilitation?.supportDocuments?.[0]).toMatchObject({
      id: supportDocument?.id,
      title: 'Incident chronology',
      content,
    });
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('facilitation-document:update');
    const row = target.querySelector('[data-facilitation-document]')!;
    expect(row.textContent).toContain(`${content.length} characters`);
    expect(target.querySelector('[data-support-document-budget]')?.textContent).toContain(
      `${content.length} of 1,048,576 content characters`
    );

    click(target, 'Full runtime');
    expect(get(currentScenario)?.facilitation?.runtimeSharingDefault).toBe('full');
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('facilitation:update');
  });

  it('opens Read and search, pins by identity, and confirms before removing a document', async () => {
    const { target, view, onpin } = mountDocument('# Heading\nA reference.');
    click(target, 'Read');
    expect(view.state.readOnly).toBe(true);
    expect(view.contentDOM.tabIndex).toBe(0);
    expect(view.contentDOM.getAttribute('aria-readonly')).toBe('true');
    expect(target.querySelector('[aria-label="Document outline"]')?.textContent).toContain(
      'Heading'
    );
    click(target, 'Find in document');
    expect(target.querySelector('.cm-search')).toBeTruthy();
    click(target, 'Open beside scene');
    expect(onpin).toHaveBeenCalledWith(guideId, expect.objectContaining({ at: 0 }));
    click(target, 'Delete document');
    answerConfirm(false);
    await Promise.resolve();
    flushSync();
    expect(get(currentScenario)?.facilitation?.supportDocuments).toHaveLength(2);
    click(target, 'Delete document');
    answerConfirm(true);
    await Promise.resolve();
    flushSync();
    expect(get(currentScenario)?.facilitation?.supportDocuments?.map(({ id }) => id)).toEqual([
      otherId,
    ]);
    expect(target.querySelector('[data-facilitation-document-editor]')).toBeNull();
  });

  it('saves a one-character edit to a million-character document intact, including undo and redo', () => {
    const body = '0123456789'.repeat(100_000);
    const { scenario, view, sheet, stored } = mountDocument(body);
    expect(view.state.doc.toString()).toBe(body);
    append(view, '!');
    expect(sheet.prepareToClose()).toBe(true);
    expect(stored()).toBe(body + '!');
    expect(save()).toBe(true);
    expect(getScenario(scenario.id)?.facilitation?.supportDocuments?.[0].content).toBe(body + '!');
    expect(undo()).toBe(true);
    flushSync();
    expect(stored()).toBe(body);
    expect(view.state.doc.toString()).toBe(body);
    expect(redo()).toBe(true);
    flushSync();
    expect(stored()).toBe(body + '!');
    expect(view.state.doc.toString()).toBe(body + '!');
  });

  it('refuses an over-budget input and leaves the previous accepted unsaved draft byte-identical', () => {
    const body = 'a'.repeat(1_000_000);
    const draft = body + 'é🌐';
    const { target, view, sheet, stored } = mountDocument(body, 'b'.repeat(48_573));
    append(view, 'é🌐');
    append(view, 'no');
    expect(view.state.doc.toString()).toBe(draft);
    expect(target.textContent).toContain('Edit refused. 1 character remaining');
    expect(stored()).toBe(body);
    expect(get(historyStore).undoStack).toHaveLength(0);
    expect(sheet.prepareToClose()).toBe(true);
    expect(stored()).toBe(draft);
  });

  it('accepts a near-limit paste transaction and rejects a paste beyond the shared budget', () => {
    const body = 'a'.repeat(1_048_574) + '🌐';
    const { target, view, sheet, stored } = mountDocument('', 'b');
    append(view, body, 'input.paste');
    append(view, '!', 'input.paste');
    expect(view.state.doc.toString()).toBe(body);
    expect(target.textContent).toContain('Edit refused. 0 characters remaining');
    expect(sheet.prepareToClose()).toBe(true);
    expect(stored()).toBe(body);
  });

  it('keeps the title limit without clipping a rejected edit', () => {
    const { target } = mountDocument('');
    const title = titleOf(target);
    const atLimit = 'x'.repeat(199) + '🌐';
    editDraft(title, atLimit);
    editDraft(title, atLimit + '!');
    expect(title.value).toBe(atLimit);
    expect(target.textContent).toContain('Title edit refused. Use at most 200 characters.');
  });
});
