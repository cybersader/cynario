import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { Scenario } from '@/types/scenario';
import { activeConfirm } from '@/stores/confirmStore';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import PresenterSectionCopyDialog from './PresenterSectionCopyDialog.svelte';
import { prepareScenarioForEmission, readSavedScenarioSnapshot } from '@/lib/storage';
import {
  createPresentationRun,
  presentationRunStorageKey,
} from '@/lib/presentation/presentationEventLog';
import {
  presentationCurrentRunStorageKey,
  serializePresentationCurrentRun,
} from '@/lib/presentation/presentationCurrent';

const ID = 'synthetic-section-dialog';
const KEY = 'cynario_scenario_' + ID;
const DATE = '2026-09-09T00:00:00.000Z';
const instances: ReturnType<typeof mount>[] = [];
const source: Scenario = {
  id: ID,
  version: '3.0',
  startNodeId: 'start',
  meta: { title: 'Synthetic section dialog', created: DATE, modified: DATE },
  facilitation: {
    v: 1,
    supportDocuments: [
      {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        title: 'Reference',
        content: 'ALL-REFERENCE-CONTENT',
      },
      { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', title: 'Empty', content: '' },
    ],
  },
  nodes: [
    {
      id: 'start',
      type: 'outcome',
      position: { x: 0, y: 0 },
      data: { title: 'Start', content: 'BODY-MUST-NOT-COPY', outputs: [] },
    },
  ],
  edges: [],
};
function button(target: HTMLElement, label: string) {
  const result = [...target.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === label
  );
  if (!(result instanceof HTMLButtonElement)) throw new Error('Missing button ' + label);
  return result;
}
async function settleUntil(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync();
    if (predicate()) return;
  }
  throw new Error('Section dialog did not settle');
}
function render(
  options: {
    writeText?: (text: string) => Promise<void>;
    confirmProtected?: () => Promise<boolean>;
  } = {}
) {
  const state = new SvelteMap<string, boolean>([
    ['open', true],
    ['warning', false],
  ]);
  const trigger = document.createElement('button');
  trigger.textContent = 'Copy World Reference';
  const target = document.createElement('div');
  document.body.append(trigger, target);
  trigger.focus();
  const instance = mount(PresenterSectionCopyDialog as never, {
    target,
    props: {
      get open() {
        return state.get('open')!;
      },
      scenarioId: ID,
      scenarioTitle: source.meta.title,
      kind: 'world-reference',
      get context() {
        return { runId: null, sceneId: null, historyIncomplete: state.get('warning')! };
      },
      onclose: () => state.set('open', false),
      ...options,
    },
  });
  instances.push(instance);
  flushSync();
  return { target, trigger, state, instance };
}
async function prepare(target: HTMLElement) {
  button(target, 'Prepare locally').click();
  await settleUntil(() => target.querySelector('[data-section-copy-disclosure]') !== null);
}
function consent(target: HTMLElement) {
  const input = target.querySelector<HTMLInputElement>('[data-section-copy-consent]')!;
  input.checked = true;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(KEY, JSON.stringify(source));
  activeConfirm.set(null);
});
afterEach(async () => {
  while (instances.length) await unmount(instances.pop()!);
  activeConfirm.set(null);
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('PresenterSectionCopyDialog', () => {
  it('opens without transfer, discloses exact counts, then copies only the authorized section', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    const { target } = render({ writeText });
    expect(writeText).not.toHaveBeenCalled();
    expect(target.querySelector('[data-section-copy-disclosure]')).toBeNull();
    await prepare(target);
    expect(target.querySelector('[data-section-copy-counts]')?.textContent).toContain(
      '2 documents'
    );
    expect(button(target, 'Copy World Reference').disabled).toBe(true);
    button(target, 'Copy World Reference').click();
    flushSync();
    expect(writeText).not.toHaveBeenCalled();
    expect(target.querySelector('[data-section-copy-possible-copy]')).toBeNull();
    consent(target);
    button(target, 'Copy World Reference').click();
    await settleUntil(() => target.textContent?.includes('Section copied.') === true);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('ALL-REFERENCE-CONTENT');
    expect(writeText.mock.calls[0][0]).not.toContain('BODY-MUST-NOT-COPY');
    expect([...Array(localStorage.length)].map((_, index) => localStorage.key(index))).toEqual([
      KEY,
    ]);
  });

  it('shows exact readonly fallback, focuses Select all, and restores trigger focus on close', async () => {
    const writeText = vi.fn(async (_text: string) => {
      throw new Error('denied');
    });
    const { target, trigger } = render({ writeText });
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await settleUntil(() => target.querySelector('[data-section-copy-fallback]') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(textarea.readOnly).toBe(true);
    expect(textarea.value).toBe(writeText.mock.calls[0][0]);
    button(target, 'Select all').click();
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionEnd).toBe(textarea.value.length);
    button(target, 'I copied').click();
    flushSync();
    expect(target.querySelector('[data-section-copy-fallback]')).toBeNull();
    expect(target.textContent).toContain('Manual copy acknowledged');
    target.querySelector<HTMLButtonElement>('[aria-label="Close section copy"]')!.click();
    await settleUntil(() => target.querySelector('[role="dialog"]') === null);
    expect(document.activeElement).toBe(trigger);
  });

  it('blocks native copying from stale fallback even before a storage notification', async () => {
    const { target } = render({
      writeText: async () => {
        throw new Error('denied');
      },
    });
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await settleUntil(() => target.querySelector('[data-section-copy-fallback]') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('textarea')!;
    localStorage.setItem(KEY, localStorage.getItem(KEY)! + '\n');
    const event = new Event('copy', { bubbles: true, cancelable: true });
    textarea.dispatchEvent(event);
    flushSync();
    expect(event.defaultPrevented).toBe(true);
    expect(textarea.value).toBe('');
    expect(target.querySelector('[data-section-copy-fallback]')).toBeNull();
  });

  it('revokes prepared consent when the Presenter incomplete warning changes', async () => {
    const writeText = vi.fn(async () => {});
    const { target, state } = render({ writeText });
    await prepare(target);
    consent(target);
    state.set('warning', true);
    flushSync();
    expect(target.querySelector('[data-section-copy-disclosure]')).toBeNull();
    expect(target.textContent).toContain('warning changed');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('does not copy or expose fallback after protected confirmation is declined', async () => {
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: ID,
      sourceUrl: 'https://protected.example.test/synthetic',
      sourceId: 'synthetic',
      revision: 'one',
      originalScenarioId: 'original',
      importedAt: DATE,
      publisher: { status: 'unsigned' },
    });
    const writeText = vi.fn(async () => {});
    const confirmProtected = vi.fn(async () => false);
    const { target } = render({ writeText, confirmProtected });
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await settleUntil(() => target.textContent?.includes('Copy was cancelled') === true);
    expect(confirmProtected).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(target.querySelector('[data-section-copy-fallback]')).toBeNull();
    expect(target.querySelector('[data-section-copy-possible-copy]')).toBeNull();
  });
});

const REPAIR_RUN = '22222222-2222-4222-8222-222222222222';
async function seedRepairRun() {
  const saved = readSavedScenarioSnapshot(ID);
  if (saved.status !== 'ready') throw new Error('Synthetic source missing');
  const created = await createPresentationRun(prepareScenarioForEmission(saved.scenario), {
    runId: REPAIR_RUN,
    timestamp: DATE,
  });
  if (created.status !== 'created') throw new Error(created.status);
  localStorage.setItem(
    presentationCurrentRunStorageKey(ID),
    serializePresentationCurrentRun({
      format: 'cynario-presentation-current/1',
      v: 1,
      binding: created.log.binding,
      runId: REPAIR_RUN,
      selectedAt: DATE,
    })
  );
}
function sectionCopyBarrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
async function finishSectionCopyTurn() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync();
}

describe('PresenterSectionCopyDialog focus and invocation boundaries', () => {
  it.each(['source', 'pointer', 'events'] as const)(
    'rechecks %s authority after synchronous textarea focus before selecting',
    async (change) => {
      await seedRepairRun();
      const { target } = render({
        writeText: async () => {
          throw new Error('denied');
        },
      });
      await prepare(target);
      consent(target);
      button(target, 'Copy World Reference').click();
      await settleUntil(() => target.querySelector('[data-section-copy-fallback]') !== null);
      const area = target.querySelector<HTMLTextAreaElement>('textarea')!;
      const nativeFocus = area.focus.bind(area);
      vi.spyOn(area, 'focus').mockImplementation((options) => {
        nativeFocus(options);
        const key =
          change === 'source'
            ? KEY
            : change === 'pointer'
              ? presentationCurrentRunStorageKey(ID)
              : presentationRunStorageKey(ID, REPAIR_RUN);
        if (change === 'events') {
          const value = JSON.parse(localStorage.getItem(key)!);
          value.run.revision += 1;
          localStorage.setItem(key, JSON.stringify(value));
        } else localStorage.setItem(key, localStorage.getItem(key)! + '\n');
      });
      const select = vi.spyOn(area, 'select');
      button(target, 'Select all').click();
      flushSync();
      expect(select).not.toHaveBeenCalled();
      expect(area.value).toBe('');
      expect(target.querySelector('[data-section-copy-fallback]')).toBeNull();
    }
  );

  it('retains a possible-copy warning when a storage event invalidates an invoked deferred write', async () => {
    const entered = sectionCopyBarrier();
    const pending = sectionCopyBarrier();
    const { target } = render({
      writeText: async () => {
        entered.release();
        await pending.promise;
      },
    });
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await entered.promise;
    localStorage.setItem(KEY, localStorage.getItem(KEY)! + '\n');
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    flushSync();
    expect(target.querySelector('[data-section-copy-possible-copy]')?.textContent).toContain(
      'may have been copied'
    );
    expect(target.querySelector('[data-section-copy-disclosure]')).toBeNull();
    pending.release();
    await finishSectionCopyTurn();
    expect(target.querySelector('[data-section-copy-possible-copy]')?.textContent).toContain(
      'cannot be recalled'
    );
    expect(target.textContent).not.toContain('Section copied.');
    expect(target.querySelector('[data-section-copy-fallback]')).toBeNull();
  });

  it.each(['event-corrupt', 'provenance-corrupt'] as const)(
    'uses honest wording after an invoked write encounters %s',
    async (failure) => {
      await seedRepairRun();
      const { target } = render({
        writeText: async () => {
          localStorage.setItem(
            failure === 'event-corrupt'
              ? presentationRunStorageKey(ID, REPAIR_RUN)
              : 'cynario_scenario_provenance_' + ID,
            '{'
          );
        },
      });
      await prepare(target);
      consent(target);
      button(target, 'Copy World Reference').click();
      await settleUntil(() => target.querySelector('[data-section-copy-possible-copy]') !== null);
      expect(target.textContent).not.toMatch(/nothing(?: new)? was (?:copied|transferred)/i);
      expect(target.textContent).not.toContain('Section copied.');
      expect(target.querySelector('[data-section-copy-possible-copy]')?.textContent).toContain(
        'may have been copied'
      );
      expect(target.querySelector('[data-section-copy-fallback]')).toBeNull();
    }
  );

  it('does not let an old invoked continuation overwrite a newer successful attempt', async () => {
    const entered = sectionCopyBarrier();
    const pending = sectionCopyBarrier();
    const writeText = vi.fn(async () => {});
    writeText.mockImplementationOnce(async () => {
      entered.release();
      await pending.promise;
    });
    const { target } = render({ writeText });
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await entered.promise;
    localStorage.setItem(KEY, localStorage.getItem(KEY)! + '\n');
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    flushSync();
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await settleUntil(() => target.textContent?.includes('Section copied.') === true);
    pending.release();
    await finishSectionCopyTurn();
    expect(target.textContent).toContain('Section copied.');
    expect(target.querySelector('[data-section-copy-fallback]')).toBeNull();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('does not revive warnings or payloads after the mounted dialog is hidden while an old write settles', async () => {
    const entered = sectionCopyBarrier();
    const pending = sectionCopyBarrier();
    const { target } = render({
      writeText: async () => {
        entered.release();
        await pending.promise;
      },
    });
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await entered.promise;
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    flushSync();
    target.querySelector<HTMLButtonElement>('[aria-label="Close section copy"]')!.click();
    await settleUntil(() => target.querySelector('[data-presenter-section-copy]') === null);
    pending.release();
    await finishSectionCopyTurn();
    expect(target.querySelector('[data-presenter-section-copy]')).toBeNull();
    expect(target.querySelector('[data-section-copy-possible-copy]')).toBeNull();
    expect(target.querySelector('textarea')).toBeNull();
  });
});

describe('PresenterSectionCopyDialog rejected requests and actual unmount', () => {
  it('retains authorized fallback and an honest possible-copy notice after a current-authority rejection', async () => {
    const writeText = vi.fn(async (_text: string) => {
      throw new Error('Synthetic clipboard rejection');
    });
    const { target } = render({ writeText });
    await prepare(target);
    consent(target);
    button(target, 'Copy World Reference').click();
    await settleUntil(() => target.querySelector('[data-section-copy-fallback]') !== null);
    expect(writeText).toHaveBeenCalledTimes(1);
    const area = target.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(area.readOnly).toBe(true);
    expect(area.value === writeText.mock.calls[0][0]).toBe(true);
    expect(target.querySelector('[data-section-copy-disclosure]')).not.toBeNull();
    expect(target.querySelector<HTMLInputElement>('[data-section-copy-consent]')?.checked).toBe(
      true
    );
    const notice = target.querySelector('[data-section-copy-possible-copy]');
    expect(notice?.textContent).toContain('may have been copied');
    expect(notice?.textContent).toContain('cannot be recalled');
    expect(target.textContent).not.toMatch(/nothing(?: new)? (?:was )?(?:copied|transferred)/i);
    expect(target.textContent).not.toContain('Section copied.');
    button(target, 'Select all').click();
    expect(document.activeElement).toBe(area);
    expect(area.selectionStart).toBe(0);
    expect(area.selectionEnd).toBe(area.value.length);
    expect(target.querySelector('[data-section-copy-possible-copy]')).toBe(notice);
  });

  it.each(['missing-api', 'missing-method'] as const)(
    'offers authorized fallback without claiming invocation for %s',
    async (unavailable) => {
      const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: unavailable === 'missing-api' ? undefined : {},
      });
      try {
        const { target } = render();
        await prepare(target);
        consent(target);
        button(target, 'Copy World Reference').click();
        await settleUntil(() => target.querySelector('[data-section-copy-fallback]') !== null);
        expect(target.querySelector<HTMLTextAreaElement>('textarea')?.readOnly).toBe(true);
        expect(target.querySelector('[data-section-copy-disclosure]')).not.toBeNull();
        expect(target.querySelector<HTMLInputElement>('[data-section-copy-consent]')?.checked).toBe(
          true
        );
        expect(target.querySelector('[data-section-copy-possible-copy]')).toBeNull();
        expect(target.textContent).not.toContain('A clipboard request was already invoked');
        expect(target.textContent).not.toContain('Section copied.');
      } finally {
        if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
        else Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  );

  it.each(['resolve', 'reject'] as const)(
    'cannot revive an actually unmounted dialog or overwrite another instance on late %s',
    async (completion) => {
      const entered = sectionCopyBarrier();
      const pending = sectionCopyBarrier();
      const oldWrite = vi.fn(async () => {
        entered.release();
        await pending.promise;
        if (completion === 'reject') throw new Error('Synthetic late clipboard rejection');
      });
      const old = render({ writeText: oldWrite });
      await prepare(old.target);
      consent(old.target);
      button(old.target, 'Copy World Reference').click();
      await entered.promise;
      const oldPanel = old.target.querySelector('[data-presenter-section-copy]');
      expect(oldPanel).not.toBeNull();
      const index = instances.indexOf(old.instance);
      expect(index).toBeGreaterThanOrEqual(0);
      await unmount(old.instance);
      instances.splice(index, 1);
      flushSync();
      expect(oldPanel?.isConnected).toBe(false);
      expect(old.target.childElementCount).toBe(0);

      const newWrite = vi.fn(async () => {});
      const current = render({ writeText: newWrite });
      await prepare(current.target);
      consent(current.target);
      button(current.target, 'Copy World Reference').click();
      await settleUntil(() => current.target.textContent?.includes('Section copied.') === true);
      const currentPanel = current.target.querySelector('[data-presenter-section-copy]');
      pending.release();
      await finishSectionCopyTurn();
      expect(old.target.childElementCount).toBe(0);
      expect(old.target.querySelector('[data-presenter-section-copy]')).toBeNull();
      expect(old.target.querySelector('[data-section-copy-possible-copy]')).toBeNull();
      expect(old.target.querySelector('textarea')).toBeNull();
      expect(current.target.querySelector('[data-presenter-section-copy]')).toBe(currentPanel);
      expect(current.target.textContent).toContain('Section copied.');
      expect(current.target.querySelector('[data-section-copy-possible-copy]')).toBeNull();
      expect(current.target.querySelector('[data-section-copy-fallback]')).toBeNull();
      expect(oldWrite).toHaveBeenCalledTimes(1);
      expect(newWrite).toHaveBeenCalledTimes(1);
    }
  );
});
