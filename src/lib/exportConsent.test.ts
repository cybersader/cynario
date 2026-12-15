import { installSiteTelemetry } from './telemetry/startup';
import * as milestones from './telemetry/milestones';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { flushSync, mount, tick, unmount } from 'svelte';
import ConfirmDialog from './ui/ConfirmDialog.svelte';
import { createScenario, downloadScenario, ProtectedScenarioDisclosureError } from './storage';
import { activeConfirm, confirmAction } from '@/stores/confirmStore';
import { transferBusy } from './exportConsent';
import * as assetStore from './assets/assetStore';
import * as provenance from './scenarioProvenance';
import { unpackScenarioBundle, isUnpackError } from './assets/scenarioBundle';
import { exportScenarioAction } from './scenarioHome/actions';

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
let downloaded: Blob | null;
beforeEach(() => {
  installSiteTelemetry();
  vi.spyOn(milestones, 'exportCompleted');
  localStorage.clear();
  activeConfirm.set(null);
  transferBusy.set(false);
  downloaded = null;
  vi.stubGlobal('Blob', NodeBlob);
  vi.spyOn(assetStore, 'getAsset').mockResolvedValue(null);
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn((blob: Blob) => {
      downloaded = blob;
      return 'blob:test';
    }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  activeConfirm.set(null);
  transferBusy.set(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});
function missingScenario() {
  const scenario = createScenario('Missing cover');
  scenario.meta.cover = { image: `asset:sha256-${'a'.repeat(64)}` };
  return scenario;
}
function answer(ok: boolean) {
  const prompt = get(activeConfirm);
  expect(prompt).not.toBeNull();
  activeConfirm.set(null);
  prompt!.resolve(ok);
}

describe('consented downloads', () => {
  it('cancel produces no ZIP download URL or anchor and releases busy state', async () => {
    const pending = downloadScenario(missingScenario());
    await vi.waitFor(() =>
      expect(get(activeConfirm)?.confirmLabel).toBe('Export without these files')
    );
    expect(get(activeConfirm)?.explicitActivation).toBe(true);
    answer(false);
    expect(await pending).toBe('cancelled');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(milestones.exportCompleted).not.toHaveBeenCalled();
    expect(document.querySelector('a[download]')).toBeNull();
    expect(get(transferBusy)).toBe(false);
  });
  it('size consent does not authorize omissions and sequential prompts keep Cancel focused', async () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const dialog = mount(ConfirmDialog as never, { target });
    try {
      const scenario = missingScenario();
      scenario.nodes[0].data.video = { src: `asset:sha256-${'b'.repeat(64)}` };
      vi.mocked(assetStore.getAsset).mockImplementation(async (hash) =>
        hash === 'b'.repeat(64)
          ? new Blob([new Uint8Array(26 * 1024 * 1024)], { type: 'video/mp4' })
          : null
      );
      const pending = downloadScenario(scenario);
      await vi.waitFor(() => expect(get(activeConfirm)?.title).toBe('This export includes media'));
      flushSync();
      await tick();
      [...target.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.trim() === 'Export anyway')!
        .click();
      await vi.waitFor(() => expect(get(activeConfirm)?.explicitActivation).toBe(true));
      flushSync();
      await tick();
      const cancel = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Cancel'
      )!;
      expect(document.activeElement).toBe(cancel);
      cancel.click();
      expect(await pending).toBe('cancelled');
      expect(assetStore.getAsset).toHaveBeenCalledTimes(2);
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    } finally {
      unmount(dialog);
      target.remove();
    }
  });

  it('acknowledged bulk size still requires explicit omission consent', async () => {
    const pending = downloadScenario(missingScenario(), { largeSizeAcknowledged: true });
    await vi.waitFor(() =>
      expect(get(activeConfirm)?.confirmLabel).toBe('Export without these files')
    );
    answer(false);
    expect(await pending).toBe('cancelled');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('explicit rescue retains original JSON and filenames even after live mutation, reading once', async () => {
    const scenario = missingScenario();
    const pending = downloadScenario(scenario);
    await vi.waitFor(() => expect(get(activeConfirm)).not.toBeNull());
    scenario.meta.title = 'Later title';
    scenario.meta.cover = undefined;
    answer(true);
    expect(await pending).toBe('downloaded');
    expect(assetStore.getAsset).toHaveBeenCalledTimes(1);
    expect(vi.mocked(milestones.exportCompleted).mock.calls).toEqual([['zip', downloaded!.size]]);
    const unpacked = unpackScenarioBundle(new Uint8Array(await downloaded!.arrayBuffer()));
    if (isUnpackError(unpacked)) throw new Error(unpacked.error);
    expect(unpacked.assets).toHaveLength(0);
    expect(JSON.parse(unpacked.scenarioText).scenario.meta.title).toBe('Missing cover');
    expect(JSON.parse(unpacked.scenarioText).scenario.meta.cover.image).toContain('asset:');
  });
  it('protected-source disclosure is independently required before media consent', async () => {
    vi.spyOn(provenance, 'getScenarioProvenance').mockReturnValue({
      classification: 'protected-source',
    } as never);
    const scenario = missingScenario();
    await expect(downloadScenario(scenario)).rejects.toBeInstanceOf(
      ProtectedScenarioDisclosureError
    );
    expect(get(activeConfirm)).toBeNull();
    expect(assetStore.getAsset).not.toHaveBeenCalled();
    vi.spyOn(provenance, 'readScenarioProvenance').mockReturnValue({
      status: 'ready',
      provenance: { classification: 'protected-source' } as never,
    });
    const pending = exportScenarioAction(scenario, async () => true);
    await vi.waitFor(() => expect(get(activeConfirm)?.explicitActivation).toBe(true));
    answer(false);
    expect(await pending).toEqual({ ok: false, reason: 'cancelled' });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('a competing confirmation remains active and a competing export cancels', async () => {
    const first = confirmAction({ title: 'Other work' });
    expect(await downloadScenario(missingScenario())).toBe('cancelled');
    expect(get(activeConfirm)?.title).toBe('Other work');
    answer(false);
    await first;
    const pending = downloadScenario(missingScenario());
    await vi.waitFor(() => expect(get(activeConfirm)).not.toBeNull());
    expect(await downloadScenario(createScenario('Complete other export'))).toBe('cancelled');
    answer(false);
    await pending;
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('asset-free exports remain JSON and report downloaded', async () => {
    expect(await downloadScenario(createScenario('Plain'))).toBe('downloaded');
    expect(downloaded!.type).toBe('application/json');
    expect(get(activeConfirm)).toBeNull();
  });
});
