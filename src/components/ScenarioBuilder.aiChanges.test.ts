import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import { registerProseFlush } from '@/lib/editorFlush';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import { getScenario, saveScenario } from '@/lib/storage';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import { liveSessionStatus } from '@/lib/p2p/liveSessionState';
import { clearHistory, historyNotice, historyStore } from '@/stores/historyStore';
import { currentScenario, hasUnsavedChanges, scenarios } from '@/stores/scenarioStore';
import { resetSettings, updateSetting } from '@/stores/settingsStore';
import type { Scenario } from '@/types/scenario';
import type { ScenarioChangeSetV1 } from '@/types/scenarioChange';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as Record<string, unknown>).ResizeObserver ??= ResizeObserverStub;
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
      onchange: null,
    }) as MediaQueryList;
}

import ScenarioBuilder from './ScenarioBuilder.svelte';

function fixtureScenario(): Scenario {
  return {
    id: 'scenario-query-ai-review',
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'Query review fixture',
      created: '2026-08-25T09:00:00.000Z',
      modified: '2026-08-25T09:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: 'Done.', outputs: [] },
      },
    ],
    edges: [],
  };
}

function titleChange(scenarioId: string, fingerprint: string): ScenarioChangeSetV1 {
  return {
    format: 'cynario-scenario-change/1',
    changeId: '10000000-0000-4000-8000-000000000001',
    batchId: '10000000-0000-4000-8000-000000000002',
    sequence: 1,
    dependsOn: [],
    created: '2026-09-04T12:00:00.000Z',
    summary: 'Rename the start Scene',
    target: {
      scenarioId,
      schemaVersion: '3.0',
      baseFingerprint: fingerprint,
    },
    operations: [
      {
        operationId: '10000000-0000-4000-8000-000000000003',
        op: 'scene.update',
        sceneId: 'start',
        set: { title: 'Applied reviewed changes' },
      },
    ],
  };
}

function readable(name: string, value: unknown): File {
  const text = JSON.stringify(value);
  return {
    name,
    size: text.length,
    text: async () => text,
  } as File;
}

async function selectFiles(root: HTMLElement, files: File[]): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('[data-ai-changes-file-input]');
  expect(input).toBeTruthy();
  Object.defineProperty(input!, 'files', { configurable: true, value: files });
  input!.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

let instance: ReturnType<typeof mount> | null = null;
let target: HTMLElement | null = null;

function mountBuilder(): HTMLElement {
  target = document.createElement('div');
  document.body.appendChild(target);
  instance = mount(ScenarioBuilder as never, { target, props: {} });
  flushSync();
  return target;
}

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  flushSync();
}

function openAiEditKitFromMenu(root: HTMLElement): void {
  root.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click();
  flushSync();
  document.querySelector<HTMLButtonElement>('[data-ai-edit-kit-menu-action]')!.click();
  flushSync();
}

function openAiChangesFromMenu(root: HTMLElement): void {
  root.querySelector<HTMLButtonElement>('[data-builder-app-menu-trigger]')!.click();
  flushSync();
  document.querySelector<HTMLButtonElement>('[data-ai-changes-menu-action]')!.click();
  flushSync();
}

async function openReviewedBuilder(): Promise<{
  saved: Scenario;
  root: HTMLElement;
  trigger: HTMLButtonElement;
  apply: HTMLButtonElement;
}> {
  const saved = saveScenario(fixtureScenario()).scenario;
  const fingerprint = await scenarioChangeTargetFingerprint(saved);
  history.replaceState(null, '', `/builder?id=${encodeURIComponent(saved.id)}`);
  const root = mountBuilder();
  await settle();
  const trigger = root.querySelector<HTMLButtonElement>('[data-builder-app-menu-trigger]')!;
  openAiChangesFromMenu(root);
  await vi.waitFor(async () => {
    await settle();
    expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
  });
  await selectFiles(root, [
    readable('reviewed-change.cynario-change', titleChange(saved.id, fingerprint)),
  ]);
  const apply = root.querySelector<HTMLButtonElement>('[data-apply-ai-changes]')!;
  expect(trigger).toBeTruthy();
  expect(apply).toBeTruthy();
  return { saved, root, trigger, apply };
}

beforeEach(() => {
  localStorage.clear();
  resetSettings();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  document.body.innerHTML = '';
  history.replaceState(null, '', '/builder');
  vi.spyOn(history, 'back').mockImplementation(() => {});
  clearHistory();
  currentScenario.set(null);
  scenarios.set([]);
  hasUnsavedChanges.set(false);
  liveSessionStatus.set('idle');
});

afterEach(async () => {
  if (instance) await unmount(instance);
  instance = null;
  target?.remove();
  target = null;
  liveSessionStatus.set('idle');
  resetSettings();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  localStorage.clear();
  document.body.innerHTML = '';
  history.replaceState(null, '', '/builder');
  vi.restoreAllMocks();
});

describe('ScenarioBuilder AI changes one-shot query', () => {
  it('loads the requested Scenario first, removes only aiChanges, and opens once', async () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    history.replaceState(
      { coordinate: 'kept' },
      '',
      `/builder?id=${encodeURIComponent(saved.id)}&aiChanges=1&view=canvas#kept-anchor`
    );

    const root = mountBuilder();
    await vi.waitFor(() => {
      flushSync();
      expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
    });

    expect(get(currentScenario)?.id).toBe(saved.id);
    const params = new URLSearchParams(window.location.search);
    expect(params.get('id')).toBe(saved.id);
    expect(params.get('aiChanges')).toBeNull();
    expect(params.get('view')).toBe('canvas');
    expect(window.location.hash).toBe('#kept-anchor');

    root.querySelector<HTMLButtonElement>('button[aria-label="Close AI changes review"]')!.click();
    await settle();
    expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();

    currentScenario.update((scenario) =>
      scenario ? { ...scenario, meta: { ...scenario.meta, title: 'Still open' } } : scenario
    );
    await settle();
    expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
  });

  it('removes the one-shot parameter but does not open against a fallback Scenario', async () => {
    history.replaceState(null, '', '/builder?id=missing-scenario&aiChanges=1&view=outline');

    const root = mountBuilder();
    await settle();

    expect(get(currentScenario)?.id).not.toBe('missing-scenario');
    expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    const params = new URLSearchParams(window.location.search);
    expect(params.get('aiChanges')).toBeNull();
    expect(params.get('view')).toBe('outline');
  });

  it('renders the completed Apply notice outside the narrow Lite projection after one Back', async () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    const fingerprint = await scenarioChangeTargetFingerprint(saved);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    updateSetting('mobileMode', 'lite');
    history.replaceState(null, '', `/builder?id=${encodeURIComponent(saved.id)}&aiChanges=1`);
    const root = mountBuilder();
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
    });
    expect(root.querySelector('[data-scenario-builder]')).toBeNull();

    await selectFiles(root, [
      readable('mobile-lite.cynario-change', titleChange(saved.id, fingerprint)),
    ]);
    root.querySelector<HTMLButtonElement>('[data-apply-ai-changes]')!.click();
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-changes-result-notice="saved"]')).not.toBeNull();
      },
      { timeout: 10000 }
    );

    const back = vi.mocked(history.back);
    back.mockClear();
    history.back();
    history.replaceState(null, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    });

    const notice = root.querySelector<HTMLElement>('[data-ai-changes-result-notice="saved"]');
    const applied = get(currentScenario)!;
    expect(notice?.dataset.aiChangesResultScenarioId).toBe(saved.id);
    expect(notice?.dataset.aiChangesResultFingerprint).toBe(
      await scenarioChangeTargetFingerprint(applied)
    );
    expect(getScenario(saved.id)).toEqual(applied);
    expect(back).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/builder');
  });
});

describe('ScenarioBuilder safe AI-change focus integration', () => {
  it('restores the stable app-menu trigger after close and Escape from the portaled action', async () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    history.replaceState(null, '', `/builder?id=${encodeURIComponent(saved.id)}`);
    const root = mountBuilder();
    await settle();
    const trigger = root.querySelector<HTMLButtonElement>('[data-builder-app-menu-trigger]');
    expect(trigger).toBeTruthy();

    openAiChangesFromMenu(root);
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
    });
    root
      .querySelector<HTMLButtonElement>(
        '[data-ai-changes-modal] > section button[aria-label="Close AI changes review"]'
      )!
      .click();
    await settle();
    expect(document.activeElement).toBe(trigger);

    openAiChangesFromMenu(root);
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
    });
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    await settle();
    expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    openAiChangesFromMenu(root);
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
    });
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('closes a fast finished Apply with one queued Back and keeps its truthful result notice', async () => {
    const { saved, root, trigger, apply } = await openReviewedBuilder();
    const back = vi.mocked(history.back);
    back.mockClear();

    apply.click();
    history.back();
    expect(back).toHaveBeenCalledTimes(1);
    expect(history.state?.cynOverlay).toBe(true);
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-changes-result-notice="saved"]')).not.toBeNull();
      },
      { timeout: 10000 }
    );
    expect(back).toHaveBeenCalledTimes(1);

    history.replaceState(null, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    });
    const notice = root.querySelector<HTMLElement>('[data-ai-changes-result-notice="saved"]');
    const applied = get(currentScenario)!;
    expect(notice?.textContent).toContain('AI changes applied and saved.');
    expect(notice?.dataset.aiChangesResultScenarioId).toBe(saved.id);
    expect(notice?.dataset.aiChangesResultFingerprint).toBe(
      await scenarioChangeTargetFingerprint(applied)
    );
    expect(applied.nodes[0].data.title).toBe('Applied reviewed changes');
    expect(getScenario(saved.id)).toEqual(applied);
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).redoStack).toEqual([]);
    expect(back).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
    expect(window.location.pathname).toBe('/builder');

    historyNotice.set('Undo skipped: that item was deleted.');
    await settle();
    const undoNotice = root.querySelector<HTMLElement>('[data-builder-notice="history"]');
    expect(undoNotice?.textContent).toContain('Undo skipped: that item was deleted.');
    expect(undoNotice?.getAttribute('role')).toBe('status');
    expect(undoNotice?.hasAttribute('data-ai-changes-result-notice')).toBe(false);
    expect(undoNotice?.hasAttribute('data-ai-changes-result-scenario-id')).toBe(false);
    expect(undoNotice?.hasAttribute('data-ai-changes-result-fingerprint')).toBe(false);
    historyNotice.set(null);
    await settle();
    expect(root.querySelector('[data-ai-changes-result-notice="saved"]')).not.toBeNull();

    const unregisterFlush = registerProseFlush(() => {
      throw new Error('synthetic flush failure');
    });
    openAiEditKitFromMenu(root);
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-builder-notice="ai-edit-kit-failure"]')).not.toBeNull();
    });
    unregisterFlush();
    const editKitFailure = root.querySelector<HTMLElement>(
      '[data-builder-notice="ai-edit-kit-failure"]'
    );
    expect(editKitFailure?.getAttribute('role')).toBe('alert');
    expect(editKitFailure?.textContent).toContain('pending Scene edits could not be finalized');
    expect(editKitFailure?.hasAttribute('data-ai-changes-result-notice')).toBe(false);
    expect(editKitFailure?.hasAttribute('data-ai-changes-result-scenario-id')).toBe(false);
    expect(editKitFailure?.hasAttribute('data-ai-changes-result-fingerprint')).toBe(false);

    openAiChangesFromMenu(root);
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
    });
    expect(root.querySelector('[data-ai-changes-result-notice]')).toBeNull();
  });

  it('blocks Back only while Apply is still busy and restores the ordinary sentinel', async () => {
    const { root, apply } = await openReviewedBuilder();
    const back = vi.mocked(history.back);
    back.mockClear();

    apply.click();
    history.back();
    history.replaceState(null, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    flushSync();
    expect(root.querySelector('[data-ai-changes-modal]')).not.toBeNull();
    expect(root.querySelector('[data-ai-changes-modal]')?.getAttribute('aria-busy')).toBe('true');
    expect(history.state?.cynOverlay).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);

    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-changes-result-notice="saved"]')).not.toBeNull();
      },
      { timeout: 10000 }
    );
    expect(back).toHaveBeenCalledTimes(1);
    history.back();
    history.replaceState(null, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    });
    expect(back).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-ai-changes-result-notice="saved"]')).not.toBeNull();
  });

  it('uses one ordinary Back after no-Back success and clears the result for another Scenario', async () => {
    const { saved, root, apply } = await openReviewedBuilder();
    const back = vi.mocked(history.back);
    back.mockClear();

    apply.click();
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-changes-result-notice="saved"]')).not.toBeNull();
      },
      { timeout: 10000 }
    );
    expect(back).not.toHaveBeenCalled();
    history.back();
    history.replaceState(null, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    });
    expect(back).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[data-ai-changes-result-notice="saved"]')).not.toBeNull();

    const other = saveScenario({
      ...saved,
      id: 'scenario-query-ai-review-other',
      meta: { ...saved.meta, title: 'Other Scenario' },
    }).scenario;
    currentScenario.set(other);
    hasUnsavedChanges.set(false);
    await settle();
    expect(root.querySelector('[data-ai-changes-result-notice]')).toBeNull();
  });

  it('balances explicit close without inventing an Apply result', async () => {
    const { root } = await openReviewedBuilder();
    const back = vi.mocked(history.back);
    back.mockClear();

    [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')!
      .click();
    await settle();
    expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    expect(root.querySelector('[data-ai-changes-result-notice]')).toBeNull();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('closes a finished rejected Apply with one Back and preserves the actual error', async () => {
    const { saved, root, trigger, apply } = await openReviewedBuilder();
    const newer = structuredClone(saved);
    newer.meta.title = 'Newer persisted Scenario';
    localStorage.setItem(`cynario_scenario_${saved.id}`, JSON.stringify(newer));
    const back = vi.mocked(history.back);
    back.mockClear();

    apply.click();
    history.back();
    expect(history.state?.cynOverlay).toBe(true);
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-changes-result-notice="rejected"]')).not.toBeNull();
      },
      { timeout: 10000 }
    );
    expect(back).toHaveBeenCalledTimes(1);
    history.replaceState(null, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-changes-modal]')).toBeNull();
    });

    const notice = root.querySelector<HTMLElement>('[data-ai-changes-result-notice="rejected"]');
    expect(notice?.getAttribute('role')).toBe('alert');
    expect(notice?.textContent).toContain(
      'The saved Scenario changed while the AI changes were being confirmed.'
    );
    expect(notice?.textContent).not.toContain('saved.');
    expect(notice?.dataset.aiChangesResultFingerprint).toBeUndefined();
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Start');
    expect(get(historyStore).undoStack).toEqual([]);
    expect(back).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('ScenarioBuilder AI edit-kit integration', () => {
  it('opens from the app menu without re-saving a clean Scenario and invalidates on identity change', async () => {
    const first = saveScenario(fixtureScenario()).scenario;
    history.replaceState(null, '', `/builder?id=${encodeURIComponent(first.id)}`);
    const root = mountBuilder();
    await settle();
    const beforeModified = getScenario(first.id)?.meta.modified;

    openAiEditKitFromMenu(root);
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
      },
      { timeout: 15000 }
    );
    expect(getScenario(first.id)?.meta.modified).toBe(beforeModified);

    const second = saveScenario({
      ...fixtureScenario(),
      id: 'scenario-query-ai-review-second',
      meta: { ...fixtureScenario().meta, title: 'Second protected Scenario' },
    }).scenario;
    expect(
      saveScenarioProvenance({
        format: 'scenario-provenance/1',
        classification: 'protected-source',
        scenarioId: second.id,
        sourceUrl: 'https://publisher.example/protected.json',
        sourceId: 'source-2',
        revision: 'revision-2',
        originalScenarioId: 'published-2',
        importedAt: '2026-08-26T00:00:00.000Z',
        publisher: { status: 'unsigned' },
      })
    ).toBe(true);

    currentScenario.set(second);
    hasUnsavedChanges.set(false);
    await settle();
    expect(root.querySelector('[data-ai-edit-kit-modal]')).toBeNull();
    expect(root.querySelector('[data-ai-edit-kit-local-failure]')?.textContent).toContain(
      'The open Scenario changed'
    );

    openAiEditKitFromMenu(root);
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
      },
      { timeout: 15000 }
    );
    expect(root.querySelector('[data-ai-edit-kit-scenario-id]')?.textContent).toContain(second.id);
    root.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(root.querySelector('[data-ai-edit-kit-disclosure]')).not.toBeNull();
    });

    currentScenario.set(first);
    hasUnsavedChanges.set(false);
    await settle();
    expect(root.querySelector('[data-ai-edit-kit-modal]')).toBeNull();
  });

  it('restores focus to the stable app-menu trigger after the portaled action closes', async () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    history.replaceState(null, '', `/builder?id=${encodeURIComponent(saved.id)}`);
    const root = mountBuilder();
    await settle();

    openAiEditKitFromMenu(root);
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
      },
      { timeout: 15000 }
    );
    root.querySelector<HTMLButtonElement>('[data-ai-edit-kit-close]')!.click();
    await settle();

    expect(document.activeElement).toBe(
      root.querySelector<HTMLButtonElement>('[data-builder-app-menu-trigger]')
    );
  });

  it('saves a dirty Scenario before preparing the exact persisted edit kit', async () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    history.replaceState(null, '', `/builder?id=${encodeURIComponent(saved.id)}`);
    const root = mountBuilder();
    await settle();

    currentScenario.update((scenario) =>
      scenario
        ? { ...scenario, meta: { ...scenario.meta, title: 'Saved before edit kit' } }
        : scenario
    );
    hasUnsavedChanges.set(true);

    openAiEditKitFromMenu(root);
    await vi.waitFor(
      async () => {
        await settle();
        expect(root.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
      },
      { timeout: 15000 }
    );

    expect(get(hasUnsavedChanges)).toBe(false);
    expect(getScenario(saved.id)?.meta.title).toBe('Saved before edit kit');
    expect(root.querySelector('[data-ai-edit-kit-ready]')?.textContent).toContain(
      'Saved before edit kit'
    );
  });

  it('fails locally and prepares no kit when an unsaved Scenario cannot be persisted', async () => {
    history.replaceState(null, '', '/builder?new=1');
    const root = mountBuilder();
    await settle();
    const unsavedId = get(currentScenario)?.id;
    expect(unsavedId).toBeTruthy();
    expect(getScenario(unsavedId!)).toBeFalsy();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });

    openAiEditKitFromMenu(root);
    await settle();

    expect(root.querySelector('[data-ai-edit-kit-modal]')).toBeNull();
    expect(root.querySelector('[data-ai-edit-kit-local-failure]')?.textContent).toContain(
      'was not saved locally'
    );
    expect(get(hasUnsavedChanges)).toBe(true);
  });
});
