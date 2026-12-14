/**
 * Paths lens render tests (dd-2026-07-07, L2). The choices section moved off
 * the center into the rail's Paths lens; these pin the lens's own surface:
 *   • it renders this Scene's routing choices as rows (label, target),
 *   • "+ Add path" appends a routing output through the store,
 *   • a row's Logic entry routes to onselect({kind:'choice'}) — the SAME
 *     choice-definition takeover a choice chip opens (no second inspector),
 *   • routing rows list routes only (captures are NOT route rows), while each
 *     capture (player-input output) folds in as its OWN row (SLICE-3): a label,
 *     a placement tie, and a "captures → var" descriptor. Its behaviour is
 *     authored in the Rules lens (CaptureRules), not here.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { historyStore, clearHistory } from '@/stores/historyStore';
import type { Scenario, ScenarioNode, ScenarioEdge, Output } from '@/types/scenario';
import type { SceneSelection } from '../shared';
import PathsLens from './PathsLens.svelte';

function baseScenario(nodes: ScenarioNode[], edges: ScenarioEdge[] = []): Scenario {
  return {
    id: 'scn-paths',
    version: '2',
    meta: { title: 'paths', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges,
  };
}
const sceneNode = (id: string, outputs: Output[] = []): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: `Scene ${id}`, content: '', outputs },
});

let cleanup: (() => void) | null = null;
function mountLens(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(PathsLens as never, { target, props: { nodeId: 'n1', ...props } });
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
  clearHistory();
});

const outputs0 = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!.data.outputs ?? [];

describe('Paths lens — rows', () => {
  it('renders a row per routing choice (label + connected target)', () => {
    currentScenario.set(
      baseScenario(
        [
          sceneNode('n1', [{ id: 'c1', type: 'button', label: 'Escape', order: 0 }]),
          sceneNode('n2'),
        ],
        [{ id: 'e1', source: 'n1', sourceHandle: 'c1', target: 'n2' }]
      )
    );
    const { target } = mountLens();
    const label = target.querySelector<HTMLInputElement>('input[placeholder="Path label…"]');
    expect(label).toBeTruthy();
    expect(label!.value).toBe('Escape');
    // the connected target surfaces as the re-target affordance
    expect(target.textContent).toContain('Scene n2');
  });

  it('labels an outcome destination with visible text and a distinct icon', () => {
    const end = sceneNode('n2');
    end.data.outcome = { type: 'failure' };
    currentScenario.set(
      baseScenario(
        [sceneNode('n1', [{ id: 'c1', type: 'button', label: 'Risk it', order: 0 }]), end],
        [{ id: 'e1', source: 'n1', sourceHandle: 'c1', target: 'n2' }]
      )
    );
    const { target } = mountLens();
    expect(target.textContent).toContain('Unsuccessful outcome');
    expect(target.querySelector('[data-outcome-icon="x-diamond"]')).toBeTruthy();
  });

  it('gives long labels a stable full-width band above their controls', () => {
    currentScenario.set(
      baseScenario(
        [
          sceneNode('n1', [
            { id: 'c1', type: 'button', label: 'A very long routing label', order: 0 },
            {
              id: 'i1',
              type: 'text',
              label: 'A very long capture prompt',
              order: 1,
              input: { var: 'name' },
            },
          ]),
          sceneNode('n2'),
        ],
        [{ id: 'e1', source: 'n1', sourceHandle: 'c1', target: 'n2' }]
      )
    );
    const { target } = mountLens();
    const path = target.querySelector<HTMLInputElement>('input[aria-label="Path label"]')!;
    const capture = target.querySelector<HTMLInputElement>('input[aria-label="Capture label"]')!;

    expect(path.parentElement?.className).toContain('basis-full');
    expect(capture.parentElement?.className).toContain('basis-full');
    expect(path.className).toContain('coarse:bg-inset');
    expect(capture.className).toContain('coarse:border');
    expect(path.parentElement?.nextElementSibling?.tagName).toBe('BUTTON');
    expect(target.querySelector('button[aria-label^="Change destination"] .truncate')).toBeTruthy();
  });

  it('route ROWS list routes only — an input is not a route row', () => {
    currentScenario.set(
      baseScenario([
        sceneNode('n1', [
          { id: 'c1', type: 'button', label: 'Go on', order: 0 },
          { id: 'i1', type: 'text', label: 'Your name', order: 1, input: { var: 'name' } },
        ]),
      ])
    );
    const { target } = mountLens();
    const labels = [
      ...target.querySelectorAll<HTMLInputElement>('input[placeholder="Path label…"]'),
    ];
    // the route rows carry the route only; the input is authored in its own section
    expect(labels.map((l) => l.value)).toEqual(['Go on']);
  });

  it('renders a CAPTURE row per input output — label + "captures → var (type)" (SLICE-3)', () => {
    currentScenario.set(
      baseScenario([
        sceneNode('n1', [
          { id: 'c1', type: 'button', label: 'Go on', order: 0 },
          { id: 'i1', type: 'text', label: 'Your name', order: 1, input: { var: 'name' } },
        ]),
      ])
    );
    const { target } = mountLens();
    // the capture rides as its OWN row (its label field carries the capture-prompt
    // placeholder, distinct from a route row) — inputs fold into the Paths lens.
    const prompt = target.querySelector<HTMLInputElement>('input[placeholder="Capture prompt…"]');
    expect(prompt).toBeTruthy();
    expect(prompt!.value).toBe('Your name');
    // the "captures → var" descriptor stands where a choice shows its goes-to
    expect(target.textContent).toContain('captures →');
    expect(target.textContent).toContain('name');
    // …and the "Add capture" creation affordance beside "Add path"
    const addBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes('Add capture')
    );
    expect(addBtn).toBeTruthy();
  });

  it('"+ Add capture" fires onaddcapture when the host bridge is present', () => {
    currentScenario.set(baseScenario([sceneNode('n1')]));
    let added = 0;
    const { target } = mountLens({ onaddcapture: () => (added += 1) });

    const addBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes('Add capture')
    );
    expect(addBtn).toBeTruthy();
    addBtn!.click();
    flushSync();
    // the auto-place transaction is owned by the host (SceneSource.addCapturePlaced);
    // the lens just delegates — the store adds nothing on its own here.
    expect(added).toBe(1);
    expect(outputs0().length).toBe(0);
  });

  it('"+ Add capture" falls back to a bare input output when there is no host bridge', () => {
    currentScenario.set(baseScenario([sceneNode('n1')]));
    const { target } = mountLens();
    clearHistory();
    expect(outputs0().length).toBe(0);

    const addBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes('Add capture')
    );
    addBtn!.click();
    flushSync();

    const inputs = outputs0().filter((o) => (o.type ?? 'button') !== 'button');
    expect(inputs.length).toBe(1);
    expect(get(historyStore).undoStack.length).toBe(1);
  });
});

describe('Paths lens — region swatches (sprint 2)', () => {
  it('shows a color swatch on a region-backed row, matching regionColorForId', async () => {
    const { regionColorForId } = await import('@/lib/video/videoScene');
    const region = {
      v: 1 as const,
      geometry: { kind: 'rect' as const, x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      start: 5,
      end: 12,
    };
    currentScenario.set(
      baseScenario([
        sceneNode('n1', [
          { id: 'r1', type: 'area', label: 'Hotspot', order: 0, presentations: { video: region } },
          { id: 'c1', type: 'button', label: 'Plain', order: 1 },
        ]),
      ])
    );
    const { target } = mountLens();
    // jsdom normalizes an inline hex to rgb(); compare in that form.
    const hex = regionColorForId('r1').replace('#', '');
    const rgb = `rgb(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})`;
    const swatch = [
      ...target.querySelectorAll<HTMLElement>('span[title="Clickable video region"]'),
    ];
    // exactly one region row → one swatch, tinted its stable region color
    expect(swatch.length).toBe(1);
    expect(swatch[0].style.backgroundColor).toBe(rgb);
  });

  it('shows NO swatch when a node has no regions (plain choices)', () => {
    currentScenario.set(
      baseScenario([sceneNode('n1', [{ id: 'c1', type: 'button', label: 'Go', order: 0 }])])
    );
    const { target } = mountLens();
    expect(target.querySelectorAll('span[title="Clickable video region"]').length).toBe(0);
  });
});

describe('Paths lens — creation', () => {
  it('"+ Add path" appends a routing output through the store (one op)', () => {
    currentScenario.set(baseScenario([sceneNode('n1')]));
    const { target } = mountLens();
    clearHistory();
    expect(outputs0().length).toBe(0);

    const addBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes('Add path')
    );
    expect(addBtn).toBeTruthy();
    addBtn!.click();
    flushSync();

    expect(outputs0().length).toBe(1);
    expect(get(historyStore).undoStack.length).toBe(1);
  });
});

describe('Paths lens — row click routes to the choice takeover', () => {
  // Renamed 2026-08-08: the row's ⚡ entry said "Logic", the retired perspective
  // name. It says "Rules" now — the strip's own vocabulary and the same lens it
  // scopes. Behaviour under test is unchanged.
  it("a row's Rules entry fires onselect({kind:'choice'}) with the output id", () => {
    currentScenario.set(
      baseScenario([sceneNode('n1', [{ id: 'c1', type: 'button', label: 'Go', order: 0 }])])
    );
    let picked: SceneSelection = null;
    const { target } = mountLens({ onselect: (s: SceneSelection) => (picked = s) });

    const logicBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => (b.textContent ?? '').trim() === 'Rules'
    );
    expect(logicBtn).toBeTruthy();
    logicBtn!.click();
    flushSync();

    expect(picked).toEqual({ kind: 'choice', outputId: 'c1' });
  });
});
