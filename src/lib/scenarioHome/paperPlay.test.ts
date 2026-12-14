import { describe, expect, it } from 'vitest';
import { paperCondition, paperPlayScenes } from './paperPlay';
import { authoredPagesWithEngine } from './authoredPages';
import type { Scenario } from '@/types/scenario';

const scene = (id: string, count: number) => ({
  id,
  type: 'node' as const,
  position: { x: 0, y: 0 },
  data: {
    title: id,
    content: `Public ${id}`,
    presenterNotes: 'PRIVATE-NOTE',
    outputs: Array.from({ length: count }, (_, i) => ({ id: String(i), label: `Choose ${i}` })),
  },
});
const fixture = (): Scenario => ({
  id: 'paper',
  version: '3.0',
  startNodeId: 'start',
  meta: { title: 'Paper exercise', created: '', modified: '' },
  variables: [{ id: 'called', label: 'you called the vendor', type: 'boolean' }],
  nodes: [scene('end', 0), scene('spare', 0), scene('start', 2), scene('branch', 1)],
  edges: [
    {
      id: 'a',
      source: 'start',
      sourceHandle: '0',
      target: 'branch',
      data: { logic: { visibility: { gate: 'show', condition: { var: 'called' } } } },
    },
    { id: 'b', source: 'start', sourceHandle: '1', target: 'end' },
    { id: 'c', source: 'branch', target: 'end' },
  ],
});

describe('paper play public projection', () => {
  it('orders start first, breadth first by choices, with unreachable scenes last', () => {
    const s = fixture();
    const result = paperPlayScenes(s, authoredPagesWithEngine(s, 'markdoc'));
    expect(result.map((x) => x.id)).toEqual(['start', 'branch', 'end', 'spare']);
    expect(result.map((x) => x.unreachable)).toEqual([false, false, false, true]);
    expect(result[0].pages[0].title).toBe('start');
    expect(result[0].choices[0]).toEqual({
      label: 'Choose 0',
      target: 'branch',
      condition: 'If you called the vendor',
    });
    expect(result[1].choices[0].target).toBe('end');
    expect(result[2].terminal).toBe(true);
    expect(JSON.stringify(result)).not.toContain('PRIVATE-NOTE');
  });
  it('keeps missing routes honest, includes unlabeled outputs, and terminates cycles', () => {
    const s = fixture();
    s.nodes[2].data.outputs![0].label = '';
    s.edges[0].target = 'missing';
    s.edges.push({ id: 'cycle', source: 'branch', sourceHandle: '0', target: 'start' });
    const result = paperPlayScenes(s, []);
    expect(result[0].choices[0]).toEqual({
      label: 'Choice 1',
      target: null,
      condition: 'If you called the vendor',
    });
    expect(result).toHaveLength(4);
    expect(result.find((x) => x.id === 'branch')!.terminal).toBe(false);
  });
  it('uses fallback words for unsupported conditions and never copies formulas or effects', () => {
    const s = fixture();
    s.edges[0].data = {
      logic: {
        guard: { fn: 'privateFormula', args: ['PRIVATE-FORMULA'] },
        onChoice: [{ type: 'set', var: 'x', value: 'PRIVATE-EFFECT' }],
      },
    };
    const result = paperPlayScenes(s, []);
    expect(result[0].choices[0].condition).toBe('Only in some runs');
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE-/);
  });
  it('describes supported comparisons and rejects malformed or ambiguous logic', () => {
    const s = fixture();
    s.variables!.push({ id: 'score', label: 'Score', type: 'number' });
    expect(paperCondition({ '>=': [{ var: 'score' }, 3] }, s)).toBe('If Score is at least 3');
    expect(paperCondition({ var: 'unknown' }, s)).toBeNull();
    expect(paperCondition({ and: [{ var: 'called' }, { fn: 'round', args: [] }] }, s)).toBeNull();
  });
});
