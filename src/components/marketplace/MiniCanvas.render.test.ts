import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import MiniCanvas from './MiniCanvas.svelte';

const fixture: Scenario = {
  id: 'detail-map',
  version: '2',
  meta: {
    title: 'Detail map',
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 80 },
      data: { title: 'Start', content: 'Begin here.' },
    },
    {
      id: 'decision',
      type: 'decision',
      position: { x: 260, y: 20 },
      data: { title: 'Decision', content: 'Choose a path.' },
    },
    {
      id: 'ending',
      type: 'outcome',
      position: { x: 560, y: 120 },
      data: { title: 'Ending', content: '' },
    },
  ],
  edges: [
    { id: 'edge-a', source: 'start', target: 'decision' },
    { id: 'edge-b', source: 'decision', target: 'ending' },
  ],
};

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
});

describe('Marketplace Narrative Map wrapper', () => {
  it('keeps Marketplace preview labeling around the neutral map consumer', () => {
    target = document.createElement('div');
    document.body.appendChild(target);
    component = mount(MiniCanvas as never, { target, props: { scenario: fixture } });
    flushSync();

    const wrapper = target.querySelector('[data-mini-canvas]');
    expect(wrapper?.textContent).toContain('Read-only preview');
    const outline = wrapper?.querySelector('[data-narrative-outline]');
    expect(outline?.querySelectorAll('ol > li')).toHaveLength(3);
    expect(outline?.textContent).toContain('Decision');
    expect(wrapper?.textContent).toContain('Show as diagram');
    expect(wrapper?.querySelector('[data-scenario-narrative-map-direction]')).toBeNull();
  });
});
