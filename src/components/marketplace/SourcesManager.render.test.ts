import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { MarketplaceSource } from '@/lib/marketplace';

const marketplaceMocks = vi.hoisted(() => ({
  getSourceComposition: vi.fn(),
  getSourceEntriesResult: vi.fn(),
  setSourceLocalAlias: vi.fn(),
}));
const protectedMocks = vi.hoisted(() => ({ prepareEncryptedCampaign: vi.fn() }));

vi.mock('@/lib/marketplace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketplace')>()),
  ...marketplaceMocks,
}));

vi.mock('@/lib/encryptedMarketplaceConsumer', () => protectedMocks);

vi.mock('@/lib/deployConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/deployConfig')>()),
  initDeployConfig: vi.fn().mockResolvedValue({}),
}));

import { getAddedSources } from '@/lib/marketplace';
import { saveScenario, getScenario } from '@/lib/storage';
import { createSampleScenario } from '@/lib/sampleScenario';
import SourcesManager from './SourcesManager.svelte';

const localProtected: MarketplaceSource = {
  id: 'src-0411cb31-e107-47f9-ae81-b75482f375cb',
  name: 'training.example',
  publisherSuggestedName: 'Publisher Protected Training',
  localAlias: 'My Protected Training',
  sourceKind: 'protected',
  url: 'https://training.example/bootstrap.json',
  trust: 'community',
  trusted: false,
  publicKey: 'ab'.repeat(32),
  integrityPolicy: 'signature-required',
};

const deployProtected: MarketplaceSource = {
  id: 'deploy-org-protected',
  name: 'org.example',
  publisherSuggestedName: 'Publisher Organization Training',
  operatorManagedName: 'Organization Protected Training',
  localAlias: 'Ignored participant alias',
  sourceKind: 'protected',
  url: 'https://org.example/bootstrap.json',
  trust: 'org',
  trusted: true,
  pinned: true,
  publicKey: 'cd'.repeat(32),
  integrityPolicy: 'signature-required',
};

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

async function renderManager(): Promise<HTMLDivElement> {
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(SourcesManager as never, { target });
  await vi.waitFor(() => expect(target?.textContent).toContain('Organization Protected Training'));
  flushSync();
  return target;
}

beforeEach(() => {
  marketplaceMocks.getSourceComposition.mockReset().mockReturnValue({
    sources: [localProtected, deployProtected],
    diagnostics: [],
  });
  marketplaceMocks.getSourceEntriesResult.mockReset().mockResolvedValue({ ok: true, entries: [] });
  marketplaceMocks.setSourceLocalAlias.mockReset().mockReturnValue(true);
  protectedMocks.prepareEncryptedCampaign.mockReset().mockImplementation(async (url: string) => ({
    sourceUrl: url,
  }));
});

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('SourcesManager protected source rows', () => {
  it('states what is known about the remote Official listing', async () => {
    marketplaceMocks.getSourceComposition.mockReturnValue({
      sources: [
        deployProtected,
        {
          id: 'official',
          name: 'Cynario Official',
          trust: 'official',
          url: 'https://official.example',
        },
      ],
      diagnostics: [],
    });
    const row = (await renderManager()).querySelector('[data-source-row="official"]');
    expect(row?.textContent).toContain(
      "Official catalog, no publisher key pinned. This listing hasn't been independently verified."
    );
    expect(row?.textContent).not.toMatch(/reviewed|curated|trusted by review|ships with Cynario/i);
  });
  it('labels protected sources honestly and opens the existing campaign route without probing plaintext entries', async () => {
    const rendered = await renderManager();
    const row = rowFor(rendered, localProtected.id);
    const open = row?.querySelector<HTMLAnchorElement>('[data-open-protected-source]');

    expect(row?.textContent).toContain('My Protected Training');
    expect(row?.textContent).not.toContain('Publisher Protected Training');
    expect(row?.textContent).toContain('Protected');
    expect(row?.textContent).toContain('Registered');
    expect(row?.textContent).toContain('Protected catalog. Open it to unlock scenarios locally.');
    expect(row?.textContent).toContain('Publisher key abab…abab');
    expect(row?.textContent).toContain('bootstrap signature required before unlock');
    expect(
      row?.querySelector('button[aria-label="Rename My Protected Training on this device"]')
    ).not.toBeNull();
    expect(row?.querySelector('[data-source-alias]')).not.toBeNull();
    expect(row?.textContent).toContain('Advanced publisher verification');
    expect(row?.textContent?.replace(/\s+/g, ' ')).toContain('independent distribution channel');
    expect(row?.textContent).not.toContain('Unreachable or empty');
    expect(open?.textContent).toContain('Open protected source');
    expect(open?.getAttribute('href')).toBeNull();
    expect(open?.tagName).toBe('BUTTON');
    expect(marketplaceMocks.getSourceEntriesResult).not.toHaveBeenCalled();
    expect(protectedMocks.prepareEncryptedCampaign).toHaveBeenCalledWith(localProtected.url, {
      publicKey: localProtected.publicKey,
      integrityPolicy: localProtected.integrityPolicy,
      observeLifecycle: true,
    });
  });

  it('keeps deploy-pinned protected rows immutable while preserving their trust status and open action', async () => {
    const rendered = await renderManager();
    const row = rowFor(rendered, deployProtected.id);

    expect(row?.textContent).toContain('Organization Protected Training');
    expect(row?.textContent).not.toContain('Ignored participant alias');
    expect(row?.textContent).not.toContain('Publisher Organization Training');
    expect(row?.textContent).toContain('Protected');
    expect(row?.textContent).toContain('Managed by your org, publisher key pinned');
    expect(row?.textContent).toContain('Configured by your organization');
    expect(row?.textContent).toContain('registered name and publisher verification');
    expect(row?.textContent).toContain('Organization publisher key');
    expect(row?.textContent).toContain('bootstrap signature required before unlock');
    expect(row?.querySelector('[data-open-protected-source]')).not.toBeNull();
    expect(row?.querySelector('[aria-label="Remove Organization Protected Training"]')).toBeNull();
    expect(row?.textContent).not.toContain('Trust source');
    expect(row?.textContent).not.toContain('Stop trusting');
    expect(row?.textContent).not.toContain('Unpin');
    expect(row?.querySelector('[data-source-alias]')).toBeNull();
    expect(row?.querySelector('[data-publisher-verification]')).toBeNull();
    expect(row?.querySelector('input[placeholder*="public key"]')).toBeNull();
  });

  it('shows verified protected lifecycle without requesting a password or catalog decryption', async () => {
    protectedMocks.prepareEncryptedCampaign.mockImplementation(async (url: string) => ({
      sourceUrl: url,
      lifecycleObservation: {
        format: 'source-lifecycle-observation/1',
        sourceUrl: url,
        status: 'declared',
        state: 'deprecated',
        observedAt: '2026-08-02T20:00:00.000Z',
        claimBasis: 'verified-publisher',
      },
    }));

    const rendered = await renderManager();
    const row = rowFor(rendered, localProtected.id);
    expect(row?.textContent).toContain('Deprecated');
    expect(row?.textContent).toContain('The publisher says this source is no longer recommended.');
    expect(row?.querySelector('input[type="password"]')).toBeNull();
  });

  it.each([
    localProtected.id,
    localProtected.id + '-private-suffix',
    'source/exact',
    'https://example.invalid/secret-path?key=address-canary',
    'private?key=meta-canary#part',
  ])('opens historical ID %s without emitting it as a URL', async (id) => {
    fixtures({ ...localProtected, id });
    const row = Array.from((await renderManager()).querySelectorAll('[data-source-row]')).find(
      (el) => el.textContent?.includes('My Protected Training')
    );
    expect(row).toBeDefined();
    for (const el of [row!, ...row!.querySelectorAll('*')])
      for (const attr of el.attributes) {
        expect(attr.value).not.toContain(id);
        expect(attr.value).not.toContain(localProtected.url!);
      }
    const control = row?.querySelector('[data-open-protected-source]');
    expect(control?.tagName).toBe('BUTTON');
    expect(control?.getAttribute('href')).toBeNull();
  });
  it('redacts protected and replacement addresses but preserves the original coordinates for use', async () => {
    const original = 'https://training.example/bootstrap.json?query-canary#fragment-canary';
    const successor = 'https://next.example/catalog.json?tenant=successor-canary';
    fixtures({ ...localProtected, url: original });
    protectedMocks.prepareEncryptedCampaign.mockResolvedValue({
      lifecycleObservation: {
        sourceUrl: original,
        status: 'declared',
        state: 'replaced',
        claimBasis: 'verified-publisher',
        successorUrl: successor,
      },
    });
    const row = rowFor(await renderManager(), localProtected.id);
    expect(row.innerHTML).not.toMatch(/query-canary|fragment-canary|successor-canary/);
    expect(row.querySelector('[data-open-protected-source]')?.getAttribute('href')).toBeNull();
    expect(row.querySelector('[data-source-lifecycle]')?.textContent).toContain(
      'https://next.example'
    );
    const replace = row.querySelector<HTMLButtonElement>('[data-open-source-replacement]')!;
    expect(replace.closest('details')).toBeNull();
    replace.click();
    expect(sessionStorage.getItem('cynario_source_replacement_prefill')).toBe(successor);
    expect(protectedMocks.prepareEncryptedCampaign).toHaveBeenCalledWith(
      original,
      expect.anything()
    );
  });

  it('prefills the ordinary Add source form without fetching the suggested address', async () => {
    const successor = 'https://next.example.test/index.json?tenant=alpha';
    sessionStorage.setItem('cynario_source_replacement_prefill', successor);
    window.history.replaceState({}, '', '/marketplace/sources?add=replacement');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const rendered = await renderManager();
    const urlInput = rendered.querySelector<HTMLInputElement>('input[type="url"]');
    expect(urlInput?.value).toBe(successor);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('cynario_source_replacement_prefill')).toBeNull();
  });

  it('shows one plain-language managed merge notice and no hidden user row', async () => {
    marketplaceMocks.getSourceComposition.mockReturnValue({
      sources: [deployProtected],
      diagnostics: [
        {
          kind: 'managed-user-url-merge',
          effectiveSourceId: deployProtected.id,
          hiddenUserSourceIds: ['src-0411cb31-e107-47f9-ae81-b75482f375cb'],
          userCheckWasStricter: true,
        },
      ],
    });

    const rendered = await renderManager();
    const notices = rendered.querySelectorAll('[data-managed-source-merge]');
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent?.trim()).toBe(
      'You also added this URL yourself; your organization is not requiring the content check you chose while it remains pinned.'
    );
    expect(rowFor(rendered, localProtected.id)).toBeNull();
    expect(notices[0].textContent).not.toMatch(/key|fingerprint|signature/i);
    const managedRow = rowFor(rendered, deployProtected.id);
    expect(managedRow?.querySelector('[aria-label^="Remove"]')).toBeNull();
  });
});

const file: MarketplaceSource = {
  id: 'src-file',
  name: 'Training file',
  trust: 'community',
  bundledEntries: [],
};
const unsafeUrl =
  'https://credential-canary:password-canary@training.example/path/index.json?query-canary#fragment-canary';
function fixtures(...sources: MarketplaceSource[]) {
  marketplaceMocks.getSourceComposition.mockReturnValue({
    sources: [deployProtected, ...sources],
    diagnostics: [],
  });
}
const rowFor = (root: ParentNode, id: string) =>
  (id === localProtected.id || id === deployProtected.id
    ? ([...root.querySelectorAll<HTMLElement>('[data-source-row]')].find(
        (el) =>
          el.querySelector('h3')?.textContent ===
          (id === localProtected.id ? 'My Protected Training' : 'Organization Protected Training')
      ) ?? null)
    : root.querySelector<HTMLElement>(`[data-source-row="${id}"]`))!;
const btn = (row: Element, label: string) =>
  [...row.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === label
  );
it('keeps immutable rows free of personal controls and redacts every address projection', async () => {
  fixtures(
    { id: 'examples', name: 'Examples', trust: 'official', builtin: true },
    { id: 'official', name: 'Official', trust: 'official', url: unsafeUrl, trusted: true },
    { ...file, id: 'url', bundledEntries: undefined, url: unsafeUrl }
  );
  const root = await renderManager();
  for (const id of ['examples', 'official', 'deploy-org-protected']) {
    const r = rowFor(root, id);
    expect(
      r.querySelector(
        '[data-source-alias],[data-source-more],[data-publisher-verification],[data-trust-action]'
      )
    ).toBeNull();
  }
  expect(rowFor(root, 'examples').textContent).not.toContain('Official source');
  expect(rowFor(root, 'examples').textContent).toContain('Ships with the app');
  const row = rowFor(root, 'url');
  expect(row.textContent).toContain('Not trusted, no publisher key');
  expect(rowFor(root, 'official').textContent).toContain('Trusted by default, no publisher key');
  expect(rowFor(root, 'deploy-org-protected').textContent).toContain(
    'Managed by your org, publisher key pinned'
  );
  expect(row.querySelector('details')?.open).toBe(false);
  expect(row.querySelector('details')?.textContent).toContain('https://training.example');
  expect(row.innerHTML).not.toMatch(
    /credential-canary|password-canary|query-canary|fragment-canary/
  );
});
it('retains Unpin as recovery for pinned inline files and offers Pin only on downloadable files', async () => {
  const item = { id: 'x', source: 'src-file', title: 'X', tags: [] };
  fixtures(
    file,
    {
      ...file,
      id: 'pinned-file',
      trusted: true,
      publicKey: 'ab'.repeat(32),
      bundledEntries: [{ ...item, content: createSampleScenario() }],
    },
    {
      ...file,
      id: 'remote-file',
      bundledEntries: [{ ...item, contentUrl: 'https://other.example/scenario.json' }],
    },
    { ...file, id: 'relative-file', bundledEntries: [{ ...item, contentUrl: '/relative' }] }
  );
  const root = await renderManager();
  for (const id of [file.id, 'relative-file'])
    expect(rowFor(root, id).querySelector('[data-publisher-verification]')).toBeNull();
  const pinned = rowFor(root, 'pinned-file');
  expect(pinned.querySelector('[data-inline-pin-warning]')?.closest('details')).toBeNull();
  expect(pinned.querySelector('[data-inline-pin-warning]')?.textContent).toMatch(
    /cannot load.*Unpin/i
  );
  expect(pinned.textContent).toContain('Trusted by you, publisher key pinned');
  expect(btn(pinned, 'Unpin')).toBeTruthy();
  expect(rowFor(root, 'remote-file').querySelector('[data-publisher-verification]')).not.toBeNull();
});
it('keeps focus on Details when unpin removes the inline-only verification controls', async () => {
  localStorage.setItem(
    'cynario_marketplace_sources',
    JSON.stringify([{ ...file, publicKey: 'ab'.repeat(32) }])
  );
  marketplaceMocks.getSourceComposition.mockImplementation(() => ({
    sources: [deployProtected, ...getAddedSources()],
    diagnostics: [],
  }));
  const row = rowFor(await renderManager(), file.id);
  for (const details of row.querySelectorAll('details')) details.open = true;
  const disclosure = row.querySelector('summary');
  const unpin = btn(row, 'Unpin')!;
  unpin.focus();
  unpin.click();
  await vi.waitFor(() => expect(row.querySelector('[data-publisher-verification]')).toBeNull());
  expect(document.activeElement).toBe(disclosure);
});
it('renames in place and restores keyboard focus', async () => {
  fixtures(file);
  const row = rowFor(await renderManager(), file.id);
  const rename = btn(row, 'Rename Training file on this device')!;
  rename.click();
  await vi.waitFor(() => expect(document.activeElement?.tagName).toBe('INPUT'));
  const input = document.activeElement as HTMLInputElement;
  input.value = 'Custom';
  input.dispatchEvent(new Event('input'));
  flushSync();
  btn(row, 'Save')!.click();
  await vi.waitFor(() =>
    expect(marketplaceMocks.setSourceLocalAlias).toHaveBeenCalledWith(
      file.id,
      'Custom',
      expect.any(Function)
    )
  );
  await vi.waitFor(() => expect(document.activeElement).toBe(rename));
});
it('keeps the error and lifecycle attribution visible and the missing fingerprint count inside Details', async () => {
  fixtures(
    { ...file, id: 'broken', url: 'https://broken.example', bundledEntries: undefined },
    { ...file, id: 'old', url: 'https://old.example', bundledEntries: undefined }
  );
  marketplaceMocks.getSourceEntriesResult.mockImplementation(async (s: MarketplaceSource) =>
    s.id === 'broken'
      ? { ok: false, reason: 'Invalid index', entries: [] }
      : {
          ok: true,
          entries: [{}, { hash: 'aa' }],
          lifecycleObservation: {
            sourceUrl: s.url,
            status: 'declared',
            state: 'deprecated',
            claimBasis: 'source-address',
          },
        }
  );
  const root = await renderManager();
  const error = rowFor(root, 'broken').querySelector('[data-source-error]');
  expect(error?.textContent).toContain('Invalid index');
  expect(error?.closest('details')).toBeNull();
  const old = rowFor(root, 'old');
  expect(old.querySelector('[data-source-lifecycle]')?.textContent).toContain(
    'The file at this source address says'
  );
  expect(old.querySelector('[data-source-lifecycle]')?.textContent).toMatch(
    /\.\s+No publisher key authenticates this notice\./
  );
  expect(old.querySelector('[data-source-lifecycle]')?.closest('details')).toBeNull();
  expect(old.querySelector('details')?.textContent).toContain('1 of 2 scenarios');
  expect(old.querySelector('details')?.open).toBe(false);
});
it('focuses Cancel before removal, restores focus on Escape and keeps saved scenarios after confirmation', async () => {
  localStorage.setItem('cynario_marketplace_sources', JSON.stringify([file]));
  marketplaceMocks.getSourceComposition.mockImplementation(() => ({
    sources: [deployProtected, ...getAddedSources()],
    diagnostics: [],
  }));
  const saved = saveScenario(createSampleScenario()).scenario;
  const root = await renderManager();
  const row = rowFor(root, file.id),
    more = btn(row, 'More actions for Training file')!;
  async function open() {
    more.click();
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent?.trim()).toBe('Remove source')
    );
    (document.activeElement as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.activeElement?.textContent?.trim()).toBe('Cancel'));
    const dialog = root.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-label')).toBe('Remove Training file?');
    expect(dialog.textContent).toMatch(/listings.*Marketplace/);
    return dialog;
  }
  await open();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await vi.waitFor(() => expect(document.activeElement).toBe(more));
  const dialog = await open();
  btn(dialog, 'Remove source')!.click();
  await vi.waitFor(() => expect(rowFor(root, file.id)).toBeNull());
  expect(getAddedSources()).toEqual([]);
  expect(getScenario(saved.id)).toBeTruthy();
});

it('hides path capabilities until specifically revealed and hides them again', async () => {
  fixtures({ ...file, id: 'private', url: unsafeUrl });
  const row = rowFor(await renderManager(), 'private');
  expect(row.innerHTML).not.toContain('/path/index.json');
  const reveal = btn(row, 'Show full address')!;
  reveal.click();
  flushSync();
  expect(row.textContent).toContain('/path/index.json?query-canary#fragment-canary');
  expect(row.textContent).toMatch(/access token/i);
  expect(row.innerHTML).not.toMatch(/credential-canary|password-canary/);
  btn(row, 'Hide full address')!.click();
  flushSync();
  expect(row.innerHTML).not.toMatch(/query-canary|fragment-canary|path\/index/);
});
it('qualifies identically named sources in removal confirmation', async () => {
  fixtures({ ...file, name: 'Team' }, { ...file, id: 'other-team', name: 'Team' });
  const row = rowFor(await renderManager(), file.id);
  row.querySelector<HTMLButtonElement>('[data-source-more]')!.click();
  flushSync();
  row.querySelector<HTMLButtonElement>('[role=menuitem]')!.click();
  await vi.waitFor(() =>
    expect(document.querySelector('[role=dialog]')?.getAttribute('aria-label')).toMatch(
      /Remove Team.*File 1/
    )
  );
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
});
it('retries only the failed row', async () => {
  fixtures(
    { ...file, id: 'broken', url: 'https://broken.example/index' },
    { ...file, id: 'ok', url: 'https://ok.example/index' }
  );
  marketplaceMocks.getSourceEntriesResult
    .mockResolvedValueOnce({ ok: false, entries: [] })
    .mockResolvedValue({ ok: true, entries: [{}] });
  const row = rowFor(await renderManager(), 'broken');
  marketplaceMocks.getSourceEntriesResult.mockClear();
  btn(row, 'Retry')!.click();
  await vi.waitFor(() => expect(row.querySelector('[data-source-error]')).toBeNull());
  expect(marketplaceMocks.getSourceEntriesResult.mock.calls.map(([s]) => s.id)).toEqual(['broken']);
});
it('drops the old claim immediately during a change of key and focuses the surviving summary', async () => {
  const s = { ...localProtected };
  localStorage.setItem('cynario_marketplace_sources', JSON.stringify([s]));
  marketplaceMocks.getSourceComposition.mockImplementation(() => ({
    sources: [deployProtected, ...getAddedSources()],
    diagnostics: [],
  }));
  let done!: (x: unknown) => void;
  protectedMocks.prepareEncryptedCampaign.mockImplementation(async (url: string, o) =>
    url !== s.url
      ? {}
      : o.publicKey
        ? {
            lifecycleObservation: {
              sourceUrl: url,
              status: 'declared',
              state: 'replaced',
              claimBasis: 'verified-publisher',
              successorUrl: 'https://new.example/index',
            },
          }
        : new Promise((r) => {
            done = r;
          })
  );
  const row = rowFor(await renderManager(), s.id);
  expect(row.textContent).toContain('The publisher says');
  for (const details of row.querySelectorAll('details')) details.open = true;
  const unpin = btn(row, 'Unpin')!;
  unpin.focus();
  expect(document.activeElement).toBe(unpin);
  unpin.click();
  flushSync();
  expect(row.querySelector('[data-open-source-replacement]')).toBeNull();
  expect(row.textContent).not.toContain('The publisher says');
  await vi.waitFor(() => expect(done).toBeTypeOf('function'));
  expect(document.activeElement).toBe(row.querySelector('[data-publisher-verification] summary'));
  const url = document.querySelector<HTMLInputElement>('#source-url')!;
  url.focus();
  expect(document.activeElement).toBe(url);
  done({
    lifecycleObservation: { state: 'replaced', status: 'declared', claimBasis: 'source-address' },
  });
  await vi.waitFor(() => expect(row.textContent).toContain('The file at this source address says'));
  expect(document.activeElement).toBe(url);
});
it('shows the device-full reason after a failed file import', async () => {
  const root = await renderManager();
  const store = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  try {
    const input = root.querySelector('input[type=file]')!;
    Object.defineProperty(input, 'files', {
      value: [
        {
          name: 'team.json',
          text: async () => JSON.stringify({ entries: [{ id: 'x', title: 'X' }] }),
        },
      ],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(root.querySelector('[role=alert]')?.textContent).toContain(
        "Not added: this device's storage is full"
      )
    );
  } finally {
    store.mockRestore();
  }
});

it('rechecks a previously unavailable protected source after unpin without reloading', async () => {
  const s = { ...localProtected };
  localStorage.setItem('cynario_marketplace_sources', JSON.stringify([s]));
  marketplaceMocks.getSourceComposition.mockImplementation(() => ({
    sources: [deployProtected, ...getAddedSources()],
    diagnostics: [],
  }));
  let finish!: (r: unknown) => void;
  protectedMocks.prepareEncryptedCampaign.mockImplementation(async (url, opts) => {
    if (url !== s.url) return {};
    if (opts.publicKey) throw new Error('key refused');
    return new Promise((r) => {
      finish = r;
    });
  });
  const row = rowFor(await renderManager(), s.id);
  expect(row.querySelector('[data-source-error]')).not.toBeNull();
  btn(row, 'Unpin')!.click();
  flushSync();
  expect(row.querySelector('[data-source-error]')).toBeNull();
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  finish({});
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(
      row.querySelector('[data-source-name-control="publisher-verification"]')
    )
  );
  expect(row.querySelector('[data-source-error]')).toBeNull();
});
