/**
 * Phase B — the DEV-only workspace prototypes (`center-stage`, `preview-tab`).
 *
 * These layouts exist to be COMPARED against the shipped `split`/`panes`
 * geometries before any production topology change, so what matters here is the
 * wiring the owner decisions turn on, not pixels (jsdom has no layout):
 *   • the stage is MOUNTED once and merely hidden across an Edit/Preview switch
 *     — a remount would drop scroll, media playhead, and in-progress region
 *     geometry, which is how every switched preview in the research failed;
 *   • navigation-intent reveal moves the view, value editing never does;
 *   • Full Preview suppresses editor chrome and Escape drops to Clean;
 *   • the shipped layouts keep their existing chrome unchanged.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { clearHistory } from '@/stores/historyStore';
import { settings, DEFAULT_DESKTOP_LAYOUT, type DesktopLayout } from '@/stores/settingsStore';
import { inspectorPanel, previewPanel } from '@/stores/panelStore';
import { regionFocusRequest } from '@/lib/spatial/regionActions';
import {
  previewStage,
  requestPreviewReveal,
  resetPreviewStage,
  markPreviewChanged,
  previewUnseenChanges,
} from './previewStage';
import { requestedLens } from './sceneLenses';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import AiryEditor from './AiryEditor.svelte';

function scenario(nodes: ScenarioNode[]): Scenario {
  return {
    id: 'scn-test',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges: [],
  };
}

function node(over: Partial<ScenarioNode> = {}): ScenarioNode {
  return {
    id: over.id ?? 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content: 'Hello', ...(over.data ?? {}) },
  };
}

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;

function mountWith(layout: DesktopLayout): void {
  settings.update((s) => ({ ...s, desktopLayout: layout }));
  currentScenario.set(scenario([node()]));
  target = document.createElement('div');
  document.body.appendChild(target);
  comp = mount(AiryEditor as never, { target, props: { nodeId: 'n1', onclose: () => {} } });
  flushSync();
}

/** The centre-stage Edit/Preview switch buttons (desktop chrome). */
function centerSwitch(label: 'Edit' | 'Preview'): HTMLButtonElement | null {
  const group = target.querySelector<HTMLElement>('[aria-label="Centre stage"]');
  if (!group) return null;
  return [...group.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) ?? null;
}

function centerPreview(): HTMLElement | null {
  return target.querySelector<HTMLElement>('[data-region="center-preview"]');
}

beforeEach(() => {
  clearHistory();
  inspectorPanel.reset();
  previewPanel.reset();
  resetPreviewStage();
});

afterEach(() => {
  if (comp) unmount(comp);
  comp = null;
  target?.remove();
  currentScenario.set(null);
  regionFocusRequest.set(null);
  previewPanel.reset();
  inspectorPanel.reset();
  resetPreviewStage();
  settings.update((s) => ({ ...s, desktopLayout: DEFAULT_DESKTOP_LAYOUT }));
  requestedLens.set(null);
});

describe('center-stage prototype', () => {
  it('renders the centre switch and an inspector-only rail', () => {
    mountWith('center-stage');
    expect(centerSwitch('Edit')).toBeTruthy();
    expect(centerSwitch('Preview')).toBeTruthy();
    // The rail is the Inspector: the split's preview track is gone from it.
    expect(target.querySelector('[data-inspector-rail]')).toBeTruthy();
    expect(target.querySelector('[data-preview-tab-rail]')).toBeFalsy();
  });

  it('keeps the centre stage MOUNTED across an Edit/Preview switch', async () => {
    mountWith('center-stage');
    const before = centerPreview();
    expect(before).toBeTruthy();

    centerSwitch('Preview')!.click();
    flushSync();
    await tick();

    // Same element instance — hidden while writing, never destroyed and rebuilt.
    expect(centerPreview()).toBe(before);
  });

  it('reveals the preview for navigation intent but not for value editing', async () => {
    mountWith('center-stage');
    expect(centerSwitch('Preview')!.getAttribute('aria-pressed')).toBe('false');

    requestPreviewReveal('out-1', 'value');
    flushSync();
    await tick();
    expect(centerSwitch('Preview')!.getAttribute('aria-pressed')).toBe('false');

    requestPreviewReveal('out-1', 'navigation');
    flushSync();
    await tick();
    expect(centerSwitch('Preview')!.getAttribute('aria-pressed')).toBe('true');
  });

  // Owner, 2026-08-17 (option C): FULL is gone, so the preview suppresses no
  // editor chrome at all. These two tests used to pin Full hiding the mode bar
  // and swallowing Escape on the way out. Both behaviours were removed with the
  // rung, so the honest replacements pin what is true NOW — chrome always stays,
  // and Escape is nobody's to intercept.
  it('never hides editor chrome — the mode bar survives every rung', async () => {
    mountWith('center-stage');
    centerSwitch('Preview')!.click();
    flushSync();
    await tick();

    const modeBar = () => target.querySelector<HTMLElement>('[data-region="mode-bar"]')!;
    expect(modeBar().className).not.toContain('hidden');

    previewStage.set('clean');
    flushSync();
    await tick();
    expect(modeBar().className).not.toContain('hidden');
    expect(centerSwitch('Preview')).toBeTruthy();
  });

  it('does not intercept Escape — it always reaches the builder', async () => {
    // The capture-phase handler existed ONLY to leave Full without also
    // throwing the author back to the Canvas. With no Full to leave, the
    // preview must not swallow Escape at all, or it would eat a key the builder
    // needs for cancelling a connection and closing the panel.
    mountWith('center-stage');
    centerSwitch('Preview')!.click();
    flushSync();
    await tick();

    let reachedBuilder = 0;
    const builderish = () => reachedBuilder++;
    window.addEventListener('keydown', builderish);

    previewStage.set('clean');
    flushSync();
    await tick();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    flushSync();
    await tick();
    expect(reachedBuilder).toBe(1);

    window.removeEventListener('keydown', builderish);
  });

  it('preserves the ladder rung when returning to Edit and back', async () => {
    mountWith('center-stage');
    centerSwitch('Preview')!.click();
    flushSync();
    await tick();

    previewStage.set('clean');
    flushSync();
    await tick();

    const stageBefore = centerPreview();
    centerSwitch('Edit')!.click();
    flushSync();
    await tick();

    // Switching surfaces is not a reset: the author chose Clean and it holds,
    // on the same mounted stage.
    expect(get(previewStage)).toBe('clean');
    expect(centerPreview()).toBe(stageBefore);

    centerSwitch('Preview')!.click();
    flushSync();
    await tick();
    expect(get(previewStage)).toBe('clean');
  });
});

describe('center-stage at narrow widths', () => {
  it('backs the host Preview tab with the centre stage', () => {
    // Regression (found in the Phase C sweep): below the desktop breakpoint the
    // rail is the Inspector alone, so a desktop-only centre preview left the
    // narrow Preview tab showing nothing at all.
    //
    // The breakpoint moved from `lg` (1024) to `md` (768) for option D — the
    // tablet band now gets the rail layout with both rails collapsed, instead of
    // falling back to tabs. The CONTRACT is unchanged: narrow visibility still
    // follows the host's view rather than the desktop switch.
    mountWith('center-stage');
    const stage = centerPreview();
    expect(stage).toBeTruthy();
    expect(stage!.className).toContain('hidden');
    expect(stage!.className).toContain('md:');
  });
});

describe('preview-tab prototype', () => {
  it('renders the tabbed rail with both regions mounted', () => {
    mountWith('preview-tab');
    const rail = target.querySelector('[data-preview-tab-rail]');
    expect(rail).toBeTruthy();
    // Both halves exist in the DOM; the tab only controls visibility.
    expect(rail!.querySelector('[data-region="work"]')).toBeTruthy();
    expect(rail!.querySelector('[data-region="preview"]')).toBeTruthy();
    expect(centerSwitch('Preview')).toBeFalsy();
  });

  it('badges unseen changes while the preview is hidden', async () => {
    mountWith('preview-tab');
    markPreviewChanged(false);
    markPreviewChanged(false);
    flushSync();
    await tick();
    expect(get(previewUnseenChanges)).toBe(2);
  });

  it('reveals the preview tab on navigation intent', async () => {
    mountWith('preview-tab');
    const rail = target.querySelector('[data-preview-tab-rail]')!;
    const previewTab = [...rail.querySelectorAll('button')].find((b) =>
      b.textContent?.trim().startsWith('Preview')
    );
    expect(previewTab).toBeTruthy();

    // Selecting an object moves the rail to Inspect...
    const inspectTab = [...rail.querySelectorAll('button')].find(
      // Owner, 2026-08-17: the rail tab reads 'Inspector' now — the rail is
      // consolidated under one noun, while controls acting on the player-preview
      // SURFACE still say Preview.
      (b) => b.textContent?.trim() === 'Inspector'
    );
    inspectTab!.click();
    flushSync();
    await tick();
    expect(previewTab!.getAttribute('aria-pressed')).toBe('false');

    // ...and a navigation-intent request brings the Preview back.
    requestPreviewReveal('out-1', 'navigation');
    flushSync();
    await tick();
    expect(previewTab!.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('topology resolution in the host', () => {
  it('opens a prose Scene on the tabbed rail by default', () => {
    // No explicit setting → the global default resolves.
    settings.update((s) => ({ ...s, desktopLayout: DEFAULT_DESKTOP_LAYOUT }));
    currentScenario.set(scenario([node()]));
    target = document.createElement('div');
    document.body.appendChild(target);
    comp = mount(AiryEditor as never, { target, props: { nodeId: 'n1', onclose: () => {} } });
    flushSync();

    expect(target.querySelector('[data-preview-tab-rail]')).toBeTruthy();
    expect(centerSwitch('Preview')).toBeFalsy();
  });

  it('opens an Image Scene on the centre stage even though the setting says preview-tab', () => {
    // The per-Mode deviation is the whole point of the resolver.
    settings.update((s) => ({ ...s, desktopLayout: DEFAULT_DESKTOP_LAYOUT }));
    currentScenario.set(
      scenario([node({ data: { title: 'Shot', content: '', sceneMode: 'image' } })])
    );
    target = document.createElement('div');
    document.body.appendChild(target);
    comp = mount(AiryEditor as never, { target, props: { nodeId: 'n1', onclose: () => {} } });
    flushSync();

    expect(centerSwitch('Preview')).toBeTruthy();
    expect(target.querySelector('[data-preview-tab-rail]')).toBeFalsy();
  });

  it('reveals the Inspect tab when something asks for a lens', async () => {
    // The mirror of the Preview reveal: under the tabbed rail the Inspector can
    // be the hidden half, so ⚡ Scene rules must not appear to do nothing.
    mountWith('preview-tab');
    const rail = target.querySelector('[data-preview-tab-rail]')!;
    const inspectTab = [...rail.querySelectorAll('button')].find(
      // Owner, 2026-08-17: the rail tab reads 'Inspector' now — the rail is
      // consolidated under one noun, while controls acting on the player-preview
      // SURFACE still say Preview.
      (b) => b.textContent?.trim() === 'Inspector'
    )!;
    expect(inspectTab.getAttribute('aria-pressed')).toBe('false');

    requestedLens.set('rules');
    flushSync();
    await tick();
    expect(inspectTab.getAttribute('aria-pressed')).toBe('true');
    requestedLens.set(null);
  });
});

describe('shipped layouts are unchanged', () => {
  it('panes renders neither prototype container nor the centre switch', () => {
    mountWith('panes');
    expect(target.querySelector('[data-preview-tab-rail]')).toBeFalsy();
    expect(target.querySelector('[data-inspector-rail]')).toBeFalsy();
    expect(centerPreview()).toBeFalsy();
    expect(centerSwitch('Preview')).toBeFalsy();
  });

  it('split still renders its own work + preview regions', () => {
    mountWith('split');
    expect(target.querySelector('[data-region="work"]')).toBeTruthy();
    expect(target.querySelector('[data-region="preview"]')).toBeTruthy();
    expect(centerPreview()).toBeFalsy();
  });
});
