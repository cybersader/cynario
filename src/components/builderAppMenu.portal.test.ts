/**
 * BuilderAppMenu PORTAL tests — the app-menu dropdown (Cynario mark + chevron)
 * rides the shared popoverPortal machinery. The old `absolute`-in-parent panel
 * opened correctly on the Canvas page but was shoved BEHIND the content on
 * non-Canvas routes (the Scene/markup editor), whose panes create a stacking
 * context a higher `z-` on the child can't escape. Portaling the panel to
 * document.body with FIXED positioning lifts it above the app regardless of any
 * ancestor stacking context. It must:
 *   • portal out of an overflow-hidden host subtree to body, fixed,
 *   • close on Escape / outer scroll / resize / click-outside — while a click
 *     INSIDE the portaled panel counts as inside,
 *   • keep the navigation/action callbacks intact from the portaled panel.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { __setDeployConfigForTest } from '@/lib/deployConfig';
import { mount, unmount, flushSync, tick } from 'svelte';
import BuilderAppMenu from './BuilderAppMenu.svelte';
import { buildIssueUrl } from '@/lib/issueLink';
import { fullVersion } from '@/lib/version';

beforeEach(() => __setDeployConfigForTest(null));
let cleanup: (() => void) | null = null;

function mountMenu(props: Record<string, unknown> = {}) {
  // The host simulates the editor column that trapped the old absolute panel:
  // a narrow overflow-hidden box the portaled panel must escape.
  const host = document.createElement('div');
  host.style.overflow = 'hidden';
  host.style.width = '240px';
  document.body.appendChild(host);
  const calls: Record<string, number> = {};
  const bump = (k: string) => () => (calls[k] = (calls[k] ?? 0) + 1);
  const comp = mount(BuilderAppMenu as never, {
    target: host,
    props: {
      onNavigateScenarios: bump('scenarios'),
      onNavigateMarketplace: bump('marketplace'),
      onExport: bump('export'),
      onExportLms: bump('exportLms'),
      onExportAiEditKit: bump('aiEditKit'),
      onApplyAiChanges: bump('aiChanges'),
      onCommandPalette: bump('palette'),
      onToggleVariables: bump('variables'),
      onToggleSettings: bump('settings'),
      ...props,
    },
  });
  flushSync();
  cleanup = () => {
    unmount(comp);
    host.remove();
  };
  return { host, calls };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const trigger = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
const panel = () => document.querySelector<HTMLElement>('body > [role="menu"]');

/** A trigger rect with sensible defaults (jsdom's own rects are all zeros). */
function rect(over: Partial<DOMRect> = {}): DOMRect {
  return {
    top: 8,
    bottom: 32,
    left: 8,
    right: 40,
    width: 32,
    height: 24,
    x: 8,
    y: 8,
    toJSON: () => ({}),
    ...over,
  } as DOMRect;
}

/** Mock the trigger's rect, then open the menu. */
function open(host: HTMLElement, r: DOMRect = rect()) {
  const btn = trigger(host);
  vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue(r);
  btn.click();
  flushSync();
}

describe('BuilderAppMenu — the dropdown is PORTALED to document.body', () => {
  it('hides issue links on internal deployments while retaining Send feedback', async () => {
    __setDeployConfigForTest({ telemetry: { issueUrl: null } });
    const { host } = mountMenu();
    await tick();
    open(host);
    const footer = panel()!.querySelector<HTMLElement>('[data-builder-app-menu-footer]')!;
    expect(footer.querySelector('a')).toBeNull();
    expect(footer.textContent).toContain('Send feedback');
  });
  it('escapes the overflow-hidden host to body, fixed, left-anchored under the trigger', () => {
    const { host } = mountMenu();
    open(host);

    const p = panel();
    expect(p).toBeTruthy();
    expect(p!.parentElement).toBe(document.body); // lifted to body
    expect(host.contains(p!)).toBe(false); // escaped the stacking-context host
    expect(p!.className).toContain('fixed');
    const style = p!.getAttribute('style') ?? '';
    expect(style).toContain('left:'); // top-left, plenty of room → downward
    expect(style).toContain('top:');
    expect(trigger(host).getAttribute('aria-expanded')).toBe('true');
  });

  it('Escape / an outer scroll / a resize close the menu (its own scroll does not)', () => {
    const { host } = mountMenu();
    open(host);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    flushSync();
    expect(panel()).toBeNull();

    open(host);
    panel()!.dispatchEvent(new Event('scroll')); // the panel's own scroll
    flushSync();
    expect(panel()).toBeTruthy();
    document.dispatchEvent(new Event('scroll')); // any outer scroll container
    flushSync();
    expect(panel()).toBeNull();

    open(host);
    window.dispatchEvent(new Event('resize'));
    flushSync();
    expect(panel()).toBeNull();
  });

  it('click-outside closes, but a click INSIDE the portaled panel counts as inside', async () => {
    const { host } = mountMenu();
    open(host);
    // the outside-click listener binds a tick after open (deferred by design)
    await new Promise((r) => setTimeout(r, 1));

    panel()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
    expect(panel()).toBeTruthy(); // portaled ≠ outside

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
    expect(panel()).toBeNull();
  });

  it('groups two readable feedback text links above version and freshness, not as action rows', async () => {
    const { host, calls } = mountMenu();
    await tick();
    open(host);

    const about = panel()!.querySelector<HTMLAnchorElement>('a[href="/about"]')!;
    const footer = panel()!.querySelector<HTMLElement>('[data-builder-app-menu-footer]')!;
    expect(about.nextElementSibling).toBe(footer);
    expect(footer.getAttribute('role')).toBe('group');
    expect(footer.getAttribute('aria-label')).toBe('Feedback and app information');
    expect(footer.querySelector('.menu-version')?.textContent).toBe(`Cynario ${fullVersion}`);
    expect(footer.querySelector('[data-app-freshness]')).toBeTruthy();
    const links = [...footer.querySelectorAll<HTMLAnchorElement>('a')];
    expect(links).toHaveLength(2);
    for (const [index, form] of (['bug', 'feature'] as const).entries()) {
      const link = links[index]!;
      expect(link.textContent?.trim()).toBe(index === 0 ? 'Report a bug' : 'Request a feature');
      expect(link.classList.contains('menu-row')).toBe(false);
      expect(link.classList.contains('w-full')).toBe(false);
      expect(link.classList.contains('text-sm')).toBe(true);
      expect(link.classList.contains('focus-visible:ring-2')).toBe(true);
      expect(link.getAttribute('role')).toBe('menuitem');
      expect(link.getAttribute('href')).toBe(buildIssueUrl(form));
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.getAttribute('aria-label')).toContain('issues are public');
      expect(link.getAttribute('aria-label')).toContain("don't include sensitive Scenario content");
      expect(link.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
      link.focus();
      expect(document.activeElement).toBe(link);
      // Prevent jsdom navigation, after observing that the component does not cancel it.
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.addEventListener(
        'click',
        (event) => {
          expect(event.defaultPrevented).toBe(false);
          event.preventDefault();
        },
        { once: true }
      );
      link.dispatchEvent(click);
      expect(panel()).toBeTruthy();
    }
    expect(calls).toEqual({});
  });

  it('measures real dimensions after portal and disconnects its observer on close', () => {
    const disconnect = vi.fn();
    const observe = vi.fn();
    let notify: () => void = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe = observe;
        disconnect = disconnect;
      }
    );
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(392);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(700);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(698);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(698);
    const { host } = mountMenu();
    open(host, rect({ left: window.innerWidth - 80, right: window.innerWidth - 40 }));
    expect(panel()!.style.right).toBe('40px');
    expect(panel()!.style.maxHeight).toBe('');
    expect(observe).toHaveBeenCalledWith(panel());
    expect(observe).toHaveBeenCalledWith(trigger(host));
    notify(); // a pending measurement must also be cancelled on teardown
    trigger(host).click();
    flushSync();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(panel()).toBeNull();
  });

  it.each(['ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'middle'])(
    'preserves native navigation for %s, while plain click calls the parent',
    (modifier) => {
      const { host, calls } = mountMenu();
      open(host);
      const link = panel()!.querySelector<HTMLAnchorElement>('a[href="/scenarios"]')!;
      const event = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        ...(modifier === 'middle' ? { button: 1 } : { [modifier]: true }),
      });
      link.addEventListener(
        'click',
        (e) => {
          expect(e.defaultPrevented).toBe(false);
          e.preventDefault();
        },
        { once: true }
      );
      link.dispatchEvent(event);
      flushSync();
      expect(calls.scenarios).toBeUndefined();
      expect(panel()).toBeTruthy();
      link.click();
      flushSync();
      expect(calls.scenarios).toBe(1);
      expect(panel()).toBeNull();
    }
  );

  it.each([
    ['Marketplace', 'marketplace'],
    ['Export scenario', 'export'],
    ['Variables', 'variables'],
    ['Settings', 'settings'],
  ])('preserves the %s callback and closes the menu', (label, key) => {
    const { host, calls } = mountMenu();
    open(host);
    const item = [...panel()!.querySelectorAll<HTMLElement>('.menu-row')].find(
      (row) => row.querySelector('.menu-label')?.textContent === label
    )!;
    item.click();
    flushSync();
    expect(calls[key]).toBe(1);
    expect(panel()).toBeNull();
  });

  it('toggles theme in place without dismissing or moving the focused control', () => {
    // jsdom has no matchMedia; the initial system preference resolves to dark.
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { host } = mountMenu();
    open(host);
    const theme = [...panel()!.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('theme')
    )!;
    const before = theme.textContent;
    theme.focus();
    theme.click();
    flushSync();
    expect(panel()).toBeTruthy();
    expect(theme.textContent).not.toBe(before);
    expect(document.activeElement).toBe(theme);
  });

  it('replaces an oversized list with reachable groups and restores the opener on Back and Escape', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(1200);
    const { host, calls } = mountMenu();
    open(host);
    const group = (name: string) =>
      panel()!.querySelector<HTMLButtonElement>(`[data-group="${name}"]`)!;
    expect(panel()!.querySelectorAll('[data-group]')).toHaveLength(3);
    for (const [name, content] of [
      ['files', 'Export for LMS'],
      ['help', 'Request a feature'],
      ['tools', 'Command palette'],
    ]) {
      group(name).click();
      flushSync();
      await tick();
      expect(panel()!.textContent).toContain(content);
      const back = panel()!.querySelector<HTMLButtonElement>('[aria-label="Back to app menu"]')!;
      expect(document.activeElement).toBe(back);
      if (name === 'help') {
        back.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(panel()!.querySelector('a[href="/about"]'));
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Home', bubbles: true })
        );
        expect(document.activeElement).toBe(back);
      }
      back.click();
      flushSync();
      await tick();
      expect(document.activeElement).toBe(group(name));
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    flushSync();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger(host));
    expect(calls).toEqual({});
  });

  it('passes the mounted trigger as the Apply changes focus-return target', () => {
    const onApplyAiChanges = vi.fn();
    const { host } = mountMenu({ onApplyAiChanges });
    open(host);
    panel()!.querySelector<HTMLButtonElement>('[data-ai-changes-menu-action]')!.click();
    flushSync();
    expect(onApplyAiChanges).toHaveBeenCalledWith(trigger(host));
    expect(panel()).toBeNull();
    trigger(host).focus();
    expect(document.activeElement).toBe(trigger(host));
  });

  it('routing survives the portal: action items fire their callbacks and close', () => {
    const { host, calls } = mountMenu();
    open(host);
    [...panel()!.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => (b.textContent ?? '').includes('Export for LMS'))!
      .click();
    flushSync();
    expect(calls.exportLms).toBe(1);
    expect(panel()).toBeNull();

    open(host);
    const fileActions = [...panel()!.querySelectorAll<HTMLButtonElement>('button')];
    const lmsIndex = fileActions.findIndex((button) =>
      button.textContent?.includes('Export for LMS')
    );
    const kitIndex = fileActions.findIndex((button) =>
      button.hasAttribute('data-ai-edit-kit-menu-action')
    );
    const changesIndex = fileActions.findIndex((button) =>
      button.hasAttribute('data-ai-changes-menu-action')
    );
    expect(lmsIndex).toBeLessThan(kitIndex);
    expect(kitIndex).toBeLessThan(changesIndex);
    fileActions[kitIndex]!.click();
    flushSync();
    expect(calls.aiEditKit).toBe(1);
    expect(panel()).toBeNull();

    open(host);
    panel()!.querySelector<HTMLButtonElement>('[data-ai-changes-menu-action]')!.click();
    flushSync();
    expect(calls.aiChanges).toBe(1);
    expect(panel()).toBeNull();

    open(host);
    [...panel()!.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => (b.textContent ?? '').includes('Command palette'))!
      .click();
    flushSync();
    expect(calls.palette).toBe(1);
    expect(panel()).toBeNull(); // picking an action closes the menu
  });
});
