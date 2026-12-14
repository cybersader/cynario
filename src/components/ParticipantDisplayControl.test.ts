import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import { resetSettings, settings, updateSetting } from '@/stores/settingsStore';
import {
  PRESENTER_DISPLAY_STORAGE_KEY,
  readPresenterDisplay,
  updatePresenterDisplay,
} from '@/lib/presentation/presenterDisplay';
import ParticipantDisplayControl from './ParticipantDisplayControl.svelte';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function render(activeMode: 'decision' | 'slides' = 'decision'): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  mounted.push(mount(ParticipantDisplayControl as never, { target, props: { activeMode } }));
  flushSync();
  return target;
}

function clickPanelButton(group: 'Width' | 'Density' | 'Slides' | 'Choices', label: string): void {
  const fieldset = [...document.body.querySelectorAll<HTMLFieldSetElement>('fieldset')].find(
    (candidate) => candidate.querySelector('legend')?.textContent?.trim() === group
  );
  const button = [...(fieldset?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  expect(button).toBeTruthy();
  button!.click();
  flushSync();
}

beforeEach(() => {
  localStorage.clear();
  resetSettings();
});

afterEach(async () => {
  while (mounted.length > 0) await unmount(mounted.pop()!);
  document.body.innerHTML = '';
  localStorage.clear();
  resetSettings();
});

describe('ParticipantDisplayControl', () => {
  it('offers List by default and persists opt-in Cards independently of other Display choices', () => {
    const target = render();
    target.querySelector<HTMLButtonElement>('button')!.click();
    flushSync();
    const choices = [...document.body.querySelectorAll('fieldset')].find(
      (group) => group.querySelector('legend')?.textContent?.trim() === 'Choices'
    )!;
    expect(choices.querySelector('button[aria-pressed="true"]')?.textContent?.trim()).toBe('List');
    clickPanelButton('Choices', 'Cards');
    clickPanelButton('Width', 'Wide');
    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { choiceLayout: 'cards', width: 'wide' },
    });
    expect(
      JSON.parse(localStorage.getItem('cynario_settings')!).participantComfort.decision.choiceLayout
    ).toBe('cards');
    expect(document.body.textContent).toContain('not keyboard shortcuts');
    clickPanelButton('Choices', 'List');
    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'wide' },
    });
  });

  it('writes participant-owned browser-local width/density and resets each field independently', () => {
    const target = render();
    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Display'))!
      .click();
    flushSync();

    clickPanelButton('Width', 'Wide');
    clickPanelButton('Density', 'Compact');
    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'wide', density: 'compact' },
    });

    clickPanelButton('Width', 'Authored');
    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { density: 'compact' },
    });
    clickPanelButton('Density', 'Authored');
    expect(get(settings).participantComfort).toEqual({ v: 1, enabled: false });
  });

  it('keeps Decision controls disabled on Slides while offering the local Fit default', () => {
    const target = render('slides');
    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Display'))!
      .click();
    flushSync();

    const panel = document.body.querySelector<HTMLElement>('[data-runtime-display-panel]')!;
    expect(panel.textContent).toContain('currently apply to Decision Scenes');
    const groups = [...panel.querySelectorAll('fieldset')];
    expect(
      groups.find((group) => group.querySelector('legend')?.textContent?.trim() === 'Width')
        ?.disabled
    ).toBe(true);
    const slides = groups.find(
      (group) => group.querySelector('legend')?.textContent?.trim() === 'Slides'
    )!;
    expect(slides.disabled).toBe(false);
    expect(slides.querySelector('button[aria-pressed="true"]')?.textContent?.trim()).toBe(
      'Fit slide'
    );
    expect(get(settings).participantComfort).toEqual({ v: 1, enabled: false });
  });

  it('persists opt-in Readable independently and leaves Presenter tab preferences untouched', () => {
    const presenterBytes = JSON.stringify({ v: 1, decision: { width: 'narrow' } });
    sessionStorage.setItem(PRESENTER_DISPLAY_STORAGE_KEY, presenterBytes);
    updateSetting('participantComfort', { v: 1, enabled: true, decision: { width: 'wide' } });
    const target = render('slides');
    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Display'))!
      .click();
    flushSync();
    clickPanelButton('Slides', 'Readable');
    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'wide' },
      slides: { layout: 'readable' },
    });
    expect(JSON.parse(localStorage.getItem('cynario_settings')!).participantComfort.slides).toEqual(
      { layout: 'readable' }
    );
    clickPanelButton('Slides', 'Fit slide');
    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'wide' },
    });
    expect(sessionStorage.getItem(PRESENTER_DISPLAY_STORAGE_KEY)).toBe(presenterBytes);
    const before = JSON.stringify(get(settings).participantComfort);
    updatePresenterDisplay(sessionStorage, readPresenterDisplay(sessionStorage), {
      density: 'compact',
    });
    expect(JSON.stringify(get(settings).participantComfort)).toBe(before);
    expect(readPresenterDisplay(sessionStorage)).toEqual({
      v: 1,
      decision: { width: 'narrow', density: 'compact' },
    });
    sessionStorage.removeItem(PRESENTER_DISPLAY_STORAGE_KEY);
  });

  it('starts clean from disabled dormant state', () => {
    updateSetting('participantComfort', {
      v: 1,
      enabled: false,
      decision: { width: 'wide', density: 'relaxed' },
    });
    const target = render();
    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Display'))!
      .click();
    flushSync();
    clickPanelButton('Density', 'Compact');

    expect(get(settings).participantComfort).toEqual({
      v: 1,
      enabled: true,
      decision: { density: 'compact' },
    });
  });
});
