/**
 * Store-level undo/redo wiring — variable CRUD + batched node moves.
 *
 * These exercise the REAL store path (mutate → recordOperation → historyStore
 * undo/redo → operationApplier → executor), not just the executor in
 * isolation:
 *   - variable:add/update/remove are op-logged, so variable CRUD undoes like
 *     node/edge/output/computed edits do (deck item 5)
 *   - moveNodes() batches many position changes into ONE transaction, so a
 *     single undo restores every pre-layout position (auto-layout case)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import type { ScenarioNode, ScenarioEdge } from '@/types/scenario';
import {
  currentScenario,
  newScenario,
  addNode,
  duplicateNode,
  addEdge,
  removeEdge,
  removeNode,
  addOutput,
  updateOutput,
  removeOutput,
  moveNodes,
  updateNodeData,
  onLocalOperation,
  applyRemoteOperation,
  addVariable,
  updateVariable,
  removeVariable,
  addEndingStatus,
  updateEndingStatus,
  removeEndingStatus,
} from './scenarioStore';
import { historyStore, undo, redo, canUndo } from './historyStore';
import { selectAutoEdge } from '@/lib/runtime/playerRuntime';
import { applyOperation } from '@/lib/operationExecutor';
import type { NodeUpdateOperation, Operation } from '@/types/operations';
import { placedChoiceMarkers, placedInputMarkers } from '@/lib/markup/choiceMarkers';

const makeNode = (id: string, x: number, y: number): ScenarioNode => ({
  id,
  type: 'node',
  position: { x, y },
  data: { title: id, content: '', outputs: [] },
});

beforeEach(() => {
  newScenario('undo-test'); // also clears history
});

describe('variable CRUD is undoable through the store', () => {
  it('addVariable → undo removes it → redo restores it', () => {
    const v = addVariable({ id: 'score', label: 'Score', type: 'number', initial: 10 });
    expect(get(currentScenario)?.variables?.map((x) => x.id)).toEqual(['score']);

    undo();
    expect(get(currentScenario)?.variables ?? []).toEqual([]);

    redo();
    expect(get(currentScenario)?.variables?.[0]).toEqual(v);
  });

  it('updateVariable → undo restores the previous values (id pinned)', () => {
    addVariable({ id: 'score', label: 'Score', type: 'number', initial: 0 });
    updateVariable('score', { label: 'Points', initial: 100 });
    expect(get(currentScenario)?.variables?.[0]).toMatchObject({
      id: 'score',
      label: 'Points',
      initial: 100,
    });

    undo();
    expect(get(currentScenario)?.variables?.[0]).toMatchObject({
      id: 'score',
      label: 'Score',
      initial: 0,
    });

    redo();
    expect(get(currentScenario)?.variables?.[0]).toMatchObject({ label: 'Points', initial: 100 });
  });

  it('removeVariable → undo restores it at its declared position', () => {
    addVariable({ id: 'first', label: 'First' });
    addVariable({ id: 'second', label: 'Second' });
    removeVariable('first');
    expect(get(currentScenario)?.variables?.map((x) => x.id)).toEqual(['second']);

    undo();
    expect(get(currentScenario)?.variables?.map((x) => x.id)).toEqual(['first', 'second']);
  });

  it('removeVariable on a missing id records nothing', () => {
    const before = get(historyStore).undoStack.length;
    removeVariable('ghost');
    expect(get(historyStore).undoStack.length).toBe(before);
  });
});

describe('duplicateNode — deep clone with fresh internal ids', () => {
  it('remaps placed marker ids to cloned outputs and strips dangling marker targets', () => {
    const original: ScenarioNode = {
      id: 'original',
      type: 'node',
      position: { x: 40, y: 60 },
      data: {
        title: 'Investigation',
        content:
          '[Continue](choice:choice-old) then [Answer](input:input-old) and [Missing](choice:dangling-old).',
        outputs: [
          { id: 'choice-old', type: 'button', label: 'Continue', order: 0 },
          {
            id: 'input-old',
            type: 'text',
            label: 'Answer',
            order: 1,
            input: { var: 'response' },
          },
        ],
        logic: {
          enter: [
            {
              id: 'enter-old',
              branches: [{ id: 'branch-old', do: [] }],
            },
          ],
          exit: [{ id: 'exit-old', do: [] }],
        },
      },
    };
    addNode(original);
    const historyBefore = get(historyStore).undoStack.length;

    const copy = duplicateNode(original.id);

    expect(copy).toBeTruthy();
    expect(copy!.id).not.toBe(original.id);
    expect(copy!.data.title).toBe('Investigation (copy)');
    expect(copy!.position).toEqual({ x: 90, y: 110 });

    const copiedOutputs = copy!.data.outputs!;
    expect(copiedOutputs).toHaveLength(2);
    expect(copiedOutputs.map((output) => output.id)).not.toContain('choice-old');
    expect(copiedOutputs.map((output) => output.id)).not.toContain('input-old');
    expect(placedChoiceMarkers(copy!.data.content)).toEqual([
      { id: copiedOutputs[0].id, label: 'Continue' },
    ]);
    expect(placedInputMarkers(copy!.data.content)).toEqual([
      { id: copiedOutputs[1].id, label: 'Answer' },
    ]);
    expect(copy!.data.content).toContain('and Missing.');
    expect(copy!.data.content).not.toContain('choice-old');
    expect(copy!.data.content).not.toContain('input-old');
    expect(copy!.data.content).not.toContain('dangling-old');

    expect(copy!.data.logic?.enter?.[0].id).not.toBe('enter-old');
    expect(copy!.data.logic?.enter?.[0].branches?.[0].id).not.toBe('branch-old');
    expect(copy!.data.logic?.exit?.[0].id).not.toBe('exit-old');

    expect(get(historyStore).undoStack).toHaveLength(historyBefore + 1);
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('node:add');
    undo();
    expect(get(currentScenario)?.nodes.some((node) => node.id === copy!.id)).toBe(false);
  });
});

describe('ending-status CRUD is undoable through the store', () => {
  it('adds, updates, removes, undoes, and redoes scenario-level definitions', () => {
    const status = addEndingStatus({
      name: 'Contained',
      semanticType: 'success',
      colour: '#0d9488',
    });
    expect(status).not.toBeNull();
    expect(get(currentScenario)?.statuses).toEqual([status]);

    updateEndingStatus(status!.id, { name: 'Contained quickly', colour: '#0284c7' });
    expect(get(currentScenario)?.statuses?.[0]).toMatchObject({
      name: 'Contained quickly',
      colour: '#0284c7',
    });

    undo();
    expect(get(currentScenario)?.statuses?.[0]).toMatchObject({
      name: 'Contained',
      colour: '#0d9488',
    });
    redo();
    expect(get(currentScenario)?.statuses?.[0].name).toBe('Contained quickly');

    removeEndingStatus(status!.id);
    expect(get(currentScenario)?.statuses).toEqual([]);
    undo();
    expect(get(currentScenario)?.statuses?.[0].id).toBe(status!.id);
  });

  it('rejects hostile authoring values without recording an operation', () => {
    const before = get(historyStore).undoStack.length;
    expect(
      addEndingStatus({
        name: 'Owned',
        semanticType: 'failure',
        colour: 'javascript:alert(1)',
      })
    ).toBeNull();
    expect(get(historyStore).undoStack.length).toBe(before);
    expect(get(currentScenario)?.statuses).toBeUndefined();
  });
});

describe('moveNodes — batched layout moves are ONE undo step', () => {
  it('records a single transaction and one undo restores every pre-move position', () => {
    addNode(makeNode('a', 0, 0));
    addNode(makeNode('b', 100, 100));
    const stackBefore = get(historyStore).undoStack.length;

    moveNodes(
      [
        { nodeId: 'a', position: { x: 500, y: 50 } },
        { nodeId: 'b', position: { x: 600, y: 150 } },
      ],
      'Auto-layout'
    );

    // moved…
    const s1 = get(currentScenario)!;
    expect(s1.nodes.find((n) => n.id === 'a')?.position).toEqual({ x: 500, y: 50 });
    expect(s1.nodes.find((n) => n.id === 'b')?.position).toEqual({ x: 600, y: 150 });

    // …as exactly ONE recorded step, a labeled transaction of node:move ops
    const stack = get(historyStore).undoStack;
    expect(stack.length).toBe(stackBefore + 1);
    const top = stack[stack.length - 1];
    expect(top.type).toBe('transaction');
    if (top.type === 'transaction') {
      expect(top.label).toBe('Auto-layout');
      expect(top.operations.map((o) => o.type)).toEqual(['node:move', 'node:move']);
    }

    // a SINGLE undo restores both pre-layout positions
    undo();
    const s2 = get(currentScenario)!;
    expect(s2.nodes.find((n) => n.id === 'a')?.position).toEqual({ x: 0, y: 0 });
    expect(s2.nodes.find((n) => n.id === 'b')?.position).toEqual({ x: 100, y: 100 });

    // and a single redo re-applies the whole layout
    redo();
    const s3 = get(currentScenario)!;
    expect(s3.nodes.find((n) => n.id === 'a')?.position).toEqual({ x: 500, y: 50 });
    expect(s3.nodes.find((n) => n.id === 'b')?.position).toEqual({ x: 600, y: 150 });
  });

  it('a single-node move records a plain node:move (no wrapper noise)', () => {
    addNode(makeNode('a', 0, 0));
    moveNodes([{ nodeId: 'a', position: { x: 10, y: 20 } }]);
    const stack = get(historyStore).undoStack;
    expect(stack[stack.length - 1].type).toBe('node:move');
    undo();
    expect(get(currentScenario)?.nodes.find((n) => n.id === 'a')?.position).toEqual({ x: 0, y: 0 });
  });

  it('no-op moves (same position / unknown node) record nothing', () => {
    addNode(makeNode('a', 0, 0));
    const before = get(historyStore).undoStack.length;
    moveNodes([
      { nodeId: 'a', position: { x: 0, y: 0 } },
      { nodeId: 'ghost', position: { x: 9, y: 9 } },
    ]);
    expect(get(historyStore).undoStack.length).toBe(before);
    expect(get(canUndo)).toBe(true); // the addNode itself is still undoable
  });
});

describe('updateNodeData is field-level: undo restores the touched key without clobbering siblings', () => {
  const nodeWith = (id: string): ScenarioNode => ({
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: id, content: 'original body', outputs: [], sceneMode: 'decision' },
  });

  it('editing one data key leaves siblings intact, and undo restores only that key', () => {
    addNode(nodeWith('n1'));

    // Touch ONLY title. content/sceneMode/outputs are siblings that must survive
    // both the apply (field-level merge) and the undo (field-level restore).
    updateNodeData('n1', { title: 'Renamed' });
    let n = get(currentScenario)!.nodes.find((x) => x.id === 'n1')!;
    expect(n.data.title).toBe('Renamed');
    expect(n.data.content).toBe('original body'); // sibling untouched by apply
    expect(n.data.sceneMode).toBe('decision');

    undo();
    n = get(currentScenario)!.nodes.find((x) => x.id === 'n1')!;
    expect(n.data.title).toBe('n1'); // restored
    expect(n.data.content).toBe('original body'); // sibling never lost on undo
    expect(n.data.sceneMode).toBe('decision');

    redo();
    n = get(currentScenario)!.nodes.find((x) => x.id === 'n1')!;
    expect(n.data.title).toBe('Renamed');
    expect(n.data.content).toBe('original body');
  });

  it('two successive single-key edits undo independently, siblings intact throughout', () => {
    addNode(nodeWith('n1'));
    updateNodeData('n1', { title: 'First' });
    updateNodeData('n1', { content: 'new body' });

    let n = get(currentScenario)!.nodes.find((x) => x.id === 'n1')!;
    expect(n.data).toMatchObject({ title: 'First', content: 'new body' });

    undo(); // reverts only content
    n = get(currentScenario)!.nodes.find((x) => x.id === 'n1')!;
    expect(n.data.content).toBe('original body');
    expect(n.data.title).toBe('First'); // the earlier edit survives

    undo(); // reverts title
    n = get(currentScenario)!.nodes.find((x) => x.id === 'n1')!;
    expect(n.data.title).toBe('n1');
    expect(n.data.content).toBe('original body');
  });
});

/**
 * P5/P19 end-to-end: the REAL store path for edge/node/output deletion must
 * preserve edge ARRAY ORDER (= routing priority) and startNodeId through undo.
 * These fail if the store forgets to capture indices OR the executor appends.
 */
describe('P5: edge/node deletion preserves routing order + startNodeId through the store', () => {
  const guard = { '>': [{ var: 's' }, 5] };

  // Build S → {a, b, hub}, with `a` holding a GUARDED edge first + an UNGUARDED
  // fallback last, plus edges that cross `hub` from two different sources.
  function build() {
    newScenario('routing');
    const start = get(currentScenario)!.nodes[0].id; // startNodeId
    addNode(makeNode('a', 100, 0));
    addNode(makeNode('b', 200, 0));
    addNode(makeNode('hub', 300, 0));
    const edges: ScenarioEdge[] = [
      { id: 'a-guard', source: 'a', target: 'b', sourceHandle: 'g', data: { logic: { guard } } },
      { id: 'a-hub', source: 'a', target: 'hub', sourceHandle: 'h' },
      { id: 'a-fallback', source: 'a', target: 'b', sourceHandle: 'f' }, // unguarded, last
      { id: 'start-hub', source: start, target: 'hub', sourceHandle: 's1' },
      { id: 'hub-b', source: 'hub', target: 'b', sourceHandle: 'x' },
    ];
    edges.forEach(addEdge);
    return start;
  }

  it('removeEdge on the guarded edge → undo splices it back in front (not appended)', () => {
    build();
    expect(get(currentScenario)!.edges.map((e) => e.id)).toEqual([
      'a-guard',
      'a-hub',
      'a-fallback',
      'start-hub',
      'hub-b',
    ]);
    // guard passes → routes to 'b' via a-guard
    expect(selectAutoEdge(get(currentScenario)!, 'a', { vars: { s: 10 } })?.id).toBe('a-guard');

    removeEdge('a-guard');
    undo();

    // order restored → guarded edge still wins (append would rotate it behind a-fallback)
    expect(get(currentScenario)!.edges.map((e) => e.id)).toEqual([
      'a-guard',
      'a-hub',
      'a-fallback',
      'start-hub',
      'hub-b',
    ]);
    expect(selectAutoEdge(get(currentScenario)!, 'a', { vars: { s: 10 } })?.id).toBe('a-guard');
  });

  it('removeNode(hub) → undo restores every connected edge at its position (multi-source)', () => {
    build();
    const before = get(currentScenario)!.edges.map((e) => e.id);

    removeNode('hub');
    // hub + its 3 connected edges gone; a's guarded/fallback pair survives in order
    expect(get(currentScenario)!.edges.map((e) => e.id)).toEqual(['a-guard', 'a-fallback']);

    undo();
    // full array order restored — a's, start's, and hub's edges all back in place
    expect(get(currentScenario)!.edges.map((e) => e.id)).toEqual(before);
    expect(
      get(currentScenario)!
        .edges.filter((e) => e.source === 'a')
        .map((e) => e.id)
    ).toEqual(['a-guard', 'a-hub', 'a-fallback']);
  });

  it('removeNode(start) → undo restores startNodeId (the P19 divergence)', () => {
    const start = build();
    expect(get(currentScenario)!.startNodeId).toBe(start);

    removeNode(start);
    // store reassigned the entry pointer away from the deleted node
    expect(get(currentScenario)!.startNodeId).not.toBe(start);

    undo();
    expect(get(currentScenario)!.startNodeId).toBe(start);
  });
});

describe('Image Mode canonical operations remain undoable through the real store', () => {
  const geometry = { kind: 'rect' as const, x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
  const image = {
    v: 1 as const,
    src: `asset:sha256-${'d'.repeat(64)}` as const,
    accessibility: { kind: 'decorative' as const },
  };

  it('creates, edits geometry, renames, and updates the Image reference with independent undo/redo', () => {
    const nodeId = get(currentScenario)!.nodes[0].id;
    const output = addOutput(nodeId, {
      type: 'button',
      label: 'Panel',
      presentations: { image: { v: 2, geometry } },
    });
    updateOutput(nodeId, output.id, {
      presentations: {
        ...output.presentations,
        image: { v: 2, geometry: { ...geometry, x: 0.2 } },
      },
    });
    updateOutput(nodeId, output.id, { label: 'Open panel' });
    updateNodeData(nodeId, { image });

    let node = get(currentScenario)!.nodes[0];
    expect(node.data.image).toEqual(image);
    expect(node.data.outputs?.[0]).toMatchObject({
      label: 'Open panel',
      presentations: { image: { geometry: { x: 0.2 } } },
    });

    undo(); // source reference
    expect(get(currentScenario)!.nodes[0].data.image).toBeUndefined();
    undo(); // rename
    expect(get(currentScenario)!.nodes[0].data.outputs?.[0].label).toBe('Panel');
    undo(); // geometry
    expect(
      get(currentScenario)!.nodes[0].data.outputs?.[0].presentations?.image?.geometry
    ).toMatchObject({ kind: 'rect', x: 0.1 });
    undo(); // create
    expect(get(currentScenario)!.nodes[0].data.outputs ?? []).toEqual([]);

    redo();
    redo();
    redo();
    redo();
    node = get(currentScenario)!.nodes[0];
    expect(node.data.image).toEqual(image);
    expect(node.data.outputs?.[0].label).toBe('Open panel');
  });

  it('connected region deletion removes its edge and one undo restores both', () => {
    const nodeId = get(currentScenario)!.nodes[0].id;
    addNode(makeNode('target', 100, 0));
    const output = addOutput(nodeId, {
      type: 'button',
      label: 'Go',
      presentations: { image: { v: 2, geometry } },
    });
    addEdge({ id: 'image-edge', source: nodeId, sourceHandle: output.id, target: 'target' });

    removeOutput(nodeId, output.id);
    expect(get(currentScenario)!.edges.some((edge) => edge.id === 'image-edge')).toBe(false);
    expect(get(currentScenario)!.nodes[0].data.outputs?.some((item) => item.id === output.id)).toBe(
      false
    );

    undo();
    expect(get(currentScenario)!.edges.some((edge) => edge.id === 'image-edge')).toBe(true);
    expect(get(currentScenario)!.nodes[0].data.outputs?.some((item) => item.id === output.id)).toBe(
      true
    );
  });
});

describe('P19: removeOutput preserves output order byte-for-byte through the store', () => {
  it('deleting a middle output renumbers; undo restores original order + numbering', () => {
    newScenario('outputs');
    const nid = get(currentScenario)!.nodes[0].id;
    addOutput(nid, { label: 'Zero' });
    const mid = addOutput(nid, { label: 'One' });
    addOutput(nid, { label: 'Two' });

    const outsBefore = get(currentScenario)!.nodes[0].data.outputs!;
    expect(outsBefore.map((o) => o.order)).toEqual([0, 1, 2]);

    removeOutput(nid, mid.id);
    const afterRemove = get(currentScenario)!.nodes[0].data.outputs!;
    expect(afterRemove.map((o) => o.label)).toEqual(['Zero', 'Two']);
    expect(afterRemove.map((o) => o.order)).toEqual([0, 1]); // renumbered

    undo();
    const restored = get(currentScenario)!.nodes[0].data.outputs!;
    expect(restored).toEqual(outsBefore); // byte-for-byte
    expect(restored.map((o) => o.order)).toEqual([0, 1, 2]);
  });
});

describe('live Scene-title history emits fresh forward operations', () => {
  const titleOf = () => get(currentScenario)!.nodes[0].data.title;

  function deleteCurrentNodeRemotely(): void {
    const scenario = get(currentScenario)!;
    const node = scenario.nodes[0];
    const remove: Operation = {
      id: 'remote-delete',
      type: 'node:remove',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      actorId: 'remote-actor',
      seq: 1,
      payload: { nodeId: node.id },
      inverse: {
        node,
        nodeIndex: 0,
        connectedEdges: [],
        connectedEdgeIndices: [],
        previousStartNodeId: scenario.startNodeId,
      },
    };
    applyRemoteOperation(remove);
  }

  it('undo publishes a fresh compensation without recording it as another undo entry', () => {
    const published: Operation[] = [];
    const unsubscribe = onLocalOperation((op) => published.push(structuredClone(op)));
    try {
      const node = get(currentScenario)!.nodes[0];
      const initialTitle = node.data.title;
      updateNodeData(node.id, { title: 'Renamed' });
      const original = get(historyStore).undoStack.at(-1)!;

      expect(undo()).toBe(true);

      expect(titleOf()).toBe(initialTitle);
      expect(get(historyStore).undoStack).toHaveLength(0);
      expect(get(historyStore).redoStack).toHaveLength(1);
      expect(published).toHaveLength(2);
      const compensation = published[1] as NodeUpdateOperation;
      expect(compensation.id).not.toBe(original.id);
      expect(compensation.payload.updates).toEqual({ data: { title: initialTitle } });
      expect(compensation.inverse.previousState).toEqual({ data: { title: 'Renamed' } });
    } finally {
      unsubscribe();
    }
  });

  it('undo places a fresh opposite entry on redo instead of the original object', () => {
    const unsubscribe = onLocalOperation(() => {});
    try {
      const node = get(currentScenario)!.nodes[0];
      updateNodeData(node.id, { title: 'Renamed' });
      const original = get(historyStore).undoStack.at(-1)!;

      undo();

      const redoEntry = get(historyStore).redoStack.at(-1)! as NodeUpdateOperation;
      expect(redoEntry).not.toBe(original);
      expect(redoEntry.id).not.toBe(original.id);
      expect(redoEntry.actorId).toBeUndefined();
      expect(redoEntry.seq).toBeUndefined();
      expect(redoEntry.payload.updates).toEqual({ data: { title: 'Renamed' } });
    } finally {
      unsubscribe();
    }
  });

  it('redo publishes a fresh operation and places that operation on undo', () => {
    const published: Operation[] = [];
    const unsubscribe = onLocalOperation((op) => published.push(structuredClone(op)));
    try {
      const node = get(currentScenario)!.nodes[0];
      updateNodeData(node.id, { title: 'Renamed' });
      undo();
      const pendingRedo = get(historyStore).redoStack.at(-1)!;

      redo();

      const redoPublication = published.at(-1)! as NodeUpdateOperation;
      const undoEntry = get(historyStore).undoStack.at(-1)! as NodeUpdateOperation;
      expect(titleOf()).toBe('Renamed');
      expect(redoPublication.id).not.toBe(pendingRedo.id);
      expect(undoEntry).toEqual(redoPublication);
      expect(undoEntry).not.toBe(redoPublication);
    } finally {
      unsubscribe();
    }
  });

  it('missing-target undo consumes the entry without adding it to redo', () => {
    const published: Operation[] = [];
    const unsubscribe = onLocalOperation((op) => published.push(op));
    try {
      const node = get(currentScenario)!.nodes[0];
      updateNodeData(node.id, { title: 'Renamed' });
      deleteCurrentNodeRemotely();
      const beforeTraversalPublications = published.length;

      expect(undo()).toBe(true);

      expect(get(historyStore).undoStack).toHaveLength(0);
      expect(get(historyStore).redoStack).toHaveLength(0);
      expect(published).toHaveLength(beforeTraversalPublications);
    } finally {
      unsubscribe();
    }
  });

  it('missing-target redo consumes the entry without adding it to undo', () => {
    const published: Operation[] = [];
    const unsubscribe = onLocalOperation((op) => published.push(op));
    try {
      const node = get(currentScenario)!.nodes[0];
      updateNodeData(node.id, { title: 'Renamed' });
      undo();
      deleteCurrentNodeRemotely();
      const beforeTraversalPublications = published.length;

      expect(redo()).toBe(true);

      expect(get(historyStore).redoStack).toHaveLength(0);
      expect(get(historyStore).undoStack).toHaveLength(0);
      expect(published).toHaveLength(beforeTraversalPublications);
    } finally {
      unsubscribe();
    }
  });

  it('A=1,2,3 then undo x3, B=9, redo x3 converges both peers to 3', () => {
    const aInitial = structuredClone(get(currentScenario)!);
    const nodeId = aInitial.nodes[0].id;
    let bScenario = structuredClone(aInitial);
    const publications: Operation[] = [];
    const unsubscribe = onLocalOperation((op) => {
      publications.push(structuredClone(op));
      bScenario = applyOperation(bScenario, op);
    });

    try {
      updateNodeData(nodeId, { title: '1' });
      updateNodeData(nodeId, { title: '2' });
      updateNodeData(nodeId, { title: '3' });
      undo();
      undo();
      undo();

      expect(titleOf()).toBe(aInitial.nodes[0].data.title);
      expect(bScenario.nodes[0].data.title).toBe(aInitial.nodes[0].data.title);

      const remoteNine: NodeUpdateOperation = {
        id: 'remote-nine',
        type: 'node:update',
        timestamp: Date.now(),
        scenarioId: aInitial.id,
        actorId: 'actor-b',
        seq: 1,
        payload: { nodeId, updates: { data: { title: '9' } } },
        inverse: { nodeId, previousState: { data: { title: aInitial.nodes[0].data.title } } },
      };
      bScenario = applyOperation(bScenario, remoteNine);
      applyRemoteOperation(remoteNine);

      redo();
      redo();
      redo();

      expect(titleOf()).toBe('3');
      expect(bScenario.nodes[0].data.title).toBe('3');

      const traversalPublications = publications.slice(3);
      expect(traversalPublications).toHaveLength(6);
      expect(new Set(traversalPublications.map((op) => op.id)).size).toBe(6);
      const seqs = traversalPublications.map((op) => op.seq!);
      for (let i = 1; i < seqs.length; i += 1) {
        expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
      }
    } finally {
      unsubscribe();
    }
  });
});
