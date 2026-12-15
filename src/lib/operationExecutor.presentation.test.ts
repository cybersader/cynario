import { describe, expect, it } from 'vitest';
import type { NodeUpdateOperation, PresentationUpdateOperation } from '@/types/operations';
import type { Scenario } from '@/types/scenario';
import { applyInverseOperation, applyOperation } from './operationExecutor';

const base = (): Scenario => ({
  id: 'scenario',
  version: '3.0',
  meta: { title: 'Presentation', created: '2026-09-03', modified: '2026-09-03' },
  nodes: [
    {
      id: 'scene',
      type: 'node',
      position: { x: 0, y: 0 },
      data: { title: 'Scene', content: '' },
    },
  ],
  edges: [],
});

const stamp = { id: 'op', timestamp: 1, scenarioId: 'scenario' } as const;

describe('presentation operations', () => {
  it('applies and inverses Scenario defaults while restoring an absent settings container', () => {
    const op: PresentationUpdateOperation = {
      ...stamp,
      type: 'presentation:update',
      payload: { mode: 'decision', updates: { width: 'wide', density: 'compact' } },
      inverse: {
        patch: { mode: 'decision', updates: { width: null, density: null } },
        previousSettingsAbsent: true,
        previousPresentationAbsent: true,
      },
    };
    const applied = applyOperation(base(), op);
    expect(applied.settings?.presentation).toEqual({
      decision: { v: 1, width: 'wide', density: 'compact' },
    });
    expect(applyInverseOperation(applied, op)).toEqual(base());
  });

  it('patches only touched Scenario fields and preserves settings siblings', () => {
    const source: Scenario = {
      ...base(),
      settings: {
        allowReplay: true,
        presentation: { decision: { v: 1, width: 'narrow', placement: 'docked' } },
      },
    };
    const op: PresentationUpdateOperation = {
      ...stamp,
      type: 'presentation:update',
      payload: { mode: 'decision', updates: { width: 'wide' } },
      inverse: {
        patch: { mode: 'decision', updates: { width: 'narrow' } },
        previousSettingsAbsent: false,
        previousPresentationAbsent: false,
      },
    };
    expect(applyOperation(source, op).settings).toEqual({
      allowReplay: true,
      presentation: { decision: { v: 1, width: 'wide', placement: 'docked' } },
    });
    expect(applyInverseOperation(applyOperation(source, op), op)).toEqual(source);
  });

  it('uses a field-level node:data patch and null removal without leaving empty containers', () => {
    const op: NodeUpdateOperation = {
      ...stamp,
      type: 'node:update',
      payload: {
        nodeId: 'scene',
        updates: {
          data: {
            presentation: { mode: 'decision', updates: { placement: 'docked' } },
          },
        },
      },
      inverse: {
        nodeId: 'scene',
        previousState: {
          data: {
            presentation: { mode: 'decision', updates: { placement: null } },
          },
        },
      },
    };
    const applied = applyOperation(base(), op);
    expect(applied.nodes[0].data.presentation).toEqual({
      decision: { v: 1, placement: 'docked' },
    });
    expect(applyInverseOperation(applied, op)).toEqual(base());
  });
});
