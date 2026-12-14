import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import RuntimeDisplayControl from './RuntimeDisplayControl.svelte';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function render(overrides: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const onWidthChange = vi.fn();
  const onDensityChange = vi.fn();
  const component = mount(RuntimeDisplayControl as never, {
    target,
    props: {
      width: null,
      density: null,
      onWidthChange,
      onDensityChange,
      effectCopy: 'Only this browser.',
      ...overrides,
    },
  });
  mounted.push({ component, target });
  flushSync();
  return { target, onWidthChange, onDensityChange };
}

function desktopTrigger(target: HTMLElement): HTMLButtonElement {
  return [...target.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.replace(/\s+/g, ' ').trim() === 'Aa Display'
  )!;
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync();
}

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
  document.body.innerHTML = '';
});

describe('RuntimeDisplayControl', () => {
  it('renders dedicated desktop and narrow triggers and portals a non-modal dialog', async () => {
    const { target, onWidthChange, onDensityChange } = render();
    const trigger = desktopTrigger(target);
    const narrow = target.querySelector<HTMLButtonElement>('button[aria-label="Display"]')!;

    expect(trigger.className).toContain('min-h-11');
    expect(narrow.className).toContain('h-11 w-11');
    trigger.click();
    await settle();

    const panel = document.body.querySelector<HTMLElement>('[data-runtime-display-panel]')!;
    expect(panel).toBeTruthy();
    expect(target.contains(panel)).toBe(false);
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.hasAttribute('aria-modal')).toBe(false);
    expect(panel.getAttribute('style')).toMatch(/(?:left|right):/);
    expect(Number.parseInt(panel.style.maxHeight, 10)).toBeLessThanOrEqual(window.innerHeight);
    expect(panel.textContent).toContain('Only this browser.');
    expect(panel.textContent?.toLowerCase()).not.toContain('placement');
    expect(
      [...panel.querySelectorAll<HTMLButtonElement>('button')].map((button) =>
        button.textContent?.trim()
      )
    ).toEqual(['×', 'Authored', 'Narrow', 'Comfortable', 'Wide', 'Authored', 'Compact', 'Relaxed']);

    [...panel.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Narrow')!
      .click();
    [...panel.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Compact')!
      .click();
    expect(onWidthChange).toHaveBeenCalledWith('narrow');
    expect(onDensityChange).toHaveBeenCalledWith('compact');
  });

  it('uses caller-owned baseline vocabulary and truthfully disables unsupported groups', async () => {
    const { target } = render({
      baselineLabel: 'Default',
      disabled: true,
      disabledCopy: 'Decision and Slides previews only.',
    });
    desktopTrigger(target).click();
    await settle();

    const panel = document.body.querySelector<HTMLElement>('[data-runtime-display-panel]')!;
    expect(panel.textContent).toContain('Default');
    expect(panel.textContent).not.toContain('Authored');
    expect(panel.textContent).toContain('Decision and Slides previews only.');
    expect(
      [...panel.querySelectorAll<HTMLButtonElement>('fieldset button')].every(
        (button) => button.disabled
      )
    ).toBe(true);
    const close = panel.querySelector<HTMLButtonElement>('button[aria-label="Close Display"]')!;
    expect(close.disabled).toBe(false);
    expect(document.activeElement).toBe(close);
  });

  it('restores trigger focus when Escape dismisses the panel', async () => {
    const { target } = render();
    const trigger = desktopTrigger(target);
    trigger.click();
    await settle();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    expect(document.body.querySelector('[data-runtime-display-panel]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it.each(['desktop', 'narrow'])(
    'closes with a labeled 44px button and restores the %s trigger',
    async (kind) => {
      const { target } = render({ disabled: true });
      const trigger =
        kind === 'desktop'
          ? desktopTrigger(target)
          : target.querySelector<HTMLButtonElement>('button[aria-label="Display"]')!;
      trigger.click();
      await settle();
      const close = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label="Close Display"]'
      )!;
      expect(close.type).toBe('button');
      expect(close.textContent?.trim()).toBe('×');
      expect(close.className).toContain('h-11 w-11');
      expect(close.className).toContain('focus-visible:ring-2');
      close.click();
      await settle();
      expect(document.body.querySelector('[data-runtime-display-panel]')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  );

  it('defaults to Fit and offers opt-in Readable independently of disabled Decision controls', async () => {
    const onSlidesLayoutChange = vi.fn();
    const { target, onWidthChange, onDensityChange } = render({
      disabled: true,
      onSlidesLayoutChange,
    });
    desktopTrigger(target).click();
    await settle();
    const panel = document.body.querySelector<HTMLElement>('[data-runtime-display-panel]')!;
    const readable = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Readable'
    )!;
    const fit = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Fit slide'
    )!;
    expect(fit.getAttribute('aria-pressed')).toBe('true');
    expect(readable.getAttribute('aria-pressed')).toBe('false');
    expect(readable.disabled).toBe(false);
    expect(panel.textContent).toContain('Fit slide is the default');
    readable.click();
    fit.click();
    expect(onSlidesLayoutChange.mock.calls).toEqual([['readable'], ['fit']]);
    expect(onWidthChange).not.toHaveBeenCalled();
    expect(onDensityChange).not.toHaveBeenCalled();
  });

  it('preserves normal focus progression when focus leaves the panel', async () => {
    const { target } = render();
    const trigger = desktopTrigger(target);
    const nextControl = document.createElement('button');
    document.body.appendChild(nextControl);
    trigger.click();
    await settle();

    nextControl.focus();
    await settle();

    expect(document.body.querySelector('[data-runtime-display-panel]')).toBeNull();
    expect(document.activeElement).toBe(nextControl);
  });

  it('lays the Width and Density groups out intrinsically, keeping button semantics', async () => {
    const { target } = render();
    desktopTrigger(target).click();
    await settle();

    const panel = document.body.querySelector<HTMLElement>('[data-runtime-display-panel]')!;
    const groups = [...panel.querySelectorAll<HTMLElement>('[role="group"]')];
    expect(groups.length).toBe(2);
    // Width asks for 8rem cells, Density for 5rem — intrinsic columns, so four
    // Width labels wrap to readable rows instead of sharing one squeezed row.
    expect(groups[0].getAttribute('style')).toBe(
      'grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));'
    );
    expect(groups[1].getAttribute('style')).toBe(
      'grid-template-columns: repeat(auto-fit, minmax(min(5rem, 100%), 1fr));'
    );
    for (const group of groups) {
      expect(group.className).not.toContain('grid-flow-col');
      expect(group.className).not.toContain('overflow-x-auto');
    }
    // still buttons in a group — not radios
    expect(panel.querySelectorAll('[role="radio"], input[type="radio"]').length).toBe(0);
    expect(
      [...panel.querySelectorAll('fieldset button')].every((button) =>
        button.hasAttribute('aria-pressed')
      )
    ).toBe(true);
  });

  it('re-places the panel off its real rendered box so it cannot overrun the viewport', async () => {
    // The measured mobile case: 390px viewport at 150% browser text, where the
    // panel's rem-sized box resolves to 366px — wider than the 352px literal the
    // first pass predicts. Positioned off the prediction the panel landed at
    // x=30 (right=396, 6px past the edge); off the real box it must fit.
    const innerWidth = window.innerWidth;
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
    const realRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const box = this.hasAttribute('data-runtime-display-panel')
        ? { top: 98, left: 16, right: 382, bottom: 836, width: 366, height: 738 }
        : { top: 32, left: 300, right: 366, bottom: 98, width: 66, height: 66 };
      return { x: box.left, y: box.top, ...box, toJSON: () => box } as DOMRect;
    };

    try {
      const { target } = render();
      desktopTrigger(target).click();
      await settle();

      const panel = document.body.querySelector<HTMLElement>('[data-runtime-display-panel]')!;
      const left = Number.parseFloat(panel.style.left || 'NaN');
      const right = Number.parseFloat(panel.style.right || 'NaN');
      const panelLeft = Number.isNaN(left) ? window.innerWidth - right - 366 : left;
      expect(panelLeft).toBeGreaterThanOrEqual(8);
      expect(panelLeft + 366).toBeLessThanOrEqual(window.innerWidth);
      // vertical containment: the clamp keeps the panel above the viewport floor
      const top = Number.parseFloat(panel.style.top || 'NaN');
      expect(top + Number.parseFloat(panel.style.maxHeight)).toBeLessThanOrEqual(
        window.innerHeight
      );
    } finally {
      HTMLElement.prototype.getBoundingClientRect = realRect;
      Object.defineProperty(window, 'innerWidth', { value: innerWidth, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: innerHeight, configurable: true });
    }
  });

  it('does not restore trigger focus after an outside click', async () => {
    const { target } = render();
    const trigger = desktopTrigger(target);
    const triggerFocus = vi.spyOn(trigger, 'focus');
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    trigger.click();
    await settle();

    outside.click();
    await settle();

    expect(document.body.querySelector('[data-runtime-display-panel]')).toBeNull();
    expect(triggerFocus).not.toHaveBeenCalled();
  });
});
