import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import { liveSessionStatus } from '@/lib/p2p/liveSessionState';
import { getScenario, saveScenario } from '@/lib/storage';
import { clearHistory, historyStore } from '@/stores/historyStore';
import {
  currentScenario,
  hasUnsavedChanges,
  loadScenarios,
  scenarios,
} from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';
import type { ScenarioChangeOperation, ScenarioChangeSetV1 } from '@/types/scenarioChange';
import AiChangesModal from './AiChangesModal.svelte';

const CHANGE_ONE = '10000000-0000-4000-8000-000000000001';
const CHANGE_TWO = '10000000-0000-4000-8000-000000000002';
const BATCH_ID = '10000000-0000-4000-8000-000000000003';
const OP_ONE = '10000000-0000-4000-8000-000000000004';
const OP_TWO = '10000000-0000-4000-8000-000000000005';
const OUTPUT_ID = '10000000-0000-4000-8000-000000000006';

function fixtureScenario(): Scenario {
  return {
    id: 'scenario-ai-review',
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'AI review fixture',
      created: '2026-08-25T09:00:00.000Z',
      modified: '2026-08-25T09:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'Choose a route.',
          presenterNotes: 'Ask why the team chose this option.',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish', order: 0 }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 400, y: 0 },
        data: { title: 'End', content: 'Complete.', outputs: [] },
      },
    ],
    edges: [
      {
        id: 'finish-path',
        source: 'start',
        target: 'end',
        sourceHandle: 'finish',
      },
    ],
  };
}

function openSavedScenario(): Scenario {
  const saved = saveScenario(fixtureScenario());
  if (!saved.persisted) throw new Error('Fixture Scenario did not persist.');
  currentScenario.set(saved.scenario);
  loadScenarios();
  hasUnsavedChanges.set(false);
  return saved.scenario;
}

function changeSet(input: {
  fingerprint: string;
  changeId?: string;
  sequence?: number;
  dependsOn?: string[];
  summary?: string;
  scenarioId?: string;
  operations: ScenarioChangeOperation[];
}): ScenarioChangeSetV1 {
  return {
    format: 'cynario-scenario-change/1',
    changeId: input.changeId ?? CHANGE_ONE,
    batchId: BATCH_ID,
    sequence: input.sequence ?? 1,
    dependsOn: input.dependsOn ?? [],
    created: '2026-08-25T10:11:12.345Z',
    summary: input.summary ?? 'Update the Scenario',
    target: {
      scenarioId: input.scenarioId ?? 'scenario-ai-review',
      schemaVersion: '3.0',
      baseFingerprint: input.fingerprint,
    },
    operations: input.operations,
  };
}

function updateTitle(fingerprint: string, title = 'Updated start'): ScenarioChangeSetV1 {
  return changeSet({
    fingerprint,
    summary: 'Rename the start Scene',
    operations: [
      {
        operationId: OP_ONE,
        op: 'scene.update',
        sceneId: 'start',
        set: { title },
      },
    ],
  });
}

function readable(name: string, value: unknown): File {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return {
    name,
    size: text.length,
    text: async () => text,
  } as File;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

let mounted: Array<ReturnType<typeof mount>> = [];

function render(
  onclose = vi.fn(),
  onprepareeditkit?: (request: {
    scenario: Scenario;
    mode: 'standard' | 'stale-refresh' | 'next-turn';
    expectedFingerprint?: string;
  }) => boolean | Promise<boolean>,
  restoreFocusTo?: HTMLElement | null
) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const instance = mount(AiChangesModal as never, {
    target,
    props: { open: true, restoreFocusTo, onclose, onprepareeditkit },
  });
  mounted.push(instance);
  flushSync();
  return { target, onclose };
}

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  flushSync();
}

async function selectFiles(target: HTMLElement, files: File[]): Promise<void> {
  const input = target.querySelector<HTMLInputElement>('[data-ai-changes-file-input]');
  expect(input).toBeTruthy();
  Object.defineProperty(input!, 'files', { configurable: true, value: files });
  input!.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

function buttonWith(target: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes(label)
  );
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  clearHistory();
  currentScenario.set(null);
  scenarios.set([]);
  hasUnsavedChanges.set(false);
  liveSessionStatus.set('idle');
});

afterEach(async () => {
  for (const instance of mounted.splice(0)) await unmount(instance);
  liveSessionStatus.set('idle');
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('AiChangesModal', () => {
  it('keeps keyboard focus inside the review and excludes the visual backdrop from Tab order', async () => {
    openSavedScenario();
    const { target } = render();
    await settle();

    const panel = target.querySelector<HTMLElement>('[data-ai-changes-modal] > section');
    const close = panel?.querySelector<HTMLButtonElement>(
      'button[aria-label="Close AI changes review"]'
    );
    const cancel = buttonWith(panel ?? target, 'Cancel');
    const backdrop = target.querySelector<HTMLButtonElement>(
      '[data-ai-changes-modal] > button[aria-label="Close AI changes review"]'
    );
    expect(panel).toBeTruthy();
    expect(close).toBeTruthy();
    expect(cancel).toBeTruthy();
    expect(backdrop?.tabIndex).toBe(-1);

    cancel!.focus();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(close);

    close!.focus();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(cancel);
  });

  it('keeps Tab on the modal panel while Apply temporarily disables every control', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const { target } = render();
    await selectFiles(target, [readable('slow-apply.cynario-change', updateTitle(fingerprint))]);

    const apply = target.querySelector<HTMLButtonElement>('[data-apply-ai-changes]');
    const panel = target.querySelector<HTMLElement>('[data-ai-changes-modal] > section');
    expect(apply).toBeTruthy();
    expect(panel).toBeTruthy();
    apply!.focus();
    apply!.click();
    flushSync();
    expect(target.querySelector('[data-ai-changes-modal]')?.getAttribute('aria-busy')).toBe('true');

    const allowed = window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    );
    expect(allowed).toBe(false);
    expect(document.activeElement).toBe(panel);

    await vi.waitFor(
      async () => {
        await settle();
        expect(target.textContent).toContain('Changes applied and saved');
      },
      { timeout: 10000 }
    );
  });

  it('restores an explicit stable owner when the original portaled opener disconnects', async () => {
    openSavedScenario();
    const portaledOpener = document.createElement('button');
    const stableOwner = document.createElement('button');
    document.body.append(portaledOpener, stableOwner);
    portaledOpener.focus();
    const { target } = render(vi.fn(), undefined, stableOwner);
    await settle();
    portaledOpener.remove();

    buttonWith(target, 'Cancel')!.click();
    await settle();

    expect(document.activeElement).toBe(stableOwner);
  });

  it('uses strict parsing as the boundary and exposes no Apply control for invalid JSON', async () => {
    openSavedScenario();
    const { target } = render();

    await selectFiles(target, [readable('not-really-a-change.txt', '{broken')]);

    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'The file is not valid JSON.'
    );
    expect(target.textContent).toContain('not-really-a-change.txt');
    expect(target.querySelector('[data-apply-ai-changes]')).toBeNull();
    expect(document.activeElement).toBe(target.querySelector('[data-ai-changes-rejection]'));
  });

  it('requires separate gestures to check, review a stale paste, and commit it', async () => {
    const base = openSavedScenario();
    const { target } = render();
    const wire = updateTitle(`sha256-${'0'.repeat(64)}`);
    wire.summary = 'Update the introduction';
    wire.operations.push({
      op: 'scene.update',
      operationId: OP_TWO,
      sceneId: 'start',
      set: { presenterNotes: null },
    });
    expect(target.querySelector('input[type=file]')?.hasAttribute('accept')).toBe(false);
    buttonWith(target, 'Paste changes')!.click();
    flushSync();
    const input = target.querySelector('textarea')!;
    input.value = JSON.stringify(wire);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    buttonWith(target, 'Check changes')!.click();
    await settle();
    expect(buttonWith(target, 'Apply reviewed changes')).toBeUndefined();
    buttonWith(target, 'Review against the current Scenario')!.click();
    await settle();
    expect(target.querySelector('[data-ai-changes-preview]')?.textContent).toContain(
      wire.target.baseFingerprint
    );
    expect(target.textContent).toContain('overwrite your newer values');
    const diff = target.querySelector('[data-reviewed-fields]')!;
    expect(diff.textContent).toContain('presenter notes');
    expect(diff.textContent).toContain('Ask why the team chose this option.');
    expect(diff.textContent).toContain('Delete value');
    expect(diff.textContent).toContain('Updated start');
    expect(diff.textContent).not.toContain(wire.summary);
    expect(target.textContent).toContain('File-provided summary: Update the introduction');
    expect(getScenario(base.id)?.nodes[0].data.title).toBe('Start');
    expect(get(historyStore).undoStack).toHaveLength(0);
    buttonWith(target, 'Apply reviewed changes')!.click();
    await vi.waitFor(() => expect(getScenario(base.id)?.nodes[0].data.title).toBe('Updated start'));
    expect(get(historyStore).undoStack).toHaveLength(1);
  });

  it('identifies same-titled Scenes, Output parents and Path endpoints, and separates deletion from literal text', async () => {
    const original = fixtureScenario();
    for (const scene of original.nodes) {
      scene.data.title = 'Decision';
      scene.data.presenterNotes = 'Shared note';
    }
    // Their abbreviated IDs collide; both full IDs must remain visible.
    const source = '00000000-0000-4000-8001-000000000001';
    const destination = '00000000-0000-4000-8002-000000000001';
    original.nodes[0].id = original.startNodeId = original.edges[0].source = source;
    original.nodes[1].id = original.edges[0].target = destination;
    const saved = saveScenario(original).scenario;
    currentScenario.set(saved);
    const { target } = render();
    const batch = changeSet({
      fingerprint: await scenarioChangeTargetFingerprint(saved),
      operations: [
        { op: 'scene.update', operationId: OP_ONE, sceneId: source, set: { presenterNotes: null } },
        {
          op: 'scene.update',
          operationId: OP_TWO,
          sceneId: destination,
          set: { presenterNotes: 'Clear this field' },
        },
        {
          op: 'output.add',
          operationId: CHANGE_ONE,
          sceneId: source,
          output: { id: OUTPUT_ID, label: 'Another choice', type: 'button', order: 1 },
        },
        {
          op: 'path.connect',
          operationId: CHANGE_TWO,
          path: {
            id: '10000000-0000-4000-8000-000000000099',
            fromSceneId: source,
            outputId: OUTPUT_ID,
            toSceneId: destination,
          },
        },
      ],
    });
    await selectFiles(target, [readable('review.txt', batch)]);
    const groups = [...target.querySelectorAll('[data-reviewed-fields] h5')].map(
      (h) => h.parentElement!
    );
    expect(groups.map((g) => [...g.querySelectorAll('code')].map((c) => c.textContent))).toEqual([
      [source],
      [destination],
      [source],
      [source, destination],
    ]);
    expect(groups[0].querySelector('h5')?.textContent).toBe(
      groups[1].querySelector('h5')?.textContent
    );
    expect(groups[0].querySelector('dt:last-of-type + dd')?.textContent).toContain('Shared note');
    expect([...groups[0].querySelectorAll('dt')].at(-1)?.textContent).toBe('Delete value');
    expect([...groups[0].querySelectorAll('dd')].at(-1)?.textContent?.trim()).toBe('');
    expect([...groups[1].querySelectorAll('dt')].at(-1)?.textContent).toBe('Set text');
    expect([...groups[1].querySelectorAll('dd')].at(-1)?.textContent?.trim()).toBe(
      'Clear this field'
    );
    expect(groups[2].textContent).toContain('Parent Scene');
    expect(groups[3].textContent).toContain('From Scene');
    expect(groups[3].textContent).toContain('To Scene');
  });

  it('pins a stale review to the current version and rejects references to missing Scenes', async () => {
    openSavedScenario();
    const { target } = render();
    const stale = `sha256-${'0'.repeat(64)}`;
    const bad = changeSet({
      fingerprint: stale,
      operations: [
        { op: 'scene.update', operationId: OP_ONE, sceneId: 'absent', set: { title: 'New title' } },
      ],
    });
    await selectFiles(target, [readable('bad.txt', bad)]);
    buttonWith(target, 'Review against the current Scenario')!.click();
    await settle();
    expect(target.textContent).toContain('does not exist');
    expect(buttonWith(target, 'Review against the current Scenario')).toBeUndefined();
    expect(buttonWith(target, 'Apply reviewed changes')).toBeUndefined();
    await selectFiles(target, [readable('valid.txt', updateTitle(stale))]);
    buttonWith(target, 'Review against the current Scenario')!.click();
    await settle();
    currentScenario.update(
      (s) => s && { ...s, meta: { ...s.meta, description: 'A further change' } }
    );
    buttonWith(target, 'Apply reviewed changes')!.click();
    await settle();
    expect(target.textContent).toContain('changed after this AI-change preview');
    expect(get(historyStore).undoStack).toHaveLength(0);
  });

  it('preserves stale rejection and offers a fresh kit for the current open Scenario', async () => {
    const base = openSavedScenario();
    const actual = await scenarioChangeTargetFingerprint(base);
    const stale = `sha256-${'0'.repeat(64)}`;
    const onprepareeditkit = vi.fn().mockResolvedValue(false);
    const { target } = render(vi.fn(), onprepareeditkit);

    await selectFiles(target, [readable('stale.cynario-change', updateTitle(stale))]);

    expect(target.querySelector('[data-ai-changes-rejection]')?.textContent).toContain(
      `The Scenario content fingerprint changed from ${stale} to ${actual}.`
    );
    expect(target.querySelector('[data-apply-ai-changes]')).toBeNull();
    target.querySelector<HTMLButtonElement>('[data-prepare-fresh-ai-edit-kit]')!.click();
    await settle();
    expect(onprepareeditkit).toHaveBeenCalledOnce();
    expect(onprepareeditkit.mock.calls[0][0]).toMatchObject({
      mode: 'stale-refresh',
      scenario: { id: base.id },
    });
    expect(onprepareeditkit.mock.calls[0][0].expectedFingerprint).toBeUndefined();
  });

  it('locks file selection while a continuation is pending so an older handoff cannot replace a newer batch', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const stale = `sha256-${'0'.repeat(64)}`;
    const pending = deferred<boolean>();
    const onprepareeditkit = vi.fn(() => pending.promise);
    const { target } = render(vi.fn(), onprepareeditkit);

    await selectFiles(target, [readable('stale-pending.cynario-change', updateTitle(stale))]);
    target.querySelector<HTMLButtonElement>('[data-prepare-fresh-ai-edit-kit]')!.click();
    flushSync();

    const chooser = target.querySelector<HTMLButtonElement>('[data-ai-changes-file-trigger]');
    const input = target.querySelector<HTMLInputElement>('[data-ai-changes-file-input]');
    expect(chooser?.disabled).toBe(true);
    expect(input?.disabled).toBe(true);

    await selectFiles(target, [
      readable('newer-valid.cynario-change', updateTitle(fingerprint, 'Newer review')),
    ]);
    expect(target.querySelector('[data-ai-changes-preview]')).toBeNull();
    expect(target.querySelector('[data-ai-changes-rejection]')?.textContent).toContain(
      'The Scenario content fingerprint changed'
    );

    pending.resolve(false);
    await settle();
    expect(target.textContent).toContain(
      'The fresh AI edit kit could not be opened. The stale batch remains rejected.'
    );
    expect(target.querySelector('[data-ai-changes-preview]')).toBeNull();
  });

  it('hands focus to the fresh edit-kit owner instead of restoring the review opener', async () => {
    const base = openSavedScenario();
    const stale = `sha256-${'0'.repeat(64)}`;
    const opener = document.createElement('button');
    const nextOwner = document.createElement('button');
    document.body.append(opener, nextOwner);
    opener.focus();
    const onprepareeditkit = vi.fn(async () => {
      nextOwner.focus();
      return true;
    });
    const { target, onclose } = render(vi.fn(), onprepareeditkit);

    await selectFiles(target, [readable('stale-handoff.cynario-change', updateTitle(stale))]);
    target.querySelector<HTMLButtonElement>('[data-prepare-fresh-ai-edit-kit]')!.click();
    await settle();

    expect(onprepareeditkit).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'stale-refresh',
        scenario: expect.objectContaining({ id: base.id }),
      })
    );
    expect(onclose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(nextOwner);
  });

  it('shows the exact missing-dependency rejection and no Apply control', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const missing = '20000000-0000-4000-8000-000000000001';
    const change = changeSet({
      fingerprint,
      dependsOn: [missing],
      operations: [
        { operationId: OP_ONE, op: 'scene.update', sceneId: 'start', set: { title: 'Blocked' } },
      ],
    });
    const { target } = render();

    await selectFiles(target, [readable('dependent.cynario-change', change)]);

    expect(target.querySelector('[data-ai-changes-rejection]')?.textContent).toContain(
      `Dependency ${missing} is not present in the selected batch.`
    );
    expect(target.querySelector('[data-apply-ai-changes]')).toBeNull();
  });

  it('shows the exact target rejection rather than applying to the open Scenario', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const change = changeSet({
      fingerprint,
      scenarioId: 'another-scenario',
      operations: [
        { operationId: OP_ONE, op: 'scene.update', sceneId: 'start', set: { title: 'Wrong' } },
      ],
    });
    const { target } = render();

    await selectFiles(target, [readable('wrong-target.cynario-change', change)]);

    expect(target.querySelector('[data-ai-changes-rejection]')?.textContent).toContain(
      'This batch targets Scenario another-scenario, not scenario-ai-review.'
    );
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Start');
    expect(target.querySelector('[data-apply-ai-changes]')).toBeNull();
  });

  it('orders a multi-file dependency batch and keeps semantic warnings separate from rejection', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const first = updateTitle(fingerprint, 'Renamed first');
    const second = changeSet({
      fingerprint,
      changeId: CHANGE_TWO,
      sequence: 2,
      dependsOn: [CHANGE_ONE],
      summary: 'Add an unconnected follow-up Output',
      operations: [
        {
          operationId: OP_TWO,
          op: 'output.add',
          sceneId: 'start',
          output: { id: OUTPUT_ID, type: 'button', label: 'Follow up', order: 1 },
        },
      ],
    });
    const { target } = render();

    await selectFiles(target, [
      readable('02-output.cynario-change', second),
      readable('01-title.cynario-change', first),
    ]);

    const ordered = [
      ...target.querySelectorAll<HTMLElement>('[data-ai-changes-preview] ol > li'),
    ].map((item) => item.textContent ?? '');
    expect(ordered).toHaveLength(2);
    expect(ordered[0]).toContain('01-title.cynario-change');
    expect(ordered[1]).toContain('02-output.cynario-change');
    expect(target.textContent).toContain('Scenes updated');
    expect(target.textContent).toContain('Outputs added');
    expect(target.querySelector('[data-ai-changes-warnings]')?.textContent).toContain(
      `New Output ${OUTPUT_ID} on Scene start has no connected Path.`
    );
    expect(target.querySelector('[data-ai-changes-rejection]')).toBeNull();
    expect(target.querySelector('[data-apply-ai-changes]')).not.toBeNull();
  });

  it('cancels a valid preview without changing Scenario, persistence, dirty state, or history', async () => {
    const base = openSavedScenario();
    const before = structuredClone(base);
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const { target, onclose } = render();

    await selectFiles(target, [readable('cancel.cynario-change', updateTitle(fingerprint))]);
    expect(target.querySelector('[data-apply-ai-changes]')).not.toBeNull();
    buttonWith(target, 'Cancel')!.click();
    await settle();

    expect(onclose).toHaveBeenCalledOnce();
    expect(get(currentScenario)).toEqual(before);
    expect(getScenario(base.id)).toEqual(before);
    expect(get(hasUnsavedChanges)).toBe(false);
    expect(get(historyStore).undoStack).toEqual([]);
    expect(get(historyStore).redoStack).toEqual([]);
  });

  it('offers a fresh kit when commit-time re-preflight finds the open Scenario stale', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const onprepareeditkit = vi.fn().mockResolvedValue(false);
    const { target } = render(vi.fn(), onprepareeditkit);

    await selectFiles(target, [readable('commit-stale.cynario-change', updateTitle(fingerprint))]);
    currentScenario.update((scenario) =>
      scenario
        ? { ...scenario, meta: { ...scenario.meta, description: 'Changed after preview' } }
        : scenario
    );
    buttonWith(target, 'Apply reviewed changes')!.click();
    await settle();

    expect(target.querySelector('[data-apply-ai-changes]')).toBeNull();
    expect(target.querySelector('[data-prepare-fresh-ai-edit-kit]')).not.toBeNull();
    expect(target.querySelector('[data-ai-changes-rejection]')?.textContent).toContain(
      'The open Scenario changed after this AI-change preview was prepared.'
    );
    expect(document.activeElement).toBe(target.querySelector('[data-ai-changes-rejection]'));
  });

  it('applies only after the explicit Apply gesture, then shows and copies the result fingerprint', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const writeText = vi.fn().mockResolvedValue(undefined);
    const onprepareeditkit = vi.fn().mockResolvedValue(false);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const { target } = render(vi.fn(), onprepareeditkit);

    await selectFiles(target, [readable('apply.cynario-change', updateTitle(fingerprint))]);
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Start');
    expect(get(historyStore).undoStack).toEqual([]);

    buttonWith(target, 'Apply reviewed changes')!.click();
    await vi.waitFor(
      async () => {
        await settle();
        expect(target.textContent).toContain('Changes applied and saved');
      },
      { timeout: 10000 }
    );

    expect(get(currentScenario)?.nodes[0].data.title).toBe('Updated start');
    expect(getScenario(base.id)?.nodes[0].data.title).toBe('Updated start');
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).undoStack[0].type).toBe('transaction');
    expect(get(hasUnsavedChanges)).toBe(false);

    const result = target.querySelector<HTMLInputElement>('#ai-result-fingerprint')?.value;
    expect(result).toMatch(/^sha256-[0-9a-f]{64}$/);
    target.querySelector<HTMLButtonElement>('[data-copy-result-fingerprint]')!.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(result);
    expect(target.textContent).toContain('Copied');

    target.querySelector<HTMLButtonElement>('[data-prepare-next-turn-context]')!.click();
    await settle();
    expect(onprepareeditkit).toHaveBeenCalledOnce();
    expect(onprepareeditkit.mock.calls[0][0]).toMatchObject({
      mode: 'next-turn',
      expectedFingerprint: result,
      scenario: { id: base.id },
    });
    expect(onprepareeditkit.mock.calls[0][0].scenario).toEqual(getScenario(base.id));
  });

  it('skips a Scene that already matches, applies the rest, and undoes exactly what changed', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const mixed = changeSet({
      fingerprint,
      summary: 'Restyle the opening',
      operations: [
        { operationId: OP_ONE, op: 'scene.update', sceneId: 'end', set: { title: 'End' } },
        {
          operationId: OP_TWO,
          op: 'scene.update',
          sceneId: 'start',
          set: { visualPreset: 'neutral' },
        },
      ],
    });
    const { target } = render();

    await selectFiles(target, [readable('mixed.cynario-change', mixed)]);

    expect(target.querySelector('[data-ai-changes-rejection]')).toBeNull();
    expect(target.querySelector('[data-ai-changes-skipped]')?.textContent).toContain(
      'No change needed for Scene “End”: it already matches.'
    );
    buttonWith(target, 'Apply reviewed changes')!.click();
    await vi.waitFor(
      async () => {
        await settle();
        expect(target.textContent).toContain('Changes applied and saved');
      },
      { timeout: 10000 }
    );
    expect(get(currentScenario)?.nodes[0].data.visualPreset).toBe('neutral');
    const undo = get(historyStore).undoStack;
    expect(undo).toHaveLength(1);
    const transaction = undo[0] as { operations: Array<{ type: string; payload: unknown }> };
    expect(transaction.operations.filter((op) => op.type === 'node:update')).toHaveLength(1);
    expect(JSON.stringify(transaction.operations)).not.toContain('"nodeId":"end"');
  });

  it('shows a plain nothing-to-change notice when every Scene already matches', async () => {
    const base = openSavedScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const { target } = render();

    await selectFiles(target, [readable('same.cynario-change', updateTitle(fingerprint, 'Start'))]);

    const notice = target.querySelector('[data-ai-changes-nothing-to-change]');
    expect(notice?.textContent).toContain(
      'Nothing to change. These changes may already be applied.'
    );
    expect(notice?.textContent).toContain(
      'No change needed for Scene “Start”: it already matches.'
    );
    expect(notice?.textContent).not.toContain('Batch rejected');
    expect(target.querySelector('[data-ai-changes-rejection]')).toBeNull();
    expect(target.querySelector('[data-apply-ai-changes]')).toBeNull();
    expect(get(historyStore).undoStack).toEqual([]);
  });

  it.each(['connected', 'error'] as const)(
    'fails closed while a live collaboration session is %s',
    async (status) => {
      const base = openSavedScenario();
      const fingerprint = await scenarioChangeTargetFingerprint(base);
      liveSessionStatus.set(status);
      const { target } = render();

      await selectFiles(target, [readable('live.cynario-change', updateTitle(fingerprint))]);

      expect(target.querySelector('[data-ai-changes-live-block]')?.textContent).toContain(
        'AI changes cannot be applied while a live collaboration session is active.'
      );
      expect(target.querySelector('[data-ai-changes-preview]')).not.toBeNull();
      expect(target.querySelector('[data-apply-ai-changes]')).toBeNull();
      expect(get(currentScenario)?.nodes[0].data.title).toBe('Start');
      expect(get(historyStore).undoStack).toEqual([]);
    }
  );
});
