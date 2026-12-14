import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import { createScenario } from '@/lib/storage';
import { canonicalScenarioBytes } from '@/lib/marketplace';
import * as assetStore from '@/lib/assets/assetStore';
import { unpackScenarioBundle, isUnpackError } from '@/lib/assets/scenarioBundle';
import { activeConfirm } from '@/stores/confirmStore';
import { transferBusy } from '@/lib/exportConsent';
import {
  createProtectedScenarioProvenance,
  saveScenarioProvenance,
} from '@/lib/scenarioProvenance';
import type { EncryptedCampaignSession } from '@/lib/encryptedMarketplaceConsumer';
import type { Scenario } from '@/types/scenario';
import ConfirmDialog from '@/lib/ui/ConfirmDialog.svelte';

const mocks = vi.hoisted(() => ({
  getOrCreateIdentity: vi.fn(),
  makePublishArtifact: vi.fn(),
}));

vi.mock('@/lib/identity', () => ({ getOrCreateIdentity: mocks.getOrCreateIdentity }));
vi.mock('@/lib/marketplace', async (original) => ({
  ...(await original<typeof import('@/lib/marketplace')>()),
  makePublishArtifact: mocks.makePublishArtifact,
}));

import PublishWizard from './PublishWizard.svelte';

const artifact = {
  content: '',
  hash: 'a'.repeat(64),
  sig: 'b'.repeat(128),
  publicKey: 'c'.repeat(64),
};
let cleanup: (() => void) | null = null;
let downloaded: Blob | null = null;
let downloadedFilename = '';
const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;

function scenarioWithCover(): Scenario {
  const scenario = createScenario('Portable cover');
  scenario.id = 'publish-test';
  scenario.meta.cover = {
    image: `asset:sha256-${'d'.repeat(64)}`,
    focalPoint: { x: 0.25, y: 0.75 },
  };
  return scenario;
}

function protect(scenario: Scenario) {
  const session = {
    prepared: {
      sourceUrl: 'https://protected.example/source/index.json',
      sourceHost: 'protected.example',
      origin: 'https://protected.example',
      bootstrap: {
        format: 'encrypted-marketplace/1',
        sourceId: 'protected.source',
        revision: 'r2',
      },
      provenance: {
        status: 'verified-pinned-signature',
        keyId: 'publisher-key',
        publicKey: '11'.repeat(32),
        fingerprint: '22'.repeat(32),
      },
    },
  } as EncryptedCampaignSession;
  expect(
    saveScenarioProvenance(
      createProtectedScenarioProvenance(session, scenario.id, 'published-scenario')
    )
  ).toBe(true);
}

function renderWizard(scenario: Scenario) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(PublishWizard as never, { target, props: { open: true, scenario } });
  const dialog = mount(ConfirmDialog as never, { target });
  flushSync();
  cleanup = () => {
    unmount(component);
    unmount(dialog);
    target.remove();
  };
  return target;
}

function buttonByText(target: HTMLElement, text: string): HTMLButtonElement {
  const button = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.replace(/\s+/g, ' ').trim() === text
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

async function sign(target: HTMLElement) {
  buttonByText(target, 'Sign scenario').click();
  await vi.waitFor(() => expect(target.textContent).toContain('Download portable asset bundle'));
  expect(JSON.parse(artifact.content)).toMatchObject({
    cynario: 1,
    scenario: { id: 'publish-test' },
  });
}

async function omissionPrompt(target: HTMLElement) {
  await vi.waitFor(() =>
    expect(get(activeConfirm)?.confirmLabel).toBe('Export without these files')
  );
  flushSync();
  await tick();
  expect(get(activeConfirm)?.explicitActivation).toBe(true);
  expect(target.textContent).toContain('Scenario cover: meta.cover.image');
  expect(document.activeElement).toBe(buttonByText(target, 'Cancel'));
}

async function unpackDownload() {
  expect(downloaded).not.toBeNull();
  const unpacked = unpackScenarioBundle(new Uint8Array(await downloaded!.arrayBuffer()));
  if (isUnpackError(unpacked)) throw new Error(unpacked.error);
  expect(unpacked.scenarioText).toBe(artifact.content);
  expect(downloadedFilename).toBe('portable-cover.cynario.zip');
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  return unpacked;
}

beforeEach(() => {
  localStorage.clear();
  activeConfirm.set(null);
  transferBusy.set(false);
  downloaded = null;
  downloadedFilename = '';
  vi.stubGlobal('Blob', NodeBlob);
  vi.spyOn(assetStore, 'getAsset').mockResolvedValue(null);
  mocks.getOrCreateIdentity.mockReset().mockResolvedValue({
    privateKey: new Uint8Array(32),
    publicKey: artifact.publicKey,
    created: '2026-01-01T00:00:00Z',
  });
  mocks.makePublishArtifact.mockReset().mockImplementation(async (scenario: Scenario) => {
    artifact.content = canonicalScenarioBytes(scenario);
    return artifact;
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn((blob: Blob) => {
      downloaded = blob;
      return 'blob:portable-bundle';
    }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    downloadedFilename = this.download;
  });
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  activeConfirm.set(null);
  transferBusy.set(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: originalCreateObjectUrl,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: originalRevokeObjectUrl,
  });
});

it('keeps self-hosting separate from public review without linking to a private repo', async () => {
  const target = renderWizard(scenarioWithCover());
  await sign(target);
  buttonByText(target, 'Next: your index').click();
  await tick();

  const copy = target.textContent?.replace(/\s+/g, ' ');
  expect(copy).toContain('Publish to your own index');
  expect(copy).toContain('These steps do not submit your scenario to Cynario for review.');
  expect(JSON.parse(target.querySelector('pre')!.textContent!)).toMatchObject({
    id: 'publish-test',
    hash: artifact.hash,
    sig: artifact.sig,
    publicKey: artifact.publicKey,
  });
  expect(target.querySelector('a[href*="github.com"]')).toBeNull();
});

describe('PublishWizard portable assets with real signed envelopes', () => {
  it('keeps asset-free publishing focused on the signed Scenario JSON', () => {
    const target = renderWizard(createScenario('Plain Scenario'));
    expect(target.textContent).toContain('canonical Scenario JSON');
    expect(target.textContent).not.toContain('portable .cynario.zip');
    expect(target.textContent).not.toContain('Download portable asset bundle');
  });

  it('exports complete media with the exact signed envelope bytes and no omission prompt', async () => {
    vi.mocked(assetStore.getAsset).mockResolvedValue(
      new Blob(['synthetic-media'], { type: 'image/png' })
    );
    const target = renderWizard(scenarioWithCover());
    const copy = target.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(copy).toContain('does not contain those bytes');
    expect(copy).toContain('separate portable .cynario.zip');
    expect(copy).toContain('you must cancel or explicitly choose to export without it');
    expect(copy).toContain('generated fallback instead');
    await sign(target);
    buttonByText(target, 'Download portable asset bundle').click();
    await vi.waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1));
    const unpacked = await unpackDownload();
    expect(unpacked.assets).toHaveLength(1);
    expect(new TextDecoder().decode(unpacked.assets[0].bytes)).toBe('synthetic-media');
    expect(assetStore.getAsset).toHaveBeenCalledExactlyOnceWith('d'.repeat(64));
    expect(get(activeConfirm)).toBeNull();
    expect(get(transferBusy)).toBe(false);
  });

  it('incomplete media Cancel uses the signed snapshot and creates no download', async () => {
    const scenario = scenarioWithCover();
    const target = renderWizard(scenario);
    await sign(target);
    scenario.meta.title = 'Edited after signing';
    scenario.meta.cover = undefined;
    buttonByText(target, 'Download portable asset bundle').click();
    await omissionPrompt(target);
    buttonByText(target, 'Cancel').click();
    await vi.waitFor(() => expect(target.textContent).toContain('Export cancelled.'));
    expect(JSON.parse(artifact.content).scenario.meta.title).toBe('Portable cover');
    expect(assetStore.getAsset).toHaveBeenCalledExactlyOnceWith('d'.repeat(64));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(get(transferBusy)).toBe(false);
  });

  it('explicit incomplete rescue preserves the exact signed envelope even after live edits', async () => {
    const scenario = scenarioWithCover();
    const target = renderWizard(scenario);
    await sign(target);
    buttonByText(target, 'Download portable asset bundle').click();
    await omissionPrompt(target);
    scenario.meta.title = 'Edited after preparation';
    scenario.meta.cover = undefined;
    buttonByText(target, 'Export without these files').click();
    await vi.waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1));
    const unpacked = await unpackDownload();
    expect(unpacked.assets).toHaveLength(0);
    expect(JSON.parse(unpacked.scenarioText).scenario.meta.cover.image).toBe(
      `asset:sha256-${'d'.repeat(64)}`
    );
    expect(assetStore.getAsset).toHaveBeenCalledTimes(1);
    expect(get(transferBusy)).toBe(false);
  });

  it('protected disclosure Cancel prevents preparation and download for the envelope Scenario ID', async () => {
    const scenario = scenarioWithCover();
    const target = renderWizard(scenario);
    await sign(target);
    protect(scenario);
    buttonByText(target, 'Download portable asset bundle').click();
    await vi.waitFor(() => expect(get(activeConfirm)?.confirmLabel).toBe('Export plaintext copy'));
    flushSync();
    await tick();
    buttonByText(target, 'Cancel').click();
    await vi.waitFor(() => expect(target.textContent).toContain('Export cancelled.'));
    expect(assetStore.getAsset).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('protected rescue downloads only after both independent approvals', async () => {
    const scenario = scenarioWithCover();
    protect(scenario);
    const target = renderWizard(scenario);
    await sign(target);
    buttonByText(target, 'Download portable asset bundle').click();
    await vi.waitFor(() => expect(get(activeConfirm)?.confirmLabel).toBe('Export plaintext copy'));
    expect(assetStore.getAsset).not.toHaveBeenCalled();
    flushSync();
    await tick();
    buttonByText(target, 'Export plaintext copy').click();
    await omissionPrompt(target);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    buttonByText(target, 'Export without these files').click();
    await vi.waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1));
    const unpacked = await unpackDownload();
    expect(unpacked.assets).toHaveLength(0);
    expect(assetStore.getAsset).toHaveBeenCalledTimes(1);
    expect(get(transferBusy)).toBe(false);
  });

  it('protected disclosure approval does not authorize omitted media', async () => {
    const scenario = scenarioWithCover();
    const target = renderWizard(scenario);
    await sign(target);
    protect(scenario);
    buttonByText(target, 'Download portable asset bundle').click();
    await vi.waitFor(() => expect(get(activeConfirm)?.confirmLabel).toBe('Export plaintext copy'));
    flushSync();
    await tick();
    buttonByText(target, 'Export plaintext copy').click();
    await omissionPrompt(target);
    buttonByText(target, 'Cancel').click();
    await vi.waitFor(() => expect(target.textContent).toContain('Export cancelled.'));
    expect(assetStore.getAsset).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });
});

it('offers explicit unsigned preparation on an insecure page without ever claiming a signature', async () => {
  const scenario = createScenario('LAN fixture');
  vi.stubGlobal('crypto', {});
  const target = renderWizard(scenario);
  buttonByText(target, 'Sign scenario').click();
  await vi.waitFor(() => expect(target.textContent).toMatch(/sign.*secure page/i));
  expect(mocks.getOrCreateIdentity).not.toHaveBeenCalled();
  buttonByText(target, 'Prepare unsigned entry').click();
  flushSync();
  buttonByText(target, 'Next: your index').click();
  flushSync();
  expect(target.textContent).toContain('No integrity check');
  const entry = JSON.parse(target.querySelector('pre')!.textContent);
  expect(entry).not.toHaveProperty('hash');
  expect(entry).not.toHaveProperty('sig');
  expect(entry).not.toHaveProperty('publicKey');
});

it.each(['missing', 'denied', 'granted'] as const)(
  'reports actual clipboard results for the file and entry when clipboard access is %s',
  async (access) => {
    let finish!: () => void;
    const writeText = vi.fn((_text: string) =>
      access === 'denied'
        ? Promise.reject(new Error('Denied'))
        : new Promise<void>((r) => {
            finish = r;
          })
    );
    vi.stubGlobal('navigator', { clipboard: access === 'missing' ? undefined : { writeText } });
    const target = renderWizard(scenarioWithCover());
    await sign(target);
    for (const kind of ['file', 'entry']) {
      if (kind === 'entry') {
        buttonByText(target, 'Next: your index').click();
        await tick();
      }
      const text = kind === 'file' ? artifact.content : target.querySelector('pre')!.textContent;
      const button = buttonByText(target, kind === 'file' ? 'Copy signed JSON' : 'Copy');
      button.click();
      await tick();
      expect(button.textContent).not.toContain('Copied');
      if (access !== 'missing') expect(writeText).toHaveBeenLastCalledWith(text);
      if (access === 'granted') {
        finish();
        await vi.waitFor(() => expect(button.textContent).toContain('Copied ✓'));
      } else {
        await vi.waitFor(() =>
          expect(target.textContent).toMatch(/could not copy automatically.*copy it manually/i)
        );
        const field = document.activeElement as HTMLTextAreaElement;
        expect(field.tagName).toBe('TEXTAREA');
        expect(field.readOnly).toBe(true);
        expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(text);
      }
    }
  }
);
