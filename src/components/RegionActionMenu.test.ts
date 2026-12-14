import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { regionActionMenu, openRegionActionMenu } from '@/lib/spatial/regionActions';
import RegionActionMenu from './RegionActionMenu.svelte';

let cleanup: (() => void) | null = null;

async function renderOpenMenu() {
  const trigger = document.createElement('button');
  trigger.textContent = 'Region';
  document.body.appendChild(trigger);
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
    x: 40,
    y: 50,
    left: 40,
    top: 50,
    right: 84,
    bottom: 94,
    width: 44,
    height: 44,
    toJSON: () => ({}),
  });
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(RegionActionMenu as never, { target });
  openRegionActionMenu({ nodeId: 'image', outputId: 'region', mediaKind: 'image' }, trigger);
  flushSync();
  await tick();
  await Promise.resolve();
  flushSync();
  cleanup = () => {
    unmount(component);
    trigger.remove();
    target.remove();
    regionActionMenu.set(null);
  };
  return { trigger, menu: document.querySelector<HTMLElement>('[data-region-action-menu]')! };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  regionActionMenu.set(null);
  vi.restoreAllMocks();
});

describe('RegionActionMenu', () => {
  it('portals an ordered accessible menu and supports roving keyboard focus', async () => {
    const focus = vi.spyOn(HTMLButtonElement.prototype, 'focus');
    const { menu } = await renderOpenMenu();
    expect(menu.parentElement).toBe(document.body);
    expect(menu.getAttribute('role')).toBe('menu');
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['Edit', 'Duplicate', 'Delete']);
    expect(items.map((item) => item.tabIndex)).toEqual([0, -1, -1]);
    expect(document.activeElement).toBe(items[0]);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });

    items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(items[2]);
    items[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(items[0]);
  });

  it('ignores opening-frame scroll residue but dismisses a later outer scroll', async () => {
    await renderOpenMenu();

    document.dispatchEvent(new Event('scroll'));
    flushSync();
    expect(document.querySelector('[data-region-action-menu]')).not.toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 60));
    document.dispatchEvent(new Event('scroll'));
    flushSync();
    expect(document.querySelector('[data-region-action-menu]')).toBeNull();
  });

  it('dismisses on Tab instead of leaving a stale portaled menu open', async () => {
    const { trigger, menu } = await renderOpenMenu();
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    flushSync();
    expect(document.querySelector('[data-region-action-menu]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Escape and restores focus to the invoking region', async () => {
    const { trigger, menu } = await renderOpenMenu();
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    flushSync();
    expect(document.querySelector('[data-region-action-menu]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
