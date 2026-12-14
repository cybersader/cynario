import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { AI_EDIT_KIT_SCOPE, buildAiEditKit } from '@/lib/aiEditKit';
import { createScenario } from '@/lib/storage';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import type { Scenario } from '@/types/scenario';
import AiEditKitModal from './AiEditKitModal.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];
const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;

function scenario(title = 'Local response plan', id = 'scenario-ai-edit-kit'): Scenario {
  const value = createScenario(title);
  return { ...value, id };
}

function protect(value: Scenario): void {
  expect(
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: value.id,
      sourceUrl: 'https://publisher.example/protected.json',
      sourceId: 'source-1',
      revision: 'revision-1',
      originalScenarioId: 'published-1',
      importedAt: '2026-08-26T00:00:00.000Z',
      publisher: { status: 'unsigned' },
    })
  ).toBe(true);
}

function render(
  value: Scenario,
  onclose = vi.fn(),
  props: { mode?: 'standard' | 'stale-refresh' | 'next-turn'; expectedFingerprint?: string } = {}
) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const instance = mount(AiEditKitModal as never, {
    target,
    props: { open: true, scenario: value, onclose, ...props },
  });
  mounted.push(instance);
  flushSync();
  return { target, onclose };
}

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  flushSync();
}

async function waitForReady(target: HTMLElement): Promise<void> {
  await vi.waitFor(
    async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
    },
    { timeout: 15000 }
  );
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:ai-edit-kit'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(async () => {
  for (const instance of mounted.splice(0)) await unmount(instance);
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: originalCreateObjectUrl,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: originalRevokeObjectUrl,
  });
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('AiEditKitModal', () => {
  it('prepares an ordinary Scenario locally and transfers only after explicit gestures', async () => {
    const value = scenario();
    const copy = vi.mocked(navigator.clipboard.writeText);
    const { target } = render(value);

    expect(target.textContent).toContain('Nothing has been uploaded or copied');
    expect(copy).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();

    await waitForReady(target);
    expect(target.querySelector('[data-ai-edit-kit-scenario-id]')?.textContent).toContain(value.id);
    expect(target.textContent).toContain('Schema');
    expect(target.textContent).toContain('3.0');
    expect(target.querySelector('[data-ai-edit-kit-fingerprint]')?.textContent).toMatch(
      /sha256-[0-9a-f]{64}/
    );
    expect(target.textContent).toContain('Asset binary bytes');
    expect(target.textContent).toContain('does not scan or redact');
    expect(copy).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();

    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')!.click();
    await settle();
    const expected = await buildAiEditKit(value);
    expect(copy).toHaveBeenCalledOnce();
    expect(copy).toHaveBeenCalledWith(expected.copyText);
    expect(target.querySelector('[data-ai-edit-kit-status]')?.textContent).toContain(
      'Edit context copied'
    );

    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-download]')!.click();
    await settle();
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(target.querySelector('[data-ai-edit-kit-status]')?.textContent).toContain(
      expected.filename
    );
    expect(target.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
  });

  it('states what returned change sets can and cannot do before any transfer', async () => {
    const { target } = render(scenario());
    await waitForReady(target);
    const scope = target.querySelector<HTMLDetailsElement>('[data-ai-edit-kit-scope]');
    expect(scope).not.toBeNull();
    expect(scope!.open).toBe(false);
    expect(scope!.querySelector('summary')?.textContent?.trim()).toBe('What this kit can do');
    const can = [...scope!.querySelectorAll('[data-ai-edit-kit-scope-can] li')].map((li) =>
      li.textContent?.trim()
    );
    const cannot = [...scope!.querySelectorAll('[data-ai-edit-kit-scope-cannot] li')].map((li) =>
      li.textContent?.trim()
    );
    expect(can).toEqual([...AI_EDIT_KIT_SCOPE.can]);
    expect(cannot).toEqual([...AI_EDIT_KIT_SCOPE.cannot]);
    expect(scope!.textContent).toContain('export the full Scenario as a .cynario file');
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('requires a fresh protected-source decision for each copy and download', async () => {
    const value = scenario('Protected plan', 'protected-ai-edit-kit');
    const before = structuredClone(value);
    protect(value);
    const copy = vi.mocked(navigator.clipboard.writeText);
    const { target } = render(value);

    await waitForReady(target);
    expect(
      target.querySelector('[data-ai-edit-kit-protected]')?.textContent?.replace(/\s+/g, ' ')
    ).toContain('Each copy or download requires a fresh confirmation');
    expect(target.querySelector('[data-ai-edit-kit-disclosure]')).toBeNull();

    localStorage.removeItem(`cynario_scenario_provenance_${value.id}`);
    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-disclosure]')).not.toBeNull();
    });
    expect(target.textContent).toContain('Copy or download this protected-source AI edit kit?');
    expect(target.textContent).toContain('authorizes only the current copy');
    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-disclosure-cancel]')!.click();
    await settle();
    expect(target.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
    expect(target.querySelector('[data-ai-edit-kit-status]')?.textContent).toContain(
      'Copy cancelled'
    );
    expect(copy).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(value).toEqual(before);

    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-disclosure-confirm]')).not.toBeNull();
    });
    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-disclosure-confirm]')!.click();
    await settle();
    expect(copy).toHaveBeenCalledOnce();

    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-download]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-disclosure-confirm]')).not.toBeNull();
    });
    expect(target.textContent).toContain('authorizes only the current download');
    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-disclosure-confirm]')!.click();
    await settle();
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(target.querySelector('[data-ai-edit-kit-disclosure]')).toBeNull();
  });

  it('fails closed when provenance is corrupt and never exposes transfer controls', async () => {
    const value = scenario('Corrupt provenance', 'corrupt-ai-edit-kit');
    localStorage.setItem(`cynario_scenario_provenance_${value.id}`, '{not-json');
    const { target } = render(value);

    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-unavailable]')).not.toBeNull();
    });
    expect(target.textContent).toContain(
      'AI edit kit is unavailable because protected-source handling could not be checked'
    );
    expect(target.querySelector('[data-ai-edit-kit-copy]')).toBeNull();
    expect(target.querySelector('[data-ai-edit-kit-download]')).toBeNull();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('shows the exact untruncated COPY-PASTE payload when clipboard access is denied', async () => {
    const value = scenario('Clipboard fallback', 'clipboard-fallback');
    const expected = await buildAiEditKit(value);
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(
      new DOMException('denied', 'NotAllowedError')
    );
    const { target } = render(value);
    await waitForReady(target);

    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')!.click();
    await settle();

    const textarea = target.querySelector<HTMLTextAreaElement>('[data-ai-edit-kit-fallback]');
    expect(textarea?.value).toBe(expected.copyText);
    expect(textarea?.value.endsWith('=== END EDIT REQUEST ===\n')).toBe(true);
    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-select-all]')!.click();
    expect(textarea?.selectionStart).toBe(0);
    expect(textarea?.selectionEnd).toBe(expected.copyText.length);
  });

  it('prepares in memory without mutating the Scenario or browser storage', async () => {
    const value = scenario('In-memory only', 'in-memory-only');
    const before = structuredClone(value);
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    const { target } = render(value);

    await waitForReady(target);

    expect(value).toEqual(before);
    expect(writes).not.toHaveBeenCalled();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('removes the temporary download anchor and revokes its URL when clicking throws', async () => {
    const value = scenario('Download cleanup', 'download-cleanup');
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementationOnce(() => {
      throw new DOMException('blocked', 'NotAllowedError');
    });
    const { target } = render(value);
    await waitForReady(target);

    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-download]')!.click();
    await settle();

    expect(document.querySelector('a[download]')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:ai-edit-kit');
    expect(target.querySelector('[data-ai-edit-kit-status]')?.textContent).toContain(
      'could not be downloaded'
    );
  });

  it('fails locally when next-turn context does not reproduce the committed fingerprint', async () => {
    const value = scenario('Next turn mismatch', 'next-turn-mismatch');
    const { target } = render(value, vi.fn(), {
      mode: 'next-turn',
      expectedFingerprint: `sha256-${'0'.repeat(64)}`,
    });

    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-failure]')).not.toBeNull();
    });
    expect(target.textContent).toContain('AI edit-kit fingerprint mismatch');
    expect(target.querySelector('[data-ai-edit-kit-copy]')).toBeNull();
    expect(target.querySelector('[data-ai-edit-kit-download]')).toBeNull();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();

    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-retry]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-failure]')).not.toBeNull();
    });
    expect(target.textContent).toContain('AI edit-kit fingerprint mismatch');
  });

  it('traps focus, restores the opener on close, and asks again after reopen', async () => {
    const value = scenario('Protected focus', 'protected-focus');
    protect(value);
    const opener = document.createElement('button');
    opener.textContent = 'Open kit';
    document.body.appendChild(opener);
    opener.focus();
    const first = render(value);

    await waitForReady(first.target);
    expect(document.activeElement).toBe(
      first.target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')
    );
    first.target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(first.target.querySelector('[data-ai-edit-kit-disclosure-confirm]')).not.toBeNull();
    });
    const confirm = first.target.querySelector<HTMLButtonElement>(
      '[data-ai-edit-kit-disclosure-confirm]'
    );
    expect(document.activeElement).toBe(confirm);
    confirm!.click();
    await settle();
    expect(document.activeElement).toBe(
      first.target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')
    );

    const download = first.target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-download]')!;
    download.focus();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(
      first.target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-close]')
    );

    first.target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-close]')!.click();
    await settle();
    expect(first.onclose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);

    await unmount(mounted.pop()!);
    first.target.remove();
    const reopened = render(value);
    await waitForReady(reopened.target);
    reopened.target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-download]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(reopened.target.querySelector('[data-ai-edit-kit-disclosure]')).not.toBeNull();
    });
  });
});
