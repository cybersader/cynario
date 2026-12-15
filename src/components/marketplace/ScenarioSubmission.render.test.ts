import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import { createScenario, saveScenario } from '@/lib/storage';
import { downloadSubmissionZip } from '@/lib/submissionZip';
import { activeConfirm, confirmAction } from '@/stores/confirmStore';
import ConfirmDialog from '@/lib/ui/ConfirmDialog.svelte';
import type { Scenario } from '@/types/scenario';
import ScenarioSubmission from './ScenarioSubmission.svelte';

const formUrl = 'https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml';
vi.mock('@/lib/submissionZip', () => ({ downloadSubmissionZip: vi.fn() }));

let destroy: (() => void) | undefined;
const download = vi.mocked(downloadSubmissionZip);

function render(scenario: Scenario | null = null, open = true) {
  const opener = document.createElement('button');
  const target = document.createElement('div');
  document.body.append(opener, target);
  opener.focus();
  const state = fromStore(writable({ open, scenario }));
  function setOpen(visible: boolean, selected = state.current.scenario) {
    state.current = { open: visible, scenario: selected };
  }
  const onclose = vi.fn(() => setOpen(false));
  const props = {
    get open() {
      return state.current.open;
    },
    get scenario() {
      return state.current.scenario;
    },
    onclose,
  };
  const Sheet = ScenarioSubmission as unknown as Component<typeof props>;
  const component = mount(Sheet, { target, props });
  destroy = () => void unmount(component);
  flushSync();
  return { target, opener, onclose, setOpen };
}

function button(label: string) {
  const control = [...document.querySelectorAll('button')].find(
    (element) =>
      element.textContent?.includes(label) || element.getAttribute('aria-label') === label
  );
  if (!control) throw new Error(`Missing button: ${label}`);
  return control;
}

function key(key: string, shiftKey = false) {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  );
  flushSync();
}

beforeEach(() => {
  localStorage.clear();
  download.mockReset().mockResolvedValue('downloaded');
});

afterEach(() => {
  destroy?.();
  destroy = undefined;
  activeConfirm.set(null);
  document.body.replaceChildren();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('Scenario submission', () => {
  it('reads saved work only when Marketplace opens, without migrating, writing or downloading it', async () => {
    const saved = saveScenario(createScenario('The missing handoff')).scenario;
    localStorage.setItem('cynario_scenarios', JSON.stringify([createScenario('Legacy work')]));
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const { setOpen, target } = render(null, false);
    expect(target.querySelector('[role="dialog"]')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    setOpen(true);
    await tick();
    expect(target.textContent).toContain('Saved on this device');
    expect(target.querySelector('a')).toBeNull();
    button(saved.meta.title).click();
    await tick();
    expect(target.textContent).toContain('From My scenarios');
    expect(document.activeElement).toBe(target.querySelector('h2'));
    expect(target.querySelector('input, textarea, form')).toBeNull();
    expect(download).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    button('Download ZIP').click();
    await tick();
    expect(download).toHaveBeenCalledWith(expect.objectContaining({ id: saved.id }));
    expect(target.textContent).toContain('ZIP download started');
    button('Back to choices').click();
    await tick();
    expect(target.textContent).not.toContain('ZIP download started');
    expect(read.mock.calls.filter(([key]) => key === 'cynario_scenario_index')).toHaveLength(1);
  });

  it.each([0, 3, 4, 5, 6])('shows only useful picker controls for %i saved scenarios', (count) => {
    for (let i = 0; i < count; i++) saveScenario(createScenario(`Draft ${i}`));
    const { target } = render();
    expect(target.querySelector('h3')?.textContent?.trim()).toBe(
      count > 3 ? `Saved on this device (${count})` : 'Saved on this device'
    );
    expect(!!target.querySelector('input[type="search"]')).toBe(count > 5);
  });

  it('filters saved titles locally, preserves the filter on Back and resets it on close', async () => {
    for (let i = 0; i < 11; i++) saveScenario(createScenario(`Draft ${i}`));
    saveScenario(createScenario('Weekend handoff'));
    const { target, setOpen } = render();
    const search = () => target.querySelector<HTMLInputElement>('input[type="search"]')!;
    function filter(value: string) {
      search().value = value;
      search().dispatchEvent(new Event('input', { bubbles: true }));
      flushSync();
    }
    filter('missing');
    expect(target.textContent).toContain('No matching scenarios');
    expect(button('I have a ZIP or public link').disabled).toBe(false);
    filter(' HANDoff ');
    expect(target.textContent).not.toContain('Draft');
    button('Weekend handoff').click();
    await tick();
    expect(target.textContent).toContain('From My scenarios');
    button('Back to choices').click();
    await tick();
    expect(search().value).toBe(' HANDoff ');
    setOpen(false);
    await tick();
    setOpen(true);
    await tick();
    expect(search().value).toBe('');
    expect(target.textContent).toContain('Draft 10');
  });

  it('keeps the existing ZIP or public link path available without asking for a file or URL', async () => {
    const { target } = render();
    expect(target.textContent).toContain('No saved scenarios');
    button('I have a ZIP or public link').click();
    await tick();
    expect(target.textContent).toContain('Submit a scenario for review');
    expect(target.textContent).not.toContain('Download ZIP');
    expect(target.querySelector('input, textarea, form')).toBeNull();
    expect(target.querySelector('a')?.getAttribute('href')).toBe(formUrl);
    expect(download).not.toHaveBeenCalled();
  });

  it('still offers the external path if storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { target } = render();
    expect(target.textContent).toContain('Could not read saved scenarios');
    expect(button('I have a ZIP or public link').disabled).toBe(false);
  });

  it('opens saved work directly, with public posting, licensing and review terms', () => {
    const scenario = createScenario('Sensitive title');
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const { target } = render(scenario);
    expect(read).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(target.textContent).toContain(scenario.meta.title);
    expect(target.textContent).not.toContain('Saved on this device');
    expect(target.textContent).not.toContain('Back to choices');
    for (const text of [
      'Reviewed before listing. Accepted original work uses CC BY 4.0.',
      'No GitHub account? Send via Feedback',
      'Best on desktop for ZIPs:',
      'Paste a public link on mobile',
      'Cynario never uploads your files. You choose what to attach.',
      'Your post and attachments are public right away.',
      'private links',
      'learner data',
    ]) {
      expect(target.textContent?.replace(/\s+/g, ' ')).toContain(text);
    }
    expect(target.querySelector('a')?.getAttribute('href')).toBe(formUrl);
  });

  it('links to a blank public form after the warning without including Scenario data', () => {
    const { target } = render(createScenario('Do not append this title'));
    const link = target.querySelector('a')!;
    expect(link.getAttribute('href')).toBe(formUrl);
    expect(link.relList.contains('noopener')).toBe(true);
    expect(link.target).toBe('_blank');
    expect(link.relList.contains('noreferrer')).toBe(true);
    const warning = document.getElementById(link.getAttribute('aria-describedby')!)!;
    expect(warning.textContent).toContain('Public on GitHub:');
    expect(warning.closest('details')).toBeNull();
    const details = target.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toContain('What maintainers check');
    expect(details.textContent).toContain('media permissions');
    expect(details.textContent?.replace(/\s+/g, ' ')).toContain('commercially, with credit');
    expect(warning.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(download).not.toHaveBeenCalled();
  });

  it('contains keyboard focus, restores the opener on Escape and starts fresh after closing', async () => {
    const { setOpen, target, opener, onclose } = render();
    expect(document.activeElement).toBe(target.querySelector('h2'));
    key('Tab', true);
    expect(document.activeElement).toBe(button('I have a ZIP or public link'));
    key('Tab');
    expect(document.activeElement).toBe(button('Close'));
    button('I have a ZIP or public link').click();
    await tick();
    key('Tab', true);
    expect(document.activeElement).toBe(button('No GitHub account?'));
    key('Tab');
    expect(document.activeElement).toBe(button('Close'));
    key('Escape');
    await tick();
    expect(onclose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);
    expect(target.querySelector('[role="dialog"]')).toBeNull();
    saveScenario(createScenario('Newly saved work'));
    setOpen(true);
    await tick();
    expect(target.textContent).toContain('Newly saved work');
    expect(target.textContent).not.toContain('Open GitHub form');
    button('Close').click();
    await tick();
    expect(document.activeElement).toBe(opener);
  });

  it('ignores an old export result if the parent closes and reopens with another scenario', async () => {
    let finish!: (result: 'downloaded') => void;
    download.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const { setOpen, target } = render(createScenario('First scenario'));
    button('Download ZIP').click();
    await tick();
    setOpen(false);
    await tick();
    setOpen(true, createScenario('Second scenario'));
    await tick();
    finish('downloaded');
    await tick();
    expect(target.textContent).toContain('Second scenario');
    expect(target.textContent).not.toContain('ZIP download started');
    expect(button('Download ZIP').disabled).toBe(false);
  });

  it('lets the shared consent dialog handle Escape, then permits a retry without exposing errors', async () => {
    const scenario = createScenario('Review this');
    download.mockImplementationOnce(async () => {
      const ok = await confirmAction({ title: 'Export this copy?', explicitActivation: true });
      return ok ? 'downloaded' : 'cancelled';
    });
    const { target, onclose } = render(scenario);
    const host = mount(ConfirmDialog, { target: document.body });
    try {
      const zip = button('Download ZIP');
      zip.focus();
      zip.click();
      zip.click();
      await tick();
      await tick();
      expect(download).toHaveBeenCalledOnce();
      expect(download).toHaveBeenCalledWith(scenario);
      expect(document.activeElement).toBe(button('Cancel'));
      key('Escape');
      await tick();
      await tick();
      expect(onclose).not.toHaveBeenCalled();
      expect(target.textContent).toContain('ZIP download cancelled');
      expect(document.activeElement).toBe(zip);
      download.mockRejectedValueOnce(new Error('private diagnostic'));
      zip.click();
      await tick();
      expect(target.textContent).toContain('Could not prepare the ZIP');
      expect(target.textContent).not.toContain('private diagnostic');
      expect(zip.disabled).toBe(false);
    } finally {
      await unmount(host);
    }
  });
});
