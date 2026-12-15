import { runProtectedHead } from '@/lib/testing/protectedArrival';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

const mocks = vi.hoisted(() => ({
  prepareEncryptedCampaign: vi.fn(),
  restorePreparedEncryptedCampaign: vi.fn(),
  unlockPreparedEncryptedCampaign: vi.fn(),
  inspectEncryptedCampaignScenario: vi.fn(),
  encryptedCampaignScenarioMedia: vi.fn(),
  transferEncryptedCampaignScenarioMedia: vi.fn(),
  rollbackTransferredEncryptedCampaignMedia: vi.fn(),
  deleteScenario: vi.fn(),
  saveScenario: vi.fn(),
  getScenarios: vi.fn(() => []),
  getScenarioProvenance: vi.fn<(id: string) => unknown>(() => null),
  createProtectedScenarioProvenance: vi.fn(),
  saveScenarioProvenance: vi.fn(),
  getSourceComposition: vi.fn(),
}));

vi.mock('@/lib/deployConfig', () => ({ initDeployConfig: vi.fn(async () => undefined) }));
vi.mock('@/lib/marketplace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketplace')>()),
  getSourceComposition: mocks.getSourceComposition,
}));
vi.mock('@/lib/storage', () => ({
  deleteScenario: mocks.deleteScenario,
  getScenarios: mocks.getScenarios,
  saveScenario: mocks.saveScenario,
}));
vi.mock('@/lib/encryptedMarketplaceConsumer', () => {
  class EncryptedCampaignConsumerError extends Error {
    constructor(
      readonly code: string,
      message: string
    ) {
      super(message);
    }
  }
  return {
    EncryptedCampaignConsumerError,
    encryptedCampaignScenarioMedia: mocks.encryptedCampaignScenarioMedia,
    findEncryptedCampaignTrustAnchor: vi.fn(() => ({})),
    inspectEncryptedCampaignScenario: mocks.inspectEncryptedCampaignScenario,
    normalizeEncryptedCampaignSourceUrl: vi.fn((value: string) => new URL(value).href),
    prepareEncryptedCampaign: mocks.prepareEncryptedCampaign,
    restorePreparedEncryptedCampaign: mocks.restorePreparedEncryptedCampaign,
    unlockPreparedEncryptedCampaign: mocks.unlockPreparedEncryptedCampaign,
  };
});
vi.mock('@/lib/encryptedMarketplaceRemember', () => ({ forgetCampaignUnlock: vi.fn() }));
vi.mock('@/lib/encryptedMarketplaceMedia', () => ({
  rollbackTransferredEncryptedCampaignMedia: mocks.rollbackTransferredEncryptedCampaignMedia,
  transferEncryptedCampaignScenarioMedia: mocks.transferEncryptedCampaignScenarioMedia,
}));
vi.mock('@/lib/scenarioProvenance', () => ({
  readScenarioProvenance: (id: string) => {
    const provenance = mocks.getScenarioProvenance(id);
    return provenance ? { status: 'ready', provenance } : { status: 'missing' };
  },
  createProtectedScenarioProvenance: mocks.createProtectedScenarioProvenance,
  getScenarioProvenance: mocks.getScenarioProvenance,
  normalizeProtectedScenarioSourceUrl: vi.fn((value: string) => new URL(value).href),
  saveScenarioProvenance: mocks.saveScenarioProvenance,
}));

import { createPlayerUrl } from '@/lib/playerLaunch';
import EncryptedCampaignShelf from './EncryptedCampaignShelf.svelte';

const SOURCE_URL = 'https://training.example/protected/index.json';
const managedSource = {
  id: 'deploy-training',
  name: 'training.example',
  publisherSuggestedName: 'Publisher protected drills',
  operatorManagedName: 'Organization response library',
  localAlias: 'Ignored participant alias',
  sourceKind: 'protected' as const,
  url: SOURCE_URL,
  trust: 'org' as const,
  trusted: true,
  pinned: true,
};
const prepared = {
  sourceUrl: SOURCE_URL,
  sourceHost: 'training.example',
  origin: 'https://training.example',
  bootstrap: { sourceId: 'source-fixture', revision: 'revision-fixture' },
  provenance: { status: 'verified-pinned-signature', fingerprint: 'ef'.repeat(32) },
};
const withdrawnObservation = {
  format: 'source-lifecycle-observation/1',
  sourceUrl: SOURCE_URL,
  status: 'declared',
  state: 'withdrawn',
  observedAt: '2026-08-02T20:00:00.000Z',
  claimBasis: 'source-address',
} as const;
const preparedWithdrawn = { ...prepared, lifecycleObservation: withdrawnObservation };

const entries = [
  {
    ref: { sourceId: 'source-fixture', scenarioId: 'entry-one' },
    title: 'First response drill',
    tags: [],
    estimatedMinutes: 5,
    sceneModes: { text: 'Decision' },
    objectId: 'object-one',
    requiredAssets: [],
    mediaBytes: 0,
  },
  {
    ref: { sourceId: 'source-fixture', scenarioId: 'entry-two' },
    title: 'Second response drill',
    tags: [],
    estimatedMinutes: 8,
    sceneModes: { text: 'Slides' },
    objectId: 'object-two',
    requiredAssets: [],
    mediaBytes: 0,
  },
];
const session = {
  prepared,
  catalog: {
    source: {
      id: 'source-fixture',
      revision: 'revision-fixture',
      name: 'Protected drills',
      trust: 'community',
    },
    entries,
  },
  remembered: false,
  restored: true,
};
const withdrawnSession = { ...session, prepared: preparedWithdrawn };

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

function text(): string {
  return (target?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function render(
  path: string,
  preparedValue: Record<string, unknown> = prepared,
  restoredValue: Record<string, unknown> | null = session
): Promise<HTMLDivElement> {
  window.history.replaceState({}, '', path);
  runProtectedHead('campaign');
  mocks.getSourceComposition.mockReturnValue({
    sources: [managedSource],
    diagnostics: [{ effectiveSourceId: managedSource.id, hiddenUserSourceIds: ['src-previous'] }],
  });
  mocks.prepareEncryptedCampaign.mockResolvedValue(preparedValue);
  mocks.restorePreparedEncryptedCampaign.mockResolvedValue(restoredValue);
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(EncryptedCampaignShelf, { target });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    flushSync();
    if (!text().includes('Checking the protected source')) return target;
  }
  throw new Error('Timed out rendering encrypted campaign shelf');
}

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
  window.history.replaceState({}, '', '/');
  vi.clearAllMocks();
  mocks.getScenarios.mockReturnValue([]);
  mocks.getScenarioProvenance.mockReturnValue(null);
  mocks.encryptedCampaignScenarioMedia.mockReturnValue({ mediaBytes: 0 });
  mocks.transferEncryptedCampaignScenarioMedia.mockResolvedValue({
    requiredAssets: 0,
    transferredAssets: 0,
    reusedAssets: 0,
    mediaBytes: 0,
    createdAssetHashes: [],
  });
  mocks.rollbackTransferredEncryptedCampaignMedia.mockResolvedValue(undefined);
});

describe('protected participant Scenario targets', () => {
  it.each(['deploy-training', 'src-previous'])(
    'resolves an exact or superseded registered ID (%s) locally',
    async (id) => {
      await render(`/campaign?sourceId=${id}`);
      expect(mocks.prepareEncryptedCampaign).toHaveBeenCalledWith(SOURCE_URL, expect.any(Object));
    }
  );

  it('reports a missing registration without fetching a fallback address', async () => {
    await render(`/campaign?sourceId=missing&source=${encodeURIComponent(SOURCE_URL)}`);
    expect(text()).toContain('no longer registered');
    expect(mocks.prepareEncryptedCampaign).not.toHaveBeenCalled();
  });

  it.each([null, { sourceUrl: SOURCE_URL, originalScenarioId: 'other' }])(
    'will not fall back to another source for a missing or mismatched saved copy',
    async (provenance) => {
      mocks.getScenarioProvenance.mockReturnValue(provenance);
      await render(
        `/campaign?saved=deleted&source=${encodeURIComponent(SOURCE_URL)}#entry=entry-one`
      );
      expect(mocks.prepareEncryptedCampaign).not.toHaveBeenCalled();
      expect(text()).toContain('protected-source record');
      expect(target?.querySelector('a[href="/marketplace/sources"]')).toBeTruthy();
    }
  );

  it('fails closed after unlock when the requested entry is unknown', async () => {
    const view = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}&entry=unknown-entry`
    );

    expect(text()).toContain('Scenario not found');
    expect(text()).toContain('No other Scenarios were shown or saved.');
    expect(text()).not.toContain('First response drill');
    expect(text()).not.toContain('Second response drill');
    expect(view.querySelectorAll('article')).toHaveLength(0);
    expect(view.querySelector('a[href="/"]')?.className).toContain('min-h-[44px]');
    expect(mocks.prepareEncryptedCampaign).toHaveBeenCalledWith(SOURCE_URL, {
      observeLifecycle: true,
    });
    expect(mocks.restorePreparedEncryptedCampaign).toHaveBeenCalledAfter(
      mocks.prepareEncryptedCampaign
    );
  });

  it('keeps direct source links compatible with the full verified shelf', async () => {
    const view = await render(`/campaign?source=${encodeURIComponent(SOURCE_URL)}`);

    expect(text()).toContain('Organization response library');
    expect(text()).toContain('Published as “Protected drills”');
    expect(text()).not.toContain('Ignored participant alias');
    expect(text()).not.toContain('Publisher protected drills');
    expect(text()).toContain('First response drill');
    expect(text()).toContain('Second response drill');
    expect(view.querySelectorAll('article')).toHaveLength(2);
    expect(text()).not.toContain('Scenario not found');
    const security = view.querySelector('[data-protected-security-details]');
    expect(security?.textContent).toContain('Source URL');
    expect(security?.textContent).toContain(SOURCE_URL);
    expect(security?.textContent).toContain('Publisher source ID');
    expect(security?.textContent).toContain('source-fixture');
    expect(security?.textContent).toContain('Verified key fingerprint');
    expect(security?.textContent).toContain('ef'.repeat(32));
  });

  it('keeps a prior-revision protected direct copy playable and shows the locked notice', async () => {
    const currentPrepared = {
      ...prepared,
      bootstrap: { sourceId: 'source-fixture', revision: 'revision-r2' },
    };
    const currentSession = { ...session, prepared: currentPrepared };
    mocks.getScenarios.mockReturnValue([{ id: 'saved-r1' }] as never);
    mocks.getScenarioProvenance.mockImplementation((id: string) =>
      id === 'saved-r1'
        ? {
            format: 'scenario-provenance/1',
            classification: 'protected-source',
            scenarioId: 'saved-r1',
            sourceUrl: SOURCE_URL,
            sourceId: 'source-fixture',
            revision: 'revision-r1',
            originalScenarioId: 'entry-one',
            importedAt: '2026-08-03T00:00:00.000Z',
            publisher: { status: 'unsigned' },
          }
        : null
    );

    const view = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      currentPrepared,
      currentSession
    );
    const firstCard = [...view.querySelectorAll('article')].find((article) =>
      article.textContent?.includes('First response drill')
    );
    expect(firstCard?.textContent).toContain('Play saved copy');
    const expectedPlayerUrl = createPlayerUrl('saved-r1', {
      kind: 'protected-shelf',
      savedId: 'saved-r1',
      entryId: 'entry-one',
    });
    expect(
      [...(firstCard?.querySelectorAll<HTMLAnchorElement>('a') ?? [])].some(
        (anchor) => anchor.getAttribute('href') === expectedPlayerUrl
      )
    ).toBe(true);
    expect(firstCard?.textContent).toContain(
      'Your saved copy came from a different source revision.'
    );
    expect(firstCard?.textContent).toContain('Save this revision as another copy');
    const details = firstCard?.querySelector<HTMLDetailsElement>('details');
    expect(details?.open).toBe(false);
    expect(
      [...firstCard!.querySelectorAll('dt')].map((label) => label.textContent?.trim())
    ).toEqual(['Saved copy', 'Source now declares']);
    expect([...firstCard!.querySelectorAll('bdi')].map((value) => value.textContent)).toEqual([
      'revision-r1',
      'revision-r2',
    ]);
  });

  it('keeps source-ID-mismatched protected lineage playable but silent', async () => {
    const currentPrepared = {
      ...prepared,
      bootstrap: { sourceId: 'source-fixture', revision: 'revision-r2' },
    };
    const currentSession = { ...session, prepared: currentPrepared };
    mocks.getScenarios.mockReturnValue([{ id: 'saved-other-source' }] as never);
    mocks.getScenarioProvenance.mockReturnValue({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: 'saved-other-source',
      sourceUrl: SOURCE_URL,
      sourceId: 'different-source',
      revision: 'revision-r1',
      originalScenarioId: 'entry-one',
      importedAt: '2026-08-03T00:00:00.000Z',
      publisher: { status: 'unsigned' },
    });

    const view = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      currentPrepared,
      currentSession
    );
    const firstCard = [...view.querySelectorAll('article')].find((article) =>
      article.textContent?.includes('First response drill')
    );
    expect(firstCard?.textContent).toContain('Play saved copy');
    expect(firstCard?.textContent).not.toContain(
      'Your saved copy came from a different source revision.'
    );
    expect(firstCard?.querySelector('details')).toBeNull();
  });

  it('saves the active protected revision separately and selects it without refetching bootstrap', async () => {
    const currentPrepared = {
      ...prepared,
      bootstrap: { sourceId: 'source-fixture', revision: 'revision-r2' },
    };
    const currentSession = { ...session, prepared: currentPrepared };
    const scenarios = [{ id: 'saved-r1' }];
    const provenance = new Map<string, Record<string, unknown>>([
      [
        'saved-r1',
        {
          format: 'scenario-provenance/1',
          classification: 'protected-source',
          scenarioId: 'saved-r1',
          sourceUrl: SOURCE_URL,
          sourceId: 'source-fixture',
          revision: 'revision-r1',
          originalScenarioId: 'entry-one',
          importedAt: '2026-08-03T00:00:00.000Z',
          publisher: { status: 'unsigned' },
        },
      ],
    ]);
    mocks.getScenarios.mockImplementation(() => scenarios as never);
    mocks.getScenarioProvenance.mockImplementation((id: string) => provenance.get(id) ?? null);
    mocks.inspectEncryptedCampaignScenario.mockResolvedValue({
      ok: true,
      scenario: {
        id: 'saved-r2',
        meta: { title: 'Protected R2' },
      },
    });
    mocks.saveScenario.mockImplementation((scenarioValue: { id: string }) => {
      scenarios.push({ id: scenarioValue.id });
      return { scenario: scenarioValue, persisted: true };
    });
    mocks.createProtectedScenarioProvenance.mockImplementation(
      (_activeSession: unknown, scenarioId: string, originalScenarioId: string) => ({
        format: 'scenario-provenance/1',
        classification: 'protected-source',
        scenarioId,
        sourceUrl: SOURCE_URL,
        sourceId: 'source-fixture',
        revision: 'revision-r2',
        originalScenarioId,
        importedAt: '2026-08-03T01:00:00.000Z',
        publisher: { status: 'unsigned' },
      })
    );
    mocks.saveScenarioProvenance.mockImplementation((record: Record<string, unknown>) => {
      provenance.set(record.scenarioId as string, record);
      return true;
    });

    const view = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      currentPrepared,
      currentSession
    );
    const firstCard = [...view.querySelectorAll('article')].find((article) =>
      article.textContent?.includes('First response drill')
    )!;
    const details = firstCard.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    const saveAnother = [...firstCard.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.includes('Save this revision as another copy')
    )!;
    saveAnother.focus();
    expect(document.activeElement).toBe(saveAnother);
    saveAnother.click();
    await vi.waitFor(() =>
      expect(firstCard.textContent).not.toContain(
        'Your saved copy came from a different source revision.'
      )
    );
    flushSync();

    const refreshedPlayerUrl = createPlayerUrl('saved-r2', {
      kind: 'protected-shelf',
      savedId: 'saved-r2',
      entryId: 'entry-one',
    });
    const refreshedPlay = [...firstCard.querySelectorAll<HTMLAnchorElement>('a')].find(
      (anchor) => anchor.getAttribute('href') === refreshedPlayerUrl
    );
    expect(scenarios.map((item) => item.id)).toEqual(['saved-r1', 'saved-r2']);
    expect(refreshedPlay).not.toBeNull();
    expect(document.activeElement).toBe(refreshedPlay);
    expect(firstCard.textContent).not.toContain('Save this revision as another copy');
    expect(mocks.prepareEncryptedCampaign).toHaveBeenCalledTimes(1);
    expect(mocks.restorePreparedEncryptedCampaign).toHaveBeenCalledTimes(1);
    expect(mocks.inspectEncryptedCampaignScenario).toHaveBeenCalledWith(
      currentSession,
      'entry-one'
    );
    expect(mocks.transferEncryptedCampaignScenarioMedia).toHaveBeenCalledWith(
      currentSession,
      'entry-one',
      expect.any(Object)
    );
  });

  it('rolls back protected media and Scenario when provenance persistence fails', async () => {
    const currentPrepared = {
      ...prepared,
      bootstrap: { sourceId: 'source-fixture', revision: 'revision-r2' },
    };
    const currentSession = { ...session, prepared: currentPrepared };
    mocks.getScenarios.mockReturnValue([{ id: 'saved-r1' }] as never);
    mocks.getScenarioProvenance.mockImplementation((id: string) =>
      id === 'saved-r1'
        ? {
            format: 'scenario-provenance/1',
            classification: 'protected-source',
            scenarioId: 'saved-r1',
            sourceUrl: SOURCE_URL,
            sourceId: 'source-fixture',
            revision: 'revision-r1',
            originalScenarioId: 'entry-one',
            importedAt: '2026-08-03T00:00:00.000Z',
            publisher: { status: 'unsigned' },
          }
        : null
    );
    mocks.inspectEncryptedCampaignScenario.mockResolvedValue({
      ok: true,
      scenario: { id: 'failed-r2', meta: { title: 'Failed R2' } },
    });
    mocks.saveScenario.mockReturnValue({
      scenario: { id: 'failed-r2', meta: { title: 'Failed R2' } },
      persisted: true,
    });
    mocks.createProtectedScenarioProvenance.mockReturnValue({ scenarioId: 'failed-r2' });
    mocks.saveScenarioProvenance.mockReturnValue(false);
    const transfer = {
      requiredAssets: 1,
      transferredAssets: 1,
      reusedAssets: 0,
      mediaBytes: 10,
      createdAssetHashes: ['a'.repeat(64)],
    };
    mocks.transferEncryptedCampaignScenarioMedia.mockResolvedValue(transfer);

    const view = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      currentPrepared,
      currentSession
    );
    const saveAnother = [...view.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Save this revision as another copy')
    )!;
    saveAnother.click();
    await vi.waitFor(() =>
      expect(mocks.rollbackTransferredEncryptedCampaignMedia).toHaveBeenCalled()
    );

    expect(mocks.deleteScenario).toHaveBeenCalledWith('failed-r2');
    expect(mocks.rollbackTransferredEncryptedCampaignMedia).toHaveBeenCalledWith(transfer);
    expect(text()).toContain('Nothing was added.');
  });

  it('shows only the requested Scenario for a valid targeted link', async () => {
    const view = await render(`/campaign?source=${encodeURIComponent(SOURCE_URL)}&entry=entry-two`);

    expect(text()).not.toContain('First response drill');
    expect(text()).toContain('Second response drill');
    expect(view.querySelectorAll('article')).toHaveLength(1);
  });

  it('returns a stale remembered unlock to the focused password form with lifecycle intact', async () => {
    const locked = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      preparedWithdrawn,
      null
    );

    const passwordInput = locked.querySelector<HTMLInputElement>('#campaign-password');
    expect(text()).toContain('Unlock protected source');
    expect(text()).not.toContain('Protected source unavailable');
    expect(passwordInput).not.toBeNull();
    expect(document.activeElement).toBe(passwordInput);
    expect(locked.querySelectorAll('[data-source-lifecycle="withdrawn"]')).toHaveLength(1);
  });

  it('shows lifecycle before password entry and once on the unlocked shelf', async () => {
    const locked = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      preparedWithdrawn,
      null
    );
    expect(text()).toContain('Unlock protected source');
    expect(text()).toContain('The file at this source address says this source was withdrawn');
    expect(locked.querySelectorAll('[data-source-lifecycle="withdrawn"]')).toHaveLength(1);

    unmount(component!);
    target!.remove();
    component = null;
    target = null;
    const unlocked = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      preparedWithdrawn,
      withdrawnSession
    );
    expect(unlocked.querySelectorAll('[data-source-lifecycle="withdrawn"]')).toHaveLength(1);
  });

  it('cancels withdrawn protected Add before inspection, transfer, or save', async () => {
    const view = await render(
      `/campaign?source=${encodeURIComponent(SOURCE_URL)}`,
      preparedWithdrawn,
      withdrawnSession
    );
    const addButton = [...view.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Add to My scenarios')
    );
    addButton?.click();
    for (let attempt = 0; attempt < 20 && !view.querySelector('[role="dialog"]'); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
      flushSync();
    }

    expect(text()).toContain('Add from a withdrawn source?');
    expect(text()).toContain(
      'The file at this source address says this source was withdrawn; copies people already saved stay on their devices.'
    );
    const cancel = [...view.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Cancel'
    );
    cancel?.click();
    await new Promise((resolve) => setTimeout(resolve, 1));
    flushSync();

    expect(mocks.inspectEncryptedCampaignScenario).not.toHaveBeenCalled();
    expect(mocks.transferEncryptedCampaignScenarioMedia).not.toHaveBeenCalled();
    expect(mocks.saveScenario).not.toHaveBeenCalled();
    expect(mocks.saveScenarioProvenance).not.toHaveBeenCalled();
  });
});
