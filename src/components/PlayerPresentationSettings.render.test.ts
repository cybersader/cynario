import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import PlayerPresentationSettings from './PlayerPresentationSettings.svelte';
import { currentScenario, hasUnsavedChanges, newScenario } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';
import { resetSettings, settings, updateSetting } from '@/stores/settingsStore';
import {
  applyParticipantComfortPatch,
  resolveSlidesDisplayLayout,
} from '@/lib/presentation/presentationSettings';

let cleanup: (() => void) | null = null;

function mountSettings(): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(PlayerPresentationSettings as never, { target });
  cleanup = () => unmount(component);
  flushSync();
  return target;
}

function namedButton(root: ParentNode, name: string): HTMLButtonElement {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === name
  );
  expect(button).toBeTruthy();
  return button!;
}

beforeEach(() => {
  localStorage.clear();
  resetSettings();
  newScenario('Presentation settings');
  clearHistory();
  hasUnsavedChanges.set(false);
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  clearHistory();
  resetSettings();
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('PlayerPresentationSettings', () => {
  it('exposes stable focusable Scenario and Decision anchors with canonical headings', () => {
    const target = mountSettings();
    const scenario = target.querySelector<HTMLElement>('#scenario-presentation-settings')!;
    const decision = target.querySelector<HTMLElement>('#scenario-presentation-decision')!;

    expect(scenario.tabIndex).toBe(-1);
    expect(scenario.getAttribute('aria-labelledby')).toBe('scenario-presentation-heading');
    expect(target.querySelector('#scenario-presentation-heading')?.textContent?.trim()).toBe(
      'Scenario presentation'
    );
    expect(decision.tabIndex).toBe(-1);
    expect(decision.getAttribute('aria-labelledby')).toBe('scenario-presentation-decision-heading');
    expect(
      target.querySelector('#scenario-presentation-decision-heading')?.textContent?.trim()
    ).toBe('Decision defaults');
  });

  it('separates browser-local defaults and participant comfort from Scenario history', () => {
    const target = mountSettings();
    const browser = target.querySelector<HTMLElement>('[data-browser-presentation-defaults]')!;
    namedButton(browser, 'Narrow').click();
    flushSync();

    expect(get(settings).presentationDefaults).toEqual({
      decision: { v: 1, width: 'narrow' },
    });
    expect(get(historyStore).undoStack).toHaveLength(0);
    expect(get(currentScenario)?.settings?.presentation).toBeUndefined();

    const comfort = target.querySelector<HTMLElement>('[data-participant-comfort]')!;
    comfort.querySelector<HTMLInputElement>('input[role="switch"]')!.click();
    flushSync();
    namedButton(comfort, 'Compact').click();
    flushSync();

    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { density: 'compact' },
    });
    expect(get(historyStore).undoStack).toHaveLength(0);
  });

  it('keeps saved layout, slide colors, and frame when width or density changes or resets', () => {
    updateSetting(
      'participantComfort',
      applyParticipantComfortPatch(undefined, {
        room: 'reading',
        slideColors: 'app',
        slidesLayout: 'readable',
      })
    );
    const target = mountSettings();
    const comfort = target.querySelector<HTMLElement>('[data-participant-comfort]')!;
    namedButton(comfort, 'Compact').click();
    flushSync();

    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { density: 'compact' },
      room: 'reading',
      slideColors: 'app',
      slides: { layout: 'readable' },
    });
    expect(resolveSlidesDisplayLayout(get(settings).participantComfort)).toBe('readable');

    const reset = [...comfort.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.trim().startsWith('Reset to authored density')
    );
    expect(reset).toBeTruthy();
    reset!.click();
    flushSync();

    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      room: 'reading',
      slideColors: 'app',
      slides: { layout: 'readable' },
    });
    expect(resolveSlidesDisplayLayout(get(settings).participantComfort)).toBe('readable');
  });

  it('writes and resets one Scenario field as one undoable operation while pruning empty nesting', () => {
    const target = mountSettings();
    const scenario = target.querySelector<HTMLElement>('[data-scenario-presentation-defaults]')!;

    namedButton(scenario, 'Wide').click();
    flushSync();
    expect(get(currentScenario)?.settings?.presentation).toEqual({
      decision: { v: 1, width: 'wide' },
    });
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).undoStack[0]?.type).toBe('presentation:update');

    const reset = [...scenario.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.trim().startsWith('Reset to')
    );
    expect(reset?.textContent).toContain('product default');
    reset!.click();
    flushSync();

    expect(get(currentScenario)?.settings?.presentation).toBeUndefined();
    expect(get(historyStore).undoStack).toHaveLength(2);

    undo();
    expect(get(currentScenario)?.settings?.presentation).toEqual({
      decision: { v: 1, width: 'wide' },
    });
  });

  it('writes a Reading default without touching the Decision defaults', () => {
    const target = mountSettings();
    const reading = target.querySelector<HTMLElement>('#scenario-presentation-reading')!;
    namedButton(reading, 'Loose').click();
    flushSync();

    expect(get(currentScenario)?.settings?.presentation).toEqual({
      reading: { v: 1, spacing: 'loose' },
    });
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).undoStack[0]?.type).toBe('presentation:update');
  });

  it('stamps a preset as concrete values in a single undo step', () => {
    const target = mountSettings();
    const presets = target.querySelector<HTMLElement>('[data-presentation-presets]')!;
    presets.querySelector<HTMLButtonElement>('[data-presentation-preset="media-focus"]')!.click();
    flushSync();

    const stamped = get(currentScenario)?.settings?.presentation;
    expect(stamped?.media).toEqual({ v: 1, fit: 'contain', aspect: 'auto', height: 'tall' });
    expect(stamped?.reading).toEqual({
      v: 1,
      width: 'wide',
      textSize: 'default',
      spacing: 'tight',
    });
    expect(stamped?.decision).toEqual({
      v: 1,
      width: 'wide',
      density: 'compact',
      placement: 'docked',
    });
    // One transaction, not three separate operations the author must undo
    // three times.
    expect(get(historyStore).undoStack).toHaveLength(1);
    undo();
    expect(get(currentScenario)?.settings?.presentation).toBeUndefined();
  });

  it('carries the Scenario-wide Back default, which is allowed until turned off', () => {
    const target = mountSettings();
    const back = target.querySelector<HTMLElement>('[data-scenario-back-default]')!;
    const toggle = back.querySelector<HTMLInputElement>('input[role="switch"]')!;
    expect(toggle.checked).toBe(true);
    expect(get(currentScenario)?.settings?.allowBackNavigation).toBeUndefined();

    toggle.click();
    flushSync();
    expect(get(currentScenario)?.settings?.allowBackNavigation).toBe(false);
  });
});
