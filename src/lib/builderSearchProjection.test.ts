// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { ScenarioNode } from '@/types/scenario';
import { createSearchProjection, findRenderedSearchRange } from './builderSearchProjection';
import { createBuilderSearch } from './builderSearch';

const scene: ScenarioNode = {
  id: 'example',
  type: 'node',
  position: { x: 0, y: 0 },
  data: {
    title: 'Example',
    content: 'Status is **green** today.',
    outputs: [{ id: 'continue', label: 'Proceed' }],
  },
};

describe('Rendered search projection', () => {
  it('indexes a phrase across inline formatting and maps back to a real text range', async () => {
    const project = createSearchProjection();
    const signal = new AbortController().signal;
    const docs = await project([scene], 'markdoc', signal);
    expect(docs[0].choices).toEqual([{ id: 'continue', label: 'Proceed' }]);
    expect(docs[0].rendered).toContain('green today');
    const search = createBuilderSearch();
    search.sync(docs);
    const [hit] = search.search({ query: 'green today', regex: false, matchCase: false }).hits;
    expect(hit.field).toBe('rendered');
    const root = document.createElement('div');
    root.innerHTML = '<p>Extra UI text</p><p>Status is <strong>green</strong> today.</p>';
    expect(findRenderedSearchRange(root, hit)?.toString()).toBe('green today');
  });

  it('reuses unchanged projections on layout or unrelated data changes', async () => {
    const project = createSearchProjection();
    const signal = new AbortController().signal;
    const first = await project([scene], 'markdoc', signal);
    const moved = { ...scene, position: { x: 10, y: 10 } };
    expect(await project([moved], 'markdoc', signal)).toBe(first);
    const changed = { ...moved, data: { ...moved.data, title: 'Retitled' } };
    const second = await project([changed], 'markdoc', signal);
    expect(second[0]).toMatchObject({ title: 'Retitled', rendered: first[0].rendered });
    expect(second[0]).not.toBe(first[0]);
  });
});
