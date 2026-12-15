/** Synthetic data only. The Version field in Settings, Scenario details. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import BuilderSettingsSheet from './BuilderSettingsSheet.svelte';
import { currentScenario } from '@/stores/scenarioStore';
import { clearHistory, undo } from '@/stores/historyStore';
import type { Scenario } from '@/types/scenario';

let cleanup: (() => void) | null = null;

function fixture(contentVersion?: string): Scenario {
  return {
    id: 'scenario-details-settings',
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'Details settings',
      created: '2026-11-01T00:00:00.000Z',
      modified: '2026-11-28T00:00:00.000Z',
      ...(contentVersion ? { contentVersion } : {}),
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
    ],
    edges: [],
  };
}

function mountSheet(scenario: Scenario) {
  currentScenario.set(scenario);
  clearHistory();
  const target = document.createElement('div');
  document.body.appendChild(target);
  const sheet = mount(BuilderSettingsSheet as never, {
    target,
    props: {
      target: { kind: 'root' },
      requestNonce: 0,
      saveStatus: 'saved',
      pinnedId: null,
      positions: new Map(),
      onclose: vi.fn(),
      onreplaytour: vi.fn(),
      onpin: vi.fn(),
      onactivatepinned: vi.fn(),
    },
  });
  cleanup = () => unmount(sheet);
  flushSync();
  target.querySelector<HTMLButtonElement>('[data-settings-section="details"]')!.click();
  flushSync();
  return target;
}

function field(target: HTMLElement): HTMLInputElement {
  const input = target.querySelector<HTMLInputElement>('[data-scenario-content-version]');
  expect(input).not.toBeNull();
  return input!;
}

function commit(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = '';
  currentScenario.set(null);
});

describe('Scenario details: Version field', () => {
  it('is labelled Version with the hint, and saves cleaned text on change', () => {
    const target = mountSheet(fixture());
    const input = field(target);
    expect(target.querySelector('label[for="scenario-content-version"]')?.textContent).toBe(
      'Version'
    );
    expect(target.textContent).toContain('Optional, for example 1.2 or Spring 2027');
    expect(input.maxLength).toBe(40);
    commit(input, '  Spring   2027 ');
    expect(get(currentScenario)?.meta.contentVersion).toBe('Spring 2027');
    expect(input.value).toBe('Spring 2027');
  });

  it('shows the stored version, clears it when emptied, and undo restores it', () => {
    const target = mountSheet(fixture('1.2'));
    const input = field(target);
    expect(input.value).toBe('1.2');
    commit(input, '   ');
    expect(get(currentScenario)?.meta.contentVersion).toBeUndefined();
    expect(JSON.parse(JSON.stringify(get(currentScenario))).meta).not.toHaveProperty(
      'contentVersion'
    );
    undo();
    flushSync();
    expect(get(currentScenario)?.meta.contentVersion).toBe('1.2');
  });
});
