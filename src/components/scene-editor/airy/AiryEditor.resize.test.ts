/**
 * Resizable / collapsible right aside — render-level wiring tests.
 *
 * The drag itself is pointer-capture geometry (verified manually); what CAN
 * regress silently is the wiring: the separator existing with the splitter
 * ARIA contract, keyboard nudges clamping + persisting through inspectorPanel,
 * double-click resetting to the default width, and collapse/expand swapping
 * the panel for the slim rail. jsdom has no layout (all widths measure 0), so
 * clamped values land on the minimum — which is exactly the clamp behavior
 * these tests pin down.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { inspectorPanel, INSPECTOR_MIN } from '@/stores/panelStore';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import AiryEditor from './AiryEditor.svelte';

function scenario(): Scenario {
  const node: ScenarioNode = {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content: 'Hello' },
  };
  return {
    id: 'scn-test',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [node],
    edges: [],
  };
}

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;

function mountEditor(): void {
  target = document.createElement('div');
  document.body.appendChild(target);
  comp = mount(AiryEditor as never, { target, props: { nodeId: 'n1', onclose: () => {} } });
  flushSync();
}

function separator(): HTMLElement {
  const el = target.querySelector<HTMLElement>('[role="separator"][aria-orientation="vertical"]');
  expect(el).toBeTruthy();
  return el!;
}

beforeEach(() => {
  inspectorPanel.reset();
  currentScenario.set(scenario());
  mountEditor();
});

afterEach(() => {
  if (comp) unmount(comp);
  comp = null;
  target.remove();
  currentScenario.set(null);
  inspectorPanel.reset();
});

/** jsdom has no PointerEvent — a MouseEvent with the pointer type carries
 *  everything the handle reads (button, clientX). */
function pointer(type: string, clientX: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, clientX, button: 0 });
}

describe('AiryEditor right-aside resize handle', () => {
  it('renders a keyboard-focusable ARIA splitter between the source and the aside', () => {
    const sep = separator();
    expect(sep.getAttribute('tabindex')).toBe('0');
    expect(sep.getAttribute('aria-label')).toBe('Resize the Inspector');
    expect(Number(sep.getAttribute('aria-valuemin'))).toBe(INSPECTOR_MIN);
    // no explicit width yet — the aside runs on its CSS default (40%)
    expect(get(inspectorPanel).width).toBeNull();
  });

  it('an arrow-key nudge clamps to the bounds and persists via inspectorPanel', () => {
    // side="right": ArrowLeft grows the aside. jsdom measures 0 wide, so the
    // nudge (0 + 16) clamps up to the minimum — the restore-clamp path.
    separator().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    flushSync();
    expect(get(inspectorPanel).width).toBe(INSPECTOR_MIN);

    // the applied width lands on the aside as the CSS var the lg: width reads
    const aside = target.querySelector<HTMLElement>('aside')!;
    expect(aside.getAttribute('style') ?? '').toContain(`--aside-w: ${INSPECTOR_MIN}px`);
  });

  it('Home/End jump to min/max (max degenerates to min without layout)', () => {
    separator().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    flushSync();
    expect(get(inspectorPanel).width).toBe(INSPECTOR_MIN);
  });

  it('double-click resets to the default width (null ⇒ CSS 40%)', () => {
    inspectorPanel.setWidth(480);
    flushSync();
    separator().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    flushSync();
    expect(get(inspectorPanel).width).toBeNull();
    const aside = target.querySelector<HTMLElement>('aside')!;
    expect(aside.getAttribute('style') ?? '').not.toContain('--aside-w');
  });

  it('a no-move click on the handle is a no-op — the responsive default stays', () => {
    const sep = separator();
    sep.dispatchEvent(pointer('pointerdown', 500));
    sep.dispatchEvent(pointer('pointerup', 500));
    flushSync();
    // nothing committed: width stays null (= the CSS 40% default, not pinned px)
    expect(get(inspectorPanel).width).toBeNull();
    const aside = target.querySelector<HTMLElement>('aside')!;
    expect(aside.getAttribute('style') ?? '').not.toContain('--aside-w');
  });

  it('sub-threshold jitter (a couple px) neither resizes live nor commits', () => {
    const sep = separator();
    sep.dispatchEvent(pointer('pointerdown', 500));
    sep.dispatchEvent(pointer('pointermove', 502));
    sep.dispatchEvent(pointer('pointerup', 502));
    flushSync();
    expect(get(inspectorPanel).width).toBeNull();
    const aside = target.querySelector<HTMLElement>('aside')!;
    expect(aside.getAttribute('style') ?? '').not.toContain('--aside-w');
  });

  it('a real drag past the threshold commits the clamped width', () => {
    const sep = separator();
    sep.dispatchEvent(pointer('pointerdown', 500));
    sep.dispatchEvent(pointer('pointermove', 450)); // side="right": leftward grows
    sep.dispatchEvent(pointer('pointerup', 450));
    flushSync();
    // jsdom measures 0 wide, so the drag clamps up to the minimum — committed
    expect(get(inspectorPanel).width).toBe(INSPECTOR_MIN);
  });

  it('focus refreshes aria-valuenow/-valuemax from the live layout', () => {
    const sep = separator();
    // running on the CSS default: nothing measured yet, so no valuenow
    expect(sep.getAttribute('aria-valuenow')).toBeNull();
    sep.dispatchEvent(new FocusEvent('focus'));
    flushSync();
    // sampled at interaction time (jsdom layout: measure 0, max clamps to min)
    expect(sep.getAttribute('aria-valuenow')).toBe('0');
    expect(sep.getAttribute('aria-valuemax')).toBe(String(INSPECTOR_MIN));

    // an explicit width wins over the sampled measurement (0), reactively —
    // jsdom's 0-wide container clamps the restored 360 down to the minimum
    inspectorPanel.setWidth(360);
    flushSync();
    expect(sep.getAttribute('aria-valuenow')).toBe(String(INSPECTOR_MIN));
  });

  it('collapse swaps the panel for the slim rail; expand restores the width', () => {
    inspectorPanel.setWidth(420);
    flushSync();

    const collapse = target.querySelector<HTMLButtonElement>(
      '[aria-label="Collapse the Inspector"]'
    );
    expect(collapse).toBeTruthy();
    collapse!.click();
    flushSync();

    expect(get(inspectorPanel).collapsed).toBe(true);
    // the handle disappears with the panel; the rail offers the expand chevron
    expect(target.querySelector('[role="separator"]')).toBeNull();
    const expand = target.querySelector<HTMLButtonElement>('[aria-label="Expand the Inspector"]');
    expect(expand).toBeTruthy();
    expect(expand?.parentElement?.textContent).toContain('Inspector');
    expect(expand?.parentElement?.textContent).not.toContain('Preview');

    expand!.click();
    flushSync();
    expect(get(inspectorPanel).collapsed).toBe(false);
    // one click back — the pre-collapse width survives untouched
    expect(get(inspectorPanel).width).toBe(420);
    expect(target.querySelector('[role="separator"]')).toBeTruthy();
  });
});
