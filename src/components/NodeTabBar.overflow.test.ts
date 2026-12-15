/**
 * Scene-tab overflow — three behaviours behind a Lab setting (owner, 2026-08-17:
 * "let's try like three different behaviors and leave it in the settings and then
 * if I figure out I like one the best then I'll consolidate later").
 *
 * The invariant that motivated the work: NO open tab may become unreachable. The
 * strip used to scroll with a hidden scrollbar, which made clipped tabs
 * unreachable on a plain mouse — the same failure the mode bar and lens strip hit.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import NodeTabBar from './NodeTabBar.svelte';
import { SCENE_TAB_OVERFLOW_MODES, normalizeSceneTabOverflowMode } from '@/stores/settingsStore';

const TABS = [
  { id: 'a', title: 'Alpha', color: '#f00', pinned: true },
  { id: 'b', title: 'Bravo', color: '#0f0', pinned: false },
  { id: 'c', title: 'Charlie', color: '#00f', pinned: true },
];

let cleanup: (() => void) | null = null;
function mountBar(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(NodeTabBar as never, {
    target,
    props: {
      tabs: TABS,
      activeId: 'b',
      onSelect: () => {},
      onClose: () => {},
      onPin: () => {},
      onCanvas: () => {},
      ...props,
    },
  });
  flushSync();
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  return target;
}
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

const strip = (t: HTMLElement) => t.querySelector<HTMLElement>('[role="tablist"]')!;
const menuTrigger = (t: HTMLElement) =>
  t.querySelector<HTMLButtonElement>('[aria-label="List all open tabs"]');

describe('the setting', () => {
  it('defaults to the field convention, not to wrapping', () => {
    // Read through the normalizer rather than exporting the private
    // `defaultSettings` just for a test — an absent value resolves to the default,
    // which is the same fact via the public surface.
    //
    // Wrapping is what the owner asked to FEEL; it is not what editors do,
    // because the tab set is unbounded and wrapping can eat the workspace.
    expect(normalizeSceneTabOverflowMode(undefined)).toBe('scroll-menu');
  });

  it('normalizes junk from an old stored blob back to the default', () => {
    for (const bad of ['nonsense', 42, null, undefined, {}]) {
      expect(normalizeSceneTabOverflowMode(bad)).toBe('scroll-menu');
    }
    for (const good of SCENE_TAB_OVERFLOW_MODES) {
      expect(normalizeSceneTabOverflowMode(good)).toBe(good);
    }
  });
});

describe('the three behaviours are actually different', () => {
  it('scroll-menu keeps one row and offers the menu', () => {
    const t = mountBar({ overflowMode: 'scroll-menu' });
    expect(strip(t).className).toContain('overflow-x-auto');
    expect(strip(t).className).not.toContain('flex-wrap');
    expect(menuTrigger(t)).not.toBeNull();
  });

  it('wrap grows rows and needs no menu — nothing is ever clipped', () => {
    const t = mountBar({ overflowMode: 'wrap' });
    expect(strip(t).className).toContain('flex-wrap');
    expect(strip(t).className).not.toContain('overflow-x-auto');
    expect(menuTrigger(t)).toBeNull();
  });

  it('shrink lets tabs compress instead of holding their width', () => {
    const t = mountBar({ overflowMode: 'shrink' });
    const tab = [...t.querySelectorAll<HTMLElement>('[role="presentation"]')][0];
    expect(tab.className).toContain('shrink');
    expect(tab.className).not.toContain('shrink-0');
  });
});

describe('reachability — the reason this exists', () => {
  it('lists EVERY open tab plus Canvas in the menu', () => {
    const t = mountBar({ overflowMode: 'scroll-menu' });
    menuTrigger(t)!.click();
    flushSync();
    const labels = [...t.querySelectorAll('[role="menuitemradio"]')].map((n) =>
      n.textContent?.trim()
    );
    expect(labels).toEqual(['Canvas', 'Alpha', 'Bravo', 'Charlie']);
  });

  it('the menu trigger sits OUTSIDE the scrollport, so it cannot scroll away', () => {
    const t = mountBar({ overflowMode: 'scroll-menu' });
    expect(strip(t).contains(menuTrigger(t))).toBe(false);
  });

  it('selecting from the menu activates that tab and closes the menu', () => {
    const onSelect = vi.fn();
    const t = mountBar({ overflowMode: 'scroll-menu', onSelect });
    menuTrigger(t)!.click();
    flushSync();
    const charlie = [...t.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(
      (n) => n.textContent?.trim() === 'Charlie'
    )!;
    charlie.click();
    flushSync();
    expect(onSelect).toHaveBeenCalledWith('c');
    expect(t.querySelector('[role="menu"]')).toBeNull();
  });

  it('marks the active tab in the menu so it is not just a flat list', () => {
    const t = mountBar({ overflowMode: 'scroll-menu', activeId: 'b' });
    menuTrigger(t)!.click();
    flushSync();
    const checked = [...t.querySelectorAll('[role="menuitemradio"]')].filter(
      (n) => n.getAttribute('aria-checked') === 'true'
    );
    expect(checked).toHaveLength(1);
    expect(checked[0].textContent?.trim()).toBe('Bravo');
  });
});

describe('the existing tab contract survives all three modes', () => {
  it('keeps the tablist, its label, Canvas and every close control', () => {
    for (const mode of SCENE_TAB_OVERFLOW_MODES) {
      const t = mountBar({ overflowMode: mode });
      expect(strip(t).getAttribute('aria-label')).toBe('Open nodes');
      expect([...t.querySelectorAll('[role="tab"]')].length).toBe(TABS.length + 1); // + Canvas
      for (const tab of TABS) {
        expect(t.querySelector(`[aria-label="Close ${tab.title}"]`)).not.toBeNull();
      }
      cleanup?.();
      cleanup = null;
    }
  });

  it('never gives the menu trigger a tab role — it is not a fifth tab', () => {
    const t = mountBar({ overflowMode: 'scroll-menu' });
    expect(menuTrigger(t)!.getAttribute('role')).toBeNull();
  });
});
