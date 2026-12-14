/**
 * MarkupToolbar PORTAL tests — the three toolbar menus (heading / callout /
 * logic-block presets) ride the shared popoverPortal machinery (extracted from
 * LogicPicker): the open panel renders at document.body with FIXED positioning
 * computed off its trigger's rect, so the editor column's overflow-hidden
 * ancestors can never guillotine it at narrow viewport widths (the owner's
 * clipped "Logic block" preset popover). It must:
 *   • portal out of an overflow-hidden host subtree to body,
 *   • edge-flip horizontally when the trigger sits near the right edge,
 *   • open UPWARD when the space below can't fit the panel,
 *   • keep ONE menu open at a time,
 *   • close on Escape / outer scroll / resize / click-outside — while a click
 *     INSIDE the portaled panel counts as inside,
 *   • keep the insert / openBuilder routing intact from the portaled panel.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { LogicBlockCfg } from '../shared';
import MarkupToolbar from './MarkupToolbar.svelte';
import { COMMON_SNIPPETS } from './markupCapabilities';

let cleanup: (() => void) | null = null;

function mountToolbar(props: Record<string, unknown> = {}) {
  // The host simulates the editor column that guillotined the old absolute
  // panels: a narrow overflow-hidden box the portaled menu must escape.
  const host = document.createElement('div');
  host.style.overflow = 'hidden';
  host.style.width = '240px';
  document.body.appendChild(host);
  const inserted: string[] = [];
  const built: LogicBlockCfg[] = [];
  const comp = mount(MarkupToolbar as never, {
    target: host,
    props: {
      node: undefined,
      oninsert: (s: string) => inserted.push(s),
      onbuilder: (c: LogicBlockCfg) => built.push(c),
      ...props,
    },
  });
  flushSync();
  cleanup = () => {
    unmount(comp);
    host.remove();
  };
  return { host, inserted, built };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const insertTrigger = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    (b.textContent ?? '').includes('Insert block')
  )!;
const headingTrigger = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('button[title="Heading"]')!;
const panel = () => document.querySelector<HTMLElement>('body > [role="menu"]');
const panels = () => document.querySelectorAll<HTMLElement>('body > [role="menu"]');

/** A trigger rect with sensible defaults (jsdom's own rects are all zeros). */
function rect(over: Partial<DOMRect> = {}): DOMRect {
  return {
    top: 100,
    bottom: 124,
    left: 10,
    right: 110,
    width: 100,
    height: 24,
    x: 10,
    y: 100,
    toJSON: () => ({}),
    ...over,
  } as DOMRect;
}

/** Mock the trigger's anchor wrapper rect, then open the menu. */
function openWith(btn: HTMLButtonElement, r: DOMRect) {
  vi.spyOn(btn.parentElement!, 'getBoundingClientRect').mockReturnValue(r);
  btn.click();
  flushSync();
}

describe('MarkupToolbar — the open menus are PORTALED to document.body', () => {
  it('the logic-block preset menu escapes the overflow-hidden host to body, fixed', () => {
    const { host } = mountToolbar();
    openWith(insertTrigger(host), rect());

    const p = panel();
    expect(p).toBeTruthy();
    expect(p!.parentElement).toBe(document.body);
    expect(host.contains(p!)).toBe(false); // escaped the clipping column
    expect(p!.className).toContain('fixed');
    const style = p!.getAttribute('style') ?? '';
    expect(style).toContain('left:'); // fits on the requested (left) side
    expect(style).toContain('top:'); // plenty of room below → opens downward
    expect(insertTrigger(host).getAttribute('aria-expanded')).toBe('true');
  });

  it('edge-flips horizontally when the trigger sits near the right viewport edge', () => {
    const { host } = mountToolbar();
    // jsdom viewport is 1024 wide; left(700) + insert panel max (384) overflows → flip
    openWith(insertTrigger(host), rect({ left: 700, right: 800, x: 700 }));
    const style = panel()!.getAttribute('style') ?? '';
    expect(style).toContain('right:');
    expect(style).not.toContain('left:');
  });

  it('caps the flipped anchor so a wide panel stays inside a 375px phone viewport', () => {
    vi.stubGlobal('innerWidth', 375);
    const { host } = mountToolbar();
    // mid-row trigger: left(100) + panel (min(320, 343)=320) overflows → flip right;
    // the naive right offset (375-150=225) would push the panel off the LEFT
    // edge, so it caps at 375-320-8 = 47 → the panel spans 8..328, fully on-screen
    openWith(insertTrigger(host), rect({ left: 100, right: 150, x: 100, width: 50 }));
    const style = panel()!.getAttribute('style') ?? '';
    expect(style).toContain('right: 47px;');
  });

  it('opens UPWARD when the space below is shorter than the panel and above has more', () => {
    const { host } = mountToolbar();
    // jsdom viewport is 768 tall; bottom(724) leaves 44px below, 700 above → up
    openWith(insertTrigger(host), rect({ top: 700, bottom: 724, y: 700 }));
    const p = panel()!;
    const style = p.getAttribute('style') ?? '';
    expect(style).toContain('bottom:');
    expect(style).not.toContain('top:');
    expect(p.className).toContain('origin-bottom');
  });

  it('keeps ONE menu open at a time — opening another swaps the portaled panel', () => {
    const { host } = mountToolbar();
    openWith(headingTrigger(host), rect());
    expect(panel()!.textContent).toContain('H1');

    openWith(insertTrigger(host), rect({ left: 60, right: 160, x: 60 }));
    expect(panels().length).toBe(1); // never two panels at body
    expect(panel()!.textContent).toContain('Show a value');
  });

  it('Escape / an outer scroll / a resize close the menu (its own scroll does not)', () => {
    const { host } = mountToolbar();
    openWith(insertTrigger(host), rect());
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    flushSync();
    expect(panel()).toBeNull();

    openWith(insertTrigger(host), rect());
    panel()!.dispatchEvent(new Event('scroll')); // the panel's own scroll
    flushSync();
    expect(panel()).toBeTruthy();
    document.dispatchEvent(new Event('scroll')); // any outer scroll container
    flushSync();
    expect(panel()).toBeNull();

    openWith(insertTrigger(host), rect());
    window.dispatchEvent(new Event('resize'));
    flushSync();
    expect(panel()).toBeNull();
  });

  it('click-outside closes, but a click INSIDE the portaled panel counts as inside', async () => {
    const { host } = mountToolbar();
    openWith(insertTrigger(host), rect());
    // the outside-click listener binds a tick after open (BuilderAppMenu pattern)
    await new Promise((r) => setTimeout(r, 1));

    panel()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
    expect(panel()).toBeTruthy(); // portaled ≠ outside

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flushSync();
    expect(panel()).toBeNull();
  });

  it('the Insert-block "Place in this scene" section lists choices AND inputs, each inserting its own inert marker', () => {
    const node = {
      id: 'n1',
      type: 'node',
      position: { x: 0, y: 0 },
      data: {
        title: 'Lobby',
        content: '',
        outputs: [
          { id: 'out-back', type: 'link', label: 'slip out the back' },
          // an input field is NOT a choice — it lists after the choices,
          // inserting the `[label](input:id)` sibling marker (markup-first §7).
          { id: 'in-name', type: 'text', label: 'Your name', input: { var: 'name' } },
        ],
      },
    };
    const { host, inserted } = mountToolbar({ node });
    openWith(insertTrigger(host), rect());

    // the placement rows carry an "Insert [label](kind:id)" title — find by that,
    // scoped away from the create-new blocks that share the panel now.
    const choiceRow = [...panel()!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.title.startsWith('Insert [slip out the back]')
    )!;
    choiceRow.click();
    flushSync();
    expect(inserted).toEqual(['[slip out the back](choice:out-back)']);
    expect(panel()).toBeNull(); // insert closes the menu

    // the input row inserts an input marker (reopen the menu first)
    openWith(insertTrigger(host), rect());
    const inputRow = [...panel()!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.title.startsWith('Insert [Your name]')
    )!;
    inputRow.click();
    flushSync();
    expect(inserted).toEqual([
      '[slip out the back](choice:out-back)',
      '[Your name](input:in-name)',
    ]);
  });

  it('the Insert-block placement section shows an empty-state hint when nothing to place', () => {
    const node = {
      id: 'n1',
      type: 'node',
      position: { x: 0, y: 0 },
      data: { title: 'Lobby', content: '', outputs: [] },
    };
    const { host, inserted } = mountToolbar({ node });
    openWith(insertTrigger(host), rect());
    expect(panel()!.textContent).toContain('Nothing to place yet');
    // no placement rows fired anything (create-new blocks have no wired callbacks here)
    expect(inserted).toEqual([]);
  });

  it('routing survives the portal: heading inserts, a preset card opens the builder', () => {
    const { host, inserted, built } = mountToolbar();
    openWith(headingTrigger(host), rect());
    [...panel()!.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => (b.textContent ?? '').trim() === 'H1')!
      .click();
    flushSync();
    expect(inserted).toEqual([COMMON_SNIPPETS.h1]);
    expect(panel()).toBeNull(); // insert closes the menu

    openWith(insertTrigger(host), rect());
    [...panel()!.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => (b.textContent ?? '').includes('Show a value'))!
      .click();
    flushSync();
    expect(built).toEqual([{ kind: 'value', selectableKind: false, rawMode: false }]);
    expect(panel()).toBeNull(); // picking a preset closes the menu
  });
});

// ── BLOCKS-1 — the consolidated Insert-block menu is grouped PER Mode ─────────
const modeNode = (sceneMode: string) => ({
  id: 'n1',
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: 'S', content: '', outputs: [], sceneMode },
});
const findBtn = (text: string) =>
  [...panel()!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    (b.textContent ?? '').includes(text)
  );

describe('MarkupToolbar — Insert-block menu is grouped per authoring Mode', () => {
  it('Quiz headlines "Multiple choice" under a "For this mode" group', () => {
    const { host } = mountToolbar({ node: modeNode('quiz') });
    openWith(insertTrigger(host), rect());
    expect(panel()!.textContent).toContain('For this mode');
    expect(findBtn('Multiple choice')).toBeTruthy();
    // universal blocks still present under Everywhere
    expect(panel()!.textContent).toContain('Everywhere');
    expect(findBtn('Capture field')).toBeTruthy();
  });

  it('Slides hides "For this mode" (no empty header) but opens coherently', () => {
    const { host } = mountToolbar({ node: modeNode('slides') });
    openWith(insertTrigger(host), rect());
    expect(panel()!.textContent).not.toContain('For this mode');
    // Slides has no capture headline → no Multiple choice row
    expect(findBtn('Multiple choice')).toBeFalsy();
    // the menu is still coherent: Everywhere + universal capture field render
    expect(panel()!.textContent).toContain('Everywhere');
    expect(findBtn('Capture field')).toBeTruthy();
  });

  it('the one-click "Multiple choice" fires the host callback and closes the menu', () => {
    const calls: string[] = [];
    const { host } = mountToolbar({
      node: modeNode('quiz'),
      onaddmultiplechoice: () => calls.push('mc'),
    });
    openWith(insertTrigger(host), rect());
    findBtn('Multiple choice')!.click();
    flushSync();
    expect(calls).toEqual(['mc']);
    expect(panel()).toBeNull();
  });
});
