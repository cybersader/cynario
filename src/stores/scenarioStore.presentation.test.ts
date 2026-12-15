import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { NodeUpdateOperation, PresentationUpdateOperation } from '@/types/operations';
import { clearHistory, historyStore, redo, undo } from './historyStore';
import {
  addNode,
  currentScenario,
  newScenario,
  updateScenarioPresentation,
  updateScenePresentation,
} from './scenarioStore';

beforeEach(() => {
  newScenario('Presentation store');
  addNode({
    id: 'scene',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content: '' },
  });
  clearHistory();
});

describe('presentation writes through scenarioStore', () => {
  it('records a narrow Scenario operation and round-trips undo/redo', () => {
    expect(updateScenarioPresentation('decision', { width: 'wide', density: 'compact' })).toBe(
      true
    );
    const op = get(historyStore).undoStack.at(-1) as PresentationUpdateOperation;
    expect(op).toMatchObject({
      type: 'presentation:update',
      payload: { mode: 'decision', updates: { width: 'wide', density: 'compact' } },
      inverse: {
        patch: { mode: 'decision', updates: { width: null, density: null } },
      },
    });
    expect(get(currentScenario)?.settings?.presentation?.decision).toMatchObject({
      v: 1,
      width: 'wide',
      density: 'compact',
    });

    undo();
    expect(get(currentScenario)?.settings).not.toHaveProperty('presentation');
    redo();
    expect(get(currentScenario)?.settings?.presentation?.decision?.width).toBe('wide');
  });

  it('records Scene overrides as field-level node data patches with null restoration', () => {
    expect(updateScenePresentation('scene', 'decision', { placement: 'docked' })).toBe(true);
    const op = get(historyStore).undoStack.at(-1) as NodeUpdateOperation;
    expect(op).toMatchObject({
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
        previousState: {
          data: {
            presentation: { mode: 'decision', updates: { placement: null } },
          },
        },
      },
    });

    undo();
    expect(
      get(currentScenario)?.nodes.find((node) => node.id === 'scene')?.data
    ).not.toHaveProperty('presentation');
    redo();
    expect(
      get(currentScenario)?.nodes.find((node) => node.id === 'scene')?.data.presentation?.decision
        ?.placement
    ).toBe('docked');
  });

  it('rejects empty, malformed, and unsupported patches without history', () => {
    expect(updateScenarioPresentation('decision', {})).toBe(false);
    expect(updateScenePresentation('scene', 'decision', { width: 'full' as never })).toBe(false);
    expect(updateScenarioPresentation('slides' as never, { width: 'wide' })).toBe(false);
    expect(get(historyStore).undoStack).toHaveLength(0);
  });
});
