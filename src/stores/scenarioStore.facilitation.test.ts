import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { FacilitationDocumentAddOperation, NodeUpdateOperation } from '@/types/operations';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import { isCanonicalUuidV4 } from '@/types/scenario';
import { clearHistory, historyStore, redo, undo } from './historyStore';
import {
  addFacilitationDocument,
  addNode,
  applyRemoteOperation,
  currentScenario,
  newScenario,
  removeFacilitationDocument,
  updateFacilitation,
  updateFacilitationDocument,
  updateNodeData,
} from './scenarioStore';

const node: ScenarioNode = {
  id: 'node',
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: 'Scene', content: '' },
};

beforeEach(() => {
  newScenario('Presenter store');
  addNode(node);
  clearHistory();
});

describe('Presenter node fields through scenarioStore', () => {
  it('records a JSON-safe null delete sentinel and keeps canonical state key-free', () => {
    updateNodeData('node', { presenterNotes: 'Private notes' });
    const set = get(historyStore).undoStack.at(-1) as NodeUpdateOperation;
    expect(set.inverse.previousState.data?.presenterNotes).toBeNull();
    expect(
      get(currentScenario)?.nodes.find((entry) => entry.id === 'node')?.data.presenterNotes
    ).toBe('Private notes');

    updateNodeData('node', { presenterNotes: undefined });
    const remove = get(historyStore).undoStack.at(-1) as NodeUpdateOperation;
    expect(remove.payload.updates.data?.presenterNotes).toBeNull();
    expect(
      get(currentScenario)?.nodes.find((entry) => entry.id === 'node')?.data
    ).not.toHaveProperty('presenterNotes');

    undo();
    expect(
      get(currentScenario)?.nodes.find((entry) => entry.id === 'node')?.data.presenterNotes
    ).toBe('Private notes');
    redo();
    expect(
      get(currentScenario)?.nodes.find((entry) => entry.id === 'node')?.data
    ).not.toHaveProperty('presenterNotes');
  });
});

describe('facilitation CRUD through scenarioStore', () => {
  it('records stable-id field operations through the normal stamped history chokepoint', () => {
    expect(updateFacilitation({ runtimeSharingDefault: 'full' })).toBe(true);
    const document = addFacilitationDocument({ title: 'Runbook', content: 'Initial' });
    expect(document).not.toBeNull();
    expect(isCanonicalUuidV4(document?.id)).toBe(true);
    expect(updateFacilitationDocument(document!.id, { title: 'Updated runbook' })).toBe(true);
    expect(removeFacilitationDocument(document!.id)).toBe(true);

    expect(get(historyStore).undoStack.map((op) => op.type)).toEqual([
      'facilitation:update',
      'facilitation-document:add',
      'facilitation-document:update',
      'facilitation-document:remove',
    ]);
    for (const op of get(historyStore).undoStack) {
      expect(op.actorId).toBeTruthy();
      expect(op.seq).toEqual(expect.any(Number));
    }
    expect(get(currentScenario)?.facilitation).toEqual({
      v: 1,
      runtimeSharingDefault: 'full',
    });

    undo();
    expect(get(currentScenario)?.facilitation?.supportDocuments?.[0].title).toBe('Updated runbook');
    undo();
    expect(get(currentScenario)?.facilitation?.supportDocuments?.[0].title).toBe('Runbook');
    undo();
    expect(get(currentScenario)?.facilitation).toEqual({ v: 1, runtimeSharingDefault: 'full' });
    undo();
    expect(get(currentScenario)).not.toHaveProperty('facilitation');
  });

  it('undo restores an imported empty facilitation container exactly', () => {
    const source: Scenario = { ...get(currentScenario)!, facilitation: { v: 1 } };
    currentScenario.set(source);
    clearHistory();

    expect(updateFacilitation({ runtimeSharingDefault: 'full' })).toBe(true);
    undo();

    expect(get(currentScenario)).toEqual(source);
  });

  it('applies remote facilitation operations without adding local history', () => {
    const scenario = get(currentScenario)!;
    const remote: FacilitationDocumentAddOperation = {
      id: 'remote-op',
      type: 'facilitation-document:add',
      timestamp: 1,
      scenarioId: scenario.id,
      payload: {
        document: {
          id: '00000000-0000-4000-8000-000000000001',
          title: 'Remote runbook',
          content: '',
        },
      },
      inverse: {
        documentId: '00000000-0000-4000-8000-000000000001',
        previousFacilitationAbsent: true,
        previousSupportDocumentsAbsent: true,
      },
    };
    expect(applyRemoteOperation(remote)).toBe(true);
    expect(get(currentScenario)?.facilitation?.supportDocuments?.[0].title).toBe('Remote runbook');
    expect(get(historyStore).undoStack).toHaveLength(0);
  });
});
