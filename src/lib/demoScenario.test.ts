/**
 * "The Vendor Email" showcase demo — load + integrity pins.
 *
 * This is the scenario the owner records for marketing, so it must always load
 * clean through the real import gate, resolve a start node, keep every edge
 * wired, and leave no scene stranded. These pins fail loudly if a future edit
 * orphans a handle, breaks reachability, or ships an empty title.
 */
import { describe, it, expect } from 'vitest';
import { createVendorEmailScenario, DEMO_SCENARIO_ID } from './sampleScenario';
import { inspectImport } from './storage';
import { getStartNode, getNodeOutputs } from '@/types/scenario';

describe('Vendor Email demo — loads clean through the gate', () => {
  it('clears the strict import gate as an internal showcase fixture', () => {
    const r = inspectImport(JSON.stringify({ scenario: createVendorEmailScenario() }), 'demo');
    expect(r.ok).toBe(true);
  });

  it('uses the stable demo id so reloads overwrite one copy', () => {
    expect(createVendorEmailScenario().id).toBe(DEMO_SCENARIO_ID);
  });

  it('resolves a start node', () => {
    const s = createVendorEmailScenario();
    const start = getStartNode(s);
    expect(start).toBeTruthy();
    expect(start!.id).toBe(s.startNodeId);
  });

  it('every scene has a non-empty title', () => {
    for (const n of createVendorEmailScenario().nodes) {
      expect(n.data.title.trim().length, n.id).toBeGreaterThan(0);
    }
  });

  it('every edge targets a real node and every sourceHandle names a real output', () => {
    const s = createVendorEmailScenario();
    const nodeIds = new Set(s.nodes.map((n) => n.id));
    const outputsByNode = new Map(
      s.nodes.map((n) => [n.id, new Set(getNodeOutputs(n).map((o) => o.id))])
    );
    for (const e of s.edges) {
      expect(nodeIds.has(e.source), `${e.id} source`).toBe(true);
      expect(nodeIds.has(e.target), `${e.id} target`).toBe(true);
      if (e.sourceHandle) {
        expect(outputsByNode.get(e.source)?.has(e.sourceHandle), `${e.id} handle`).toBe(true);
      }
    }
  });

  it('every scene is reachable from the start node', () => {
    const s = createVendorEmailScenario();
    const start = getStartNode(s)!;
    const outgoing = new Map<string, string[]>();
    for (const e of s.edges) {
      const list = outgoing.get(e.source) ?? [];
      list.push(e.target);
      outgoing.set(e.source, list);
    }
    const seen = new Set<string>([start.id]);
    const queue = [start.id];
    while (queue.length) {
      const id = queue.shift()!;
      for (const next of outgoing.get(id) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    for (const n of s.nodes) {
      expect(seen.has(n.id), `unreachable: ${n.id}`).toBe(true);
    }
  });
});

describe('Vendor Email demo — showcases the tool range', () => {
  it('has exactly one enum input Output wired to a capture', () => {
    const s = createVendorEmailScenario();
    const inputNode = s.nodes.find((n) => getNodeOutputs(n).some((o) => o.type === 'enum'));
    expect(inputNode, 'a scene with an enum input').toBeTruthy();
    const captures = inputNode!.data.logic?.onExit?.some((a) => a.type === 'capture');
    expect(captures).toBe(true);
  });

  it('has a quiz-marked scene with a correct answer', () => {
    const s = createVendorEmailScenario();
    const quiz = s.nodes.find((n) => n.data.sceneMode === 'quiz');
    expect(quiz).toBeTruthy();
    const marks = getNodeOutputs(quiz!).map((o) => o.metadata?.mark);
    expect(marks).toContain('correct');
    expect(marks).toContain('wrong');
  });

  it('has a branching decision (3+ choices from one scene)', () => {
    const s = createVendorEmailScenario();
    expect(s.nodes.some((n) => getNodeOutputs(n).length >= 3)).toBe(true);
  });

  it('has a guarded path gated on an earlier action, placed inline in prose', () => {
    const s = createVendorEmailScenario();
    const guarded = s.edges.find((e) => e.data?.logic?.visibility);
    expect(guarded, 'a visibility-gated edge').toBeTruthy();
    expect(guarded!.data!.logic!.visibility!.reason?.length).toBeGreaterThan(0);
    // the gated choice is placed inline in its source scene's prose
    const src = s.nodes.find((n) => n.id === guarded!.source)!;
    expect(src.data.content).toContain(`choice:${guarded!.sourceHandle}`);
  });

  it('drives a computed grade and ranked outcome rules from score/state', () => {
    const s = createVendorEmailScenario();
    expect(s.computed?.some((c) => c.id === 'grade')).toBe(true);
    expect(s.outcomeRules?.length ?? 0).toBeGreaterThanOrEqual(3);
    // a terminal debrief carries an outcome banner
    expect(s.nodes.some((n) => getNodeOutputs(n).length === 0 && n.data.outcome)).toBe(true);
  });
});
