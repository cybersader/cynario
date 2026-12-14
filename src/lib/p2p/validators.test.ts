import { describe, it, expect } from 'vitest';
import {
  validateIncomingOp,
  validateIncomingSnapshot,
  validateIncomingPresence,
  validateIncomingProseCrdtMessage,
} from './validators';
import {
  buildOpMessage,
  MAX_OP_MESSAGE_CHARS,
  MAX_SNAPSHOT_MESSAGE_CHARS,
  PROTOCOL_VERSION,
} from './protocol';
import type { FacilitationDocumentUpdateOperation, NodeUpdateOperation } from '@/types/operations';
import { FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH } from '@/types/scenario';
import { applyOperation } from '@/lib/operationExecutor';
import { createSampleScenario } from '@/lib/sampleScenario';

const SCENARIO_ID = 'scenario-abc';

function makeNodeUpdateOp(overrides: Partial<NodeUpdateOperation> = {}): NodeUpdateOperation {
  return {
    id: 'op-1',
    type: 'node:update',
    timestamp: Date.now(),
    scenarioId: SCENARIO_ID,
    actorId: 'actor-1',
    seq: 0,
    payload: { nodeId: 'node-1', updates: { data: { title: 'New title' } } },
    inverse: { nodeId: 'node-1', previousState: { data: { title: 'Old title' } } },
    ...overrides,
  };
}

describe('validateIncomingOp — hostile-input handling', () => {
  it('accepts a well-formed op addressed to the current scenario', () => {
    const op = makeNodeUpdateOp();
    const result = validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID);
    expect(result).not.toBeNull();
    expect(result?.id).toBe('op-1');
  });

  it('rejects a wrong-room ghost (op.scenarioId does not match the locally-open scenario)', () => {
    const op = makeNodeUpdateOp({ scenarioId: 'some-other-scenario' });
    const result = validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID);
    expect(result).toBeNull();
  });

  it('rejects when no scenario is open locally (expectedScenarioId empty string)', () => {
    const op = makeNodeUpdateOp();
    const result = validateIncomingOp({ v: PROTOCOL_VERSION, op }, '');
    expect(result).toBeNull();
  });

  it("trust-on-first-use: a `null` expectedScenarioId accepts the first op's declared scenarioId", () => {
    // This is the real-world case: two peers collaborating on the "same" live
    // document normally have DIFFERENT local scenario ids (the import gate
    // mints a fresh id per peer) — so the FIRST op of a session can't be
    // checked against a pre-known id. It still goes through every other
    // shape/size/type check.
    const op = makeNodeUpdateOp({ scenarioId: 'peer-b-own-local-id' });
    const result = validateIncomingOp({ v: PROTOCOL_VERSION, op }, null);
    expect(result).not.toBeNull();
    expect(result?.scenarioId).toBe('peer-b-own-local-id');
  });

  it('rejects a `null`-expected op with an empty scenarioId (must declare SOME id)', () => {
    const op = makeNodeUpdateOp({ scenarioId: '' });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, null)).toBeNull();
  });

  it('a pinned scenarioId (from the first op) rejects a later op declaring a DIFFERENT one', () => {
    // Simulates the real "wrong-room ghost" case in this session model: after
    // the first op pins the remote scenarioId, a later op inconsistent with
    // it (a stray/replayed/cross-session message) is dropped.
    const pinned = 'peer-b-own-local-id';
    const laterOp = makeNodeUpdateOp({ scenarioId: 'a-totally-different-scenario' });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: laterOp }, pinned)).toBeNull();
  });

  it('rejects a mismatched protocol version', () => {
    const op = makeNodeUpdateOp();
    const result = validateIncomingOp({ v: PROTOCOL_VERSION + 1, op }, SCENARIO_ID);
    expect(result).toBeNull();
  });

  it('rejects a non-object message', () => {
    expect(validateIncomingOp('not an object', SCENARIO_ID)).toBeNull();
    expect(validateIncomingOp(null, SCENARIO_ID)).toBeNull();
    expect(validateIncomingOp(42, SCENARIO_ID)).toBeNull();
    expect(validateIncomingOp(['op'], SCENARIO_ID)).toBeNull();
  });

  it('rejects an op with an unknown type', () => {
    const op = makeNodeUpdateOp({ type: 'node:teleport' as unknown as 'node:update' });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
  });

  it('rejects an op missing required base fields', () => {
    const op = makeNodeUpdateOp();
    const { id: _id, ...withoutId } = op as unknown as Record<string, unknown>;
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: withoutId }, SCENARIO_ID)).toBeNull();
  });

  it('rejects a malformed payload (missing nodeId for node:update)', () => {
    const op = makeNodeUpdateOp({
      payload: { updates: { data: {} } },
    } as unknown as Partial<NodeUpdateOperation>);
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
  });

  it('rejects a payload whose fields have the wrong primitive type', () => {
    const op = makeNodeUpdateOp({
      payload: {
        nodeId: 12345,
        updates: 'not-an-object',
      } as unknown as NodeUpdateOperation['payload'],
    });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
  });

  it('rejects hostile colours in live ending-status operations', () => {
    const op = {
      id: 'status-op-1',
      type: 'status:add',
      timestamp: Date.now(),
      scenarioId: SCENARIO_ID,
      actorId: 'actor-1',
      seq: 1,
      payload: {
        status: {
          id: 'owned',
          name: 'Owned',
          semanticType: 'failure',
          colour: 'javascript:alert(1)',
        },
      },
      inverse: { statusId: 'owned', previousStatusesAbsent: true },
    };
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
  });

  it('rejects an actorId of the wrong type (claims-based spoofing attempt)', () => {
    const op = makeNodeUpdateOp({ actorId: 12345 as unknown as string });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
  });

  it('rejects an oversized op message (size cap enforced BEFORE structural checks)', () => {
    const op = makeNodeUpdateOp({
      payload: {
        nodeId: 'node-1',
        updates: { data: { content: 'x'.repeat(MAX_OP_MESSAGE_CHARS + 1) } },
      },
    });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
  });

  it('rejects a transaction with more nested ops than the cap allows', () => {
    const children = Array.from({ length: 501 }, (_, i) => makeNodeUpdateOp({ id: `child-${i}` }));
    const transaction = {
      id: 'tx-1',
      type: 'transaction' as const,
      timestamp: Date.now(),
      scenarioId: SCENARIO_ID,
      label: 'bulk move',
      operations: children,
    };
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: transaction }, SCENARIO_ID)).toBeNull();
  });

  it('accepts a well-formed transaction within the cap', () => {
    const children = Array.from({ length: 3 }, (_, i) => makeNodeUpdateOp({ id: `child-${i}` }));
    const transaction = {
      id: 'tx-1',
      type: 'transaction' as const,
      timestamp: Date.now(),
      scenarioId: SCENARIO_ID,
      label: 'bulk move',
      operations: children,
    };
    const result = validateIncomingOp({ v: PROTOCOL_VERSION, op: transaction }, SCENARIO_ID);
    expect(result).not.toBeNull();
  });

  it('rejects a transaction nested inside a transaction', () => {
    const innerTx = {
      id: 'inner-tx',
      type: 'transaction' as const,
      timestamp: Date.now(),
      scenarioId: SCENARIO_ID,
      label: 'inner',
      operations: [makeNodeUpdateOp()],
    };
    const outerTx = {
      id: 'outer-tx',
      type: 'transaction' as const,
      timestamp: Date.now(),
      scenarioId: SCENARIO_ID,
      label: 'outer',
      operations: [innerTx],
    };
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: outerTx }, SCENARIO_ID)).toBeNull();
  });

  it('strictly accepts the Scenario presentation operation vocabulary', () => {
    const op = {
      id: 'presentation-op',
      type: 'presentation:update',
      timestamp: Date.now(),
      scenarioId: SCENARIO_ID,
      payload: { mode: 'decision', updates: { width: 'wide', placement: null } },
      inverse: {},
    };
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).not.toBeNull();

    for (const payload of [
      { mode: 'slides', updates: { width: 'wide' } },
      { mode: 'decision', updates: { choiceStyle: 'cards' } },
      { mode: 'decision', updates: { width: 'full' } },
      { mode: 'decision', updates: {} },
      { mode: 'decision', updates: { width: 'wide' }, extra: true },
    ]) {
      expect(
        validateIncomingOp({ v: PROTOCOL_VERSION, op: { ...op, payload } }, SCENARIO_ID)
      ).toBeNull();
    }
  });

  it('strictly validates field-level Scene presentation node patches', () => {
    const accepted = makeNodeUpdateOp({
      payload: {
        nodeId: 'node-1',
        updates: {
          data: {
            presentation: { mode: 'decision', updates: { density: 'compact' } },
          },
        },
      },
    });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: accepted }, SCENARIO_ID)).not.toBeNull();

    for (const presentation of [
      { mode: 'video', updates: { density: 'compact' } },
      { mode: 'decision', updates: { density: 'cozy' } },
      { mode: 'decision', updates: { placement: null, extra: true } },
    ]) {
      const rejected = makeNodeUpdateOp({
        payload: { nodeId: 'node-1', updates: { data: { presentation } as never } },
      });
      expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: rejected }, SCENARIO_ID)).toBeNull();
    }
  });
});

describe('validateIncomingSnapshot — hostile-input handling', () => {
  it('accepts a well-formed snapshot envelope with no crdtDocs', () => {
    const result = validateIncomingSnapshot({ v: PROTOCOL_VERSION, scenarioJson: '{"id":"x"}' });
    expect(result).toEqual({ scenarioJson: '{"id":"x"}', crdtDocs: {} });
  });

  it('rejects an oversized snapshot BEFORE any JSON.parse would occur', () => {
    const huge = 'x'.repeat(MAX_SNAPSHOT_MESSAGE_CHARS + 10);
    const result = validateIncomingSnapshot({ v: PROTOCOL_VERSION, scenarioJson: huge });
    expect(result).toBeNull();
  });

  it('rejects a non-string scenarioJson field', () => {
    expect(
      validateIncomingSnapshot({ v: PROTOCOL_VERSION, scenarioJson: { not: 'a string' } })
    ).toBeNull();
  });

  it('rejects a mismatched protocol version', () => {
    expect(validateIncomingSnapshot({ v: PROTOCOL_VERSION + 1, scenarioJson: '{}' })).toBeNull();
  });

  it('rejects a non-object message', () => {
    expect(validateIncomingSnapshot('just a string')).toBeNull();
    expect(validateIncomingSnapshot(null)).toBeNull();
  });

  it('decodes valid base64 crdtDocs entries', () => {
    const b64 = btoa('hello-bytes');
    const result = validateIncomingSnapshot({
      v: PROTOCOL_VERSION,
      scenarioJson: '{}',
      crdtDocs: { 'node-1': b64 },
    });
    expect(result).not.toBeNull();
    expect(Object.keys(result!.crdtDocs)).toEqual(['node-1']);
    expect(new TextDecoder().decode(result!.crdtDocs['node-1'])).toBe('hello-bytes');
  });

  it('rejects the whole envelope if crdtDocs is present but not an object', () => {
    expect(
      validateIncomingSnapshot({
        v: PROTOCOL_VERSION,
        scenarioJson: '{}',
        crdtDocs: 'not-an-object',
      })
    ).toBeNull();
    expect(
      validateIncomingSnapshot({ v: PROTOCOL_VERSION, scenarioJson: '{}', crdtDocs: ['array'] })
    ).toBeNull();
  });

  it('quarantines ONE malformed crdtDocs entry without failing the whole snapshot', () => {
    const goodB64 = btoa('ok');
    const result = validateIncomingSnapshot({
      v: PROTOCOL_VERSION,
      scenarioJson: '{}',
      crdtDocs: {
        good: goodB64,
        bad: 'not valid base64!!! %%%',
        empty: '',
        wrongType: 12345,
      },
    });
    expect(result).not.toBeNull();
    expect(Object.keys(result!.crdtDocs)).toEqual(['good']);
  });

  it('drops crdtDocs entries whose nodeId key is oversized', () => {
    const tooLongId = 'n'.repeat(500);
    const result = validateIncomingSnapshot({
      v: PROTOCOL_VERSION,
      scenarioJson: '{}',
      crdtDocs: { [tooLongId]: btoa('x') },
    });
    expect(result).not.toBeNull();
    expect(Object.keys(result!.crdtDocs)).toEqual([]);
  });
});

describe('validateIncomingProseCrdtMessage — hostile-input handling', () => {
  it('accepts a well-formed message and decodes the update', () => {
    const b64 = btoa('update-bytes');
    const result = validateIncomingProseCrdtMessage({
      v: PROTOCOL_VERSION,
      nodeId: 'scene-1',
      update: b64,
    });
    expect(result).not.toBeNull();
    expect(result!.nodeId).toBe('scene-1');
    expect(new TextDecoder().decode(result!.update)).toBe('update-bytes');
  });

  it('rejects a non-object message', () => {
    expect(validateIncomingProseCrdtMessage('nope')).toBeNull();
    expect(validateIncomingProseCrdtMessage(null)).toBeNull();
    expect(validateIncomingProseCrdtMessage(42)).toBeNull();
  });

  it('rejects a mismatched protocol version', () => {
    expect(
      validateIncomingProseCrdtMessage({
        v: PROTOCOL_VERSION + 1,
        nodeId: 'n1',
        update: btoa('x'),
      })
    ).toBeNull();
  });

  it('rejects a missing/empty/oversized nodeId', () => {
    expect(
      validateIncomingProseCrdtMessage({ v: PROTOCOL_VERSION, nodeId: '', update: btoa('x') })
    ).toBeNull();
    expect(validateIncomingProseCrdtMessage({ v: PROTOCOL_VERSION, update: btoa('x') })).toBeNull();
    expect(
      validateIncomingProseCrdtMessage({
        v: PROTOCOL_VERSION,
        nodeId: 'n'.repeat(500),
        update: btoa('x'),
      })
    ).toBeNull();
  });

  it('rejects a non-string or empty update field', () => {
    expect(
      validateIncomingProseCrdtMessage({ v: PROTOCOL_VERSION, nodeId: 'n1', update: '' })
    ).toBeNull();
    expect(
      validateIncomingProseCrdtMessage({ v: PROTOCOL_VERSION, nodeId: 'n1', update: 12345 })
    ).toBeNull();
  });

  it('rejects invalid base64 in the update field', () => {
    expect(
      validateIncomingProseCrdtMessage({
        v: PROTOCOL_VERSION,
        nodeId: 'n1',
        update: 'not valid base64!!! %%%',
      })
    ).toBeNull();
  });

  it('rejects an oversized message before decoding', () => {
    const huge = 'x'.repeat(300_000);
    expect(
      validateIncomingProseCrdtMessage({ v: PROTOCOL_VERSION, nodeId: 'n1', update: huge })
    ).toBeNull();
  });
});

describe('validateIncomingPresence — hostile-input handling + sanitization', () => {
  it('accepts a well-formed presence message, carrying `ready` through', () => {
    const result = validateIncomingPresence({
      v: PROTOCOL_VERSION,
      displayName: 'Alex',
      color: '#4f46e5',
      ready: true,
    });
    expect(result).toEqual({ displayName: 'Alex', color: '#4f46e5', ready: true });
  });

  it('rejects a color that is not strict 6-hex (CSS-injection attempt)', () => {
    const attempts = [
      'red',
      '#fff',
      '#4f46e5; } * { display:none',
      'javascript:alert(1)',
      '#4f46e5ff',
      'rgb(0,0,0)',
    ];
    for (const color of attempts) {
      expect(
        validateIncomingPresence({ v: PROTOCOL_VERSION, displayName: 'Alex', color, ready: false })
      ).toBeNull();
    }
  });

  it('strips control characters from displayName', () => {
    const withControlChars = 'Al' + String.fromCharCode(0) + 'ex' + String.fromCharCode(7);
    const result = validateIncomingPresence({
      v: PROTOCOL_VERSION,
      displayName: withControlChars,
      color: '#4f46e5',
      ready: false,
    });
    expect(result?.displayName).toBe('Alex');
  });

  it('caps an oversized displayName at MAX_DISPLAY_NAME_CHARS (60)', () => {
    const result = validateIncomingPresence({
      v: PROTOCOL_VERSION,
      displayName: 'x'.repeat(500),
      color: '#4f46e5',
      ready: false,
    });
    expect(result).not.toBeNull();
    expect(result?.displayName.length).toBeLessThanOrEqual(60);
  });

  it('falls back to "Guest" for an empty/whitespace-only display name', () => {
    const result = validateIncomingPresence({
      v: PROTOCOL_VERSION,
      displayName: '   ',
      color: '#4f46e5',
      ready: false,
    });
    expect(result?.displayName).toBe('Guest');
  });

  it('rejects a non-object message', () => {
    expect(validateIncomingPresence('nope')).toBeNull();
    expect(validateIncomingPresence(undefined)).toBeNull();
  });

  it('`ready` missing or wrong-typed degrades LENIENTLY to false — not a security surface like `color`', () => {
    const missing = validateIncomingPresence({
      v: PROTOCOL_VERSION,
      displayName: 'Alex',
      color: '#4f46e5',
    });
    expect(missing).not.toBeNull();
    expect(missing?.ready).toBe(false);

    const wrongType = validateIncomingPresence({
      v: PROTOCOL_VERSION,
      displayName: 'Alex',
      color: '#4f46e5',
      ready: 'yes',
    });
    expect(wrongType).not.toBeNull();
    expect(wrongType?.ready).toBe(false);
  });
});

describe('protocol v3 gates Presenter operation vocabulary and deletion semantics', () => {
  const documentId = '00000000-0000-4000-8000-000000000001';
  const base = {
    id: 'op-presenter-1',
    timestamp: 1,
    scenarioId: SCENARIO_ID,
  };

  it('bumps the whole live protocol to 3', () => {
    expect(PROTOCOL_VERSION).toBe(3);
    const op = {
      ...base,
      type: 'facilitation:update',
      payload: { updates: { runtimeSharingDefault: 'full' } },
      inverse: {
        previousState: { runtimeSharingDefault: null },
        previousFacilitationAbsent: true,
      },
    };
    expect(validateIncomingOp({ v: 2, op }, SCENARIO_ID)).toBeNull();
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).not.toBeNull();
  });

  it('accepts the null sentinel only on the three Presenter NodeData fields', () => {
    const presenterDelete = makeNodeUpdateOp({
      payload: { nodeId: 'node-1', updates: { data: { presenterNotes: null } } },
    });
    expect(
      validateIncomingOp({ v: PROTOCOL_VERSION, op: presenterDelete }, SCENARIO_ID)
    ).not.toBeNull();

    const unrelatedNull = makeNodeUpdateOp({
      payload: {
        nodeId: 'node-1',
        updates: { data: { title: null } },
      } as unknown as NodeUpdateOperation['payload'],
    });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: unrelatedNull }, SCENARIO_ID)).toBeNull();

    const unknownDataKey = makeNodeUpdateOp({
      payload: {
        nodeId: 'node-1',
        updates: { data: { hiddenPresenterField: 'nope' } },
      } as unknown as NodeUpdateOperation['payload'],
    });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: unknownDataKey }, SCENARIO_ID)).toBeNull();
  });

  it('enforces Presenter NodeData wire bounds by Unicode code point', () => {
    const accepted = makeNodeUpdateOp({
      payload: {
        nodeId: 'node-1',
        updates: { data: { perspectiveContext: '😀'.repeat(16 * 1024) } },
      },
    });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: accepted }, SCENARIO_ID)).not.toBeNull();

    const oversized = makeNodeUpdateOp({
      payload: {
        nodeId: 'node-1',
        updates: { data: { perspectiveContext: '😀'.repeat(16 * 1024 + 1) } },
      },
    });
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: oversized }, SCENARIO_ID)).toBeNull();
  });

  it('accepts exact facilitation document add/update/remove payloads', () => {
    const add = {
      ...base,
      type: 'facilitation-document:add',
      payload: { document: { id: documentId, title: 'Runbook', content: '' } },
      inverse: {
        documentId,
        previousFacilitationAbsent: true,
        previousSupportDocumentsAbsent: true,
      },
    };
    const update = {
      ...base,
      id: 'op-presenter-2',
      type: 'facilitation-document:update',
      payload: { documentId, updates: { title: 'Updated runbook' } },
      inverse: { documentId, previousState: { title: 'Runbook' } },
    };
    const remove = {
      ...base,
      id: 'op-presenter-3',
      type: 'facilitation-document:remove',
      payload: { documentId },
      inverse: { document: add.payload.document, index: 0 },
    };
    for (const op of [add, update, remove]) {
      expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).not.toBeNull();
    }
  });

  it('round-trips a large forward body, keeps its inverse local, and refuses a combined overflow', () => {
    const prior = 'x'.repeat(1_000_000);
    const body = prior + '🌐'.repeat(48_576);
    const op: FacilitationDocumentUpdateOperation = {
      ...base,
      type: 'facilitation-document:update',
      payload: { documentId, updates: { content: body } },
      inverse: { documentId, previousState: { content: prior } },
    };
    const message = JSON.parse(JSON.stringify(buildOpMessage(op)));
    expect(JSON.stringify(message).length).toBeGreaterThan(MAX_OP_MESSAGE_CHARS);
    expect(message.op).not.toHaveProperty('inverse');
    expect(op.inverse.previousState.content).toBe(prior);
    const received = validateIncomingOp(message, SCENARIO_ID);
    expect(received).not.toBeNull();
    if (!received) return;
    const scenario = createSampleScenario();
    const document = { id: documentId, title: 'Long', content: prior };
    scenario.facilitation = { v: 1, supportDocuments: [document] };
    const updated = applyOperation(scenario, received);
    expect(updated.facilitation?.supportDocuments?.[0].content).toBe(body);
    scenario.facilitation.supportDocuments?.push({
      id: '00000000-0000-4000-8000-000000000099',
      title: 'Other',
      content: 'x',
    });
    expect(applyOperation(scenario, received)).toBe(scenario);
    expect(document.content).toBe(prior);
  });

  it('bounds escaped body operations without expanding other envelopes', () => {
    const content = '\x01'.repeat(FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH);
    const op = {
      ...base,
      type: 'facilitation-document:add',
      payload: { document: { id: documentId, title: 'Guide', content } },
    };
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).not.toBeNull();
    expect(
      validateIncomingOp({ v: PROTOCOL_VERSION, op: { ...op, extra: true } }, SCENARIO_ID)
    ).toBeNull();
    const metadataOnly = {
      ...op,
      id: 'x'.repeat(MAX_OP_MESSAGE_CHARS + 1),
      payload: { document: { ...op.payload.document, content: '' } },
    };
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op: metadataOnly }, SCENARIO_ID)).toBeNull();
    op.payload.document.content = 'x'.repeat(
      FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH + 1
    );
    expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
  });

  it('rejects unknown keys, invalid UUIDs, blank titles, bad enums, and invalid patches', () => {
    const invalidOps = [
      {
        ...base,
        type: 'facilitation:update',
        payload: { updates: { runtimeSharingDefault: 'audience' } },
      },
      {
        ...base,
        type: 'facilitation-document:add',
        payload: { document: { id: documentId, title: '   ', content: '' } },
      },
      {
        ...base,
        type: 'facilitation-document:add',
        payload: { document: { id: documentId, title: 'Runbook', content: '', href: '/' } },
      },
      {
        ...base,
        type: 'facilitation-document:update',
        payload: { documentId: 'NOT-A-UUID', updates: { title: 'Runbook' } },
      },
      {
        ...base,
        type: 'facilitation-document:update',
        payload: { documentId, updates: {} },
      },
      {
        ...base,
        type: 'facilitation-document:remove',
        payload: { documentId, unexpected: true },
      },
    ];
    for (const op of invalidOps) {
      expect(validateIncomingOp({ v: PROTOCOL_VERSION, op }, SCENARIO_ID)).toBeNull();
    }
  });
});
