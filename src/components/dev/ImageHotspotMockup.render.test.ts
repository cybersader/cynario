import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import ImageHotspotMockup from './ImageHotspotMockup.svelte';

class TestResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver ??= TestResizeObserver as unknown as typeof ResizeObserver;

let cleanup: (() => void) | null = null;

function render(): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ImageHotspotMockup as never, { target });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function control(target: HTMLElement, key: string, label: string): HTMLButtonElement {
  const group = target.querySelector<HTMLElement>(`[data-mock-control="${key}"]`);
  const button = [...(group?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  expect(button).not.toBeUndefined();
  return button!;
}

function changeSelect(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

function changeNumber(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('ImageHotspotMockup', () => {
  it('renders the explicit harness and keeps stage/card selection synchronized', () => {
    const target = render();

    expect(target.querySelector('[data-mock-harness]')).not.toBeNull();
    expect(target.querySelector('[data-mock-primitive-contract]')?.textContent).toContain(
      'ordinary Output activation'
    );
    expect(target.querySelector('[data-mock-primitive-contract]')?.textContent).toContain(
      'Rules + Effects'
    );
    expect(target.querySelector('[data-mock-region-card="region-search"]')).not.toBeNull();
    expect(target.querySelector('[data-mock-region-card="region-source"]')?.textContent).toContain(
      'Needs path'
    );
    expect(target.querySelector('[data-mock-region-card="region-play"]')?.textContent).toContain(
      'Rule-gated'
    );
    expect(target.querySelector('[data-mock-region-card="region-search"]')?.textContent).toContain(
      'Set inspectedSender = true'
    );

    target.querySelector<HTMLButtonElement>('[data-mock-region-hotspot="region-source"]')!.click();
    flushSync();

    expect(
      target.querySelector('[data-mock-region-card="region-source"]')?.getAttribute('data-selected')
    ).toBe('true');
    expect(
      target.querySelector('[data-mock-region-card="region-search"]')?.getAttribute('data-selected')
    ).toBe('false');
  });

  it('updates rectangle geometry numerically and creates one selected region by drawing', () => {
    const target = render();
    const hotspot = target.querySelector<HTMLElement>(
      '[data-mock-region-hotspot="region-search"]'
    )!;
    const xInput = target.querySelector<HTMLInputElement>(
      '[data-mock-geometry="region-search-x"]'
    )!;

    changeNumber(xInput, '40');
    expect(hotspot.style.left).toBe('40%');

    control(target, 'shapes', 'Rectangle only').click();
    control(target, 'surface', 'Authoring').click();
    const draw = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Draw rect'
    )!;
    draw.click();
    flushSync();

    const stage = target.querySelector<HTMLElement>('[data-mock-stage]')!;
    stage.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1000,
        bottom: 500,
        width: 1000,
        height: 500,
        toJSON: () => ({}),
      }) as DOMRect;

    stage.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100 })
    );
    stage.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 350, clientY: 250 })
    );
    stage.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 350, clientY: 250 }));
    flushSync();

    const newCard = target.querySelector('[data-mock-region-card="region-5"]');
    expect(newCard).not.toBeNull();
    expect(newCard?.getAttribute('data-selected')).toBe('true');
    expect(target.querySelector('[data-mock-region-hotspot="region-5"]')).not.toBeNull();
    expect(target.querySelector('[data-mock-draft-region]')).toBeNull();
  });

  it('lets inline Output and Paths + Rules views edit the same local Output', () => {
    const target = render();
    target.querySelector<HTMLButtonElement>('[data-mock-region-hotspot="region-source"]')!.click();
    flushSync();

    expect(
      target.querySelector('[data-mock-inline-output="region-source"]')?.textContent
    ).toContain('Add 5 insight points');
    const inline = target.querySelector<HTMLSelectElement>(
      '[data-mock-inline-target="region-source"]'
    )!;
    changeSelect(inline, 'report');
    expect(target.querySelector('[data-mock-region-card="region-source"]')?.textContent).toContain(
      'Report the message'
    );

    control(target, 'routing', 'Paths + Rules').click();
    flushSync();
    expect(target.querySelector('[data-mock-shared-output-summary]')?.textContent).toContain(
      'Set sourceChecked = true'
    );
    const paths = target.querySelector<HTMLSelectElement>(
      '[data-mock-paths-target="region-source"]'
    )!;
    expect(paths.value).toBe('report');
    changeSelect(paths, 'open');
    expect(target.querySelector('[data-mock-region-card="region-source"]')?.textContent).toContain(
      'Open the attachment'
    );
  });

  it('shows honest ordinary-choice fallback and reset restores the seeded baseline', () => {
    const target = render();
    control(target, 'surface', 'Fake Player').click();
    control(target, 'image', 'Missing').click();
    flushSync();

    expect(target.querySelector('[data-mock-player-fallback]')).not.toBeNull();
    const wired = target.querySelector<HTMLButtonElement>(
      '[data-mock-fallback-choice="region-search"]'
    )!;
    const unwired = target.querySelector<HTMLButtonElement>(
      '[data-mock-fallback-choice="region-source"]'
    )!;
    const disabled = target.querySelector<HTMLButtonElement>(
      '[data-mock-fallback-choice="region-play"]'
    )!;
    expect(wired.disabled).toBe(false);
    expect(unwired.disabled).toBe(true);
    expect(disabled.disabled).toBe(true);

    wired.click();
    flushSync();
    expect(target.querySelector('[data-mock-player-status]')?.textContent).toContain(
      'activate the ordinary Output'
    );
    expect(target.querySelector('[data-mock-player-status]')?.textContent).toContain(
      'Set inspectedSender = true'
    );
    expect(target.querySelector('[data-mock-player-status]')?.textContent).toContain(
      'Inspect the sender'
    );

    target.querySelector<HTMLButtonElement>('[data-mock-reset]')!.click();
    flushSync();
    expect(target.querySelector('[data-mock-player-fallback]')).toBeNull();
    expect(target.querySelector('[data-mock-region-card="region-search"]')).not.toBeNull();
    expect(target.querySelectorAll('[data-mock-region-card]')).toHaveLength(4);
    expect(control(target, 'workspace', 'Focused stage').getAttribute('aria-pressed')).toBe('true');
  });
});
