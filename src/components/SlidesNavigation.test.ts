import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { parseDeck } from '@/lib/slides/parseDeck';
import SlidesNavigation from './SlidesNavigation.svelte';

const deck = parseDeck('# First\n\n--\n\n# Vertical\n\n---\n\n# Last');
const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];
function render(
  position = { horizontal: 0, vertical: 0 },
  disabled = false,
  source = deck,
  options: { progressOnly?: boolean; docked?: boolean; pageShortcuts?: boolean } = {}
) {
  const target = document.createElement('div');
  document.body.append(target);
  const onSelect = vi.fn();
  const component = mount(SlidesNavigation as never, {
    target,
    props: { deck: source, position, disabled, onSelect, ...options },
  });
  mounted.push({ component, target });
  flushSync();
  return { target, onSelect, nav: target.querySelector('nav')! };
}
afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await unmount(item.component);
    item.target.remove();
  }
});

describe('shared Player and Presenter slide navigation', () => {
  it('keeps linear Next distinct from Right and directional controls conditional on topology', () => {
    const { target, onSelect } = render();
    const button = (label: string) =>
      [...target.querySelectorAll('button')].find(
        (el) => el.textContent === label || el.getAttribute('aria-label') === label
      )!;
    button('Next slide').click();
    expect(onSelect).toHaveBeenLastCalledWith({ horizontal: 0, vertical: 1 });
    button('Slide right').click();
    expect(onSelect).toHaveBeenLastCalledWith({ horizontal: 1, vertical: 0 });
    expect(button('Previous slide').disabled).toBe(true);
    expect(button('Slide up').disabled).toBe(true);
    const linear = render(undefined, false, parseDeck('# One\n\n---\n\n# Two'));
    expect(linear.target.querySelector('[aria-label="Slide directions"]')).toBeNull();
  });
  it('uses focused Space/Shift+Space for linear order and arrows for topology', () => {
    const { nav, onSelect } = render({ horizontal: 0, vertical: 1 });
    nav.focus();
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onSelect).toHaveBeenLastCalledWith({ horizontal: 1, vertical: 0 });
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', shiftKey: true, bubbles: true }));
    expect(onSelect).toHaveBeenLastCalledWith({ horizontal: 0, vertical: 0 });
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(onSelect).toHaveBeenLastCalledWith({ horizontal: 0, vertical: 0 });
  });
  it('ignores repeats, composition, modifiers, interactive descendants, and open overlays', () => {
    const { nav, target, onSelect } = render();
    for (const extra of [
      { repeat: true },
      { isComposing: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ])
      nav.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, ...extra }));
    target
      .querySelector('button')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    const input = document.createElement('input');
    nav.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const dialog = document.createElement('dialog');
    dialog.open = true;
    target.append(dialog);
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('disables all commands while pending or locked and never exits the final surface', () => {
    const { target, nav, onSelect } = render({ horizontal: 0, vertical: 0 }, true);
    for (const button of target.querySelectorAll('button')) expect(button.disabled).toBe(true);
    nav.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
    const final = render({ horizontal: 1, vertical: 0 });
    final.nav.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(final.onSelect).not.toHaveBeenCalled();
    expect(
      [...final.target.querySelectorAll('button')].find(
        (button) => button.textContent === 'Next slide'
      )?.disabled
    ).toBe(true);
  });
});

const stackedDeck = (total: number) =>
  parseDeck(
    [
      '# First\n\n--\n\n# Detail',
      ...Array.from({ length: total - 2 }, (_, i) => `# Topic ${i + 3}`),
    ].join('\n\n---\n\n')
  );
const progressGrid = (target: HTMLElement) =>
  target.querySelector<HTMLElement>('[data-slide-progress-grid]')!;

describe('Quiet rail slide progress', () => {
  it('uses the existing segmented rail at eight surfaces and switches to a grid at nine', () => {
    const short = render(undefined, false, stackedDeck(8));
    expect(short.target.querySelectorAll('[data-slide-progress-bar] i')).toHaveLength(5);
    expect(short.target.querySelectorAll('[data-slide-progress-bar] i.active')).toHaveLength(1);
    expect(progressGrid(short.target)).toBeNull();
    const long = render({ horizontal: 0, vertical: 1 }, false, stackedDeck(9));
    expect(long.target.querySelector('[data-slide-progress-bar]')).toBeNull();
    const grid = progressGrid(long.target);
    expect(grid.getAttribute('aria-label')).toBe('Slide progress');
    expect(Array.from(grid.children, (col) => col.children.length)).toEqual([
      2, 1, 1, 1, 1, 1, 1, 1,
    ]);
    const cells = grid.querySelectorAll('button');
    expect(Array.from(cells, (cell) => cell.dataset.slideState)).toEqual([
      'seen',
      'current',
      ...Array(7).fill('ahead'),
    ]);
    expect(cells[1].getAttribute('aria-current')).toBe('step');
    expect(cells[1].getAttribute('aria-label')).toBe('Slide 2 of 9: Detail (current)');
    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  });

  it('moves focus within the grid without navigating, and activates the exact H/V cell', () => {
    const { target, onSelect } = render(undefined, false, stackedDeck(9), { pageShortcuts: true });
    const [first, detail, third] = progressGrid(target).querySelectorAll('button');
    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    );
    flushSync();
    expect(document.activeElement).toBe(detail);
    expect(target.querySelector('[data-slide-tooltip]')?.textContent).toBe('Slide 2 of 9: Detail');
    expect(onSelect).not.toHaveBeenCalled();
    detail.click();
    expect(onSelect).toHaveBeenLastCalledWith({ horizontal: 0, vertical: 1 });
    detail.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(third);
    third.click();
    expect(onSelect).toHaveBeenLastCalledWith({ horizontal: 1, vertical: 0 });
  });

  it('does not expose jump controls for locked or facilitated participants', () => {
    for (const options of [{ disabled: true }, { progressOnly: true }]) {
      const { target, onSelect } = render(undefined, options.disabled, stackedDeck(9), options);
      const grid = progressGrid(target);
      expect(grid.getAttribute('aria-hidden')).toBe('true');
      expect(grid.querySelectorAll('button')).toHaveLength(0);
      expect(grid.querySelectorAll('[data-slide-cell]')).toHaveLength(9);
      expect(target.querySelector('[aria-live]')?.textContent).toBe('Slide 1 of 9');
      grid
        .querySelector('[data-slide-cell="2"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(onSelect).not.toHaveBeenCalled();
      expect(target.querySelectorAll('button:not(:disabled)')).toHaveLength(0);
    }
  });

  it('uses view-only inline cells and a labelled picker trigger on touch', () => {
    const { target } = render(undefined, false, stackedDeck(9), { docked: true });
    const grid = progressGrid(target);
    expect(grid.getAttribute('aria-hidden')).toBe('true');
    expect(grid.querySelectorAll('button')).toHaveLength(0);
    expect(target.querySelector('[data-slide-picker-trigger]')?.getAttribute('aria-haspopup')).toBe(
      'dialog'
    );
    const long = render(undefined, false, stackedDeck(50), { docked: true });
    expect(progressGrid(long.target)).toBeNull();
    expect(long.target.querySelector('[data-slide-picker-trigger]')).not.toBeNull();
  });
});
