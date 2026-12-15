import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, tick } from 'svelte';
import { createClassComponent } from 'svelte/legacy';
import { get } from 'svelte/store';
import { settings, resetSettings } from '@/stores/settingsStore';
import { theme } from '@/stores/themeStore';
import ParticipantDisplayControl from './ParticipantDisplayControl.svelte';

let destroy: (() => void) | undefined;
async function render(
  activeMode: 'decision' | 'slides' | 'quiz',
  sceneId = 'scene-1',
  slideChoices = false
) {
  const target = document.createElement('div');
  document.body.append(target);
  const component = createClassComponent({
    component: ParticipantDisplayControl as never,
    target,
    props: { activeMode, allowRoom: true, scenarioId: 'scenario-1', sceneId, slideChoices },
  });
  destroy = () => component.$destroy();
  const trigger = target.querySelector<HTMLButtonElement>('button')!;
  expect(trigger.textContent?.trim()).toBe('View');
  trigger.click();
  await tick();
  const panel = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(panel.parentElement).toBe(document.body);
  return { component, target, trigger, panel };
}

const levelNames = () =>
  [...document.querySelectorAll('[data-view-level]')].map((b) => b.textContent?.trim());
const currentLevel = () =>
  document.querySelector('[data-view-level][aria-checked="true"]')?.textContent?.trim();
function level(label: string) {
  [...document.querySelectorAll<HTMLButtonElement>('[data-view-level]')]
    .find((b) => b.textContent?.trim() === label)!
    .click();
  flushSync();
}
const appliesLine = () => document.querySelector('[data-view-applies]')?.textContent?.trim();
const legendLabel = (f: Element) => f.querySelector('legend')?.firstChild?.textContent?.trim();
function group(label: string) {
  return [...document.querySelectorAll('fieldset')].find((f) => legendLabel(f) === label);
}
function selected(label: string) {
  return group(label)?.querySelector('[aria-pressed="true"]')?.textContent?.trim();
}
function choose(label: string, value: string) {
  const button = [...group(label)!.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === value
  )!;
  button.click();
  flushSync();
  expect(button.getAttribute(label === 'Appearance' ? 'aria-checked' : 'aria-pressed')).toBe(
    'true'
  );
}
const comfort = () => get(settings).participantComfort;
const cascade = () => get(settings).viewCascade;
const note = (label: string) => group(label)?.querySelector('[data-view-override]')?.textContent;
const resetToDefault = () =>
  group('Text size')?.parentElement?.querySelector<HTMLButtonElement>('[data-view-reset]');

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  );
  localStorage.clear();
  resetSettings();
  theme.set('system');
});
afterEach(() => {
  destroy?.();
  destroy = undefined;
  document.body.replaceChildren();
  resetSettings();
  localStorage.clear();
  theme.set('system');
  document.documentElement.classList.remove('dark');
  vi.unstubAllGlobals();
});

describe('standalone Player View', () => {
  it('starts in Wide and shows a Layout reset only for Standard', async () => {
    await render('decision');
    const reset = () =>
      document.querySelector<HTMLButtonElement>('[aria-label="Reset Layout to Wide"]');
    expect(selected('Layout')).toBe('Wide');
    expect(reset()).toBeNull();
    choose('Layout', 'Standard');
    expect(comfort()).toEqual({ v: 1, enabled: true, room: 'reading' });
    reset()!.click();
    await tick();
    expect(selected('Layout')).toBe('Wide');
    expect(document.activeElement?.textContent?.trim()).toBe('Wide');
    expect(reset()).toBeNull();
    expect(comfort()).toEqual({ v: 1, enabled: false });
  });

  it('edits and resets the live app appearance independently of layout and scene preferences', async () => {
    await render('decision');
    choose('Appearance', 'Dark');
    choose('Layout', 'Wide');
    choose('Choices', 'Cards');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('cynario_theme')).toBe('dark');
    expect(group('Width')).toBeUndefined();
    document.querySelector<HTMLButtonElement>('[aria-label="Reset Appearance to System"]')!.click();
    await tick();
    expect(get(theme)).toBe('system');
    expect(document.activeElement?.textContent?.trim()).toBe('System');
    expect(comfort()).toEqual({ v: 1, enabled: true, decision: { choiceLayout: 'cards' } });
    choose('Layout', 'Standard');
    expect(group('Width')).toBeDefined();
    expect(comfort()).toEqual({
      v: 1,
      enabled: true,
      room: 'reading',
      decision: { choiceLayout: 'cards' },
    });
  });

  it('keeps app slide colors selected across Wide to Standard to Wide', async () => {
    await render('slides');
    choose('Layout', 'Wide');
    choose('Slide colors', 'Use app colors');
    for (const layout of ['Standard', 'Wide']) {
      choose('Layout', layout);
      expect(
        group('Slide colors')?.querySelector('[aria-pressed="true"]')?.textContent?.trim()
      ).toBe('Use app colors');
    }
    choose('Slide colors', 'Use slide colors');
    expect(group('Layout')?.querySelector('[aria-pressed="true"]')?.textContent?.trim()).toBe(
      'Wide'
    );
  });

  it('opens on All scenes and offers the current type and This Scene', async () => {
    await render('decision');
    expect(levelNames()).toEqual(['All scenes', 'Decision scenes', 'This Scene']);
    expect(currentLevel()).toBe('All scenes');
    expect(group('Size')).toBeDefined();
    expect(group('Slide colors')).toBeUndefined();
    destroy?.();
    document.body.replaceChildren();
    await render('slides');
    expect(levelNames()).toEqual(['All scenes', 'Slide scenes', 'This Scene']);
    expect(group('Slide colors')).toBeDefined();
    expect(group('Size')).toBeUndefined();
  });

  it('writes Text size at the chosen level, marks lower overrides and resets a level', async () => {
    await render('slides');
    choose('Text size', 'Large');
    expect(cascade()).toEqual({ v: 1, all: { textSize: 'large' } });
    level('Slide scenes');
    expect(selected('Text size')).toBe('Large');
    expect(resetToDefault()).toBeNull();
    choose('Text size', 'Extra large');
    level('This Scene');
    choose('Text size', 'Standard');
    expect(cascade()?.slides).toEqual({ textSize: 'extra-large' });
    expect(cascade()?.scenes?.['scenario-1\u0000scene-1']).toMatchObject({ textSize: 'standard' });
    level('All scenes');
    expect(selected('Text size')).toBe('Large');
    expect(note('Text size')).toBe('Set for this Scene: Standard');
    level('This Scene');
    resetToDefault()!.focus();
    resetToDefault()!.click();
    await tick();
    expect(cascade()?.scenes).toBeUndefined();
    expect(selected('Text size')).toBe('Extra large');
    expect(document.activeElement?.textContent?.trim()).toBe('Extra large');
    expect(document.activeElement?.getAttribute('aria-pressed')).toBe('true');
    expect(resetToDefault()).toBeNull();
    expect(currentLevel()).toBe('This Scene');
    level('Slide scenes');
    resetToDefault()!.focus();
    resetToDefault()!.click();
    await tick();
    expect(document.activeElement?.textContent?.trim()).toBe('Large');
    expect(currentLevel()).toBe('Slide scenes');
    choose('Text size', 'Extra large');
    level('All scenes');
    expect(note('Text size')).toBe('Set for slides: Extra large');
    // Old comfort storage is left untouched by the cascade.
    expect(comfort()).toEqual({ v: 1, enabled: false });
  });

  it('restores focus to inherited choice text size at Scene and type scope', async () => {
    await render('slides', 'scene-1', true);
    choose('Text size', 'Large');
    level('Slide scenes');
    choose('Choice text size', 'Extra large');
    level('This Scene');
    choose('Choice text size', 'Standard');
    const resetChoice = () =>
      group('Choice text size')!.parentElement!.querySelector<HTMLButtonElement>(
        '[data-view-reset]'
      )!;
    resetChoice().focus();
    resetChoice().click();
    await tick();
    expect(selected('Choice text size')).toBe('Extra large');
    expect(document.activeElement?.textContent?.trim()).toBe('Extra large');
    expect(currentLevel()).toBe('This Scene');
    level('Slide scenes');
    resetChoice().focus();
    resetChoice().click();
    await tick();
    expect(selected('Choice text size')).toBe('Large');
    expect(document.activeElement?.textContent?.trim()).toBe('Large');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('keeps the frame help and offers Fit all for slides and decisions', async () => {
    const { panel } = await render('slides');
    expect(panel.textContent).toContain(
      'The slide keeps its 16:9 shape and grows to the largest size the window allows.'
    );
    choose('Slide size', 'Fit all');
    expect(panel.textContent).toContain(
      'The whole slide shrinks to fit the window, so nothing needs scrolling.'
    );
    expect(cascade()).toEqual({ v: 1, all: { slideSize: 'fit-all' } });
    document
      .querySelector<HTMLButtonElement>('[aria-label="Reset Slide size to Keep shape"]')!
      .click();
    await tick();
    expect(cascade()).toEqual({ v: 1 });
    destroy?.();
    document.body.replaceChildren();
    await render('decision');
    expect(selected('Size')).toBe('Normal');
    level('Decision scenes');
    choose('Size', 'Fit all');
    expect(cascade()).toEqual({ v: 1, decision: { decisionSize: 'fit-all' } });
  });

  it('shows only All scenes on other Scene types', async () => {
    await render('quiz');
    expect(levelNames()).toEqual(['All scenes']);
    expect(appliesLine()).toBe('These apply when a Slides or Decision scene is showing.');
  });

  it('keeps Choices, Width and Spacing in the comfort settings, hidden at This Scene', async () => {
    await render('decision');
    choose('Layout', 'Standard');
    choose('Width', 'Narrow');
    choose('Spacing', 'Compact');
    expect(comfort()).toEqual({
      v: 1,
      enabled: true,
      room: 'reading',
      decision: { width: 'narrow', density: 'compact' },
    });
    level('This Scene');
    expect(group('Width')).toBeUndefined();
    expect(group('Text size')).toBeDefined();
  });

  it('arrow keys move between levels and the menu reopens on All scenes', async () => {
    const { trigger, panel } = await render('slides');
    const first = document.querySelector<HTMLButtonElement>('[data-view-level="all"]')!;
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await tick();
    await tick();
    expect(currentLevel()).toBe('Slide scenes');
    expect(document.activeElement?.textContent?.trim()).toBe('Slide scenes');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await tick();
    expect(panel.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    await tick();
    expect(currentLevel()).toBe('All scenes');
  });
});
