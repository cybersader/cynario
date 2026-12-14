/**
 * RENDER pins for the 2026-06-26 WATCH pair — "empty player + can't reopen
 * Start from Explorer" (knowledge-base/01-working/2026-06-26-airy-editor-build-plan.md).
 *
 * Both symptoms surfaced while a workflow was live-editing the render path and
 * were diagnosed as transient stale-HMR. The runtime is unit-tested but nothing
 * mounted the REAL ScenarioPlayer, and nothing exercised close-then-reopen of
 * the Start scene via the Explorer — so a real regression could hide behind the
 * "transient" diagnosis. These tests pin both behaviors on the stable tree:
 *   (1) the player mounts the bundled sample scenarios and renders the start
 *       scene's title + content + choices — never the Loading/blank fallback;
 *   (2) the builder's Explorer opens the Start scene, and REOPENS it after its
 *       tab is closed (peek → close → peek again).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario, selectedNodeId } from '@/stores/scenarioStore';
import { saveScenario } from '@/lib/storage';
import {
  createSampleScenario,
  createLogicSampleScenario,
  SAMPLE_SCENARIO_ID,
  LOGIC_SAMPLE_SCENARIO_ID,
} from '@/lib/sampleScenario';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';

// ── jsdom polyfills SvelteFlow needs to mount (builder half) ────────────────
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

// ── mount helpers ───────────────────────────────────────────────────────────

let mounted: { target: HTMLElement; cleanup: () => void } | null = null;

function mountComp(Comp: unknown, props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  // `as never`: Astro types the `.svelte` default export with its client-directive
  // wrapper — a type-only mismatch with Svelte's mount() (the mount runs fine).
  const comp = mount(Comp as never, { target, props });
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
  // the player persists scenarios + play logs; don't bleed across tests
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

function btnWith(root: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes(text)
    ) ?? null
  );
}

// ── (1) the player renders the start scene of the bundled samples ───────────

/** Seed a scenario into localStorage and mount the player at /player?id=… */
function mountPlayerFor(scenario: Scenario) {
  saveScenario(scenario);
  window.history.replaceState(null, '', `/player?id=${scenario.id}`);
  return mountComp(ScenarioPlayer);
}

describe('WATCH pin — the player renders the start scene (never the blank fallback)', () => {
  it('basic sample: start title + content + both choices render', () => {
    const { target } = mountPlayerFor(createSampleScenario());
    const text = target.textContent ?? '';
    // the empty-player failure mode is the stuck Loading/blank state
    expect(text).not.toContain('Loading...');
    expect(text).not.toContain('Unable to Load Scenario');
    // start scene actually rendered: title, markdown body, choice buttons
    expect(text).toContain('Monday Morning');
    expect(target.querySelector('.markdown-content')?.textContent).toContain('IT Support');
    expect(btnWith(target, 'Click the link')).toBeTruthy();
    expect(btnWith(target, 'Check the sender')).toBeTruthy();
  });

  it('basic sample: a choice advances off the start scene (render → interaction alive)', () => {
    const { target } = mountPlayerFor(createSampleScenario());
    btnWith(target, 'Check the sender')!.click();
    flushSync();
    expect(target.textContent).toContain('Checking the Sender');
  });

  it('logic sample: templated start scene renders (variables + onEnter in play)', () => {
    const { target } = mountPlayerFor(createLogicSampleScenario());
    const text = target.textContent ?? '';
    expect(text).not.toContain('Loading...');
    expect(text).toContain('Monday Morning');
    expect(btnWith(target, 'Check the sender first')).toBeTruthy();
  });

  it('sanity: the seeded ids match the bundled samples', () => {
    expect(createSampleScenario().id).toBe(SAMPLE_SCENARIO_ID);
    expect(createLogicSampleScenario().id).toBe(LOGIC_SAMPLE_SCENARIO_ID);
  });
});

// ── (2) the Explorer opens — and REOPENS — the Start scene ──────────────────

function node(id: string, over: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: `Scene ${id}`, content: 'Hello', ...over },
  };
}

/** Two-scene fixture with an EXPLICIT startNodeId — the WATCH item is about Start. */
function builderScenario(): Scenario {
  return {
    id: 'scn-watch',
    version: '2',
    startNodeId: 'n1',
    meta: { title: 'Watch', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [node('n1'), node('n2')],
    edges: [],
  };
}

function mountBuilder() {
  const m = mountComp(ScenarioBuilder);
  // onMount ran newScenario() — replace it with the fixture the test drives
  currentScenario.set(builderScenario());
  flushSync();
  return m;
}

/** The Explorer pane — the builder's FIRST aside (the editor's aside comes later). */
function explorerPane(target: HTMLElement): HTMLElement {
  const aside = target.querySelector<HTMLElement>('aside');
  expect(aside).toBeTruthy();
  return aside!;
}

/** Click a Scene in the Explorer and wait for the (lazy-loaded) editor to mount. */
async function openEditorViaExplorer(target: HTMLElement, title: string) {
  btnWith(explorerPane(target), title)!.click();
  flushSync();
  await vi.waitFor(
    () => {
      flushSync();
      expect(target.querySelector('input[aria-label="Scene name"]')).toBeTruthy();
    },
    { timeout: 60000, interval: 50 }
  );
}

describe('WATCH pin — reopen the Start scene from the Explorer', () => {
  it('open → close the tab → the same Explorer click reopens the Start scene', async () => {
    const { target } = mountBuilder();

    // first open — the Explorer peeks the Start scene into the editor
    await openEditorViaExplorer(target, 'Scene n1');
    expect(get(selectedNodeId)).toBe('n1');

    // close its tab (the only tab, so the editor closes with it)
    const close = target.querySelector<HTMLButtonElement>('button[aria-label="Close Scene n1"]');
    expect(close).toBeTruthy();
    close!.click();
    flushSync();
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeNull();
    expect(get(selectedNodeId)).toBeNull();

    // the WATCH failure mode: this second click did nothing / stayed blank
    await openEditorViaExplorer(target, 'Scene n1');
    expect(get(selectedNodeId)).toBe('n1');
  });

  it('reopen also works from a NON-start scene (tab hop, not a fresh editor load)', async () => {
    const { target } = mountBuilder();
    await openEditorViaExplorer(target, 'Scene n2');
    expect(get(selectedNodeId)).toBe('n2');

    // hop to Start while the editor stays open — peek replaces the peek tab
    btnWith(explorerPane(target), 'Scene n1')!.click();
    flushSync();
    expect(get(selectedNodeId)).toBe('n1');
    expect(target.querySelector('input[aria-label="Scene name"]')).toBeTruthy();
  });

  // The Builder opens an EMPTY child, removes the navigation checkpoints that the
  // browser cloned into it, releases the issuer's ticket, then navigates the child
  // to the Player. These helpers stand in for that child window.
  const VISIT_KEY = 'cynario:protected-visit:1234567890123.00000000-0000-4000-8000-000000000000';
  function childStorage(seed: Record<string, string> = {}): Storage {
    // Data keys are own enumerable properties, as on a real Storage object.
    const store = Object.create({
      getItem(this: Record<string, string>, key: string) {
        return Object.hasOwn(this, key) ? this[key] : null;
      },
      setItem(this: Record<string, string>, key: string, value: string) {
        this[key] = String(value);
      },
      removeItem(this: Record<string, string>, key: string) {
        delete this[key];
      },
    });
    return Object.assign(store, seed) as unknown as Storage;
  }
  function playerChild(seed: Record<string, string> = {}) {
    const replace = vi.fn();
    const close = vi.fn();
    const child = {
      opener: window as Window | null,
      sessionStorage: childStorage(seed),
      location: { replace },
      close,
    };
    return { child: child as unknown as Window, replace, close };
  }
  function issuerSnapshot(): Record<string, string> {
    const copy: Record<string, string> = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)!;
      copy[key] = sessionStorage.getItem(key)!;
    }
    return copy;
  }

  it('Builder Test issues a nonce-bound ticket instead of URL-activated test flags', () => {
    const { child, replace } = playerChild();
    // What the browser would clone into the child at the moment it is created.
    let clonedAtOpen: Record<string, string> = {};
    const opened = vi.spyOn(window, 'open').mockImplementation(() => {
      clonedAtOpen = issuerSnapshot();
      return child;
    });
    const { target } = mountBuilder();
    const test = target.querySelector<HTMLButtonElement>('button[aria-label="Test scenario"]');
    expect(test).toBeTruthy();

    test!.click();
    flushSync();

    // Exactly one child, opened empty: the destination is never a window.open argument.
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened.mock.calls[0][0]).toBe('about:blank');
    expect(opened.mock.calls[0][1]).toBe('_blank');

    // The child is navigated exactly once, to the ticketed Player destination.
    expect(replace).toHaveBeenCalledTimes(1);
    const destination = String(replace.mock.calls[0][0]);
    const url = new URL(destination, window.location.origin);
    expect(url.pathname.replace(/\/$/, '')).toBe('/player');
    expect(url.searchParams.get('launch')).toBe('1');
    expect(url.searchParams.get('origin')).toBe('builder');
    expect(url.searchParams.has('startNode')).toBe(false);
    expect(url.searchParams.has('from')).toBe(false);
    const nonce = url.searchParams.get('testTicket');
    expect(nonce).toBeTruthy();
    // The ticket existed when the child was created, so the child received its copy.
    expect(JSON.parse(clonedAtOpen[`cynario:player-test-ticket:${nonce}`])).toEqual({
      format: 'cynario-player-test-ticket/1',
      scenarioId: 'scn-watch',
      overrides: {},
    });
  });

  it('releases the Builder ticket after a Player window receives its cloned copy', () => {
    const { child, replace, close } = playerChild();
    const order: string[] = [];
    const opened = vi.spyOn(window, 'open').mockImplementation(() => {
      order.push('open');
      return child;
    });
    replace.mockImplementation(() => {
      const nonce = new URL(
        String(replace.mock.calls[0][0]),
        window.location.origin
      ).searchParams.get('testTicket');
      // The issuer's copy is already gone when the child starts navigating.
      order.push(
        sessionStorage.getItem(`cynario:player-test-ticket:${nonce}`) === null
          ? 'navigate-after-release'
          : 'navigate-before-release'
      );
    });
    const { target } = mountBuilder();
    const test = target.querySelector<HTMLButtonElement>('button[aria-label="Test scenario"]');

    test!.click();
    flushSync();

    expect(opened).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);
    const destination = String(replace.mock.calls[0][0]);
    const nonce = new URL(destination, window.location.origin).searchParams.get('testTicket');
    expect(nonce).toBeTruthy();
    expect(sessionStorage.getItem(`cynario:player-test-ticket:${nonce}`)).toBeNull();
    expect(order).toEqual(['open', 'navigate-after-release']);
    expect(close).not.toHaveBeenCalled();
    expect((child as unknown as { opener: Window | null }).opener).toBeNull();
  });

  it('removes cloned protected checkpoints from the Player child and keeps the issuer own', () => {
    sessionStorage.setItem(VISIT_KEY, 'https://source.test/private?token=issuer');
    const { child, replace, close } = playerChild({
      [VISIT_KEY]: 'https://source.test/private?token=issuer',
      'cynario:protected-navigation': 'legacy-slot',
      cynario_source_replacement_prefill: 'https://replacement.test/index.json',
      'unrelated:key': 'kept',
    });
    vi.spyOn(window, 'open').mockImplementation(() => child);
    const { target } = mountBuilder();

    target.querySelector<HTMLButtonElement>('button[aria-label="Test scenario"]')!.click();
    flushSync();

    const cloned = (child as unknown as { sessionStorage: Storage }).sessionStorage;
    expect(Object.keys(cloned)).toEqual(['unrelated:key']);
    // The issuing tab never loses its own checkpoint.
    expect(sessionStorage.getItem(VISIT_KEY)).toBe('https://source.test/private?token=issuer');
    expect(replace).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  it('reports a blocked popup and leaves no test ticket behind', () => {
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null);
    const alerted = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { target } = mountBuilder();

    target.querySelector<HTMLButtonElement>('button[aria-label="Test scenario"]')!.click();
    flushSync();

    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened.mock.calls[0][0]).toBe('about:blank');
    expect(alerted).toHaveBeenCalledTimes(1);
    expect(String(alerted.mock.calls[0][0])).toContain('Test mode did not open');
    const leftover = Object.keys(issuerSnapshot()).filter((key) =>
      key.startsWith('cynario:player-test-ticket:')
    );
    expect(leftover).toEqual([]);
  });
});
