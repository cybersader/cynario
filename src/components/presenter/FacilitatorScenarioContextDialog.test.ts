import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { Scenario } from '@/types/scenario';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import { activeConfirm, confirmAction } from '@/stores/confirmStore';
import ConfirmDialog from '@/lib/ui/ConfirmDialog.svelte';
import {
  createFacilitatorScenarioContextSession,
  type FacilitatorScenarioContextSession,
  type FacilitatorScenarioContextPackage,
} from '@/lib/presentation/facilitatorScenarioContext';
import FacilitatorScenarioContextDialog from './FacilitatorScenarioContextDialog.svelte';

const ID = 'synthetic-preparation-dialog';
const KEY = `cynario_scenario_${ID}`;
const DATE = '2026-09-04T10:00:00.000Z';
const mounted: ReturnType<typeof mount>[] = [];
function scenario(): Scenario {
  return {
    id: ID,
    version: '3.0',
    startNodeId: 'start',
    meta: { title: 'Synthetic saved preparation', created: DATE, modified: DATE },
    facilitation: {
      v: 1,
      supportDocuments: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          title: 'Support',
          content: 'SYNTHETIC-SUPPORT',
        },
      ],
    },
    nodes: [
      {
        id: 'start',
        type: 'decision',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'Synthetic briefing',
          sceneMode: 'decision',
          presenterNotes: 'SYNTHETIC-NOTES',
          aiGuidance: 'SYNTHETIC-GUIDANCE',
          outputs: [{ id: 'next', type: 'button', label: 'Next' }],
        },
      },
      {
        id: 'future',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: {
          title: 'Future',
          content: 'SYNTHETIC-FUTURE-REVEAL é🙂 https://assets.example.test/reference',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'edge', source: 'start', target: 'future', sourceHandle: 'next' }],
  };
}
function protect(): void {
  expect(
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: ID,
      sourceUrl: 'https://protected.example.test/source.json',
      sourceId: 'synthetic',
      revision: 'one',
      originalScenarioId: 'original',
      importedAt: DATE,
      publisher: { status: 'unsigned' },
    })
  ).toBe(true);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync();
    if (predicate()) return;
  }
  throw new Error('Synthetic dialog did not settle');
}
function button(target: HTMLElement, label: string): HTMLButtonElement {
  const result = [...target.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === label
  );
  if (!(result instanceof HTMLButtonElement)) throw new Error(`Missing button ${label}`);
  return result;
}
function render(
  options: {
    writeText?: (text: string) => Promise<void>;
    confirmProtected?: () => boolean | Promise<boolean>;
    createSession?: typeof createFacilitatorScenarioContextSession;
  } = {}
) {
  const state = new SvelteMap<string, boolean>([['open', true]]);
  const selection = new SvelteMap<string, string>([['scenarioId', ID]]);
  const trigger = document.createElement('button');
  trigger.textContent = 'Open synthetic preparation';
  const target = document.createElement('div');
  document.body.append(trigger, target);
  trigger.focus();
  const instance = mount(FacilitatorScenarioContextDialog as never, {
    target,
    props: {
      get open() {
        return state.get('open')!;
      },
      get scenarioId() {
        return selection.get('scenarioId')!;
      },
      scenarioTitle: 'Synthetic saved preparation',
      onclose: () => state.set('open', false),
      ...options,
    },
  });
  mounted.push(instance);
  flushSync();
  return { target, trigger, state, selection };
}
async function prepare(target: HTMLElement): Promise<void> {
  button(target, 'Prepare locally').click();
  await settleUntil(() => target.querySelector('[data-scenario-context-disclosure]') !== null);
}
function consent(target: HTMLElement, checked = true): void {
  const input = target.querySelector<HTMLInputElement>('[data-scenario-context-consent]')!;
  input.checked = checked;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}
function instrument() {
  const sessions: FacilitatorScenarioContextSession[] = [];
  const packages: FacilitatorScenarioContextPackage[] = [];
  const createSession = vi.fn((id: string): FacilitatorScenarioContextSession => {
    const real = createFacilitatorScenarioContextSession(id);
    const wrapped = {
      ...real,
      prepare: vi.fn(async () => {
        const result = await real.prepare();
        if (result.ok) packages.push(result.prepared);
        return result;
      }),
      copy: vi.fn(real.copy),
      getFallback: vi.fn(real.getFallback),
      acknowledgeManualCopy: vi.fn(real.acknowledgeManualCopy),
      invalidate: vi.fn(real.invalidate),
      close: vi.fn(real.close),
    };
    sessions.push(wrapped);
    return wrapped;
  });
  return { createSession, sessions, packages };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(KEY, JSON.stringify(scenario()));
  activeConfirm.set(null);
});
afterEach(async () => {
  while (mounted.length) await unmount(mounted.pop()!);
  activeConfirm.set(null);
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('FacilitatorScenarioContextDialog with real preparation session', () => {
  it('opens inertly, then prepares and copies the complete exact source without a participant or live lineage', async () => {
    const observed = instrument();
    const copy = vi.fn(async (_text: string) => {});
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    const { target } = render({ createSession: observed.createSession, writeText: copy });
    expect(observed.createSession).toHaveBeenCalledTimes(1);
    expect(observed.sessions[0].prepare).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    expect(target.querySelector('[data-scenario-context-disclosure]')).toBeNull();
    expect(target.querySelector('textarea')).toBeNull();
    expect(target.textContent).toContain('No question is required');
    await prepare(target);
    const exact = observed.packages[0];
    expect(Object.isFrozen(exact)).toBe(true);
    expect(button(target, 'Copy full facilitator context').disabled).toBe(true);
    expect(copy).not.toHaveBeenCalled();
    consent(target);
    button(target, 'Copy full facilitator context').click();
    await settleUntil(() => copy.mock.calls.length === 1);
    expect(copy.mock.calls[0][0]).toBe(exact.copyText);
    for (const marker of [
      'SYNTHETIC-FUTURE-REVEAL',
      'SYNTHETIC-NOTES',
      'SYNTHETIC-GUIDANCE',
      'SYNTHETIC-SUPPORT',
    ])
      expect(exact.copyText).toContain(marker);
    const call = vi.mocked(observed.sessions[0].copy).mock.calls[0][0];
    expect(await call.confirmDisclosure(exact)).toBe(true);
    expect(await call.confirmDisclosure({ ...exact })).toBe(false);
    expect(writes).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual([KEY]);
    expect(target.querySelector('[data-scenario-context-fallback]')).toBeNull();
  });

  it('shows only the authorized exact denied payload and rechecks before selection and manual acknowledgement', async () => {
    const observed = instrument();
    const copy = vi.fn(async (_text: string) => {
      throw new Error('Clipboard denied');
    });
    const { target } = render({ createSession: observed.createSession, writeText: copy });
    await prepare(target);
    consent(target);
    button(target, 'Copy full facilitator context').click();
    await settleUntil(() => target.querySelector('[data-scenario-context-fallback]') !== null);
    const payload = target.querySelector<HTMLTextAreaElement>(
      '[aria-label="Exact full facilitator context"]'
    )!;
    expect(payload.value).toBe(observed.packages[0].copyText);
    expect(payload.value).toBe(copy.mock.calls[0][0]);
    button(target, 'Select all').click();
    expect(payload.selectionStart).toBe(0);
    expect(payload.selectionEnd).toBe(payload.value.length);
    button(target, 'I copied').click();
    flushSync();
    expect(target.querySelector('[data-scenario-context-fallback]')).toBeNull();
    expect(target.textContent).toContain('No live run or transfer lineage');
    expect(Object.keys(localStorage)).toEqual([KEY]);
  });

  it.each(['Select all', 'I copied'])(
    'refuses stale fallback before %s even without a source notification',
    async (action) => {
      const { target } = render({
        writeText: async () => {
          throw new Error('denied');
        },
      });
      await prepare(target);
      consent(target);
      button(target, 'Copy full facilitator context').click();
      await settleUntil(() => target.querySelector('[data-scenario-context-fallback]') !== null);
      const changed = scenario();
      changed.meta.title = 'Changed synthetic source';
      localStorage.setItem(KEY, JSON.stringify(changed));
      button(target, action).click();
      flushSync();
      expect(target.querySelector('[data-scenario-context-fallback]')).toBeNull();
      expect(target.textContent).toContain('saved Scenario changed');
    }
  );

  it.each(['revoke', 'close', 'source-notification', 'source-without-notification'])(
    'refuses copy after %s during a protected confirmation',
    async (change) => {
      protect();
      const pending = deferred<boolean>();
      const decision = vi.fn(() => pending.promise);
      const copy = vi.fn(async (_text: string) => {});
      const observed = instrument();
      const { target, state } = render({
        createSession: observed.createSession,
        writeText: copy,
        confirmProtected: decision,
      });
      await prepare(target);
      consent(target);
      button(target, 'Copy full facilitator context').click();
      await settleUntil(() => decision.mock.calls.length === 1);
      if (change === 'revoke') consent(target, false);
      else if (change === 'close') {
        state.set('open', false);
        flushSync();
      } else {
        const changed = scenario();
        changed.meta.title = 'Changed while confirming';
        localStorage.setItem(KEY, JSON.stringify(changed));
        if (change === 'source-notification')
          window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
        flushSync();
      }
      pending.resolve(true);
      await vi.mocked(observed.sessions[0].copy).mock.results[0].value;
      flushSync();
      expect(copy).not.toHaveBeenCalled();
      expect(target.querySelector('[data-scenario-context-fallback]')).toBeNull();
      expect(target.querySelector('[data-scenario-context-disclosure]')).toBeNull();
    }
  );

  it.each(['Select all', 'I copied', 'Prepare locally again'])(
    'refuses old %s after a reactive selected-source switch before effects flush',
    async (action) => {
      const observed = instrument();
      const { target, selection } = render({
        createSession: observed.createSession,
        writeText: async () => {
          throw new Error('Clipboard denied');
        },
      });
      await prepare(target);
      consent(target);
      button(target, 'Copy full facilitator context').click();
      await settleUntil(() => target.querySelector('[data-scenario-context-fallback]') !== null);
      const originalSession = observed.sessions[0];
      const originalPackage = observed.packages[0];
      expect(originalSession.getFallback()).toEqual({
        ok: true,
        copyText: originalPackage.copyText,
        transferDigest: originalPackage.transferDigest,
      });
      const payload = target.querySelector<HTMLTextAreaElement>(
        '[aria-label="Exact full facilitator context"]'
      )!;
      expect(payload.value).toBe(originalPackage.copyText);
      const select = vi.spyOn(payload, 'select');
      const oldButton = button(target, action);
      const preparesBefore = vi.mocked(originalSession.prepare).mock.calls.length;
      vi.mocked(originalSession.getFallback).mockClear();
      vi.mocked(originalSession.invalidate).mockClear();
      const other = scenario();
      other.id = `${ID}-other`;
      other.meta.title = 'Other synthetic selection';
      localStorage.setItem(`cynario_scenario_${other.id}`, JSON.stringify(other));

      // Change a genuine reactive prop; invoke the still-mounted old control in
      // the same task, before the lifecycle effect can close the A session.
      selection.set('scenarioId', other.id);
      expect(observed.createSession).toHaveBeenCalledTimes(1);
      expect(originalSession.close).not.toHaveBeenCalled();
      oldButton.click();
      expect(select).not.toHaveBeenCalled();
      expect(originalSession.acknowledgeManualCopy).not.toHaveBeenCalled();
      expect(originalSession.getFallback).not.toHaveBeenCalled();
      expect(originalSession.prepare).toHaveBeenCalledTimes(preparesBefore);
      expect(originalSession.invalidate).not.toHaveBeenCalled();
      expect(originalSession.close).not.toHaveBeenCalled();
      flushSync();
      expect(originalSession.close).toHaveBeenCalledTimes(1);
      expect(observed.createSession).toHaveBeenLastCalledWith(other.id);
      expect(target.querySelector('[data-scenario-context-fallback]')).toBeNull();
      expect(observed.sessions[1].prepare).not.toHaveBeenCalled();
    }
  );

  it('rechecks selected source after focusing the manual textarea and before selecting its bytes', async () => {
    const observed = instrument();
    const { target, selection } = render({
      createSession: observed.createSession,
      writeText: async () => {
        throw new Error('Clipboard denied');
      },
    });
    await prepare(target);
    consent(target);
    button(target, 'Copy full facilitator context').click();
    await settleUntil(() => target.querySelector('[data-scenario-context-fallback]') !== null);
    const originalSession = observed.sessions[0];
    expect(originalSession.getFallback().ok).toBe(true);
    const payload = target.querySelector<HTMLTextAreaElement>(
      '[aria-label="Exact full facilitator context"]'
    )!;
    const select = vi.spyOn(payload, 'select');
    const other = scenario();
    other.id = `${ID}-focus-switch`;
    localStorage.setItem(`cynario_scenario_${other.id}`, JSON.stringify(other));
    payload.addEventListener('focus', () => selection.set('scenarioId', other.id), { once: true });
    button(target, 'Select all').click();
    expect(selection.get('scenarioId')).toBe(other.id);
    expect(select).not.toHaveBeenCalled();
    expect(originalSession.acknowledgeManualCopy).not.toHaveBeenCalled();
    flushSync();
    expect(target.querySelector('[data-scenario-context-fallback]')).toBeNull();
  });

  it('revokes idle fallback immediately and requires a new package and new consent', async () => {
    const observed = instrument();
    const { target } = render({
      createSession: observed.createSession,
      writeText: async () => {
        throw new Error('denied');
      },
    });
    await prepare(target);
    consent(target);
    button(target, 'Copy full facilitator context').click();
    await settleUntil(() => target.querySelector('[data-scenario-context-fallback]') !== null);
    const old = observed.packages[0];
    consent(target, false);
    expect(observed.sessions[0].invalidate).toHaveBeenCalled();
    expect(target.querySelector('textarea')).toBeNull();
    await prepare(target);
    expect(observed.packages[1]).not.toBe(old);
    expect(button(target, 'Copy full facilitator context').disabled).toBe(true);
  });

  it('closes pending preparation terminally and reopens a fresh inert session', async () => {
    const pending = deferred<void>();
    const sessions: FacilitatorScenarioContextSession[] = [];
    const createSession = (id: string) => {
      const real = createFacilitatorScenarioContextSession(id);
      const wrapped = {
        ...real,
        close: vi.fn(real.close),
        prepare: vi.fn(async () => {
          const result = await real.prepare();
          await pending.promise;
          return result;
        }),
      };
      sessions.push(wrapped);
      return wrapped;
    };
    const { target, state } = render({ createSession });
    button(target, 'Prepare locally').click();
    flushSync();
    state.set('open', false);
    flushSync();
    expect(sessions[0].close).toHaveBeenCalledTimes(1);
    pending.resolve();
    await vi.mocked(sessions[0].prepare).mock.results[0].value;
    flushSync();
    expect(target.querySelector('[data-scenario-context-disclosure]')).toBeNull();
    state.set('open', true);
    flushSync();
    expect(sessions).toHaveLength(2);
    expect(sessions[1].prepare).not.toHaveBeenCalled();
  });

  it.each([
    ['success', false],
    ['fallback', false],
    ['success', true],
    ['fallback', true],
  ] as const)(
    'retains active-dialog keyboard focus through pending clipboard and %s (overlapping confirmation: %s)',
    async (outcome, overlapping) => {
      protect();
      const pending = deferred<void>();
      const copy = vi.fn(async (_text: string) => {
        await pending.promise;
        if (outcome === 'fallback') throw new Error('Clipboard denied');
      });
      const { target } = render({ writeText: copy });
      mounted.push(mount(ConfirmDialog as never, { target }));
      await prepare(target);
      consent(target);
      const panel = target.querySelector<HTMLElement>('[data-facilitator-scenario-context]')!;
      const copyButton = button(target, 'Copy full facilitator context');
      copyButton.focus();
      // Native zero-detail activation models a keyboard-generated button click;
      // jsdom does not implement browser keydown-to-click default actions.
      copyButton.click();
      await settleUntil(() => target.querySelectorAll('[role="dialog"]').length === 2);
      const protectedDialog = [...target.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
        (element) => element !== panel
      )!;
      await settleUntil(() => protectedDialog.contains(document.activeElement));
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
      await settleUntil(
        () =>
          copy.mock.calls.length === 1 && target.querySelectorAll('[role="dialog"]').length === 1
      );
      expect(copyButton.disabled).toBe(true);
      expect(panel.inert).toBe(false);
      expect(panel.contains(document.activeElement)).toBe(true);
      vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
        () => [{ width: 44, height: 44 }] as unknown as DOMRectList
      );
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      );
      expect(panel.contains(document.activeElement)).toBe(true);
      let otherDecision: Promise<boolean> | null = null;
      let otherDialog: HTMLElement | null = null;
      if (overlapping) {
        otherDecision = confirmAction({
          title: 'Other synthetic confirmation',
          confirmLabel: 'Keep open',
        });
        await settleUntil(
          () => target.querySelector('[aria-label="Other synthetic confirmation"]') !== null
        );
        otherDialog = target.querySelector<HTMLElement>(
          '[aria-label="Other synthetic confirmation"]'
        )!;
        await settleUntil(() => otherDialog!.contains(document.activeElement));
      }
      pending.resolve();
      await settleUntil(() => !copyButton.disabled);
      if (otherDialog) {
        expect(panel.inert).toBe(true);
        expect(otherDialog.contains(document.activeElement)).toBe(true);
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
        expect(await otherDecision).toBe(false);
        await settleUntil(() => !panel.inert && panel.contains(document.activeElement));
      }
      expect(panel.contains(document.activeElement)).toBe(true);
      expect(target.querySelector('[data-scenario-context-fallback]') !== null).toBe(
        outcome === 'fallback'
      );
      expect(target.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
    }
  );

  it('uses native keyboard events for trap, Escape, return focus, and suspends for the existing protected dialog', async () => {
    protect();
    const copy = vi.fn(async (_text: string) => {});
    const { target, trigger } = render({ writeText: copy });
    mounted.push(mount(ConfirmDialog as never, { target }));
    const panel = target.querySelector<HTMLElement>('[data-facilitator-scenario-context]')!;
    await settleUntil(() => document.activeElement === panel);
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
      () => [{ width: 44, height: 44 }] as unknown as DOMRectList
    );
    const close = target.querySelector<HTMLButtonElement>(
      '[aria-label="Close facilitator context"]'
    )!;
    panel.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(close);
    close.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(button(target, 'Prepare locally'));
    await prepare(target);
    consent(target);
    button(target, 'Copy full facilitator context').click();
    await settleUntil(() => target.querySelectorAll('[role="dialog"]').length === 2);
    expect(target.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
    expect(panel.inert).toBe(true);
    expect(close.disabled).toBe(true);
    const protectedDialog = [...target.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
      (element) => element !== panel
    )!;
    await settleUntil(() => protectedDialog.contains(document.activeElement));
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    await settleUntil(() => !panel.inert && !close.disabled);
    expect(copy).not.toHaveBeenCalled();
    expect(panel.contains(document.activeElement)).toBe(true);
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    await settleUntil(() => target.querySelector('[data-facilitator-scenario-context]') === null);
    expect(document.activeElement).toBe(trigger);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    flushSync();
    expect(target.querySelector('[data-facilitator-scenario-context]')).toBeNull();
  });
});
