import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const forbiddenImports = [
  '@/stores/confirmStore',
  '@/stores/settingsStore',
  '@/lib/sourceBundle',
  '@/lib/deployConfig',
] as const;

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});
afterEach(async () => {
  const shared = await import('./confirmation');
  const consent = await import('./exportConsent');
  shared.activeConfirm.set(null);
  consent.transferBusy.set(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const path of forbiddenImports) vi.doUnmock(path);
});

describe('shared confirmation dependency boundary', () => {
  it('imports shared consent without settings, the store facade, marketplace/config or storage writes', async () => {
    const forbidden = vi.fn(() => {
      throw new Error('Forbidden authoring initialization');
    });
    for (const path of forbiddenImports) vi.doMock(path, forbidden);
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    const shared = await import('./confirmation');
    const consent = await import('./exportConsent');
    expect(get(shared.activeConfirm)).toBeNull();
    expect(get(consent.transferBusy)).toBe(false);
    expect(forbidden).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shares exactly one state/action with the compatible store facade and rejects competing work', async () => {
    const shared = await import('./confirmation');
    const facade = await import('@/stores/confirmStore');
    const consent = await import('./exportConsent');
    expect(facade.activeConfirm).toBe(shared.activeConfirm);
    expect(facade.confirmAction).toBe(shared.confirmAction);
    const first = shared.confirmAction({ title: 'Export consent', explicitActivation: true });
    const prompt = get(facade.activeConfirm)!;
    expect(prompt.title).toBe('Export consent');
    expect(await facade.confirmAction({ title: 'Competing' })).toBe(false);
    expect(consent.acquireTransfer()).toBeNull();
    expect(get(shared.activeConfirm)).toBe(prompt);
    facade.activeConfirm.set(null);
    prompt.resolve(false);
    expect(await first).toBe(false);
  });

  it('keeps remembered delete choices in the facade while using the shared confirmation', async () => {
    const shared = await import('./confirmation');
    const facade = await import('@/stores/confirmStore');
    const preferences = await import('@/stores/settingsStore');
    preferences.dismissWarning('deleteNodeWarning');
    expect(await facade.confirmDeleteNode()).toBe(true);
    expect(get(shared.activeConfirm)).toBeNull();
    preferences.resetDismissedWarnings();
    const pending = facade.confirmDeleteNode(2);
    const prompt = get(shared.activeConfirm)!;
    expect(prompt).toMatchObject({
      title: 'Delete 2 nodes?',
      danger: true,
      dontAskAgainKey: 'deleteNodeWarning',
    });
    shared.activeConfirm.set(null);
    prompt.resolve(false);
    expect(await pending).toBe(false);
  });

  it('uses the same pure byte formatter as the source-bundle compatibility export', async () => {
    const pure = await import('./formatBytes');
    const facade = await import('./sourceBundle');
    expect(facade.formatBytes).toBe(pure.formatBytes);
    expect(pure.formatBytes(0)).toBe('0 B');
    expect(pure.formatBytes(1023)).toBe('1023 B');
    expect(pure.formatBytes(1024)).toBe('1 KB');
    expect(pure.formatBytes(1.8 * 1024 * 1024)).toBe('1.8 MB');
  });
});
