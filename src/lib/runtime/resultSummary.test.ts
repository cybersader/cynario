import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { isPlayTerminal, summarizeRuntimeResult } from './resultSummary';

function fixture(): Scenario {
  return {
    id: 'result-summary',
    version: '2',
    startNodeId: 'bridge',
    meta: {
      title: 'Result summary fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'bridge',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Bridge',
          content: '',
          outputs: [],
          outcome: { type: 'success', score: 7, feedback: 'Presentation metadata.' },
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: {
          title: 'End',
          content: '',
          outputs: [],
          outcome: { type: 'failure', score: 0, feedback: 'Evidence metadata.' },
        },
      },
    ],
    edges: [{ id: 'continue', source: 'bridge', target: 'end' }],
  };
}

describe('runtime result summary contract', () => {
  it('keeps structural zero-output separate from runtime completion', () => {
    const scenario = fixture();
    expect(scenario.nodes[0].data.outputs).toEqual([]);
    expect(isPlayTerminal(scenario, 'bridge')).toBe(false);
    expect(
      summarizeRuntimeResult(scenario, { vars: {}, path: [{ nodeId: 'bridge' }] }, 'bridge')
    ).toMatchObject({
      complete: false,
      matchedOutcome: null,
      terminalOutcome: { type: 'success', score: 7, feedback: 'Presentation metadata.' },
    });
  });

  it('preserves terminal evidence metadata and score zero unchanged', () => {
    const summary = summarizeRuntimeResult(
      fixture(),
      { vars: {}, path: [{ nodeId: 'bridge' }, { nodeId: 'end' }] },
      'end'
    );
    expect(summary.complete).toBe(true);
    expect(summary.terminalOutcome).toEqual({
      type: 'failure',
      score: 0,
      feedback: 'Evidence metadata.',
    });
    expect(summary.finalScore).toBe(0);
  });
});

describe('result projection resolves the assigned custom status (repair 2026-08-10)', () => {
  // Presentation resolves semanticType; the exported result must agree —
  // repro before the repair: a neutral-typed outcome assigned a status later
  // redefined as success rendered Success while evidence said Neutral.
  const scenarioWithStatus = (semanticType: 'success' | 'failure' | 'neutral'): Scenario =>
    ({
      id: 's-status',
      version: '2',
      meta: { title: 't', created: '2026-08-10T00:00:00Z', modified: '2026-08-10T00:00:00Z' },
      statuses: [{ id: 'st1', name: 'Contained', semanticType, colour: '#0d9488' }],
      nodes: [
        {
          id: 'end',
          type: 'node',
          position: { x: 0, y: 0 },
          data: { title: 'End', content: '', outcome: { type: 'neutral', statusId: 'st1' } },
        },
      ],
      edges: [],
    }) as never;

  it('a VALID statusId overrides the stored type in the exported summary', () => {
    const summary = summarizeRuntimeResult(
      scenarioWithStatus('success'),
      { vars: {}, path: [] },
      'end'
    );
    expect(summary.terminalOutcome?.type).toBe('success');
  });

  it('a DANGLING statusId falls back to the stored type (fail closed, matches presentation)', () => {
    const scenario = scenarioWithStatus('success');
    (scenario as { statuses: unknown[] }).statuses = []; // definition deleted
    const summary = summarizeRuntimeResult(scenario, { vars: {}, path: [] }, 'end');
    expect(summary.terminalOutcome?.type).toBe('neutral');
  });
});
