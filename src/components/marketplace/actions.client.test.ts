import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import type { MarketplaceEntry, MarketplaceSource } from '@/lib/marketplace';
import { createScenario, getScenario, getScenarios, saveScenario } from '@/lib/storage';
import { createScenarioOrigin, getScenarioOrigin, saveScenarioOrigin } from '@/lib/scenarioOrigin';
import { getScenarioImportRevision } from '@/lib/scenarioImportRevision';

const marketplaceMocks = vi.hoisted(() => ({
  getEntry: vi.fn(),
  resolveContentOrThrow: vi.fn(),
  getAllSources: vi.fn(),
  getActiveEquivalentSourceIds: vi.fn(),
  getOpenedMarketplaceEntryContext: vi.fn(),
}));
const inspectionMocks = vi.hoisted(() => ({
  inspectMarketplaceEntryScenario: vi.fn(),
}));
const lifecycleMocks = vi.hoisted(() => ({
  getSourceLifecycleObservation: vi.fn(),
}));
const confirmMocks = vi.hoisted(() => ({ confirmAction: vi.fn() }));

vi.mock('@/lib/marketplace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketplace')>()),
  ...marketplaceMocks,
}));

vi.mock('@/lib/sourceLifecycleObservation', () => lifecycleMocks);
vi.mock('@/stores/confirmStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/stores/confirmStore')>()),
  confirmAction: confirmMocks.confirmAction,
}));

vi.mock('@/lib/marketplaceInspection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/marketplaceInspection')>();
  inspectionMocks.inspectMarketplaceEntryScenario.mockImplementation(
    actual.inspectMarketplaceEntryScenario
  );
  return {
    ...actual,
    inspectMarketplaceEntryScenario: inspectionMocks.inspectMarketplaceEntryScenario,
  };
});

import {
  MARKETPLACE_SAVED_COPY_COMPLETE_EVENT,
  performMarketplaceAction,
  wireMarketplaceActions,
} from './actions.client';
import { currentScenario } from '@/stores/scenarioStore';
import ScenarioBuilder from '@/components/ScenarioBuilder.svelte';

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

let mountedBuilder: ReturnType<typeof mount> | null = null;
let builderTarget: HTMLElement | null = null;

const source: MarketplaceSource = {
  id: 'source/exact',
  name: 'Exact Source',
  url: 'https://example.test/index.json',
  trust: 'org',
  trusted: true,
};

function fixture(entryId: string): MarketplaceEntry {
  const content = createScenario(`Marketplace ${entryId}`);
  content.id = `published-${entryId}`;
  return {
    id: entryId,
    title: content.meta.title,
    tags: [],
    source: source.id,
    content,
  };
}

beforeEach(() => {
  localStorage.clear();
  currentScenario.set(null);
  history.replaceState(null, '', '/marketplace');
  vi.restoreAllMocks();
  marketplaceMocks.getEntry.mockReset();
  marketplaceMocks.resolveContentOrThrow.mockReset();
  marketplaceMocks.getAllSources.mockReset();
  marketplaceMocks.getAllSources.mockReturnValue([source]);
  marketplaceMocks.getActiveEquivalentSourceIds.mockReset().mockReturnValue([source.id]);
  marketplaceMocks.getOpenedMarketplaceEntryContext.mockReset().mockReturnValue(undefined);
  inspectionMocks.inspectMarketplaceEntryScenario.mockClear();
  lifecycleMocks.getSourceLifecycleObservation.mockReset().mockReturnValue(undefined);
  confirmMocks.confirmAction.mockReset().mockResolvedValue(true);
  vi.spyOn(window, 'alert').mockImplementation(() => {});
});

afterEach(async () => {
  if (mountedBuilder) await unmount(mountedBuilder);
  mountedBuilder = null;
  builderTarget?.remove();
  builderTarget = null;
  currentScenario.set(null);
  history.replaceState(null, '', '/marketplace');
});

describe('Marketplace Add / Play / Fork actions', () => {
  it('persists a validated local copy and exact origin before returning navigation', async () => {
    const entry = fixture('add-play');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 7,
      entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'release:R1' },
    });
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);

    const result = await performMarketplaceAction('play', entry.id, source.id);

    expect(result?.destination).toMatch(/^\/player\?launch=1&id=/);
    expect(result?.destination).toContain('added=1');
    expect(result?.reusedSavedCopy).toBe(false);
    expect(inspectionMocks.inspectMarketplaceEntryScenario).toHaveBeenCalledWith(entry, source);
    expect(getScenarios()).toHaveLength(1);
    expect(getScenarioOrigin(result!.scenario.id)).toMatchObject({
      scenarioId: result!.scenario.id,
      sourceId: 'source/exact',
      entryId: 'add-play',
      relationship: 'saved-copy',
      classification: 'marketplace-origin',
    });
    expect(getScenarioImportRevision(result!.scenario.id)).toEqual({
      format: 'scenario-import-revision/1',
      classification: 'marketplace-import-revision',
      scenarioId: result!.scenario.id,
      originSourceId: source.id,
      originEntryId: entry.id,
      publisherSourceId: 'publisher/exact',
      publisherRevision: 'release:R1',
    });
  });

  it('constructs browse and exact detail Player launches from explicit pipeline origins', async () => {
    const browseEntry = fixture('browse-origin');
    marketplaceMocks.getEntry.mockResolvedValue(browseEntry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(browseEntry.content);
    const browse = await performMarketplaceAction('play', browseEntry.id, source.id, undefined, {
      kind: 'marketplace-browse',
    });
    expect(browse?.destination).toContain('origin=marketplace');

    const detailEntry = fixture('detail-origin');
    marketplaceMocks.getEntry.mockResolvedValue(detailEntry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(detailEntry.content);
    const detail = await performMarketplaceAction('play', detailEntry.id, source.id, undefined, {
      kind: 'marketplace-detail',
      sourceId: source.id,
      entryId: detailEntry.id,
    });
    expect(detail?.destination).toContain('origin=marketplace-detail');
    expect(detail?.destination).toContain('originSource=source%2Fexact');
    expect(detail?.destination).toContain('originEntry=detail-origin');
  });

  it('keeps legacy opened indexes importable without inventing a companion', async () => {
    const entry = fixture('legacy-open');
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({ generation: 8, entry });
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);

    const result = await performMarketplaceAction('play', entry.id, source.id);

    expect(result).not.toBeNull();
    expect(getScenarioOrigin(result!.scenario.id)?.relationship).toBe('saved-copy');
    expect(getScenarioImportRevision(result!.scenario.id)).toBeNull();
  });

  it('reuses the saved copy without duplicating or overwriting local edits', async () => {
    const entry = fixture('repeat');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);

    const first = await performMarketplaceAction('play', entry.id, source.id);
    const edited = getScenario(first!.scenario.id)!;
    edited.meta.title = 'My local edit';
    saveScenario(edited);

    const sourceUpdate = createScenario('Publisher update');
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(sourceUpdate);
    const second = await performMarketplaceAction('play', entry.id, source.id);

    expect(second?.scenario.id).toBe(first?.scenario.id);
    expect(second?.scenario.meta.title).toBe('My local edit');
    expect(second?.reusedSavedCopy).toBe(true);
    expect(second?.destination).not.toContain('added=1');
    expect(getScenarios()).toHaveLength(1);
    expect(marketplaceMocks.resolveContentOrThrow).toHaveBeenCalledTimes(1);
  });

  it('saves an exact current revision as another direct copy without overwriting the earlier copy', async () => {
    const r1Entry = fixture('revision-journey');
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 11,
      entry: r1Entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'opaque:R1' },
    });
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(r1Entry.content);
    const first = await performMarketplaceAction('play', r1Entry.id, source.id);
    const edited = getScenario(first!.scenario.id)!;
    edited.meta.title = 'Preserved local edit';
    saveScenario(edited);

    const r2Entry = fixture('revision-journey');
    r2Entry.content!.meta.title = 'Publisher R2';
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 12,
      entry: r2Entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'opaque:R2' },
    });
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(r2Entry.content);

    const second = await performMarketplaceAction(
      'save-current-revision',
      r2Entry.id,
      source.id,
      12
    );

    expect(second?.destination).toBeNull();
    expect(second?.openedGeneration).toBe(12);
    expect(second?.scenario.id).not.toBe(first?.scenario.id);
    expect(getScenarios()).toHaveLength(2);
    expect(getScenarios().find((scenario) => scenario.id === first?.scenario.id)?.meta.title).toBe(
      'Preserved local edit'
    );
    expect(getScenarioOrigin(second!.scenario.id)?.relationship).toBe('saved-copy');
    expect(getScenarioImportRevision(second!.scenario.id)?.publisherRevision).toBe('opaque:R2');

    const selected = await performMarketplaceAction('play', r2Entry.id, source.id);
    expect(selected?.scenario.id).toBe(second?.scenario.id);
    expect(selected?.reusedSavedCopy).toBe(true);
    expect(getScenarios()).toHaveLength(2);
  });

  it('refuses a missing or stale opened generation instead of fetching again', async () => {
    const entry = fixture('stale-generation');
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 21,
      entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'opaque:R2' },
    });

    expect(
      await performMarketplaceAction('save-current-revision', entry.id, source.id, 20)
    ).toBeNull();
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue(undefined);
    expect(
      await performMarketplaceAction('save-current-revision', entry.id, source.id, 21)
    ).toBeNull();

    expect(marketplaceMocks.getEntry).not.toHaveBeenCalled();
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
    expect(getScenarios()).toEqual([]);
  });

  it('reuses a saved copy from a currently hidden user source without rewriting its origin', async () => {
    const entry = fixture('managed-repeat');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.getActiveEquivalentSourceIds.mockReturnValue([source.id, 'src-user']);
    const local = createScenario('My prior copy');
    saveScenario(local);
    const oldOrigin = createScenarioOrigin({
      scenarioId: local.id,
      sourceId: 'src-user',
      entryId: entry.id,
      relationship: 'saved-copy',
    });
    saveScenarioOrigin(oldOrigin);

    const result = await performMarketplaceAction('play', entry.id, 'src-user');

    expect(result?.scenario.id).toBe(local.id);
    expect(result?.reusedSavedCopy).toBe(true);
    expect(getScenarioOrigin(local.id)).toEqual(oldOrigin);
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
  });

  it('always creates a fresh fork with fork origin', async () => {
    const entry = fixture('fresh-fork');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);

    const first = await performMarketplaceAction('fork', entry.id, source.id);
    const second = await performMarketplaceAction('fork', entry.id, source.id);

    expect(first?.scenario.id).not.toBe(second?.scenario.id);
    expect(getScenarios()).toHaveLength(2);
    for (const result of [first, second]) {
      expect(result?.destination).toBe(`/builder?id=${encodeURIComponent(result!.scenario.id)}`);
      expect(getScenarioOrigin(result!.scenario.id)).toMatchObject({
        sourceId: source.id,
        entryId: entry.id,
        relationship: 'fork',
      });
      expect(getScenarioImportRevision(result!.scenario.id)).toBeNull();
    }

    if (!first?.destination) throw new Error('Fork did not produce a Builder destination.');
    history.replaceState(null, '', first.destination);
    builderTarget = document.createElement('div');
    document.body.appendChild(builderTarget);
    mountedBuilder = mount(ScenarioBuilder as never, { target: builderTarget, props: {} });
    flushSync();

    await vi.waitFor(() => {
      flushSync();
      expect(get(currentScenario)?.id).toBe(first.scenario.id);
      expect(
        builderTarget?.querySelector(
          `[data-scenario-builder][data-scenario-id="${first.scenario.id}"]`
        )
      ).not.toBeNull();
    });
  });

  it('rolls back and blocks navigation when the Scenario body cannot persist', async () => {
    const entry = fixture('body-failure');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (String(key).startsWith('cynario_scenario_') && key !== 'cynario_scenario_index') {
        throw new DOMException('full', 'QuotaExceededError');
      }
      return nativeSetItem.call(this, key, value);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await performMarketplaceAction('play', entry.id, source.id)).toBeNull();
    expect(getScenarios()).toEqual([]);
  });

  it('rolls back and blocks navigation when the origin sidecar cannot persist', async () => {
    const entry = fixture('origin-failure');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (String(key).startsWith('cynario_scenario_origin_')) {
        throw new DOMException('full', 'QuotaExceededError');
      }
      return nativeSetItem.call(this, key, value);
    });

    expect(await performMarketplaceAction('play', entry.id, source.id)).toBeNull();
    expect(getScenarios()).toEqual([]);
    expect(
      Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
        (key) => key?.startsWith('cynario_scenario_origin_')
      )
    ).toEqual([]);
  });

  it('rolls back Scenario, origin, and companion when companion persistence fails', async () => {
    const entry = fixture('companion-failure');
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 31,
      entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'opaque:R1' },
    });
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (String(key).startsWith('cynario_scenario_import_revision_')) {
        throw new DOMException('full', 'QuotaExceededError');
      }
      return nativeSetItem.call(this, key, value);
    });

    expect(await performMarketplaceAction('play', entry.id, source.id)).toBeNull();
    expect(getScenarios()).toEqual([]);
    expect(
      Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
        (key) => key?.includes('scenario_origin_') || key?.includes('scenario_import_revision_')
      )
    ).toEqual([]);
  });

  it('rolls back when an invalid coordinate cannot form a valid sidecar', async () => {
    const entry = fixture('invalid-coordinate');
    entry.id = 'invalid\nentry';
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);

    expect(await performMarketplaceAction('play', entry.id, source.id)).toBeNull();
    expect(getScenarios()).toEqual([]);
  });

  it('asks once before adding from a withdrawn source and cancellation does no inspection or save', async () => {
    const entry = fixture('withdrawn-cancel');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({ entry });
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);
    lifecycleMocks.getSourceLifecycleObservation.mockReturnValue({
      format: 'source-lifecycle-observation/1',
      sourceUrl: source.url,
      status: 'declared',
      state: 'withdrawn',
      observedAt: '2026-08-02T20:00:00.000Z',
      claimBasis: 'source-address',
    });
    confirmMocks.confirmAction.mockResolvedValue(false);

    expect(await performMarketplaceAction('play', entry.id, source.id)).toBeNull();
    expect(confirmMocks.confirmAction).toHaveBeenCalledTimes(1);
    expect(marketplaceMocks.getEntry).not.toHaveBeenCalled();
    expect(confirmMocks.confirmAction).toHaveBeenCalledWith({
      title: 'Add from a withdrawn source?',
      message:
        'The file at this source address says this source was withdrawn; copies people already saved stay on their devices.',
      confirmLabel: 'Play anyway',
      cancelLabel: 'Cancel',
    });
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
    expect(getScenarios()).toEqual([]);
  });

  it('continues the existing save/origin path after withdrawn Add confirmation', async () => {
    const entry = fixture('withdrawn-confirm');
    marketplaceMocks.getEntry.mockResolvedValue(entry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);
    lifecycleMocks.getSourceLifecycleObservation.mockReturnValue({
      format: 'source-lifecycle-observation/1',
      sourceUrl: source.url,
      status: 'declared',
      state: 'withdrawn',
      observedAt: '2026-08-02T20:00:00.000Z',
      claimBasis: 'verified-publisher',
    });

    const result = await performMarketplaceAction('play', entry.id, source.id);

    expect(confirmMocks.confirmAction).toHaveBeenCalledTimes(1);
    expect(result?.reusedSavedCopy).toBe(false);
    expect(getScenarioOrigin(result!.scenario.id)?.relationship).toBe('saved-copy');
  });

  it('honors withdrawn confirmation before saving another revision copy', async () => {
    const entry = fixture('withdrawn-second-copy');
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 41,
      entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'opaque:R2' },
    });
    lifecycleMocks.getSourceLifecycleObservation.mockReturnValue({
      format: 'source-lifecycle-observation/1',
      sourceUrl: source.url,
      status: 'declared',
      state: 'withdrawn',
      observedAt: '2026-08-02T20:00:00.000Z',
      claimBasis: 'verified-publisher',
    });
    confirmMocks.confirmAction.mockResolvedValue(false);

    expect(
      await performMarketplaceAction('save-current-revision', entry.id, source.id, 41)
    ).toBeNull();
    expect(confirmMocks.confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: 'Save another copy anyway' })
    );
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
    expect(getScenarios()).toEqual([]);
  });

  it('does not confirm saved-copy reuse, non-withdrawn Add, or Fork', async () => {
    const savedEntry = fixture('saved-withdrawn');
    marketplaceMocks.getEntry.mockResolvedValue(savedEntry);
    const local = createScenario('Saved local copy');
    saveScenario(local);
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: local.id,
        sourceId: source.id,
        entryId: savedEntry.id,
        relationship: 'saved-copy',
      })
    );
    lifecycleMocks.getSourceLifecycleObservation.mockReturnValue({
      format: 'source-lifecycle-observation/1',
      sourceUrl: source.url,
      status: 'declared',
      state: 'withdrawn',
      observedAt: '2026-08-02T20:00:00.000Z',
      claimBasis: 'source-address',
    });
    expect(
      (await performMarketplaceAction('play', savedEntry.id, source.id))?.reusedSavedCopy
    ).toBe(true);

    const forkEntry = fixture('withdrawn-fork');
    marketplaceMocks.getEntry.mockResolvedValue(forkEntry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(forkEntry.content);
    await performMarketplaceAction('fork', forkEntry.id, source.id);

    lifecycleMocks.getSourceLifecycleObservation.mockReturnValue({
      format: 'source-lifecycle-observation/1',
      sourceUrl: source.url,
      status: 'declared',
      state: 'deprecated',
      observedAt: '2026-08-02T20:00:00.000Z',
      claimBasis: 'source-address',
    });
    const activeEntry = fixture('deprecated-add');
    marketplaceMocks.getEntry.mockResolvedValue(activeEntry);
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(activeEntry.content);
    await performMarketplaceAction('play', activeEntry.id, source.id);

    expect(confirmMocks.confirmAction).not.toHaveBeenCalled();
  });

  it('emits a narrow same-document completion event without navigation', async () => {
    const entry = fixture('completion-event');
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 48,
      entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'opaque:R2' },
    });
    marketplaceMocks.resolveContentOrThrow.mockResolvedValue(entry.content);
    const completion = vi.fn();
    document.addEventListener(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, completion);
    const button = document.createElement('button');
    button.setAttribute('data-mp-save-current-revision', entry.id);
    button.setAttribute('data-mp-source', source.id);
    button.setAttribute('data-mp-opened-generation', '48');
    document.body.appendChild(button);
    wireMarketplaceActions({ kind: 'marketplace-browse' });

    button.click();
    await vi.waitFor(() => expect(completion).toHaveBeenCalledTimes(1));

    expect((completion.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
      sourceId: source.id,
      entryId: entry.id,
      openedGeneration: 48,
    });
    expect(getScenarios()).toHaveLength(1);
    button.remove();
    document.removeEventListener(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, completion);
  });

  it('coalesces rapid double second-copy activation so only one local copy is created', async () => {
    const entry = fixture('rapid-double');
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 51,
      entry,
      publisherIdentity: { sourceId: 'publisher/exact', revision: 'opaque:R2' },
    });
    let release!: (value: typeof entry.content) => void;
    marketplaceMocks.resolveContentOrThrow.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );

    const first = performMarketplaceAction('save-current-revision', entry.id, source.id, 51);
    const second = performMarketplaceAction('save-current-revision', entry.id, source.id, 51);
    expect(await second).toBeNull();
    release(entry.content!);
    expect(await first).not.toBeNull();
    expect(getScenarios()).toHaveLength(1);
    expect(marketplaceMocks.resolveContentOrThrow).toHaveBeenCalledTimes(1);
  });
});
