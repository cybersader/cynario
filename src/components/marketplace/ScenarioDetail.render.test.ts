import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import {
  EXAMPLES_SOURCE,
  getExamplesCatalog,
  type MarketplaceEntry,
  type MarketplaceSource,
} from '@/lib/marketplace';
import { __resetDeployConfigForTest, getDeployConfig, initDeployConfig } from '@/lib/deployConfig';
import { createScenario, deleteScenario, getScenarios, saveScenario } from '@/lib/storage';
import { createScenarioOrigin, saveScenarioOrigin } from '@/lib/scenarioOrigin';
import {
  createScenarioImportRevision,
  saveScenarioImportRevision,
} from '@/lib/scenarioImportRevision';

const marketplaceMocks = vi.hoisted(() => ({
  getEntry: vi.fn(),
  resolveContentOrThrow: vi.fn(),
  getAllSources: vi.fn(),
}));
const inspectionMocks = vi.hoisted(() => ({
  inspectMarketplaceEntryScenario: vi.fn(),
}));
const coverMocks = vi.hoisted(() => ({
  loadMarketplaceCover: vi.fn(),
}));

vi.mock('@/lib/marketplace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketplace')>()),
  ...marketplaceMocks,
}));

vi.mock('@/lib/marketplaceInspection', () => ({
  inspectMarketplaceEntryScenario: inspectionMocks.inspectMarketplaceEntryScenario,
}));

vi.mock('@/lib/marketplaceCover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/marketplaceCover')>();
  return { ...actual, loadMarketplaceCover: coverMocks.loadMarketplaceCover };
});

import ScenarioDetail from './ScenarioDetail.svelte';

const source: MarketplaceSource = {
  id: 'examples',
  name: 'Legacy detail source',
  publisherSuggestedName: 'Publisher detail source',
  localAlias: 'My detail source',
  trust: 'community',
  url: 'https://publisher.example/index.json',
};

const content = createScenario('Inspected Scenario title');
content.nodes[0].data.title = 'Secret opening Scene';
content.variables = [{ id: 'hiddenScore', label: 'Hidden score', type: 'number' }];
const entry: MarketplaceEntry = {
  id: 'detail-entry',
  title: 'Detail action test',
  description: 'A focused action-copy fixture.',
  tags: [],
  source: source.id,
  content,
  cover: {
    url: 'https://publisher.example/assets/cover.png',
    sha256: 'a'.repeat(64),
    mimeType: 'image/png',
    focalPoint: { x: 0.2, y: 0.8 },
  },
};

let cleanup: (() => void) | null = null;

function mountDetail(sourceId = source.id, fragment = '') {
  history.replaceState({}, '', `/scenario?source=${sourceId}&id=${entry.id}${fragment}`);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioDetail as never, { target });
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

async function renderDetail(fragment = '') {
  const target = mountDetail(source.id, fragment);
  await vi.waitFor(() => expect(target.textContent).toContain(entry.title));
  flushSync();
  return target;
}

beforeEach(() => {
  localStorage.clear();
  marketplaceMocks.getEntry.mockReset().mockResolvedValue(entry);
  marketplaceMocks.resolveContentOrThrow.mockReset().mockResolvedValue(content);
  marketplaceMocks.getAllSources.mockReset().mockReturnValue([source]);
  coverMocks.loadMarketplaceCover.mockReset().mockResolvedValue({
    url: 'blob:verified-detail-cover',
    type: 'image/png',
    revoke: vi.fn(),
  });
  inspectionMocks.inspectMarketplaceEntryScenario.mockReset().mockResolvedValue({
    status: 'ready',
    scenario: content,
    inspection: {
      ok: true,
      scenario: content,
      summary: {
        title: content.meta.title,
        nodes: content.nodes.length,
        edges: content.edges.length,
        outcomes: 1,
        variables: 1,
        gatedChoices: 0,
        contentTypes: ['Markdown'],
        estimatedMinutes: 1,
      },
      checks: [],
      source: 'from Examples',
    },
  });
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  __resetDeployConfigForTest();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Marketplace ScenarioDetail actions', () => {
  it('lands the card’s spoiler link on the reveal button without running inspection', async () => {
    const target = await renderDetail('#scenario-structure');
    expect(document.activeElement).toBe(target.querySelector('[data-mp-reveal]'));
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
  });

  it('waits for a cold deployment override before looking up the official listing', async () => {
    let sendConfig!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            sendConfig = resolve;
          })
      )
    );
    const layoutBoot = initDeployConfig();
    marketplaceMocks.getEntry.mockImplementation(async () =>
      getDeployConfig()?.defaults?.officialSourceEnabled
        ? { ...entry, source: 'official' }
        : undefined
    );
    const target = mountDetail('official');
    flushSync();
    expect(marketplaceMocks.getEntry).not.toHaveBeenCalled();
    sendConfig(Response.json({ defaults: { officialSourceEnabled: true } }));
    await layoutBoot;
    await vi.waitFor(() => expect(target.textContent).toContain(entry.title));
    expect(marketplaceMocks.getEntry).toHaveBeenCalledWith(entry.id, 'official', {
      observeLifecycle: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('opens a source-qualified bundled Example even while deploy config is pending offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    );
    void initDeployConfig();
    await renderDetail();
    expect(marketplaceMocks.getEntry).toHaveBeenCalledWith(entry.id, 'examples', {
      observeLifecycle: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1); // Only the layout's config request.
  });
  it.each(['sample-phishing-demo', 'e5a90f62-1e8c-4ead-9cf8-943c1bd64807'])(
    'identifies the actual bundled file %s without opening it or claiming a match',
    async (id) => {
      const bundled = getExamplesCatalog().find((item) => item.id === id)!;
      marketplaceMocks.getEntry.mockResolvedValue(bundled);
      marketplaceMocks.getAllSources.mockReturnValue([EXAMPLES_SOURCE]);
      const target = mountDetail();
      await vi.waitFor(() =>
        expect(target.querySelector('h1')?.textContent).toContain(bundled.title)
      );
      const panel = target.querySelector<HTMLDetailsElement>(
        'details[data-provenance-basis="official"]'
      );
      expect(panel?.open).toBe(false);
      expect(panel?.querySelector('summary')?.textContent).toContain(
        'File check: built-in example'
      );
      expect(panel?.textContent?.replace(/\s+/g, ' ')).toContain(
        'no separate file fingerprint or publisher signature'
      );
      expect(panel?.textContent).not.toMatch(/has not loaded|verified|matched/i);
      expect(target.querySelector<HTMLButtonElement>('[data-mp-play]')?.disabled).toBe(false);
      expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
    }
  );
  it('explains that Play saves locally and Fork always makes a fresh copy', async () => {
    const target = await renderDetail();
    const play = target.querySelector<HTMLButtonElement>('[data-mp-play]');
    const fork = target.querySelector<HTMLButtonElement>('[data-mp-fork]');

    expect(play?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Play');
    expect(fork?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Make an editable copy');
    expect(play?.parentElement?.nextElementSibling?.textContent).toContain(
      'Saves a copy to My scenarios and opens it.'
    );
    expect(fork?.nextElementSibling?.textContent).toContain('Adds a new copy to My scenarios');
    expect(target.textContent).toContain('From My detail source.');
    expect(target.textContent).not.toContain('Publisher detail source');
    expect(target.textContent).not.toContain('Legacy detail source');
    expect(play?.className).toContain('min-h-11');
    expect(fork?.className).toContain('min-h-11');
  });

  it('uses the same add-only bookmark and keeps focus in the detail view', async () => {
    const target = await renderDetail();
    const bookmark = target.querySelector<HTMLButtonElement>('[data-mp-add]')!;
    const addName = 'Add Detail action test, My detail source to My scenarios';
    expect(bookmark.getAttribute('aria-label')).toBe(addName);
    bookmark.focus();
    bookmark.click();
    await vi.waitFor(() =>
      expect(bookmark.getAttribute('aria-label')).toBe(
        'Open Detail action test, My detail source in My scenarios'
      )
    );
    expect(document.activeElement).toBe(bookmark);
    expect(location.pathname).toBe('/scenario');
    expect(target.querySelector('[data-mp-add-confirmation]')?.textContent).toContain(
      'Open library'
    );
    expect(target.textContent).toContain('Opens your saved copy in My scenarios');
    expect(getScenarios()).toHaveLength(1);
    expect(deleteScenario(getScenarios()[0].id)).toBe(true);
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }));
    flushSync();
    expect(bookmark.getAttribute('aria-label')).toBe(addName);
    expect(target.querySelector('[data-mp-add-confirmation] a')).toBeNull();
  });

  it.each([
    ['no file fingerprint', undefined, true],
    ['declared file fingerprint', 'ab'.repeat(32), false],
  ] as const)('explains an unchecked download only when applicable: %s', async (_, hash, warns) => {
    marketplaceMocks.getAllSources.mockReturnValue([{ ...source, id: 'field' }]);
    marketplaceMocks.getEntry.mockResolvedValue({
      ...entry,
      source: 'field',
      content: undefined,
      contentUrl: './file',
      cover: undefined,
      hash,
    });
    const target = mountDetail('field');
    await vi.waitFor(() => expect(target.textContent).toContain(entry.title));
    const note = target.querySelector('[role="note"][aria-label="No integrity check"]');
    if (warns)
      expect(note?.textContent?.trim()).toBe(
        'The publisher did not include a fingerprint for this file, so Cynario cannot tell whether it changed after publishing.'
      );
    else expect(note).toBeNull();
    expect(marketplaceMocks.resolveContentOrThrow).not.toHaveBeenCalled();
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
  });

  it('distinguishes remote official listing metadata from a checked download', async () => {
    marketplaceMocks.getAllSources.mockReturnValue([
      { ...source, id: 'official', trust: 'official' },
    ]);
    marketplaceMocks.getEntry.mockResolvedValue({
      ...entry,
      source: 'official',
      content: undefined,
      contentUrl: './file',
      hash: 'ab'.repeat(32),
    });
    const target = await renderDetail();
    expect(target.textContent).toContain(
      "Official catalog, no publisher key pinned. This listing hasn't been independently verified."
    );
    expect(target.textContent).toContain('No publisher key is pinned');
    expect(target.textContent).not.toContain('Built-in teaching example');
    expect(target.textContent).not.toContain('Trusted, ships with Cynario');
    expect(target.querySelector('[data-provenance-basis="unresolved"]')).not.toBeNull();
    target.querySelector<HTMLButtonElement>('[data-mp-reveal]')!.click();
    await vi.waitFor(() =>
      expect(target.querySelector('[data-provenance-basis="network"]')).not.toBeNull()
    );
    expect(target.textContent).toContain('Integrity hash verified');
    expect(target.textContent).not.toContain('Signature verified');
  });

  it('renders the verified public cover before resolving Scenario structure', async () => {
    const target = await renderDetail();

    await vi.waitFor(() => expect(target.querySelector('[data-cover-image]')).not.toBeNull());
    expect(coverMocks.loadMarketplaceCover).toHaveBeenCalledWith(
      entry.cover,
      { url: source.url },
      {
        signal: expect.any(AbortSignal),
      }
    );
    const image = target.querySelector<HTMLImageElement>('[data-cover-image]')!;
    expect(image.getAttribute('src')).toBe('blob:verified-detail-cover');
    expect(image.style.objectPosition).toBe('20% 80%');
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
  });

  it('does not resolve or derive Scenario structure before explicit spoiler reveal', async () => {
    const target = await renderDetail();
    const reveal = target.querySelector<HTMLButtonElement>('[data-mp-reveal]');

    expect(marketplaceMocks.resolveContentOrThrow).not.toHaveBeenCalled();
    expect(inspectionMocks.inspectMarketplaceEntryScenario).not.toHaveBeenCalled();
    expect(target.textContent).not.toContain('Secret opening Scene');
    expect(target.textContent).not.toContain('hiddenScore');
    expect(target.querySelector('[data-topology-node]')).toBeNull();
    expect(reveal?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Reveal Scenario structure (spoilers)'
    );
    expect(reveal?.className).toContain('min-h-11');
  });

  it('reveals through the shared inspection helper without persistence, provenance, or navigation', async () => {
    const target = await renderDetail();
    const beforeUrl = window.location.href;
    const reveal = target.querySelector<HTMLButtonElement>('[data-mp-reveal]')!;

    reveal.click();
    await vi.waitFor(() =>
      expect(inspectionMocks.inspectMarketplaceEntryScenario).toHaveBeenCalledWith(entry, source)
    );
    await vi.waitFor(() => expect(target.textContent).toContain('Secret opening Scene'));
    flushSync();

    expect(target.textContent).toContain('hiddenScore');
    expect(target.textContent).toContain('Scenario structure (spoilers revealed)');
    expect(getScenarios()).toEqual([]);
    expect(
      Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
        (key) => key?.includes('scenario_origin')
      )
    ).toEqual([]);
    expect(window.location.href).toBe(beforeUrl);
  });

  it('shows a bounded refusal without rendering structure or saving anything', async () => {
    inspectionMocks.inspectMarketplaceEntryScenario.mockResolvedValueOnce({
      status: 'refused',
      inspection: {
        ok: false,
        verdictTitle: 'Structure refused',
        verdictBody: 'The Scenario did not pass the safety inspection.',
        detail: 'bad shape',
        checks: [],
        source: 'from Examples',
      },
    });
    const target = await renderDetail();

    target.querySelector<HTMLButtonElement>('[data-mp-reveal]')!.click();
    await vi.waitFor(() => expect(target.textContent).toContain('Structure refused'));

    expect(target.textContent).toContain('Nothing was saved');
    expect(target.textContent).not.toContain('Secret opening Scene');
    expect(getScenarios()).toEqual([]);
  });

  it('keeps Play and promises not to replace local edits', async () => {
    const local = saveScenario(createScenario('My edited copy')).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: local.id,
        sourceId: source.id,
        entryId: entry.id,
        relationship: 'saved-copy',
      })
    );
    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: local.id,
        sourceId: 'publisher-source',
        revision: 'saved-r1',
      })
    );

    const target = await renderDetail();
    const play = target.querySelector<HTMLButtonElement>('[data-mp-play]');
    expect(play?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Play');
    expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
      'Your changes are kept even if the original is updated.'
    );
    expect(target.textContent).not.toContain(
      'Your saved copy came from a different source revision.'
    );
    expect(target.textContent).not.toContain('Save this revision as another copy');
    expect(target.textContent).not.toContain('Source now declares');
    expect(target.querySelector('[data-saved-revision-notice]')).toBeNull();
    expect(
      [...target.querySelectorAll('dt')].some((label) => label.textContent?.trim() === 'Saved copy')
    ).toBe(false);
    expect(target.querySelector('[data-mp-save-current-revision]')).toBeNull();
  });
});
