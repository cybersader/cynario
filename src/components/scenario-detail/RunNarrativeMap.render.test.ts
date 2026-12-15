import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import type { Scenario } from '@/types/scenario';
import { runNarrativeMap } from '@/lib/runExport/runNarrativeMap';
import RunNarrativeMap from './RunNarrativeMap.svelte';
import RunSceneAppendix from './RunSceneAppendix.svelte';
import SceneAppendixOptions from './SceneAppendixOptions.svelte';

const node = (id: string, title: string, type = 'node') => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data: { title, content: `BODY-${id}`, outputs: [] },
});
function chain(length: number, edges = length - 1): Scenario {
  const nodes = Array.from({ length }, (_, i) =>
    node(`n${i}`, `Scene ${i}`, i === 0 ? 'start' : i === length - 1 ? 'outcome' : 'node')
  );
  return {
    id: 'chain',
    version: '3.0',
    meta: { title: 'Chain', created: '', modified: '' },
    nodes,
    edges: Array.from({ length: edges }, (_, i) => ({
      id: `e${i}`,
      source: `n${i % (length - 1)}`,
      target: `n${(i % (length - 1)) + 1}`,
      label: `CHOICE-${i}`,
    })),
  } as unknown as Scenario;
}

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
});
function render<P extends Record<string, unknown>>(C: unknown, props: P) {
  const target = document.createElement('div');
  document.body.append(target);
  const view = mount(C as Component<P>, { target, props });
  flushSync();
  cleanup = async () => {
    await unmount(view);
    target.remove();
  };
  return target;
}

describe('run Narrative Map data', () => {
  it('carries titles and paths only, never scene content or choice text', () => {
    const map = runNarrativeMap(chain(4), new Set(['n0', 'n1']))!;
    const json = JSON.stringify(map);
    expect(json).not.toMatch(/BODY-|CHOICE-/);
    expect(map.visitedIds).toEqual(['n0', 'n1']);
    expect(map.topology.paths.every((p) => p.labels.length === 0)).toBe(true);
  });
  it('is unavailable when empty or above the 200-scene and 1000-path caps', () => {
    expect(runNarrativeMap({ ...chain(2), nodes: [], edges: [] }, new Set())).toBeNull();
    expect(runNarrativeMap(chain(201), new Set())).toBeNull();
    expect(runNarrativeMap(chain(10, 1001), new Set())).toBeNull();
    expect(runNarrativeMap(chain(200, 1000), new Set())).not.toBeNull();
  });
});

describe('RunNarrativeMap', () => {
  it('draws one connected diagram, windowed between rows, with every path in every window', () => {
    const map = runNarrativeMap(chain(30), new Set(['n0', 'n1', 'n2']))!;
    const root = render(RunNarrativeMap, { map });
    const svgs = Array.from(root.querySelectorAll<SVGSVGElement>('svg.run-map-diagram'));
    expect(svgs.length).toBeGreaterThan(1);
    const windows = svgs.map((svg) => svg.getAttribute('viewBox')!.split(' ').map(Number));
    // Windows tile the diagram top to bottom without gaps or overlaps.
    expect(windows[0][1]).toBe(0);
    for (let i = 1; i < windows.length; i++)
      expect(windows[i][1]).toBeCloseTo(windows[i - 1][1] + windows[i - 1][3]);
    // Each window draws only what it shows; together they draw every scene and every path.
    const titles = new Set(
      svgs.flatMap((svg) =>
        Array.from(svg.querySelectorAll(':scope > g > title'), (t) => t.textContent)
      )
    );
    expect(titles.size).toBe(30);
    const drawn = new Set(
      svgs.flatMap((svg) =>
        Array.from(svg.querySelectorAll(':scope > path'), (p) => p.getAttribute('d'))
      )
    );
    expect(drawn.size).toBe(map.topology.paths.length);
    // No cut passes through a scene card.
    const cards = svgs.flatMap((svg) =>
      Array.from(svg.querySelectorAll(':scope > g')).map((g) =>
        Number(/,([\d.]+)\)/.exec(g.getAttribute('transform')!)![1])
      )
    );
    for (const [, top] of windows.slice(1))
      for (const y of cards) expect(top <= y || top >= y + 52).toBe(true);
    expect(root.querySelectorAll('[data-map-visit=visited]').length).toBe(3);
    expect(root.querySelectorAll('[data-map-visit]').length).toBe(30);
    expect(root.textContent).toContain('3 of 30 scenes visited');
  });
  it('keeps a short map in one window', () => {
    const root = render(RunNarrativeMap, { map: runNarrativeMap(chain(5), new Set())! });
    expect(root.querySelectorAll('svg.run-map-diagram').length).toBe(1);
  });
});

describe('unvisited scene appendix view', () => {
  it('names untitled scenes and falls back to titles with a reason', () => {
    const root = render(RunSceneAppendix, {
      scenes: [{ title: '' }, { title: 'Escalate' }],
      mode: 'content',
      pages: () => 'too-large' as const,
    });
    expect(root.querySelector('[data-run-unpresented-limit]')?.textContent).toMatch(/print limit/);
    expect(Array.from(root.querySelectorAll('li'), (li) => li.textContent)).toEqual([
      'Untitled scene',
      'Escalate',
    ]);
  });
  it('renders nothing when off', () => {
    const root = render(RunSceneAppendix, { scenes: [{ title: 'A' }], mode: 'off' });
    expect(root.querySelector('[data-run-unpresented]')).toBeNull();
  });
  it('shows no empty options group when neither option applies', () => {
    const root = render(SceneAppendixOptions, { onchange: () => {} });
    expect(root.querySelector('fieldset')).toBeNull();
  });
});
