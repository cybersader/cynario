import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import ScenarioNarrativeMap from './ScenarioNarrativeMap.svelte';

const fixture: Scenario = {
  id: 'neutral-map',
  version: '2',
  meta: {
    title: 'Neutral map',
    created: '2026-08-24T00:00:00.000Z',
    modified: '2026-08-24T00:00:00.000Z',
  },
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { title: 'Start', content: '' } },
    {
      id: 'middle',
      type: 'node',
      position: { x: 300, y: 0 },
      data: { title: 'Middle', content: '' },
    },
    { id: 'end', type: 'outcome', position: { x: 600, y: 0 }, data: { title: 'End', content: '' } },
  ],
  edges: [
    { id: 'a', source: 'start', target: 'middle' },
    { id: 'b', source: 'middle', target: 'end' },
  ],
};

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

afterEach(async () => {
  if (component) await unmount(component);
  target?.remove();
  component = null;
  target = null;
  vi.unstubAllGlobals();
});

function renderMap(scenario = fixture, narrow = true) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: narrow,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  const root = document.createElement('div');
  target = root;
  document.body.appendChild(root);
  component = mount(ScenarioNarrativeMap as never, { target: root, props: { scenario } });
  flushSync();
  return root;
}

describe('Scenario Narrative Map', () => {
  it('opens as an outline and mounts the top-to-bottom diagram only on demand on phones', async () => {
    const root = renderMap();
    const outline = root.querySelector<HTMLDivElement>('[data-narrative-outline]');
    const toggle = root.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(outline?.hidden).toBe(false);
    expect(outline?.querySelectorAll('ol > li')).toHaveLength(3);
    expect(root.querySelector('[data-scenario-narrative-map-direction]')).toBeNull();
    expect(toggle.textContent).toContain('Show as diagram');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    toggle.click();
    await vi.waitFor(() => {
      const diagram = root.querySelector('[data-scenario-narrative-map-direction="TB"]');
      expect(diagram?.querySelectorAll('[data-topology-node]')).toHaveLength(3);
      expect(diagram?.querySelectorAll('path[marker-end]')).toHaveLength(2);
      expect(diagram?.querySelector('[aria-label="Fit to view"]')).not.toBeNull();
    });
    expect(outline?.hidden).toBe(true);
    expect(toggle.textContent).toContain('Show as outline');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    toggle.click();
    flushSync();
    expect(outline?.hidden).toBe(false);
    expect(root.querySelector('[data-scenario-narrative-map-direction]')).toBeNull();
  });

  it('uses a readable preview instead of briefing-slide source in both map views', async () => {
    const scenario = structuredClone(fixture);
    scenario.nodes[1].data = {
      title: 'Response briefing',
      sceneMode: 'slides',
      content: [
        '---',
        'theme: briefing-v1',
        '---',
        '<!-- Hidden speaker setup -->',
        '<p class="briefing-lead">Review the incident timeline.</p>',
        '---',
        '<h2>Later slide</h2>',
      ].join('\n'),
    };
    const root = renderMap(scenario, false);
    const outline = root.querySelector('[data-narrative-outline]')!;
    const row = outline.querySelector('li[title="Review the incident timeline."]');
    expect(row?.textContent).toContain('Response briefing');
    const rawSource = /briefing-v1|briefing-lead|Hidden speaker setup|Later slide|---/;
    expect(outline.textContent).not.toMatch(rawSource);
    for (const item of outline.querySelectorAll('[title]')) {
      expect(item.getAttribute('title')).not.toMatch(rawSource);
    }
    expect(outline.querySelector('.briefing-lead')).toBeNull();

    root.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
    await vi.waitFor(() => {
      const diagram = root.querySelector('[data-scenario-narrative-map-direction="LR"]');
      const node = diagram?.querySelector('[data-topology-node="middle"][data-kind="slides"]');
      expect(node?.querySelector('title')?.textContent).toBe(
        'Response briefing: Review the incident timeline.'
      );
      expect(node?.querySelector('foreignObject')?.textContent).toBe('Response briefing');
      expect(diagram?.textContent).not.toMatch(rawSource);
      expect(diagram?.querySelector('.briefing-lead')).toBeNull();
    });
  });
});
