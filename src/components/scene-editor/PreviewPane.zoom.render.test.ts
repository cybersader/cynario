import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';
import PreviewPane from './PreviewPane.svelte';
import { createPlaygroundScenario } from '@/lib/playgroundScenario';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function fixture(mode: 'decision' | 'image' = 'decision'): Scenario {
  return {
    id: `preview-zoom-${mode}`,
    version: '3',
    startNodeId: 'scene',
    meta: {
      title: 'Preview zoom proof',
      created: '2026-09-03T00:00:00.000Z',
      modified: '2026-09-03T00:00:00.000Z',
    },
    settings: { presentation: { decision: { v: 1, width: 'wide' } } },
    nodes: [
      {
        id: 'scene',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Inspect this Scene',
          content: 'Long document prose remains vertically scrollable. '.repeat(30),
          sceneMode: mode,
          ...(mode === 'image'
            ? {
                image: {
                  v: 1 as const,
                  src: `asset:sha256-${'a'.repeat(64)}` as const,
                  accessibility: { kind: 'decorative' as const },
                },
              }
            : {}),
          outputs: [{ id: 'continue', type: 'button', label: 'Continue' }],
        },
      },
    ],
    edges: [],
  };
}

function render(value: Scenario, stage: 'authoring' | 'clean' = 'authoring'): HTMLElement {
  currentScenario.set(value);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(PreviewPane as never, {
    target,
    props: { nodeId: 'scene', stage },
  });
  flushSync();
  mounted.push({ component, target });
  return target;
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  const match = target.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(match).toBeTruthy();
  return match!;
}

function percent(target: HTMLElement): string {
  return target.querySelector('[data-preview-zoom-percent]')?.textContent?.trim() ?? '';
}

afterEach(async () => {
  while (mounted.length) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
  currentScenario.set(null);
  localStorage.clear();
  sessionStorage.clear();
});

describe('PreviewPane local inspection zoom', () => {
  it('renders accessible 44px controls, exact levels, Fit, Reset, and modifier-only wheel handling', async () => {
    const value = fixture();
    const before = structuredClone(value);
    const target = render(value);
    const scrollport = target.querySelector<HTMLElement>('[data-preview-scrollport]')!;
    const surface = target.querySelector<HTMLElement>('[data-preview-zoom-surface]')!;
    const storedBefore = {
      local: [...Array(localStorage.length)].map((_, index) => [
        localStorage.key(index),
        localStorage.getItem(localStorage.key(index) ?? ''),
      ]),
      session: [...Array(sessionStorage.length)].map((_, index) => [
        sessionStorage.key(index),
        sessionStorage.getItem(sessionStorage.key(index) ?? ''),
      ]),
    };
    const zoomOut = button(target, 'Zoom out');
    const zoomIn = button(target, 'Zoom in');
    const reset = button(target, 'Reset Preview zoom to 100%');
    const fit = button(target, 'Fit Preview');

    for (const control of [zoomOut, zoomIn]) {
      expect(control.className).toContain('min-h-11');
      expect(control.className).toContain('min-w-11');
    }
    expect(percent(target)).toBe('100%');
    expect(surface.style.transform).toBe('scale(1)');

    zoomIn.click();
    await tick();
    expect(percent(target)).toBe('125%');
    expect(surface.style.transform).toBe('scale(1.25)');
    expect(surface.getAttribute('data-preview-fit')).toBeNull();

    fit.click();
    await tick();
    expect(fit.getAttribute('aria-pressed')).toBe('true');
    expect(surface.getAttribute('data-preview-fit')).toBe('');

    zoomIn.click();
    await tick();
    expect(percent(target)).toBe('125%');
    expect(fit.getAttribute('aria-pressed')).toBe('false');

    reset.click();
    await tick();
    expect(percent(target)).toBe('100%');

    const ordinaryWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: -100,
    });
    scrollport.dispatchEvent(ordinaryWheel);
    await tick();
    expect(ordinaryWheel.defaultPrevented).toBe(false);
    expect(percent(target)).toBe('100%');

    const modifierWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -100,
      clientX: 40,
      clientY: 50,
    });
    scrollport.dispatchEvent(modifierWheel);
    await tick();
    expect(modifierWheel.defaultPrevented).toBe(true);
    expect(percent(target)).toBe('125%');

    expect(get(currentScenario)).toEqual(before);
    expect(
      [...Array(localStorage.length)].map((_, index) => [
        localStorage.key(index),
        localStorage.getItem(localStorage.key(index) ?? ''),
      ])
    ).toEqual(storedBefore.local);
    expect(
      [...Array(sessionStorage.length)].map((_, index) => [
        sessionStorage.key(index),
        sessionStorage.getItem(sessionStorage.key(index) ?? ''),
      ])
    ).toEqual(storedBefore.session);
  });

  it('keeps the actual unset Playground Image authoring at 100% while Clean remains zoomable', async () => {
    const playground = createPlaygroundScenario();
    const image = playground.nodes.find((node) => node.data.sceneMode === 'image')!;
    currentScenario.set(playground);

    const authoringTarget = document.createElement('div');
    document.body.appendChild(authoringTarget);
    const authoringComponent = mount(PreviewPane as never, {
      target: authoringTarget,
      props: { nodeId: image.id, stage: 'authoring' },
    });
    flushSync();
    mounted.push({ component: authoringComponent, target: authoringTarget });
    expect(percent(authoringTarget)).toBe('100%');
    expect(button(authoringTarget, 'Zoom in').disabled).toBe(true);

    const cleanTarget = document.createElement('div');
    document.body.appendChild(cleanTarget);
    const cleanComponent = mount(PreviewPane as never, {
      target: cleanTarget,
      props: { nodeId: image.id, stage: 'clean' },
    });
    flushSync();
    mounted.push({ component: cleanComponent, target: cleanTarget });
    expect(button(cleanTarget, 'Zoom in').disabled).toBe(false);
    button(cleanTarget, 'Zoom in').click();
    await tick();
    expect(percent(cleanTarget)).toBe('125%');
  });

  it('keeps interactive Image authoring at 100% while Clean remains zoomable', async () => {
    const authoring = render(fixture('image'));
    expect(percent(authoring)).toBe('100%');
    expect(button(authoring, 'Zoom out').disabled).toBe(true);
    expect(button(authoring, 'Zoom in').disabled).toBe(true);
    expect(button(authoring, 'Fit Preview').disabled).toBe(true);
    expect(authoring.textContent).toContain(
      'Image and Video authoring stays at 100%. Switch to Clean to inspect other zoom levels.'
    );
    expect(
      authoring
        .querySelector('[data-preview-zoom-surface]')
        ?.hasAttribute('data-preview-spatial-authoring-restricted')
    ).toBe(true);

    const clean = render(fixture('image'), 'clean');
    expect(button(clean, 'Zoom in').disabled).toBe(false);
    button(clean, 'Zoom in').click();
    await tick();
    expect(percent(clean)).toBe('125%');
    expect(
      clean
        .querySelector('[data-preview-zoom-surface]')
        ?.hasAttribute('data-preview-spatial-authoring-restricted')
    ).toBe(false);
  });
});
