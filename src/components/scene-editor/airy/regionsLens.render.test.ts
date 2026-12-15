/**
 * Regions lens render tests (timeline round 2 — the broken-region cleanup path).
 * regionsFor drops `area` outputs whose geometry is missing/invalid, so those
 * regions were INVISIBLE in the lens and couldn't be deleted (the owner's "two
 * empty regions"). These pin that the lens now lists them honestly under a
 * "Broken regions" heading with a Delete affordance, and that Delete removes the
 * output through the store.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { clearHistory } from '@/stores/historyStore';
import { regionActionMenu, regionFocusRequest } from '@/lib/spatial/regionActions';
import {
  selectedRegionId,
  regionDeselectController,
  regionSeekRequest,
  videoStageSeekable,
} from '@/lib/video/regionEditing';
import { getNodeOutputs, type Scenario, type ScenarioNode, type Output } from '@/types/scenario';
import RegionsLens from './RegionsLens.svelte';

function baseScenario(nodes: ScenarioNode[]): Scenario {
  return {
    id: 'scn-regions',
    version: '3.0',
    meta: { title: 'regions', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges: [],
  };
}
const sceneNode = (id: string, outputs: Output[] = []): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: `Scene ${id}`, content: '', outputs, video: { src: 'https://ex.com/v.mp4' } },
});
const validRegion = (id: string): Output => ({
  id,
  type: 'area',
  label: 'Good region',
  presentations: {
    video: {
      v: 1,
      geometry: { kind: 'rect', x: 0, y: 0, width: 0.1, height: 0.1 },
      start: 0,
      end: 5,
    },
  },
});
const brokenRegion = (id: string, label = 'Empty region'): Output => ({
  id,
  type: 'area',
  label,
  presentations: {
    video: {
      v: 1,
      geometry: { kind: 'rect', x: 0, y: 0, width: 0, height: 0.1 },
      start: 0,
      end: null,
    },
  }, // zero width → coerceRegion drops it
});

let cleanup: (() => void) | null = null;
function mountLens(nodeId = 'n1') {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(RegionsLens as never, { target, props: { nodeId } });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  flushSync();
  return { target };
}
afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  selectedRegionId.set(null);
  regionSeekRequest.set(null);
  videoStageSeekable.set(false);
  regionActionMenu.set(null);
  regionFocusRequest.set(null);
  clearHistory();
});

const outputs = () => getNodeOutputs(get(currentScenario)!.nodes.find((n) => n.id === 'n1')!);
const regionOf = (id = 'g1') => outputs().find((o) => o.id === id)?.presentations?.video;

function changeValue(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

function chooseReveal(target: HTMLElement, label: string) {
  const trigger = target.querySelector<HTMLButtonElement>(
    'button[aria-label^="Reveal"][aria-haspopup="listbox"]'
  );
  expect(trigger).not.toBeNull();
  trigger!.click();
  flushSync();
  const listbox = document.querySelector<HTMLElement>('body > [role="listbox"]');
  expect(listbox).not.toBeNull();
  const option = [...listbox!.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (row) => row.textContent?.trim() === label
  );
  expect(option).not.toBeUndefined();
  option!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  flushSync();
}

describe('Regions lens — broken-region cleanup', () => {
  it('lists an area output with invalid geometry under "Broken regions"', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [brokenRegion('b1')])]));
    const { target } = mountLens();
    expect(target.textContent).toContain('Broken regions');
    expect(target.textContent).toContain('no valid geometry');
    // The valid-rows "no regions yet" empty state must NOT show — there's debris.
    expect(target.textContent).not.toContain('No regions yet');
  });

  it('a Delete button on the broken row removes the output through the store', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1'), brokenRegion('b1')])]));
    const { target } = mountLens();
    expect(outputs()).toHaveLength(2);
    const del = target.querySelector<HTMLButtonElement>(
      'button[aria-label^="Delete broken region"]'
    );
    expect(del).not.toBeNull();
    del!.click();
    flushSync();
    const remaining = outputs();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe('g1'); // the valid region survives
  });

  it('shows the empty state only when there are neither valid nor broken regions', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [])]));
    const { target } = mountLens();
    expect(target.textContent).toContain('No regions yet');
    expect(target.textContent).not.toContain('Broken regions');
  });

  it('creates a centered polygon without pointer input and selects it for editing', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [])]));
    const { target } = mountLens();
    const add = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Add polygon'
    )!;
    add.click();
    flushSync();

    const created = outputs().at(-1)!;
    expect(created.type).toBe('area');
    expect(created.presentations?.video).toMatchObject({
      v: 1,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.5, y: 0.3 },
          { x: 0.7, y: 0.68 },
          { x: 0.3, y: 0.68 },
        ],
      },
      start: 0,
      end: null,
      pause: false,
    });
    expect(get(selectedRegionId)).toBe(created.id);
    expect(target.querySelector('[data-polygon-vertex-editor]')).not.toBeNull();
  });
});

describe('Regions lens — card layout (round 3: all options inline)', () => {
  it("renders every region's options inline without a disclosure click", () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1'), validRegion('g2')])]));
    const { target } = mountLens();
    // No region is selected — yet EVERY card already shows its full option set.
    expect(get(selectedRegionId)).toBeNull();
    // Reveal uses the designed LogicPicker, never a browser-native select.
    expect(target.querySelectorAll('select')).toHaveLength(0);
    expect(
      target.querySelectorAll('button[aria-label^="Reveal"][aria-haspopup="listbox"]')
    ).toHaveLength(2);
    // show-label + pause checkboxes → two per card. (The Scene's own watch-gate
    // checkbox sits outside the cards, with the trim window it belongs to.)
    expect(target.querySelectorAll('.region-card input[type="checkbox"]')).toHaveLength(4);
    expect(target.querySelectorAll('[data-watch-gate] input[type="checkbox"]')).toHaveLength(1);
    // Per-card from/to (2 cards x 2) + the Scene's own trim window — Starts at and
    // Ends at (dd-2026-08-16) — all decimal-ready and sharing one time-input face.
    const timeInputs = [
      ...target.querySelectorAll<HTMLInputElement>('input[type="number"].time-input'),
    ];
    expect(timeInputs.map((i) => i.getAttribute('aria-label'))).toEqual([
      'Starts at',
      'Ends at',
      'From: Good region',
      'To: Good region',
      'From: Good region',
      'To: Good region',
    ]);
    expect(timeInputs.every((input) => input.step === '0.1')).toBe(true);
    expect(timeInputs.every((input) => input.classList.contains('time-input'))).toBe(true);
    const windows = [...target.querySelectorAll<HTMLElement>('[data-region-window]')];
    const behaviors = [...target.querySelectorAll<HTMLElement>('[data-region-behavior]')];
    expect(windows).toHaveLength(2);
    expect(behaviors).toHaveLength(2);
    expect(
      [...target.querySelectorAll<HTMLElement>('[data-region-selection-keep]')].every((card) =>
        card.classList.contains('region-card')
      )
    ).toBe(true);
    expect(behaviors.every((group) => group.classList.contains('flex-1'))).toBe(true);
    expect(target.querySelectorAll('.region-group-heading')).toHaveLength(4);
    expect(target.querySelectorAll('[data-region-group-icon="window"]')).toHaveLength(2);
    expect(target.querySelectorAll('[data-region-group-icon="behavior"]')).toHaveLength(2);
    expect(
      [...target.querySelectorAll<SVGElement>('[data-region-group-icon]')].every(
        (icon) => icon.getAttribute('aria-hidden') === 'true'
      )
    ).toBe(true);
    expect(
      windows.every((group) => group.querySelectorAll('input[type="number"]').length === 2)
    ).toBe(true);
    expect(
      behaviors.every((group) => group.querySelectorAll('input[type="checkbox"]').length === 2)
    ).toBe(true);
    const reveal = target.querySelector<HTMLButtonElement>('button[aria-label^="Reveal"]')!;
    expect(reveal.classList.contains('bg-transparent')).toBe(true);
  });

  it('clicking a region card selects it (shared selectedRegionId)', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1')])]));
    const { target } = mountLens();
    expect(get(selectedRegionId)).toBeNull();
    const card = target.querySelector<HTMLElement>('[data-region-selection-keep]');
    expect(card).not.toBeNull();
    card!.click();
    flushSync();
    expect(get(selectedRegionId)).toBe('g1');
  });

  it('keeps native context menus on editable fields and uses a focusable card trigger', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1')])]));
    const { target } = mountLens();
    const input = target.querySelector<HTMLInputElement>('input[aria-label="Region label"]')!;
    const inputMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    input.dispatchEvent(inputMenu);
    expect(inputMenu.defaultPrevented).toBe(false);
    expect(get(regionActionMenu)).toBeNull();

    const card = target.querySelector<HTMLElement>('[data-video-region-row="g1"]')!;
    expect(card.tabIndex).toBe(-1);
    const cardMenu = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 20,
      clientY: 30,
    });
    card.dispatchEvent(cardMenu);
    expect(cardMenu.defaultPrevented).toBe(true);
    expect(get(regionActionMenu)?.trigger).toBe(card);
  });

  it('consumes a one-shot focus request after revealing the requested label', async () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1')])]));
    const { target } = mountLens();
    regionFocusRequest.set({ nodeId: 'n1', outputId: 'g1', mediaKind: 'video', nonce: 8 });
    flushSync();
    await tick();
    flushSync();
    expect(document.activeElement).toBe(
      target.querySelector<HTMLInputElement>('input[aria-label="Region label"]')
    );
    expect(get(regionFocusRequest)).toBeNull();
  });

  it('displays imported high-precision times as human-scale tenths', () => {
    const precise = validRegion('g1');
    precise.presentations!.video!.end = 62.81741573033708;
    currentScenario.set(baseScenario([sceneNode('n1', [precise])]));
    const { target } = mountLens();
    expect(target.querySelector<HTMLInputElement>('input[aria-label^="From"]')?.value).toBe('0.0');
    expect(target.querySelector<HTMLInputElement>('input[aria-label^="To"]')?.value).toBe('62.8');
  });

  it('rounds time edits to tenths and keeps To open-ended', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1')])]));
    const { target } = mountLens();

    changeValue(target.querySelector<HTMLInputElement>('input[aria-label="Starts at"]')!, '0.5');
    expect(get(currentScenario)!.nodes[0].data.video?.startAt).toBe(0.5);

    changeValue(target.querySelector<HTMLInputElement>('input[aria-label^="From"]')!, '1.25');
    changeValue(target.querySelector<HTMLInputElement>('input[aria-label^="To"]')!, '4.75');
    expect(regionOf()?.start).toBe(1.3);
    expect(regionOf()?.end).toBe(4.8);

    changeValue(target.querySelector<HTMLInputElement>('input[aria-label^="To"]')!, '');
    expect(regionOf()?.end).toBeNull();
  });

  it('changes Reveal through LogicPicker and removes the default presentation field', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1')])]));
    const { target } = mountLens();
    expect(regionOf()?.reveal).toBeUndefined();

    chooseReveal(target, 'on hover');
    expect(regionOf()?.reveal).toBe('hover');

    chooseReveal(target, 'always');
    expect(regionOf()?.reveal).toBeUndefined();
    expect(Object.hasOwn(regionOf()!, 'reveal')).toBe(false);
  });

  it('offers "Go to region in video", disabled until a ready stage is mounted', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1')])]));
    const { target } = mountLens();
    const jump = target.querySelector<HTMLButtonElement>(
      'button[aria-label^="Go to region in video"]'
    );
    expect(jump).not.toBeNull();
    // No edit stage published readiness → the action must not claim it can jump.
    expect(jump!.disabled).toBe(true);
    expect(jump!.title).toContain("isn't ready yet");

    jump!.click();
    flushSync();
    expect(get(regionSeekRequest)).toBeNull();
    expect(get(selectedRegionId)).toBeNull();
  });

  it('requests the jump and selects the region once a stage reports it can seek', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1'), validRegion('g2')])]));
    videoStageSeekable.set(true);
    const { target } = mountLens();
    const jumps = [
      ...target.querySelectorAll<HTMLButtonElement>('button[aria-label^="Go to region in video"]'),
    ];
    expect(jumps).toHaveLength(2);
    expect(jumps.every((button) => !button.disabled)).toBe(true);
    // The tooltip names the destination time so the action is honest about where it goes.
    expect(jumps[0].title).toBe('Go to region in video (0.0s)');

    jumps[1].click();
    flushSync();
    expect(get(selectedRegionId)).toBe('g2');
    expect(get(regionSeekRequest)?.id).toBe('g2');

    // Broken (geometry-less) rows have no start time to jump to — no action there.
    currentScenario.set(baseScenario([sceneNode('n1', [brokenRegion('b1')])]));
    flushSync();
    expect(target.querySelector('button[aria-label^="Go to region in video"]')).toBeNull();
  });

  it('keeps selection on a card interaction and clears it on blank lens space', () => {
    currentScenario.set(baseScenario([sceneNode('n1', [validRegion('g1')])]));
    const { target } = mountLens();
    const root = target.querySelector<HTMLElement>('[data-region-surface]')!;
    const card = target.querySelector<HTMLElement>('[data-region-selection-keep]')!;
    const disposeDeselect = regionDeselectController();

    selectedRegionId.set('g1');
    card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBe('g1');

    const reveal = target.querySelector<HTMLButtonElement>(
      'button[aria-label^="Reveal"][aria-haspopup="listbox"]'
    )!;
    reveal.click();
    flushSync();
    const listbox = document.querySelector<HTMLElement>('body > [role="listbox"]')!;
    listbox.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBe('g1');

    root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBeNull();
    disposeDeselect();
  });
});
