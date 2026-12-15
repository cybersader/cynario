/**
 * A2 — the pinned-preview SPLIT right-rail variant (opt-in behind
 * settings.desktopLayout === 'split'; default stays 'panes', so every existing
 * 'panes' render/resize suite is untouched). What CAN regress silently is the
 * split's wiring: the horizontal separator existing with the splitter ARIA
 * contract on the HEIGHT axis, a pointer/keyboard resize clamping + persisting
 * through previewPanel, the preview NEVER leaving the flow (its own height
 * track means opening a logic block can't shove it), collapse↔peek, and the
 * mobile tabs staying view-gated (unregressed at a phone width). jsdom has no
 * layout (all sizes measure 0), so clamped heights land on PREVIEW_MIN — which
 * is exactly the restore-clamp behavior pinned here.
 *
 * Also covers P14: `mode` is DERIVED from the persisted Scene mode, so undoing
 * a Mode switch reverts the Mode-bar pill (a local `$state` used to desync).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { undo, clearHistory } from '@/stores/historyStore';
import { settings } from '@/stores/settingsStore';
import { inspectorPanel, previewPanel, PREVIEW_MIN } from '@/stores/panelStore';
import { regionFocusRequest } from '@/lib/spatial/regionActions';
import type { Scenario, ScenarioNode, ScenarioEdge } from '@/types/scenario';
import AiryEditor from './AiryEditor.svelte';

function scenario(nodes: ScenarioNode[], edges: ScenarioEdge[] = []): Scenario {
  return {
    id: 'scn-test',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges,
    variables: [{ id: 'score', label: 'Score', type: 'number', initial: 0 }],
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

function mountEditor(): void {
  target = document.createElement('div');
  document.body.appendChild(target);
  comp = mount(AiryEditor as never, { target, props: { nodeId: 'n1', onclose: () => {} } });
  flushSync();
}

/** jsdom has no PointerEvent — a MouseEvent carries button + clientY, which is
 *  the along-axis coordinate a HORIZONTAL (height) handle reads. */
function pointerY(type: string, clientY: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, clientY, button: 0 });
}

function hSeparator(): HTMLElement {
  const el = target.querySelector<HTMLElement>('[role="separator"][aria-orientation="horizontal"]');
  expect(el).toBeTruthy();
  return el!;
}
function previewRegion(): HTMLElement {
  const el = target.querySelector<HTMLElement>('[data-region="preview"]');
  expect(el).toBeTruthy();
  return el!;
}
function workRegion(): HTMLElement {
  const el = target.querySelector<HTMLElement>('[data-region="work"]');
  expect(el).toBeTruthy();
  return el!;
}

beforeEach(() => {
  clearHistory();
  inspectorPanel.reset();
  previewPanel.reset();
  settings.update((s) => ({ ...s, desktopLayout: 'split' }));
});

afterEach(() => {
  if (comp) unmount(comp);
  comp = null;
  target.remove();
  currentScenario.set(null);
  regionFocusRequest.set(null);
  previewPanel.reset();
  inspectorPanel.reset();
  settings.update((s) => ({ ...s, desktopLayout: 'panes' }));
});

describe('split rail — geometry + the horizontal (height) resize handle', () => {
  it('renders the work + preview regions and a HORIZONTAL ARIA splitter between them', () => {
    currentScenario.set(scenario([node()]));
    mountEditor();

    const sep = hSeparator();
    expect(sep.getAttribute('tabindex')).toBe('0');
    expect(sep.getAttribute('aria-label')).toBe('Resize the preview');
    expect(Number(sep.getAttribute('aria-valuemin'))).toBe(PREVIEW_MIN);

    // the preview owns its OWN height track (flex-none + an explicit height),
    // so it never rides on the work pane's leftover space
    const preview = previewRegion();
    expect(preview.className).toContain('lg:flex-none');
    expect(preview.className).toContain('lg:h-[var(--preview-h,40%)]');
    // the work pane fills the rest
    expect(workRegion().className).toContain('flex-1');
    // no explicit height yet — the track runs on its CSS default (40%)
    expect(get(previewPanel).width).toBeNull();
  });

  it('allocates the larger responsive default to spatial modes', () => {
    currentScenario.set(
      scenario([
        node({
          data: { title: 'Image', content: '', sceneMode: 'image', image: undefined },
        }),
      ])
    );
    mountEditor();

    const preview = previewRegion();
    expect(preview.className).toContain('lg:h-[var(--preview-h,65%)]');
    expect(preview.className).not.toContain('lg:h-[var(--preview-h,40%)]');
    expect(get(previewPanel).width).toBeNull();
  });

  it('a pointer drag past the threshold commits the clamped HEIGHT via previewPanel', () => {
    currentScenario.set(scenario([node()]));
    mountEditor();
    const sep = hSeparator();
    // side="right" (preview below): dragging UP grows it. jsdom measures 0, so
    // the drag clamps up to the minimum — committed.
    sep.dispatchEvent(pointerY('pointerdown', 500));
    sep.dispatchEvent(pointerY('pointermove', 440)); // upward → grow
    sep.dispatchEvent(pointerY('pointerup', 440));
    flushSync();
    expect(get(previewPanel).width).toBe(PREVIEW_MIN);
  });

  it('a no-move click on the handle is a no-op — the responsive default stays', () => {
    currentScenario.set(scenario([node()]));
    mountEditor();
    const sep = hSeparator();
    sep.dispatchEvent(pointerY('pointerdown', 500));
    sep.dispatchEvent(pointerY('pointerup', 500));
    flushSync();
    expect(get(previewPanel).width).toBeNull();
  });

  it('an ArrowUp nudge grows the preview and persists via previewPanel', () => {
    currentScenario.set(scenario([node()]));
    mountEditor();
    hSeparator().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    flushSync();
    expect(get(previewPanel).width).toBe(PREVIEW_MIN);
  });

  it('the preview NEVER leaves the flow when a logic block opens above it (no shove)', () => {
    const src = node({
      id: 'n1',
      data: {
        title: 'Branch',
        content: 'Choose',
        outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      },
    });
    const dst = node({ id: 'n2', data: { title: 'Next', content: '' } });
    const edge = {
      id: 'e1',
      source: 'n1',
      sourceHandle: 'c1',
      target: 'n2',
      data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 1 }] } },
    } as ScenarioEdge;
    currentScenario.set(scenario([src, dst], [edge]));
    mountEditor();

    // preview present up front
    expect(previewRegion()).toBeTruthy();

    // open the choice's WHEN/IF/DO from the rail's Paths lens (dd L2 — choices
    // moved off the center into the lens)
    const logicBtn = [...target.querySelectorAll<HTMLButtonElement>('aside button')].find(
      (b) => (b.textContent ?? '').trim() === 'Rules'
    );
    expect(logicBtn).toBeTruthy();
    logicBtn!.click();
    flushSync();

    // the work pane now shows the inspector …
    expect(workRegion().textContent).toContain('Rules: “Go”');
    // … and the preview is STILL in the flow with its own fixed height track —
    // opening the block could not shove it out or shrink it away
    const preview = previewRegion();
    expect(preview).toBeTruthy();
    expect(preview.className).toContain('lg:flex-none');
    expect(preview.className).toContain('lg:h-[var(--preview-h,40%)]');
  });

  it('collapse swaps the track for a ~28px peek strip; expand restores it', () => {
    currentScenario.set(scenario([node()]));
    mountEditor();

    const collapse = target.querySelector<HTMLButtonElement>('[aria-label="Collapse the preview"]');
    expect(collapse).toBeTruthy();
    collapse!.click();
    flushSync();

    expect(get(previewPanel).collapsed).toBe(true);
    // the handle disappears with the expanded track; the peek offers expand
    expect(target.querySelector('[role="separator"][aria-orientation="horizontal"]')).toBeNull();
    const preview = previewRegion();
    expect(preview.className).toContain('lg:h-7'); // ~28px peek
    const expand = target.querySelector<HTMLButtonElement>('[aria-label="Expand the preview"]');
    expect(expand).toBeTruthy();

    expand!.click();
    flushSync();
    expect(get(previewPanel).collapsed).toBe(false);
    expect(target.querySelector('[role="separator"][aria-orientation="horizontal"]')).toBeTruthy();
  });
});

describe('split rail — mobile (phone width) stays view-gated + unregressed', () => {
  it('the Write/Preview mobile tabs render and gate exactly one region at a time', () => {
    // jsdom applies no media queries, so responsiveness is verified structurally:
    // the mobile region-switch tabs exist and the split regions carry the
    // view-driven base visibility (hidden/flex) a 375px screen relies on.
    currentScenario.set(scenario([node()]));
    mountEditor();

    const tabLabels = [...target.querySelectorAll<HTMLButtonElement>('button')]
      .map((b) => (b.textContent ?? '').trim())
      .filter((t) => t === 'Write' || t === 'Preview');
    expect(tabLabels).toContain('Write');
    expect(tabLabels).toContain('Preview');

    // default view = 'write': on mobile the aside body is hidden; both split
    // regions carry their view-gate (preview 'hidden' at the base breakpoint)
    expect(previewRegion().className).toContain('hidden');
    expect(workRegion().className).toContain('hidden');

    // tap Preview → the preview region ungates on mobile, the work region stays gated
    const previewTab = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => (b.textContent ?? '').trim() === 'Preview'
    )!;
    previewTab.click();
    flushSync();
    expect(previewRegion().className).toContain('flex');
    expect(previewRegion().className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(workRegion().className).toContain('hidden');
  });

  it('surfaces the Regions lens when Edit is requested from the mobile Preview', async () => {
    currentScenario.set(
      scenario([
        node({
          data: {
            title: 'Image',
            content: '',
            sceneMode: 'image',
            outputs: [
              {
                id: 'region-1',
                type: 'button',
                label: 'Cabinet',
                presentations: {
                  image: {
                    v: 2,
                    geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                  },
                },
              },
            ],
          },
        }),
      ])
    );
    mountEditor();

    regionFocusRequest.set({
      nodeId: 'n1',
      outputId: 'region-1',
      mediaKind: 'image',
      nonce: 17,
    });
    flushSync();
    await tick();
    flushSync();

    expect(workRegion().className).toContain('flex');
    expect(previewRegion().className).toContain('hidden');
    expect(document.activeElement).toBe(
      target.querySelector<HTMLInputElement>('input[aria-label="Region label"]')
    );
    expect(get(regionFocusRequest)).toBeNull();
  });
});

// ── P14 — the Mode pill is DERIVED, so undo reverts it ──────────────────────
function pill(label: string): HTMLButtonElement {
  const el = [...target.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (b) => (b.textContent ?? '').trim() === label
  );
  expect(el).toBeTruthy();
  return el!;
}

describe('P14 — undoing a Mode switch reverts the Mode-bar pill', () => {
  it('pick Slides then undo → the pill returns to Decision (no desync)', () => {
    // a slide-shaped decision Scene so both Decision and Slides pills are enabled
    const n = node({
      id: 'n1',
      data: {
        title: 'Modey',
        content: '# One\n\n---\n\n# Two',
        sceneMode: 'decision',
        contentType: 'markdown',
        outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      },
    });
    currentScenario.set(scenario([n]));
    clearHistory();
    mountEditor();

    expect(pill('Decision').getAttribute('aria-selected')).toBe('true');
    expect(pill('Slides').getAttribute('aria-selected')).toBe('false');

    pill('Slides').click();
    flushSync();
    expect(get(currentScenario)!.nodes[0].data.sceneMode).toBe('slides');
    expect(pill('Slides').getAttribute('aria-selected')).toBe('true');

    // undo the switch — the store reverts sceneMode, and because `mode` is
    // derived (not a stale local $state), the pill follows it back
    undo();
    flushSync();
    expect(get(currentScenario)!.nodes[0].data.sceneMode).toBe('decision');
    expect(pill('Decision').getAttribute('aria-selected')).toBe('true');
    expect(pill('Slides').getAttribute('aria-selected')).toBe('false');
  });
});
