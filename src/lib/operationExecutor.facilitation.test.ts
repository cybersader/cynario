import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type {
  FacilitationDocumentAddOperation,
  FacilitationDocumentRemoveOperation,
  FacilitationDocumentUpdateOperation,
  FacilitationUpdateOperation,
  NodeUpdateOperation,
} from '@/types/operations';
import { applyInverseOperation, applyOperation } from './operationExecutor';

const stamp = { id: 'op', timestamp: 1, scenarioId: 'scenario' } as const;
const document = {
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Runbook',
  content: 'Initial content',
};

const base = (): Scenario => ({
  id: 'scenario',
  version: '3.0',
  meta: { title: 'Presenter', created: '2026-08-27', modified: '2026-08-27' },
  nodes: [
    {
      id: 'node',
      type: 'node',
      position: { x: 0, y: 0 },
      data: { title: 'Scene', content: '' },
    },
  ],
  edges: [],
});

describe('Presenter node-data operation deletion sentinel', () => {
  it('sets, serializes, deletes, and inverses only the three optional Presenter fields', () => {
    const set: NodeUpdateOperation = {
      ...stamp,
      type: 'node:update',
      payload: { nodeId: 'node', updates: { data: { presenterNotes: 'Private notes' } } },
      inverse: { nodeId: 'node', previousState: { data: { presenterNotes: null } } },
    };
    const withNotes = applyOperation(base(), set);
    expect(withNotes.nodes[0].data.presenterNotes).toBe('Private notes');
    expect(JSON.parse(JSON.stringify(set)).inverse.previousState.data.presenterNotes).toBeNull();
    expect(applyInverseOperation(withNotes, set)).toEqual(base());

    const remove: NodeUpdateOperation = {
      ...stamp,
      id: 'remove',
      type: 'node:update',
      payload: { nodeId: 'node', updates: { data: { presenterNotes: null } } },
      inverse: { nodeId: 'node', previousState: { data: { presenterNotes: 'Private notes' } } },
    };
    const removed = applyOperation(withNotes, remove);
    expect(removed.nodes[0].data).not.toHaveProperty('presenterNotes');
    expect(applyInverseOperation(removed, remove)).toEqual(withNotes);
  });

  it('never stores a hostile null sentinel on an unrelated NodeData field', () => {
    const op = {
      ...stamp,
      type: 'node:update',
      payload: { nodeId: 'node', updates: { data: { title: null } } },
      inverse: { nodeId: 'node', previousState: { data: { title: 'Scene' } } },
    } as unknown as NodeUpdateOperation;
    expect(applyOperation(base(), op)).toEqual(base());
  });
});

describe('facilitation operation apply/inverse behavior', () => {
  it('updates the runtime default field and removes the empty container on inverse', () => {
    const op: FacilitationUpdateOperation = {
      ...stamp,
      type: 'facilitation:update',
      payload: { updates: { runtimeSharingDefault: 'full' } },
      inverse: {
        previousState: { runtimeSharingDefault: null },
        previousFacilitationAbsent: true,
      },
    };
    const applied = applyOperation(base(), op);
    expect(applied.facilitation).toEqual({ v: 1, runtimeSharingDefault: 'full' });
    expect(applyInverseOperation(applied, op)).toEqual(base());
  });

  it('restores an originally present empty facilitation container exactly', () => {
    const source: Scenario = { ...base(), facilitation: { v: 1 } };
    const op: FacilitationUpdateOperation = {
      ...stamp,
      type: 'facilitation:update',
      payload: { updates: { runtimeSharingDefault: 'full' } },
      inverse: {
        previousState: { runtimeSharingDefault: null },
        previousFacilitationAbsent: false,
      },
    };

    expect(applyInverseOperation(applyOperation(source, op), op)).toEqual(source);
  });

  it('adds, updates, removes, and restores documents by stable id and original index', () => {
    const add: FacilitationDocumentAddOperation = {
      ...stamp,
      type: 'facilitation-document:add',
      payload: { document },
      inverse: {
        documentId: document.id,
        previousFacilitationAbsent: true,
        previousSupportDocumentsAbsent: true,
      },
    };
    const added = applyOperation(base(), add);
    expect(added.facilitation?.supportDocuments).toEqual([document]);
    expect(applyInverseOperation(added, add)).toEqual(base());

    const update: FacilitationDocumentUpdateOperation = {
      ...stamp,
      id: 'update',
      type: 'facilitation-document:update',
      payload: { documentId: document.id, updates: { title: 'Updated runbook' } },
      inverse: { documentId: document.id, previousState: { title: document.title } },
    };
    const updated = applyOperation(added, update);
    expect(updated.facilitation?.supportDocuments?.[0].title).toBe('Updated runbook');
    expect(applyInverseOperation(updated, update)).toEqual(added);

    const second = { ...document, id: '00000000-0000-4000-8000-000000000002', title: 'Second' };
    const withSecond: Scenario = {
      ...added,
      facilitation: { v: 1, supportDocuments: [document, second] },
    };
    const remove: FacilitationDocumentRemoveOperation = {
      ...stamp,
      id: 'remove-document',
      type: 'facilitation-document:remove',
      payload: { documentId: document.id },
      inverse: { document, index: 0 },
    };
    const removed = applyOperation(withSecond, remove);
    expect(removed.facilitation?.supportDocuments?.map((entry) => entry.id)).toEqual([second.id]);
    expect(applyInverseOperation(removed, remove)).toEqual(withSecond);
  });

  it('removes supportDocuments and facilitation when the last document is removed', () => {
    const source: Scenario = {
      ...base(),
      facilitation: { v: 1, supportDocuments: [document] },
    };
    const remove: FacilitationDocumentRemoveOperation = {
      ...stamp,
      type: 'facilitation-document:remove',
      payload: { documentId: document.id },
      inverse: { document, index: 0 },
    };
    expect(applyOperation(source, remove)).not.toHaveProperty('facilitation');
    expect(applyInverseOperation(applyOperation(source, remove), remove)).toEqual(source);
  });
});
