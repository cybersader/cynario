import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync, tick } from 'svelte';
import { createClassComponent } from 'svelte/legacy';
import { get } from 'svelte/store';
import { settings, resetSettings, updateSetting } from '@/stores/settingsStore';
import { theme } from '@/stores/themeStore';
import {
  EMPTY_PREVIEW_VIEW,
  effectivePreviewView,
  previewViewStore,
} from '@/lib/presentation/previewView';
import { normalizeViewCascade, sceneKey } from '@/lib/presentation/viewCascade';
import PreviewViewControl from './PreviewViewControl.svelte';

const target = { type: 'slides' as const, scene: sceneKey('s1', 'n1') };
let destroy: (() => void) | undefined;

function view() {
  return effectivePreviewView(
    get(previewViewStore),
    normalizeViewCascade(get(settings).viewCascade),
    target
  );
}
async function render(sceneType: 'slides' | 'decision' | null = 'slides', screensAvailable = true) {
  const host = document.createElement('div');
  document.body.append(host);
  const component = createClassComponent({
    component: PreviewViewControl as never,
    target: host,
    props: { view: view(), sceneType, screensAvailable },
  });
  // The pane re-derives the view from the stores; mirror that here.
  const unsub = [
    previewViewStore.subscribe(() => component.$set({ view: view() })),
    settings.subscribe(() => component.$set({ view: view() })),
  ];
  destroy = () => {
    unsub.forEach((u) => u());
    component.$destroy();
  };
  host.querySelector<HTMLButtonElement>('[data-preview-view-trigger]')!.click();
  await tick();
  return document.body.querySelector<HTMLElement>('[data-preview-view-panel]')!;
}
const legend = (f: Element) => f.querySelector('legend')?.firstChild?.textContent?.trim();
const group = (label: string) =>
  [...document.querySelectorAll('fieldset')].find((f) => legend(f) === label);
function choose(label: string, value: string) {
  const button = [...group(label)!.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === value
  )!;
  button.click();
  flushSync();
}
const selected = (label: string) =>
  group(label)?.querySelector('[aria-pressed="true"]')?.textContent?.trim();

beforeEach(() => {
  resetSettings();
  theme.set('system');
  previewViewStore.set(EMPTY_PREVIEW_VIEW);
  updateSetting('viewCascade', { v: 1, all: { slideSize: 'readable', textSize: 'large' } });
});
afterEach(() => {
  destroy?.();
  destroy = undefined;
  document.body.innerHTML = '';
});

describe('PreviewViewControl', () => {
  it("opens on the Player's own settings for this Scene", async () => {
    await render();
    expect(selected('Slide size')).toBe('Fill page');
    expect(selected('Text size')).toBe('Large');
    expect(selected('Screen')).toBe('This pane');
    expect(document.body.textContent).toContain('Matches your Player settings.');
  });

  it('changes only the Preview, never the Player View settings or theme', async () => {
    const before = JSON.stringify(get(settings));
    await render();
    choose('Screen', 'Scaled laptop 1366x768');
    choose('Slide size', 'Fit all');
    choose('Text size', 'Extra large');
    choose('Slide colors', 'Use app colors');
    expect(get(previewViewStore)).toEqual({
      screen: 'scaled-laptop',
      appearance: null,
      values: { slideSize: 'fit-all', textSize: 'extra-large', slideColors: 'app' },
    });
    expect(JSON.stringify(get(settings))).toBe(before);
    expect(get(theme)).toBe('system');
    expect(selected('Slide size')).toBe('Fit all');
    expect(group('Slide size')?.querySelector('[data-view-override]')?.textContent).toBe(
      'Preview only'
    );
    expect(document.body.textContent).toContain('Differs from your Player settings.');
  });

  it('Appearance is Preview only', async () => {
    await render();
    const dark = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) =>
      b.textContent?.includes('Dark')
    )!;
    dark.click();
    flushSync();
    expect(get(previewViewStore).appearance).toBe('dark');
    expect(get(theme)).toBe('system');
  });

  it('Match Player clears Preview changes and keeps the screen', async () => {
    await render();
    choose('Screen', 'Projector 1920x1080');
    choose('Slide size', 'Keep shape');
    document.querySelector<HTMLButtonElement>('[data-preview-match-player]')!.click();
    flushSync();
    expect(get(previewViewStore)).toEqual({ screen: 'projector', appearance: null, values: {} });
    expect(selected('Slide size')).toBe('Fill page');
  });

  it('touch screens explain that Slide size does not apply', async () => {
    await render();
    choose('Screen', 'Phone');
    expect(group('Slide size')).toBeUndefined();
    expect(document.querySelector('[data-preview-touch-note]')?.textContent).toContain(
      'always keeps the slide shape'
    );
  });

  it('Decision scenes offer Size with Fit all and no slide settings', async () => {
    await render('decision');
    expect(group('Size')).toBeDefined();
    expect(group('Slide size')).toBeUndefined();
    choose('Size', 'Fit all');
    expect(get(previewViewStore).values.decisionSize).toBe('fit-all');
  });

  it('Image and Video scenes keep the pane and say how to see the Player', async () => {
    await render(null, false);
    expect(group('Screen')).toBeUndefined();
    expect(document.body.textContent).toContain('Use Test Scene');
  });
});
