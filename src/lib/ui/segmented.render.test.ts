/**
 * Segmented layout regressions.
 *
 * `layout` was added for the Runtime Display panel, where four Width options in
 * a 22rem popover get ~74.5px each in one row and clip their labels. It is an
 * OPT-IN: this file pins that the default keeps the exact well and option class
 * strings every other consumer (BuilderSettings, ScenarioFacilitationSettings,
 * DecisionPresentationControls, the marketplace mockup) already renders, and
 * that the opt-in changes only the column rule — never the control type, the
 * option order, or the aria-pressed semantics.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import Segmented from './Segmented.svelte';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

const OPTIONS = [
  { value: 'a', label: 'Authored' },
  { value: 'b', label: 'Narrow' },
  { value: 'c', label: 'Comfortable' },
  { value: 'd', label: 'Wide' },
];

function render(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const onchange = vi.fn();
  const component = mount(Segmented as never, {
    target,
    props: { value: 'a', options: OPTIONS, onchange, ...props },
  });
  mounted.push({ component, target });
  flushSync();
  const well = target.querySelector<HTMLElement>('[role="group"]')!;
  return { target, well, onchange, buttons: [...well.querySelectorAll('button')] };
}

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
});

describe('Segmented — default layout is unchanged for existing consumers', () => {
  it('renders the original single-row well class string and no inline style', () => {
    const { well } = render();
    expect(well.getAttribute('class')).toBe(
      'grid grid-flow-col auto-cols-fr gap-1 overflow-x-auto rounded-lg bg-inset p-1 '
    );
    expect(well.getAttribute('style')).toBeNull();
  });

  it('still appends a caller class and keeps the option classes', () => {
    const { well, buttons } = render({ class: 'mt-2' });
    expect(well.className).toContain('grid-flow-col');
    expect(well.className).toContain('mt-2');
    expect(buttons[0].className).toContain('min-h-11');
    expect(buttons[0].className).toContain('min-w-11');
    expect(buttons[0].className).not.toContain('break-words');
  });
});

describe('Segmented — fit layout wraps instead of squeezing', () => {
  it('replaces the fixed row with intrinsic columns at the requested minimum', () => {
    const { well } = render({ layout: 'fit', minItemRem: 8 });
    expect(well.getAttribute('style')).toBe(
      'grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));'
    );
    expect(well.className).toContain('grid');
    expect(well.className).toContain('min-w-0');
    // The one-row rule and its horizontal scroll are what clipped the labels.
    expect(well.className).not.toContain('grid-flow-col');
    expect(well.className).not.toContain('auto-cols-fr');
    expect(well.className).not.toContain('overflow-x-auto');
  });

  it('carries the per-group minimum through verbatim', () => {
    const { well } = render({ layout: 'fit', minItemRem: 5, options: OPTIONS.slice(0, 3) });
    expect(well.getAttribute('style')).toBe(
      'grid-template-columns: repeat(auto-fit, minmax(min(5rem, 100%), 1fr));'
    );
  });

  it('keeps label order, group role, pressed semantics and 44px targets', () => {
    const { well, buttons, onchange } = render({ layout: 'fit', value: 'c' });
    expect(well.getAttribute('role')).toBe('group');
    expect(well.querySelectorAll('[role="radio"], input[type="radio"]').length).toBe(0);
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      'Authored',
      'Narrow',
      'Comfortable',
      'Wide',
    ]);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'true',
      'false',
    ]);
    for (const button of buttons) {
      expect(button.className).toContain('min-h-11');
      expect(button.className).toContain('min-w-11');
      expect(button.className).toContain('break-words');
      expect(button.className).toContain('focus-visible:ring-accent');
    }
    expect(buttons[2].className).toContain('bg-surface');

    buttons[1].click();
    expect(onchange).toHaveBeenCalledWith('b');
  });

  it('still refuses to fire while disabled', () => {
    const { buttons, onchange } = render({ layout: 'fit', disabled: true });
    expect(buttons.every((b) => b.disabled)).toBe(true);
    buttons[1].click();
    expect(onchange).not.toHaveBeenCalled();
  });
});
