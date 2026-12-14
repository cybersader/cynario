/**
 * LogicPicker PORTAL tests (panel-intuitiveness pass). The open panel renders
 * at document.body with FIXED positioning computed off the trigger's rect —
 * never inside a scrollable host panel (the right aside would otherwise force
 * scroll-within-scroll to reach the list). It must:
 *   • portal out of the component subtree (query the DOCUMENT to find it),
 *   • keep min-width ≥ the trigger and the aria trigger↔panel link,
 *   • edge-flip horizontally near the right viewport edge,
 *   • open UPWARD when the space below can't fit the panel and above has more,
 *   • treat the portaled panel as "inside" for click-outside,
 *   • close on outer scroll / resize (but NOT on the list's own scroll).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import LogicPicker from './LogicPicker.svelte';
import type { PickerOption } from './logicOptions';

const OPTIONS: PickerOption[] = [
  { value: 'a', label: 'alpha' },
  { value: 'b', label: 'beta' },
];

let cleanup: (() => void) | null = null;

function mountPicker(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const changes: string[] = [];
  const comp = mount(LogicPicker as never, {
    target,
    props: {
      options: OPTIONS,
      onchange: (v: string) => changes.push(v),
      ariaLabel: 'Pick test',
      ...props,
    },
  });
  // land mount effects (bind:this on the trigger) before any interaction —
  // openPanel reads the trigger's rect through that binding
  flushSync();
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  return { target, changes };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.restoreAllMocks();
});

const trigger = (target: HTMLElement) =>
  target.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
const panel = () => document.querySelector<HTMLElement>('body > [role="listbox"]');

/** A trigger rect with sensible defaults (jsdom's own rects are all zeros). */
function rect(over: Partial<DOMRect> = {}): DOMRect {
  return {
    top: 100,
    bottom: 124,
    left: 10,
    right: 210,
    width: 200,
    height: 24,
    x: 10,
    y: 100,
    toJSON: () => ({}),
    ...over,
  } as DOMRect;
}

function openAt(target: HTMLElement, r: DOMRect) {
  vi.spyOn(trigger(target), 'getBoundingClientRect').mockReturnValue(r);
  trigger(target).click();
  flushSync();
}

describe('LogicPicker — trigger appearance', () => {
  it('keeps the standard inset treatment by default and opts into a quiet resting state', () => {
    const standard = mountPicker();
    expect(trigger(standard.target).classList.contains('bg-inset')).toBe(true);
    cleanup?.();
    cleanup = null;

    const quiet = mountPicker({ quiet: true });
    expect(trigger(quiet.target).classList.contains('bg-transparent')).toBe(true);
    expect(trigger(quiet.target).classList.contains('border-transparent')).toBe(true);
  });
});

describe('LogicPicker — the open panel is PORTALED to document.body', () => {
  it('renders at body (out of any scroll container), fixed, min-width ≥ trigger, aria-linked', () => {
    const { target } = mountPicker();
    openAt(target, rect());

    const p = panel();
    expect(p).toBeTruthy();
    expect(p!.parentElement).toBe(document.body);
    expect(target.contains(p!)).toBe(false); // escaped the component subtree
    expect(p!.className).toContain('fixed');
    const style = p!.getAttribute('style') ?? '';
    expect(style).toContain('min-width: 200px');
    expect(style).toContain('top:'); // plenty of room below → opens downward
    expect(style).toContain('left:'); // fits on the requested (left) side
    // the trigger still names its (now-portaled) panel
    expect(trigger(target).getAttribute('aria-controls')).toBe(p!.id);
  });

  it('closing removes the portaled panel from the document', () => {
    const { target } = mountPicker();
    openAt(target, rect());
    expect(panel()).toBeTruthy();
    trigger(target).click(); // toggle shut
    flushSync();
    expect(panel()).toBeNull();
  });

  it('picking an option from the portaled panel fires onchange and closes', () => {
    const { target, changes } = mountPicker();
    openAt(target, rect());
    const beta = [...panel()!.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      (o.textContent ?? '').includes('beta')
    )!;
    beta.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    flushSync();
    expect(changes).toEqual(['b']);
    expect(panel()).toBeNull();
  });

  it('edge-flips horizontally when the trigger sits near the right viewport edge', () => {
    const { target } = mountPicker();
    // jsdom viewport is 1024 wide; left(900) + panel max (304) overflows → flip
    openAt(target, rect({ left: 900, right: 1010, width: 110, x: 900 }));
    const style = panel()!.getAttribute('style') ?? '';
    expect(style).toContain('right:');
    expect(style).not.toContain('left:');
  });

  it('opens UPWARD when the space below is shorter than the panel and above has more', () => {
    const { target } = mountPicker();
    // jsdom viewport is 768 tall; bottom(724) leaves 44px below, 700 above → up
    openAt(target, rect({ top: 700, bottom: 724, y: 700 }));
    const p = panel()!;
    const style = p.getAttribute('style') ?? '';
    expect(style).toContain('bottom:');
    expect(style).not.toContain('top:');
    expect(p.className).toContain('origin-bottom');
  });

  it('click-outside closes, but a click INSIDE the portaled panel counts as inside', async () => {
    const { target } = mountPicker();
    openAt(target, rect());
    // the outside-click listener binds a tick after open (BuilderAppMenu pattern)
    await new Promise((r) => setTimeout(r, 1));

    panel()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
    expect(panel()).toBeTruthy(); // portaled ≠ outside

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
    expect(panel()).toBeNull();
  });

  it('an OUTER scroll closes the panel; the option list scrolling itself does not', () => {
    const { target } = mountPicker();
    openAt(target, rect());

    panel()!.dispatchEvent(new Event('scroll')); // the list's own scroll
    flushSync();
    expect(panel()).toBeTruthy();

    document.dispatchEvent(new Event('scroll')); // any outer scroll container
    flushSync();
    expect(panel()).toBeNull();
  });

  it('a viewport resize closes the panel (the fixed position would go stale)', () => {
    const { target } = mountPicker();
    openAt(target, rect());
    window.dispatchEvent(new Event('resize'));
    flushSync();
    expect(panel()).toBeNull();
  });
});
