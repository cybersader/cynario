/**
 * ScenarioBuilder render tests — context-aware routing for the computed-variable
 * definition editor.
 *
 * The bug: from an OPEN Scene editor, the Explorer's "+ New computed variable" /
 * "Edit definition" opened the canvas-level floating ComputedEditor panel
 * (desktop z-10 — UNDER the editor takeover at z-[60]), so it appeared "on the
 * Canvas page". The route must branch on context:
 *   • editor open   → the editor's right-inspector hosts the definition
 *                     (AiryEditor.openComputed via the bind:this ref),
 *   • canvas context → the floating panel, exactly as before.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import {
  currentScenario,
  hasUnsavedChanges,
  loadScenario,
  selectedNodeId,
  updateNodeData,
  applyRemoteOperation,
  onLocalOperation,
} from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';
import { resetDismissedWarnings } from '@/stores/settingsStore';
import {
  cancelConnection,
  connectionState,
  isValidConnectionTarget,
} from '@/stores/connectionStore';
import { placedChoiceMarkers } from '@/lib/markup/choiceMarkers';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import type { Operation } from '@/types/operations';
import {
  loadBuilderWorkspace,
  readLastBuilderScenario,
  rememberLastBuilderScenario,
  saveBuilderWorkspace,
  workspaceStorageKey,
} from '@/lib/builderWorkspace';
import { saveScenario } from '@/lib/storage';
import { openScenarioDefaults } from '@/stores/lensNavStore';

// ── jsdom polyfills SvelteFlow needs to mount ───────────────────────────────
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as Record<string, unknown>).ResizeObserver ??= RO;
if (!window.matchMedia) {
  window.matchMedia = (q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
      onchange: null,
    }) as MediaQueryList;
}

import ScenarioBuilder from './ScenarioBuilder.svelte';

// ── fixtures ────────────────────────────────────────────────────────────────

function node(id: string, over: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: `Scene ${id}`, content: 'Hello', ...over },
  };
}

function fixtureScenario(): Scenario {
  return {
    id: 'scn-test',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [node('n1'), node('n2')],
    edges: [],
    startNodeId: 'n1',
    variables: [{ id: 'score', label: 'Score', type: 'number', initial: 0 }],
    computed: [
      {
        id: 'dangerHigh',
        label: 'dangerHigh',
        type: 'boolean',
        expr: { '>': [{ var: 'score' }, 10] },
      },
    ],
  };
}

// ── mount / query helpers ───────────────────────────────────────────────────

let mounted: { target: HTMLElement; cleanup: () => void } | null = null;

function mountBuilder() {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(ScenarioBuilder as never, { target, props: {} });
  flushSync();
  // onMount ran newScenario() — replace it with the fixture the tests drive
  currentScenario.set(fixtureScenario());
  clearHistory();
  flushSync();
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  return mounted;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  currentScenario.set(null);
  selectedNodeId.set(null);
  cancelConnection();
  clearHistory();
  localStorage.clear();
});

function btnWith(root: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes(text)
    ) ?? null
  );
}

/** The Explorer pane — the builder's FIRST aside (the editor's aside comes later). */
function explorerPane(target: HTMLElement): HTMLElement {
  const aside = target.querySelector<HTMLElement>('aside');
  expect(aside).toBeTruthy();
  return aside!;
}

/** Open a Scene from the Explorer and wait for the lazy-loaded editor to mount. */
async function openEditorViaExplorer(target: HTMLElement, title: string) {
  btnWith(explorerPane(target), title)!.click();
  flushSync();
  // generous timeout: the FIRST dynamic import transforms the whole editor
  // chunk (CodeMirror + preview) — slow on the WSL-mounted Windows FS
  await vi.waitFor(
    () => {
      flushSync();
      expect(target.querySelector('input[aria-label="Scene name"]')).toBeTruthy();
    },
    { timeout: 60000, interval: 50 }
  );
}

/** Switch the Explorer to its Variables tab. */
function openVariablesTab(target: HTMLElement) {
  const explorer = explorerPane(target);
  const tab = [...explorer.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find((b) =>
    (b.textContent ?? '').includes('Variables')
  );
  expect(tab).toBeTruthy();
  tab!.click();
  flushSync();
}

const nameInput = (root: ParentNode) =>
  root.querySelector<HTMLInputElement>('input[aria-label="Computed variable name"]');

// ── Scene editor availability ───────────────────────────────────────────────

describe('Scene editor availability', () => {
  it('preloads the editor chunk when the builder mounts, before the first canvas add', () => {
    const source = readFileSync(resolve('src/components/ScenarioBuilder.svelte'), 'utf8');
    const preloadComment = source.indexOf('// Fetch the Scene editor chunk');
    const preloadCall = source.indexOf('loadSceneEditor();', preloadComment);
    const keyboardSetup = source.indexOf(
      "window.addEventListener('keydown', handleKeyDown)",
      preloadComment
    );

    expect(preloadComment).toBeGreaterThan(-1);
    expect(preloadCall).toBeGreaterThan(preloadComment);
    expect(preloadCall).toBeLessThan(keyboardSetup);
  });
});

describe('Builder minimap', () => {
  it('draws the viewport mask in the visible 150 × 100 map, not a larger clipped SVG', () => {
    const { target } = mountBuilder();
    const svg = target.querySelector('.svelte-flow__minimap-svg');
    expect(svg?.querySelector('.svelte-flow__minimap-mask')).toBeTruthy();
    expect([svg?.getAttribute('width'), svg?.getAttribute('height')]).toEqual(['150', '100']);
  });
});

describe('Explorer rail chrome', () => {
  it('contains narrow content and gives the collapsed vertical label bottom breathing room', () => {
    const source = readFileSync(resolve('src/components/ScenarioBuilder.svelte'), 'utf8');

    expect(source).toContain("'} min-w-0 overflow-hidden flex-col border-border bg-surface");
    expect(source).toContain('rounded-md pb-3 pt-1 text-fg-faint');
    expect(source).toContain('title="Expand the Explorer"');
  });
});

describe('Builder workspace restoration', () => {
  it('restores tabs, active Scene, and active lens, then writes changes through', async () => {
    const scenario = fixtureScenario();
    expect(
      saveBuilderWorkspace(scenario, {
        tabs: [
          { id: 'n1', pinned: true },
          { id: 'n2', pinned: true },
        ],
        activeSceneId: 'n2',
        lenses: [{ sceneId: 'n2', lens: 'rules' }],
      })
    ).toBe(true);

    const { target } = mountBuilder();
    await vi.waitFor(
      () => {
        flushSync();
        expect(
          target.querySelector<HTMLInputElement>('input[aria-label="Scene name"]')?.value
        ).toBe('Scene n2');
      },
      { timeout: 60000, interval: 50 }
    );

    const tabLabels = [...target.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) =>
      tab.textContent?.trim()
    );
    expect(tabLabels).toContain('Scene n1');
    expect(tabLabels).toContain('Scene n2');
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('button[aria-current="true"]')].find(
        (button) => button.textContent?.includes('Rules')
      )
    ).toBeTruthy();

    btnWith(explorerPane(target), 'Scene n1')!.click();
    flushSync();
    expect(loadBuilderWorkspace(scenario).activeSceneId).toBe('n1');

    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Reads'))!
      .click();
    flushSync();
    expect(loadBuilderWorkspace(scenario).lenses).toContainEqual({ sceneId: 'n1', lens: 'reads' });

    target.querySelector<HTMLButtonElement>('button[aria-label="Close Scene n2"]')!.click();
    flushSync();
    expect(loadBuilderWorkspace(scenario).tabs).toEqual([{ id: 'n1', pinned: true }]);
    expect(localStorage.getItem(workspaceStorageKey(scenario.id))).not.toBeNull();
  });
});

describe('the URL names the scenario being edited (refresh recovery, 2026-08-18)', () => {
  // Measured before the fix: open a bare /builder, add a node, refresh — canvas
  // back to one node and the editor closed. Auto-save HAD persisted the work;
  // `onMount` just found no `?id=` and called `newScenario()`, so every refresh
  // minted a fresh uuid and abandoned the saved scenario in the library. The
  // workspace record (tabs, active Scene, lens) was correct all along — it is
  // keyed by scenario id, and the id it was keyed to was the one the builder
  // stopped opening.
  const search = () => new URLSearchParams(window.location.search);

  function saveNow() {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    flushSync();
  }

  afterEach(() => {
    history.replaceState(null, '', '/builder');
  });

  it('stamps the id of the scenario that was actually persisted', () => {
    history.replaceState(null, '', '/builder');
    mountBuilder();
    expect(search().get('id')).toBeNull();

    saveNow();

    expect(search().get('id')).toBe('scn-test');
  });

  it('re-points at the scenario now open instead of keeping a stale id', () => {
    history.replaceState(null, '', '/builder?id=some-other-scenario');
    mountBuilder();

    saveNow();

    expect(search().get('id')).toBe('scn-test');
    // One id, not an accumulated list.
    expect([...search().getAll('id')]).toEqual(['scn-test']);
  });

  it('preserves the other params it found, so a live join is not broken', () => {
    history.replaceState(null, '', '/builder?live=1');
    mountBuilder();

    saveNow();

    expect(search().get('live')).toBe('1');
    expect(search().get('id')).toBe('scn-test');
  });

  it('replaces rather than pushes, so Back still leaves the builder', () => {
    history.replaceState(null, '', '/builder');
    const pushed = vi.spyOn(history, 'pushState');
    mountBuilder();

    saveNow();
    saveNow(); // a second save must not stack another entry either

    expect(pushed).not.toHaveBeenCalled();
    pushed.mockRestore();
  });
});

describe('a bare /builder resumes where you left off (2026-08-18)', () => {
  // Bare `/builder` is reached by a bookmark, a typed URL, or a nav link — none
  // of which mean "mint me an empty Scenario". The costly failure is arriving to
  // a blank canvas when you wanted your Scenario back; the reverse mistake is
  // one click on New. Both resume paths fail closed through `loadScenario`.

  /** Mount WITHOUT the usual fixture override, so onMount's choice is visible. */
  function mountRaw() {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const comp = mount(ScenarioBuilder as never, { target, props: {} });
    flushSync();
    mounted = {
      target,
      cleanup: () => {
        unmount(comp);
        target.remove();
      },
    };
    return mounted;
  }

  afterEach(() => {
    history.replaceState(null, '', '/builder');
  });

  it('reopens the Scenario the builder was last in', () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    rememberLastBuilderScenario(saved.id);
    history.replaceState(null, '', '/builder');

    mountRaw();

    expect(get(currentScenario)?.id).toBe(saved.id);
    // ...and the URL now names it, so a refresh takes the same load path.
    expect(new URLSearchParams(window.location.search).get('id')).toBe(saved.id);
  });

  it('mints a fresh Scenario when the remembered one is gone', () => {
    rememberLastBuilderScenario('scenario-that-was-deleted');
    history.replaceState(null, '', '/builder');

    mountRaw();

    const id = get(currentScenario)?.id;
    expect(id).toBeTruthy();
    expect(id).not.toBe('scenario-that-was-deleted');
    // Nothing unsaved gets stamped into the URL.
    expect(new URLSearchParams(window.location.search).get('id')).toBeNull();
  });

  it('mints a fresh Scenario when there is nothing to resume', () => {
    history.replaceState(null, '', '/builder');

    mountRaw();

    expect(get(currentScenario)?.id).toBeTruthy();
    expect(readLastBuilderScenario()).toBeNull();
  });

  it('?new=1 mints a fresh Scenario even when there is one to resume', () => {
    // Regression (audit, 2026-08-18): the library's "Create new" was a bare
    // /builder link, so resume turned a button that promises a blank Scenario
    // into one that reopens an existing one — and auto-save would then write
    // the author's "new" work over it.
    const saved = saveScenario(fixtureScenario()).scenario;
    rememberLastBuilderScenario(saved.id);
    history.replaceState(null, '', '/builder?new=1');

    mountRaw();

    expect(get(currentScenario)?.id).not.toBe(saved.id);
    // The remembered Scenario is untouched — a fresh one does not steal it.
    expect(readLastBuilderScenario()).toBe(saved.id);
  });

  it('strips ?new=1, so refreshing does not mint another Scenario each time', () => {
    // Left in place the flag would re-create on every refresh — the original
    // abandoned-workspace bug wearing a different hat.
    history.replaceState(null, '', '/builder?new=1');

    mountRaw();

    expect(new URLSearchParams(window.location.search).get('new')).toBeNull();
  });

  it('an explicit ?id= always wins over the remembered one', () => {
    const wanted = saveScenario(fixtureScenario()).scenario;
    const other = saveScenario({ ...fixtureScenario(), id: 'scn-other' }).scenario;
    rememberLastBuilderScenario(other.id);
    history.replaceState(null, '', '/builder?id=' + wanted.id);

    mountRaw();

    expect(get(currentScenario)?.id).toBe(wanted.id);
    // ...and it becomes the new resume target.
    expect(readLastBuilderScenario()).toBe(wanted.id);
  });
});

describe('the resume pointer is written once per Scenario, not per save', () => {
  // Rewriting it on every auto-save made it mean "most recently SAVED", which
  // two tabs get wrong: a pending timer in the tab holding A can put A back as
  // the resume target after B was opened in another tab, and a throttled
  // background tab can land that write arbitrarily late.
  afterEach(() => {
    history.replaceState(null, '', '/builder');
  });

  it('a later save does not re-stamp a pointer another tab has moved on', () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    history.replaceState(null, '', `/builder?id=${saved.id}`);

    const target = document.createElement('div');
    document.body.appendChild(target);
    const comp = mount(ScenarioBuilder as never, { target, props: {} });
    flushSync();
    mounted = {
      target,
      cleanup: () => {
        unmount(comp);
        target.remove();
      },
    };

    expect(readLastBuilderScenario()).toBe(saved.id);

    // Another tab opens a different Scenario and claims the pointer.
    rememberLastBuilderScenario('opened-in-another-tab');

    // This tab saves again (Ctrl+S stands in for the pending auto-save timer).
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    flushSync();

    expect(readLastBuilderScenario()).toBe('opened-in-another-tab');
  });
});

describe('a Scenario adopted from outside the builder is still named by the URL', () => {
  // A live join adopts the received snapshot through saveScenario() directly and
  // then clears hasUnsavedChanges, so neither persistScenario() nor the
  // auto-save effect ever runs for it. When the handoff ?id= names a Scenario
  // this profile does not have, the join lands under a NEW id while the address
  // bar still says the old one — and the capability has already been stripped
  // from the hash, so a refresh could neither reload it nor rejoin.
  afterEach(() => {
    history.replaceState(null, '', '/builder');
  });

  it('re-points the URL and the pointer when the Scenario is swapped underneath', () => {
    history.replaceState(null, '', '/builder?id=handoff-id-not-in-this-profile');
    mountBuilder();

    // Stand in for joinLiveSession: persist the received Scenario, then set it.
    const received = saveScenario({ ...fixtureScenario(), id: 'received-over-the-wire' }).scenario;
    currentScenario.set(received);
    flushSync();

    expect(new URLSearchParams(window.location.search).get('id')).toBe(received.id);
    expect(readLastBuilderScenario()).toBe(received.id);
  });

  it('does not name a Scenario that is not in the library', () => {
    history.replaceState(null, '', '/builder');
    mountBuilder();

    // fixtureScenario() was never saved — nothing to point at yet.
    expect(new URLSearchParams(window.location.search).get('id')).toBeNull();
    expect(readLastBuilderScenario()).toBeNull();
  });
});

describe('Explorer per-Scene actions', () => {
  it('confirms deletion and records the store node:remove operation', async () => {
    resetDismissedWarnings();
    const { target } = mountBuilder();
    const explorer = explorerPane(target);
    const historyBefore = get(historyStore).undoStack.length;

    explorer.querySelector<HTMLButtonElement>('button[aria-label="Actions for Scene n2"]')!.click();
    flushSync();
    const menu = document.querySelector<HTMLElement>('.context-menu')!;
    expect(menu).toBeTruthy();
    const deleteItem = [...menu.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Delete'
    );
    expect(deleteItem).toBeTruthy();
    deleteItem!.click();
    flushSync();

    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Delete this node?"]'
    );
    expect(dialog).toBeTruthy();
    const confirm = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Delete'
    );
    confirm!.click();
    await Promise.resolve();
    flushSync();

    expect(get(currentScenario)?.nodes.map((candidate) => candidate.id)).toEqual(['n1']);
    expect(get(historyStore).undoStack).toHaveLength(historyBefore + 1);
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('node:remove');

    undo();
    flushSync();
    expect(get(currentScenario)?.nodes.map((candidate) => candidate.id)).toEqual(['n1', 'n2']);
  });

  it('offers all four actions and starts the existing connect flow after adding a path', () => {
    const { target } = mountBuilder();
    const explorer = explorerPane(target);

    explorer.querySelector<HTMLButtonElement>('button[aria-label="Actions for Scene n2"]')!.click();
    flushSync();
    const menu = document.querySelector<HTMLElement>('.context-menu')!;
    const labels = [...menu.querySelectorAll<HTMLButtonElement>('button')].map((button) =>
      button.textContent?.trim()
    );
    expect(labels).toEqual(['Duplicate', 'Add path from here', 'Jump to canvas', 'Delete']);

    const addPath = [...menu.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Add path from here'
    )!;
    addPath.click();
    flushSync();

    const updated = get(currentScenario)!.nodes.find((candidate) => candidate.id === 'n2')!;
    const output = updated.data.outputs?.[0];
    expect(output).toBeTruthy();
    expect(placedChoiceMarkers(updated.data.content)).toEqual([
      { id: output!.id, label: 'New path' },
    ]);
    expect(get(connectionState)).toMatchObject({
      isConnecting: true,
      sourceNodeId: 'n2',
      sourceOutputId: output!.id,
    });
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('transaction');
  });

  it('an armed connection cannot target the entry Scene (repair 2026-08-10)', () => {
    // The retired drag modes enforced this structurally (no target handle on
    // the start node); the sole click path only blocked self-targeting.
    const { target } = mountBuilder();
    const explorer = explorerPane(target);
    explorer.querySelector<HTMLButtonElement>('button[aria-label="Actions for Scene n2"]')!.click();
    flushSync();
    const menu = document.querySelector<HTMLElement>('.context-menu')!;
    [...menu.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Add path from here')!
      .click();
    flushSync();
    expect(get(connectionState).isConnecting).toBe(true);

    // jsdom renders no Svelte Flow canvas, so assert the DECISION seam the
    // click handler consults (isValidConnectionTarget) — the entry Scene and
    // the source itself are illegal targets; an ordinary third node is legal.
    const state = get(connectionState);
    expect(isValidConnectionTarget(state, 'n1', 'n1')).toBe(false); // entry Scene
    expect(isValidConnectionTarget(state, 'n2', 'n1')).toBe(false); // self
    expect(isValidConnectionTarget(state, 'n3', 'n1')).toBe(true); // ordinary node
    expect(get(currentScenario)!.edges.some((edge) => edge.target === 'n1')).toBe(false);
    cancelConnection();
  });
});

describe('canonical Scene rename', () => {
  it('keeps typing as a draft, commits once, and undoes the whole rename', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n1');
    const input = target.querySelector<HTMLInputElement>('input[aria-label="Scene name"]')!;
    const historyBefore = get(historyStore).undoStack.length;

    input.focus();
    input.value = 'Renamed Scene';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    flushSync();
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Scene n1');
    expect(get(historyStore).undoStack.length).toBe(historyBefore);

    input.blur();
    flushSync();
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Renamed Scene');
    expect(get(historyStore).undoStack.length).toBe(historyBefore + 1);
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('node:update');

    undo();
    flushSync();
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Scene n1');
  });

  it('renders a brief history notice when undo skips a deleted target', () => {
    const { target } = mountBuilder();
    const unsubscribe = onLocalOperation(() => {});
    try {
      updateNodeData('n1', { title: 'Renamed Scene' });
      const current = get(currentScenario)!;
      const removed = current.nodes.find((candidate) => candidate.id === 'n1')!;
      const remoteDelete: Operation = {
        id: 'remote-delete',
        type: 'node:remove',
        timestamp: Date.now(),
        scenarioId: current.id,
        actorId: 'remote-actor',
        seq: 1,
        payload: { nodeId: removed.id },
        inverse: {
          node: removed,
          nodeIndex: 0,
          connectedEdges: [],
          connectedEdgeIndices: [],
          previousStartNodeId: current.startNodeId,
        },
      };
      applyRemoteOperation(remoteDelete);

      undo();
      flushSync();

      expect(target.querySelector('[role="status"]')?.textContent?.trim()).toBe(
        'Undo skipped: that item was deleted.'
      );
    } finally {
      unsubscribe();
    }
  });

  it('history notice uses the existing bottom status pill and polite live region', () => {
    const { target } = mountBuilder();
    const unsubscribe = onLocalOperation(() => {});
    try {
      updateNodeData('n1', { title: 'Renamed Scene' });
      const current = get(currentScenario)!;
      const removed = current.nodes.find((candidate) => candidate.id === 'n1')!;
      applyRemoteOperation({
        id: 'remote-delete',
        type: 'node:remove',
        timestamp: Date.now(),
        scenarioId: current.id,
        actorId: 'remote-actor',
        seq: 1,
        payload: { nodeId: removed.id },
        inverse: {
          node: removed,
          nodeIndex: 0,
          connectedEdges: [],
          connectedEdgeIndices: [],
          previousStartNodeId: current.startNodeId,
        },
      });

      undo();
      flushSync();

      const status = target.querySelector<HTMLElement>('[role="status"]')!;
      expect(status.getAttribute('aria-live')).toBe('polite');
      expect(status.className).toContain('bottom-16');
      expect(status.className).toContain('rounded-full');
    } finally {
      unsubscribe();
    }
  });

  it('cancels a title draft on Escape without recording an operation', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n1');
    const input = target.querySelector<HTMLInputElement>('input[aria-label="Scene name"]')!;
    const historyBefore = get(historyStore).undoStack.length;

    input.focus();
    input.value = 'Discarded draft';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    await vi.waitFor(() => {
      flushSync();
      expect(input.value).toBe('Scene n1');
    });
    expect(input.isConnected).toBe(true);
    expect(target.querySelector('input[aria-label="Scene name"]')).toBe(input);
    expect(get(currentScenario)?.nodes[0].data.title).toBe('Scene n1');
    expect(get(historyStore).undoStack.length).toBe(historyBefore);
  });

  it('routes the Explorer Rename action and focused-tab F2 to the same title field', async () => {
    const { target } = mountBuilder();
    const explorer = explorerPane(target);
    explorer.querySelector<HTMLButtonElement>('button[aria-label="Rename Scene n1"]')!.click();

    await vi.waitFor(() => {
      flushSync();
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Scene name');
    });

    const canvasButton = [...target.querySelectorAll<HTMLElement>('[role="tab"]')].find(
      (tab) => tab.textContent?.trim() === 'Canvas'
    )!;
    canvasButton.click();
    flushSync();
    const sceneTab = [...target.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) =>
      tab.textContent?.includes('Scene n1')
    )!;
    sceneTab.focus();
    sceneTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));

    await vi.waitFor(() => {
      flushSync();
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Scene name');
    });
  });

  it('does not route F2 from a tab close button into Rename', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n1');
    const canvasTab = [...target.querySelectorAll<HTMLElement>('[role="tab"]')].find(
      (tab) => tab.textContent?.trim() === 'Canvas'
    )!;
    canvasTab.click();
    flushSync();
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeNull();

    const close = target.querySelector<HTMLButtonElement>('button[aria-label="Close Scene n1"]')!;
    close.focus();
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    flushSync();

    expect(document.activeElement).toBe(close);
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeNull();
  });
});

// ── editor open → route into the editor's right inspector ───────────────────

describe('computed routing — Scene editor OPEN', () => {
  it('"+ New computed variable" opens inside the editor <aside>, not the floating panel', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n1');
    openVariablesTab(target);

    btnWith(explorerPane(target), 'New computed variable')!.click();
    flushSync();

    const input = nameInput(target);
    expect(input).toBeTruthy();
    // ONE host only — the definition editor didn't double-open
    expect(target.querySelectorAll('input[aria-label="Computed variable name"]').length).toBe(1);
    // it lives inside the Scene editor (AiryEditor's <section>) right inspector
    expect(input!.closest('section')).toBeTruthy();
    expect(input!.closest('aside')).toBeTruthy();
    // and NOT inside the canvas-level floating Panel (the literal `fixed` host;
    // the editor takeover only carries coarse:fixed, never bare `fixed`)
    expect(input!.closest('.fixed')).toBeNull();
  });

  it('"Edit definition" routes the existing entry into the editor <aside>', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n1');
    openVariablesTab(target);
    const explorer = explorerPane(target);

    btnWith(explorer, 'dangerHigh')!.click(); // expand the entry
    flushSync();
    btnWith(explorer, 'Edit definition')!.click();
    flushSync();

    const input = nameInput(target);
    expect(input).toBeTruthy();
    expect(input!.value).toBe('dangerHigh');
    expect(input!.closest('aside')).toBeTruthy();
    expect(input!.closest('.fixed')).toBeNull();
  });

  it('cancel clears the create-from-Explorer selection (no dangling inspector state)', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n1');
    openVariablesTab(target);
    btnWith(explorerPane(target), 'New computed variable')!.click();
    flushSync();
    expect(nameInput(target)).toBeTruthy();

    target
      .querySelector<HTMLButtonElement>('button[aria-label="Close computed variable editor"]')!
      .click();
    flushSync();
    expect(nameInput(target)).toBeNull();
  });
});

// ── canvas context → the floating panel path, exactly as before ─────────────

// ── Variables routing — the Explorer absorbs VariablesPanel (M4) ────────────

describe('Variables routing — app menu / ⌘K open the Explorer Variables tab', () => {
  /** The Explorer's Variables tab button (role=tab). */
  function variablesTab(target: HTMLElement): HTMLButtonElement {
    const tab = [
      ...explorerPane(target).querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
    ].find((b) => (b.textContent ?? '').includes('Variables'));
    expect(tab).toBeTruthy();
    return tab!;
  }

  it('the app-menu "Variables" item routes to the Explorer (no floating panel)', () => {
    const { target } = mountBuilder();
    expect(variablesTab(target).getAttribute('aria-selected')).toBe('false');

    target.querySelector<HTMLButtonElement>('button[aria-label^="App menu"]')!.click();
    flushSync();
    // The app-menu panel is body-portaled (popoverPortal), not a child of the
    // builder root — look it up on the document, not inside `target`.
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu).toBeTruthy();
    [...menu.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => (b.textContent ?? '').trim() === 'Variables')!
      .click();
    flushSync();

    expect(variablesTab(target).getAttribute('aria-selected')).toBe('true');
    // the retired modal never appears — variable editing lives IN the Explorer
    expect(btnWith(explorerPane(target), 'New variable')).toBeTruthy();
    expect(target.querySelector('.fixed input[aria-label="Variable name"]')).toBeNull();
  });

  it('the ⌘K "Variables & state" command routes to the Explorer Variables tab', () => {
    const { target } = mountBuilder();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    flushSync();
    const palette = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Command palette"]'
    )!;
    expect(palette).toBeTruthy();
    btnWith(palette, 'Variables & state')!.click();
    flushSync();

    expect(variablesTab(target).getAttribute('aria-selected')).toBe('true');
  });

  it('routes from within an OPEN Scene editor too (the Explorer stays visible)', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n1');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    flushSync();
    const palette = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Command palette"]'
    )!;
    btnWith(palette, 'Variables & state')!.click();
    flushSync();

    expect(variablesTab(target).getAttribute('aria-selected')).toBe('true');
    // the editor stays open (desktop: Explorer sits beside it)
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeTruthy();
    // and the Explorer's in-place editor is reachable
    expect(btnWith(explorerPane(target), 'New variable')).toBeTruthy();
  });
});

describe('computed routing — canvas context (no editor open)', () => {
  it('"+ New computed variable" still opens the floating canvas panel', () => {
    const { target } = mountBuilder();
    openVariablesTab(target);

    btnWith(explorerPane(target), 'New computed variable')!.click();
    flushSync();

    const input = nameInput(target);
    expect(input).toBeTruthy();
    // the floating Panel host (fixed sheet on mobile / fine:absolute on desktop)
    expect(input!.closest('.fixed')).toBeTruthy();
    // NOT inside any docked aside (Explorer or an editor inspector)
    expect(input!.closest('aside')).toBeNull();
  });

  it('"Edit definition" still opens the floating panel with the entry loaded', () => {
    const { target } = mountBuilder();
    openVariablesTab(target);
    const explorer = explorerPane(target);

    btnWith(explorer, 'dangerHigh')!.click();
    flushSync();
    btnWith(explorer, 'Edit definition')!.click();
    flushSync();

    const input = nameInput(target);
    expect(input).toBeTruthy();
    expect(input!.value).toBe('dangerHigh');
    expect(input!.closest('.fixed')).toBeTruthy();
    expect(input!.closest('aside')).toBeNull();
  });
});

describe('authored Settings navigation', () => {
  function scenarioPresentationRow(target: HTMLElement): HTMLButtonElement {
    const row = explorerPane(target).querySelector<HTMLButtonElement>(
      '[data-scenario-presentation-nav]'
    );
    expect(row).toBeTruthy();
    return row!;
  }

  async function expectDecisionSettingsFocus(target: HTMLElement): Promise<HTMLElement> {
    await vi.waitFor(() => {
      flushSync();
      expect(document.activeElement?.id).toBe('scenario-presentation-decision');
    });
    return target.querySelector<HTMLElement>('#scenario-presentation-decision')!;
  }

  it('opens the canonical Scenario section as an associated modal and returns focus on Escape', async () => {
    const { target } = mountBuilder();
    currentScenario.update((scenario) =>
      scenario
        ? {
            ...scenario,
            version: '3.0',
            settings: { ...(scenario.settings ?? {}), markup: { v: 1, engine: 'markdoc' } },
          }
        : scenario
    );
    clearHistory();
    hasUnsavedChanges.set(false);
    const before = structuredClone(get(currentScenario));
    const historyBefore = get(historyStore).undoStack.length;
    const row = scenarioPresentationRow(target);
    row.focus();
    row.click();
    flushSync();

    const decision = await expectDecisionSettingsFocus(target);
    const dialog = decision.closest<HTMLElement>('[role="dialog"]')!;
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('builder-settings-dialog-title');
    expect(target.querySelector('#builder-settings-dialog-title')?.textContent?.trim()).toBe(
      'Settings'
    );
    expect(target.querySelector('#scenario-presentation-heading')?.textContent?.trim()).toBe(
      'Scenario presentation'
    );
    expect(
      target.querySelector('#scenario-presentation-decision-heading')?.textContent?.trim()
    ).toBe('Decision defaults');
    const after = get(currentScenario)!;
    expect({ ...after, meta: { ...after.meta, modified: before!.meta.modified } }).toEqual(before);
    expect(get(hasUnsavedChanges)).toBe(false);
    expect(get(historyStore).undoStack).toHaveLength(historyBefore);
    expect(get(selectedNodeId)).toBeNull();

    const handledEscape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    handledEscape.preventDefault();
    dialog.dispatchEvent(handledEscape);
    flushSync();
    expect(dialog.isConnected).toBe(true);

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    flushSync();
    await vi.waitFor(() => {
      expect(
        target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
      ).toBeNull();
      expect(document.activeElement).toBe(row);
    });
  });

  it('contains backward Tab when the root Settings dialog initially owns focus', async () => {
    const { target } = mountBuilder();
    target.querySelector<HTMLButtonElement>('button[aria-label^="App menu"]')!.click();
    flushSync();
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    [...menu.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Settings')!
      .click();
    flushSync();

    const dialog = target.querySelector<HTMLElement>(
      '[role="dialog"][aria-labelledby="builder-settings-dialog-title"]'
    )!;
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog));
    const focusable = [
      ...dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ];

    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );

    expect(document.activeElement).toBe(focusable.at(-1));
  });

  it('contains Tab focus and closes only Settings from backdrop or close button', async () => {
    const { target } = mountBuilder();
    const row = scenarioPresentationRow(target);
    row.click();
    flushSync();
    await expectDecisionSettingsFocus(target);

    let dialog = target.querySelector<HTMLElement>(
      '[role="dialog"][aria-labelledby="builder-settings-dialog-title"]'
    )!;
    const focusable = [
      ...dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ];
    focusable.at(-1)!.focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(focusable[0]);

    const backdrop = dialog.parentElement!;
    backdrop.click();
    flushSync();
    await vi.waitFor(() =>
      expect(
        target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
      ).toBeNull()
    );

    row.click();
    flushSync();
    await expectDecisionSettingsFocus(target);
    dialog = target.querySelector<HTMLElement>(
      '[role="dialog"][aria-labelledby="builder-settings-dialog-title"]'
    )!;
    dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    flushSync();
    await vi.waitFor(() =>
      expect(
        target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
      ).toBeNull()
    );
  });

  it('keeps the Settings dialog host visible when mobile Explorer is the active view', async () => {
    const { target } = mountBuilder();
    const explorerTab = [...target.querySelectorAll<HTMLButtonElement>('nav button')].find(
      (button) => button.textContent?.trim() === 'Explorer'
    );
    expect(explorerTab).toBeTruthy();
    explorerTab!.click();
    flushSync();

    const canvasColumn = target.querySelector<HTMLElement>('[data-builder-canvas-column]')!;
    expect(canvasColumn.className).toContain('coarse:hidden');

    scenarioPresentationRow(target).click();
    flushSync();
    await expectDecisionSettingsFocus(target);

    expect(canvasColumn.className).not.toContain('coarse:hidden');
    expect(
      target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
    ).toBeTruthy();
  });

  it('routes Style to the same anchor, repeats focus, and gives Settings its own Back surface', async () => {
    const { target } = mountBuilder();
    currentScenario.update((scenario) =>
      scenario
        ? {
            ...scenario,
            nodes: scenario.nodes.map((candidate) =>
              candidate.id === 'n1'
                ? { ...candidate, data: { ...candidate.data, sceneMode: 'decision' as const } }
                : candidate
            ),
          }
        : scenario
    );
    clearHistory();
    await openEditorViaExplorer(target, 'Scene n1');
    btnWith(target, 'Style')!.click();
    flushSync();
    await vi.waitFor(() => expect(target.querySelector('[data-style-lens-decision]')).toBeTruthy());

    // The Scenario-defaults link is Mode-agnostic — Reading, Media and Back
    // apply to every Mode — so it sits in the lens footer, not inside the
    // Decision block.
    const open = btnWith(
      target.querySelector<HTMLElement>('[data-style-lens]')!,
      'Open Scenario defaults'
    )!;
    open.focus();
    open.click();
    flushSync();
    const decision = await expectDecisionSettingsFocus(target);
    expect(get(selectedNodeId)).toBe('n1');
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeTruthy();

    target
      .querySelector<HTMLButtonElement>(
        '[role="dialog"][aria-labelledby="builder-settings-dialog-title"] button[aria-label="Close"]'
      )!
      .focus();
    openScenarioDefaults('decision', 'n1');
    flushSync();
    await vi.waitFor(() => expect(document.activeElement).toBe(decision));

    history.replaceState({ cynOverlay: true }, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: { cynOverlay: true } }));
    flushSync();
    await vi.waitFor(() => {
      expect(
        target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
      ).toBeNull();
      expect(document.activeElement).toBe(open);
    });
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeTruthy();
    expect(target.querySelector('[data-style-lens-decision]')).toBeTruthy();
    expect(get(selectedNodeId)).toBe('n1');

    history.replaceState(null, '', window.location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    flushSync();
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeNull();
  });

  it('routes the facilitation query through the same targeted dialog path', async () => {
    const saved = saveScenario(fixtureScenario()).scenario;
    history.replaceState(null, '', `/builder?id=${saved.id}&settings=facilitation`);
    const target = document.createElement('div');
    document.body.appendChild(target);
    const comp = mount(ScenarioBuilder as never, { target, props: {} });
    flushSync();
    mounted = {
      target,
      cleanup: () => {
        unmount(comp);
        target.remove();
      },
    };

    await vi.waitFor(() => {
      flushSync();
      expect(document.activeElement?.id).toBe('scenario-facilitation-settings');
    });
    const dialog = target.querySelector<HTMLElement>(
      '[role="dialog"][aria-labelledby="builder-settings-dialog-title"]'
    )!;
    expect(dialog).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get('settings')).toBeNull();

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    flushSync();
    const appMenu = target.querySelector<HTMLButtonElement>('button[aria-label^="App menu"]')!;
    await vi.waitFor(() => {
      expect(
        target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
      ).toBeNull();
      expect(document.activeElement).toBe(appMenu);
    });
    history.replaceState(null, '', '/builder');
  });

  it('keeps the pinned reference editor across Scene changes and restores the Explorer on unpin', async () => {
    const { target } = mountBuilder();
    const documentId = '00000000-0000-4000-8000-000000000001';
    currentScenario.update((scenario) => ({
      ...scenario!,
      facilitation: {
        v: 1,
        supportDocuments: [{ id: documentId, title: 'Guide', content: '# Notes' }],
      },
    }));
    const rail = () =>
      target.querySelector<HTMLButtonElement>('[aria-label="Expand the Explorer"]');
    const startedCollapsed = !!rail();
    scenarioPresentationRow(target).click();
    flushSync();
    target.querySelector<HTMLButtonElement>('[data-settings-section="facilitation"]')!.click();
    flushSync();
    target.querySelector<HTMLButtonElement>('[data-facilitation-document]')!.click();
    flushSync();
    target.querySelector<HTMLButtonElement>('[aria-label="Open beside scene"]')!.click();
    flushSync();
    const reference = target.querySelector<HTMLElement>(`[data-pinned-reference="${documentId}"]`)!;
    const content = reference.querySelector('[data-support-document-content]');
    expect(content).toBeTruthy();
    expect(target.querySelector('[data-builder-settings-sheet]')).toBeNull();
    expect(rail()).toBeTruthy();
    expect(get(selectedNodeId)).toBe('n1');
    rail()!.click();
    flushSync();
    await openEditorViaExplorer(target, 'Scene n2');
    expect(get(selectedNodeId)).toBe('n2');
    expect(reference.querySelector('[data-support-document-content]')).toBe(content);
    reference.querySelector<HTMLButtonElement>('[aria-label="Unpin reference"]')!.click();
    flushSync();
    expect(target.querySelector('[data-pinned-reference]')).toBeNull();
    expect(!!rail()).toBe(startedCollapsed);
    expect(get(currentScenario)?.facilitation?.supportDocuments?.[0].content).toBe('# Notes');
  });

  it('closes targeted Settings instead of retargeting when Scenario identity changes', async () => {
    const { target } = mountBuilder();
    scenarioPresentationRow(target).click();
    flushSync();
    await expectDecisionSettingsFocus(target);

    currentScenario.set({ ...fixtureScenario(), id: 'scn-replacement' });
    flushSync();
    await vi.waitFor(() =>
      expect(
        target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
      ).toBeNull()
    );
  });

  it('unwinds targeted Settings sentinels when loading a different persisted Scenario', async () => {
    const original = saveScenario(fixtureScenario()).scenario;
    const replacement = saveScenario({
      ...fixtureScenario(),
      id: 'scn-persisted-replacement',
      meta: { ...fixtureScenario().meta, title: 'Persisted replacement' },
    }).scenario;
    history.replaceState(null, '', '/scenarios');
    history.pushState(null, '', `/builder?id=${original.id}`);
    const target = document.createElement('div');
    document.body.appendChild(target);
    const comp = mount(ScenarioBuilder as never, { target, props: {} });
    flushSync();
    mounted = {
      target,
      cleanup: () => {
        unmount(comp);
        target.remove();
      },
    };

    scenarioPresentationRow(target).click();
    flushSync();
    await expectDecisionSettingsFocus(target);
    expect(history.state?.cynSettings).toBe(true);

    expect(loadScenario(replacement.id)).toBe(true);
    flushSync();

    await vi.waitFor(() => {
      flushSync();
      expect(
        target.querySelector('[role="dialog"][aria-labelledby="builder-settings-dialog-title"]')
      ).toBeNull();
      expect(get(currentScenario)?.id).toBe(replacement.id);
      expect(new URLSearchParams(window.location.search).get('id')).toBe(replacement.id);
      expect(history.state?.cynSettings).not.toBe(true);
      expect(history.state?.cynOverlay).not.toBe(true);
    });

    history.back();
    await vi.waitFor(() => expect(window.location.pathname).toBe('/scenarios'));
    history.replaceState(null, '', '/builder');
  });
});

describe('ScenarioBuilder portable export consent', () => {
  it('cancels unavailable media without a download or success notice', async () => {
    const { activeConfirm } = await import('@/stores/confirmStore');
    const assets = await import('@/lib/assets/assetStore');
    const read = vi.spyOn(assets, 'getAsset').mockResolvedValue(null);
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const { target } = mountBuilder();
      currentScenario.update((scenario) =>
        scenario
          ? {
              ...scenario,
              meta: { ...scenario.meta, cover: { image: `asset:sha256-${'a'.repeat(64)}` } },
            }
          : null
      );
      flushSync();
      target.querySelector<HTMLButtonElement>('[data-builder-app-menu-trigger]')!.click();
      flushSync();
      btnWith(document.body, 'Export scenario')!.click();
      flushSync();
      await vi.waitFor(() =>
        expect(get(activeConfirm)?.confirmLabel).toBe('Export without these files')
      );
      const dialog = document.querySelector<HTMLElement>(
        '[aria-label="Some media is unavailable on this device"]'
      )!;
      btnWith(dialog, 'Cancel')!.click();
      flushSync();
      await vi.waitFor(() => expect(target.textContent).toContain('Export cancelled.'));
      expect(anchor).not.toHaveBeenCalled();
      expect(target.textContent).not.toContain('Scenario downloaded.');
    } finally {
      activeConfirm.set(null);
      read.mockRestore();
      anchor.mockRestore();
    }
  });
});

// ── used-but-not-imported guard ──────────────────────────────────────────────

describe('ScenarioBuilder imports every connectionStore symbol it calls', () => {
  it('has no undeclared connectionStore reference', () => {
    // A real bug this catches (2026-08-16): the builder called
    // `isValidConnectionTarget` without importing it, so completing a
    // click-to-connect threw a ReferenceError — no edge was written and the
    // banner stayed up. The unit test above passed the whole time, because it
    // imports the helper directly and never exercises the component's wiring.
    // `astro check` did not flag it either, so this cheap source check stands
    // in for the type gate's blind spot.
    const source = readFileSync(
      resolve(process.cwd(), 'src/components/ScenarioBuilder.svelte'),
      'utf8'
    );

    const importBlock = /import\s*\{([^}]+)\}\s*from\s*'@\/stores\/connectionStore'/.exec(source);
    expect(importBlock, 'ScenarioBuilder must import from connectionStore').toBeTruthy();
    const imported = new Set(
      importBlock![1]
        .split(',')
        .map((s) =>
          s
            .trim()
            .split(/\s+as\s+/)[0]
            .trim()
        )
        .filter(Boolean)
    );

    // Every exported function of the store that the component actually calls.
    const candidates = [
      'startConnection',
      'cancelConnection',
      'getConnectionState',
      'isConnecting',
      'isValidConnectionTarget',
    ];
    const missing = candidates.filter(
      (name) => new RegExp(`(?<![\\w$.])${name}\\s*\\(`).test(source) && !imported.has(name)
    );
    expect(missing, `called but not imported: ${missing.join(', ')}`).toEqual([]);
  });
});
