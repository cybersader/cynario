import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { unzipSync } from 'fflate';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as assets from './assets/assetStore';
import { commitBundleAssets, isUnpackError, unpackScenarioBundle } from './assets/scenarioBundle';
import { activeConfirm, confirmAction } from './confirmation';
import { transferBusy } from './exportConsent';
import { saveScenarioProvenance } from './scenarioProvenance';
import {
  createScenario,
  getScenario,
  inspectImport,
  ProtectedScenarioDisclosureError,
  saveScenario,
} from './storage';
import { downloadSubmissionZip } from './submissionZip';

const createUrl = vi.fn((_blob: Blob) => 'blob:submission');
const revokeUrl = vi.fn();
let filename: string;

beforeEach(() => {
  localStorage.clear();
  filename = '';
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createUrl;
      static revokeObjectURL = revokeUrl;
    }
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    filename = this.download;
  });
});

afterEach(() => {
  try {
    expect(get(transferBusy)).toBe(false);
    expect(get(activeConfirm)).toBeNull();
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revokeUrl).toHaveBeenCalledTimes(createUrl.mock.calls.length);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    activeConfirm.set(null);
    transferBusy.set(false);
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});

async function downloadedZip() {
  expect(createUrl).toHaveBeenCalledTimes(1);
  expect(revokeUrl).toHaveBeenCalledWith('blob:submission');
  const blob = createUrl.mock.calls[0][0];
  expect(blob.type).toBe('application/zip');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const unpacked = unpackScenarioBundle(bytes);
  if (isUnpackError(unpacked)) throw new Error(unpacked.error);
  expect(unpacked.skipped).toBe(0);
  const inspection = inspectImport(unpacked.scenarioText);
  if (!inspection.ok) throw new Error(inspection.detail);
  return { bytes, unpacked, scenario: inspection.scenario };
}

function protect(scenarioId: string) {
  expect(
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId,
      sourceUrl: 'https://protected.example/source.json',
      sourceId: 'source-1',
      revision: 'revision-1',
      originalScenarioId: 'published-1',
      importedAt: '2026-12-14T00:00:00.000Z',
      publisher: { status: 'unsigned' },
    })
  ).toBe(true);
}

function missingCover() {
  const scenario = createScenario('Missing cover');
  scenario.meta.cover = { image: `asset:sha256-${'a'.repeat(64)}` };
  return scenario;
}

async function answer(label: string, ok: boolean) {
  await vi.waitFor(() => expect(get(activeConfirm)?.confirmLabel).toBe(label));
  const prompt = get(activeConfirm)!;
  expect(get(transferBusy)).toBe(true);
  activeConfirm.set(null);
  prompt.resolve(ok);
  return prompt;
}

describe('downloadSubmissionZip', () => {
  it('emits only a standard importable ZIP even without media, migrating a legacy receipt', async () => {
    const source = createScenario('Local Review');
    source.version = '2.0';
    source.nodes[0].data.content = 'A'.repeat(100_000);
    localStorage.setItem('private-runtime', 'private session sentinel');
    await expect(downloadSubmissionZip(source)).resolves.toBe('downloaded');
    expect(filename).toBe('local-review.cynario.zip');
    const { bytes, scenario, unpacked } = await downloadedZip();
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual(['manifest.json', 'scenario.json']);
    expect(unpacked.assets).toEqual([]);
    expect(unpacked.scenarioText).not.toContain('private session sentinel');
    expect(JSON.parse(unpacked.scenarioText).scenario.version).toBe('3.0');
    expect(scenario.nodes[0].data.content).toBe(source.nodes[0].data.content);
    expect(source.version).toBe('2.0');
  });

  it('restores the cover and all credits into fresh storage, without including unrelated assets', async () => {
    const image = new Blob(
      [
        Uint8Array.from(
          atob(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
          ),
          (c) => c.charCodeAt(0)
        ),
      ],
      { type: 'image/png' }
    );
    const stored = await assets.putAsset(image);
    if ('error' in stored) throw new Error(stored.error);
    await assets.putAsset(new Blob(['unrelated'], { type: 'video/mp4' }));
    const source = createScenario('Review');
    source.meta.author = 'Example Author';
    source.meta.description =
      'Summary\nSource: https://example.com/v1\nCC BY 4.0\nChanges: none\nCover: Example Artist, CC0';
    source.meta.cover = { image: stored.ref };
    await expect(downloadSubmissionZip(source)).resolves.toBe('downloaded');
    vi.stubGlobal('indexedDB', new IDBFactory());
    const { unpacked, scenario } = await downloadedZip();
    expect(unpacked.assets).toHaveLength(1);
    expect(await commitBundleAssets(unpacked.assets)).toEqual({ written: 1, dropped: 0 });
    expect(saveScenario(scenario).persisted).toBe(true);
    expect(getScenario(scenario.id)?.meta).toMatchObject({
      author: source.meta.author,
      description: source.meta.description,
      cover: source.meta.cover,
    });
    expect(await (await assets.getAsset(stored.hash))?.arrayBuffer()).toEqual(
      await image.arrayBuffer()
    );
  });

  it('requires fresh protected consent before media reads and retains the approved snapshot', async () => {
    const source = missingCover();
    protect(source.id);
    const readAsset = vi.spyOn(assets, 'getAsset');
    const first = downloadSubmissionZip(source);
    expect((await answer('Export plaintext copy', false)).message).toContain('presenter notes');
    expect(await first).toBe('cancelled');
    expect(readAsset).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    const next = downloadSubmissionZip(source);
    source.meta.title = 'Changed';
    const originalCover = source.meta.cover;
    delete source.meta.cover;
    await answer('Export plaintext copy', true);
    expect((await answer('Export without these files', true)).explicitActivation).toBe(true);
    expect(await next).toBe('downloaded');
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(filename).toBe('missing-cover.cynario.zip');
    const { unpacked, scenario } = await downloadedZip();
    expect(unpacked.assets).toHaveLength(0);
    expect(scenario.meta.cover).toEqual(originalCover);
    expect(unpacked.scenarioText).not.toContain('protected.example');
  });

  it('keeps size and missing-media consent separate, and cancels competing work', async () => {
    const source = missingCover();
    source.nodes[0].data.video = { src: `asset:sha256-${'b'.repeat(64)}` };
    vi.spyOn(assets, 'getAsset').mockImplementation(async (hash) =>
      hash === 'b'.repeat(64)
        ? new Blob([new Uint8Array(26 * 1024 * 1024)], { type: 'video/mp4' })
        : null
    );
    const pending = downloadSubmissionZip(source);
    await answer('Export anyway', true);
    expect(await downloadSubmissionZip(createScenario())).toBe('cancelled');
    await answer('Export without these files', false);
    expect(await pending).toBe('cancelled');
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('does not replace another confirmation or consume its transfer guard', async () => {
    const pending = confirmAction({ title: 'Other work' });
    expect(await downloadSubmissionZip(createScenario())).toBe('cancelled');
    const prompt = get(activeConfirm)!;
    expect(prompt.title).toBe('Other work');
    activeConfirm.set(null);
    prompt.resolve(false);
    await pending;
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('refuses unreadable provenance and newly protected content before download', async () => {
    const source = missingCover();
    const key = `cynario_scenario_provenance_${source.id}`;
    localStorage.setItem(key, '{');
    await expect(downloadSubmissionZip(source)).rejects.toBeInstanceOf(
      ProtectedScenarioDisclosureError
    );
    expect(localStorage.getItem(key)).toBe('{');
    localStorage.removeItem(key);
    const pending = downloadSubmissionZip(source);
    await vi.waitFor(() => expect(get(activeConfirm)?.explicitActivation).toBe(true));
    protect(source.id);
    await answer('Export without these files', true);
    await expect(pending).rejects.toBeInstanceOf(ProtectedScenarioDisclosureError);
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('refuses a media ZIP that exceeds the importer compression ratio limit', async () => {
    const source = createScenario('Highly repetitive text');
    source.nodes[0].data.content = 'A'.repeat(250_000);
    const stored = await assets.putAsset(new Blob(['clip'], { type: 'video/mp4' }));
    if ('error' in stored) throw new Error(stored.error);
    source.nodes[0].data.video = { src: stored.ref };
    await expect(downloadSubmissionZip(source)).rejects.toThrow('could not be imported');
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('refuses attached runtime state rather than leaking it or silently pruning it', async () => {
    const source = { ...createScenario(), playLog: ['private'] };
    await expect(downloadSubmissionZip(source)).rejects.toThrow('submission format');
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('propagates download failures and always revokes the URL and releases the lease', async () => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementationOnce(() => {
      throw new Error('Click failed');
    });
    await expect(downloadSubmissionZip(createScenario())).rejects.toThrow('Click failed');
    expect(revokeUrl).toHaveBeenCalledWith('blob:submission');
  });
});
