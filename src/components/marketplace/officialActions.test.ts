import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetDeployConfigForTest, __setDeployConfigForTest } from '@/lib/deployConfig';
import { EXAMPLES_SOURCE, OFFICIAL_SOURCE, getExamplesCatalog, sha256Hex } from '@/lib/marketplace';
import { generateIdentity } from '@/lib/identity';
import { getScenarios } from '@/lib/storage';
import { getScenarioOrigin } from '@/lib/scenarioOrigin';
import { performMarketplaceAction } from './actions.client';

afterEach(() => {
  __resetDeployConfigForTest();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Marketplace actions through the real resolver and import gate', () => {
  it('adds and plays, reuses a saved copy, and forks a bundled Example without a fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const example = getExamplesCatalog().find((e) => e.content)!;
    const add = await performMarketplaceAction('play', example.id, EXAMPLES_SOURCE.id);
    const replay = await performMarketplaceAction('play', example.id, EXAMPLES_SOURCE.id);
    const fork = await performMarketplaceAction('fork', example.id, EXAMPLES_SOURCE.id);
    expect(add?.reusedSavedCopy).toBe(false);
    expect(replay?.reusedSavedCopy).toBe(true);
    expect(replay?.scenario.id).toBe(add?.scenario.id);
    expect(fork?.scenario.id).not.toBe(add?.scenario.id);
    expect(getScenarios()).toHaveLength(2);
    for (const [copy, relationship] of [
      [add, 'saved-copy'],
      [fork, 'fork'],
    ] as const) {
      expect(getScenarioOrigin(copy!.scenario.id)).toMatchObject({
        sourceId: 'examples',
        entryId: example.id,
        relationship,
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('adds once without navigation, reuses the same copy, and offers it on Play', async () => {
    const example = getExamplesCatalog().find((item) => item.content)!;
    const added = await performMarketplaceAction('add', example.id, EXAMPLES_SOURCE.id);
    const reused = await performMarketplaceAction('add', example.id, EXAMPLES_SOURCE.id);
    const played = await performMarketplaceAction('play', example.id, EXAMPLES_SOURCE.id);
    expect(added).toMatchObject({ destination: null, reusedSavedCopy: false });
    expect(reused).toMatchObject({
      destination: null,
      reusedSavedCopy: true,
      scenario: { id: added?.scenario.id },
    });
    expect(played?.destination).toContain(`id=${added?.scenario.id}`);
    expect(played?.destination).not.toContain('added=1');
    expect(getScenarios()).toHaveLength(1);
  });

  it('refuses a wrong pinned signature before saving and records proof after a real check', async () => {
    const content = getExamplesCatalog().find((item) => item.content)!.content!;
    const signer = await generateIdentity();
    const otherSigner = await generateIdentity();
    const artifact = await makePublishArtifact(content, signer);
    const listing = {
      id: 'signed',
      title: 'Signed download',
      hash: artifact.hash,
      sig: artifact.sig,
      contentUrl: './file.json',
    };
    const url = 'https://signed.example/index.json';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (address) =>
          new Response(address === url ? JSON.stringify([listing]) : artifact.content)
      )
    );
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const addedSource = addSource(url)!;
    setSourceTrust(addedSource.id, true);
    setSourcePublicKey(addedSource.id, otherSigner.publicKey);
    expect(await performMarketplaceAction('add', listing.id, addedSource.id)).toBeNull();
    expect(alert).toHaveBeenLastCalledWith(
      expect.stringMatching(/signature did not verify.*Nothing was saved/i)
    );
    expect(getScenarios()).toHaveLength(0);

    setSourcePublicKey(addedSource.id, signer.publicKey);
    const added = await performMarketplaceAction('add', listing.id, addedSource.id);
    expect(added?.checkedSignature).toMatchObject({
      sourceId: addedSource.id,
      entryId: listing.id,
      signature: artifact.sig,
      publisherKey: signer.publicKey,
    });
    expect(getScenarios()).toHaveLength(1);
  });

  it('reports a tampered official download and neither plays nor saves it', async () => {
    __setDeployConfigForTest({ defaults: { officialSourceEnabled: true } });
    const original = JSON.stringify(getExamplesCatalog().find((e) => e.content)!.content);
    const hash = await sha256Hex(original);
    const listing = { id: 'check-action', title: 'Scenario', hash, contentUrl: './file.json' };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url) =>
          new Response(url === OFFICIAL_SOURCE.url ? JSON.stringify([listing]) : original + '\n')
      )
    );
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    for (const action of ['add', 'play', 'fork'] as const) {
      expect(await performMarketplaceAction(action, listing.id, OFFICIAL_SOURCE.id)).toBeNull();
      expect(alert).toHaveBeenLastCalledWith(
        expect.stringMatching(/did not match.*SHA-256.*Nothing was saved/i)
      );
      expect(getScenarios()).toEqual([]);
    }
  });
});

import {
  getSourceEntriesResult,
  parseSourceFile,
  addSourceFromFile,
  addSource,
  setSourceTrust,
  setSourcePublicKey,
  makePublishArtifact,
  getOpenedMarketplaceEntryContext,
} from '@/lib/marketplace';
import { inspectMarketplaceEntryScenario } from '@/lib/marketplaceInspection';
import { uncheckedDownload } from '@/lib/marketplaceProvenance';
for (const kind of ['url', 'file'] as const)
  for (const [label, hash, ok] of [
    ['missing', undefined, true],
    ['null', null, true],
    ['legacy publisher empty', '', true],
    ['number', 21, false],
    ['whitespace', ' ', false],
    ['short', 'abc', false],
    ['wrong algorithm', 'sha512:' + 'a'.repeat(64), false],
  ] as const) {
    it(`${kind}: ${label} fingerprint across inspection and content actions`, async () => {
      const content = JSON.stringify(getExamplesCatalog().find((e) => e.content)!.content),
        url = 'https://publisher.example/index.json';
      const raw = JSON.stringify({
        cynario: 'marketplace-index/1',
        source: { sourceId: 'test/field', revision: 'r1' },
        entries: [
          { id: 'incident', title: 'Incident', contentUrl: 'https://publisher.example/file', hash },
        ],
      });
      const fetcher = vi.fn(async (u) => new Response(u === url ? raw : content));
      vi.stubGlobal('fetch', fetcher);
      const alert = vi.fn();
      vi.stubGlobal('alert', alert);
      const parsed = parseSourceFile(raw);
      if (!parsed.ok) throw new Error(parsed.reason);
      const src = (kind === 'url' ? addSource(url) : addSourceFromFile(parsed))!;
      setSourceTrust(src.id, true);
      const res = await getSourceEntriesResult(src, { observeLifecycle: true }),
        entry = res.entries[0];
      expect(uncheckedDownload(entry, src)).toBe(ok);
      const inspection = await inspectMarketplaceEntryScenario(entry, src);
      if (ok) expect(inspection.status).toBe('ready');
      else
        expect(inspection).toMatchObject({
          status: 'unavailable',
          reason: expect.stringMatching(/fingerprint is malformed/),
        });
      for (const action of [
        'play',
        'fork',
        ...(kind === 'url' ? ['save-current-revision' as const] : []),
      ] as const) {
        const r = await performMarketplaceAction(
          action,
          entry.id,
          src.id,
          getOpenedMarketplaceEntryContext(entry.id, src.id)?.generation
        );
        if (ok) expect(r).toBeTruthy();
        else {
          expect(r).toBeNull();
          expect(alert).toHaveBeenLastCalledWith(
            expect.stringContaining('fingerprint is malformed')
          );
          expect(getScenarios()).toHaveLength(0);
        }
      }
      if (!ok) expect(fetcher.mock.calls.some(([u]) => u === entry.contentUrl)).toBe(false);
    });
  }
