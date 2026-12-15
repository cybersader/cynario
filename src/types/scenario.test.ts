/**
 * getChoice — the canonical Output⋈Edge join. An author's "choice" is an
 * Output on the node + the handle-bound edge, glued by `sourceHandle`; these
 * pin what the ONE projection returns for every join shape (clean, dangling,
 * duplicate, unknown handle), so no surface re-decides those cases ad hoc.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge } from './scenario';
import {
  getChoice,
  getNodeOutputs,
  isTerminalNode,
  getEnterRules,
  getExitRules,
  getEdgeRules,
} from './scenario';
import type { NodeLogic, EdgeLogic } from './scenario';

function scenario(partial: Partial<Scenario>): Scenario {
  return {
    id: 's',
    version: '2.0',
    meta: { title: 't', created: '', modified: '' },
    nodes: [],
    edges: [],
    ...partial,
  };
}
function node(id: string, data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return { id, type: 'node', position: { x: 0, y: 0 }, data: { title: id, content: '', ...data } };
}
function edge(
  id: string,
  source: string,
  target: string,
  handle?: string,
  data?: ScenarioEdge['data']
): ScenarioEdge {
  return { id, source, target, sourceHandle: handle, data };
}

describe('getChoice — the Output⋈Edge join', () => {
  const logic = { once: true };
  const s = scenario({
    nodes: [
      node('a', {
        outputs: [
          { id: 'o1', type: 'button', label: 'Go' },
          { id: 'o2', type: 'button', label: 'Dangling' },
        ],
      }),
      node('b'),
    ],
    edges: [edge('e1', 'a', 'b', 'o1', { logic })],
  });

  it('joins output + edge + logic for a wired choice', () => {
    const c = getChoice(s, 'a', 'o1');
    expect(c.output?.label).toBe('Go');
    expect(c.edge?.id).toBe('e1');
    expect(c.logic).toBe(logic);
  });

  it('a dangling Output joins to no edge (representable mid-authoring)', () => {
    const c = getChoice(s, 'a', 'o2');
    expect(c.output?.label).toBe('Dangling');
    expect(c.edge).toBeUndefined();
    expect(c.logic).toBeUndefined();
  });

  it('an unknown outputId still joins the edge that claims it (mirrors the runtime find)', () => {
    const bad = scenario({
      nodes: [node('a'), node('b')],
      edges: [edge('e1', 'a', 'b', 'ghost')],
    });
    const c = getChoice(bad, 'a', 'ghost');
    expect(c.output).toBeUndefined();
    expect(c.edge?.id).toBe('e1');
  });

  it('duplicate handle claims resolve first-match-wins (array order, like the runtime)', () => {
    const dup = scenario({
      nodes: [node('a', { outputs: [{ id: 'o1', label: 'Go' }] }), node('b'), node('c')],
      edges: [edge('e1', 'a', 'b', 'o1'), edge('e2', 'a', 'c', 'o1')],
    });
    expect(getChoice(dup, 'a', 'o1').edge?.id).toBe('e1');
  });

  it('a falsy outputId joins nothing — handle-less edges are eventless, not choices', () => {
    expect(getChoice(s, 'a', undefined)).toEqual({});
    expect(getChoice(s, 'a', '')).toEqual({});
  });

  it('resolves legacy `choices` ids through getNodeOutputs', () => {
    const legacy = scenario({
      nodes: [node('a', { choices: [{ id: 'c1', label: 'Old' }] }), node('b')],
      edges: [edge('e1', 'a', 'b', 'c1')],
    });
    const c = getChoice(legacy, 'a', 'c1');
    expect(c.output?.label).toBe('Old');
    expect(c.edge?.id).toBe('e1');
  });
});

/**
 * getNodeOutputs — a DEFINED `outputs` array is authoritative even when empty.
 * P11: an empty-but-defined `outputs: []` must NOT fall back to a lingering
 * legacy `choices` array (which resurrects deleted choices as zombie clickable
 * buttons routing nowhere). Only an ABSENT `outputs` reads `choices`.
 */
describe('getNodeOutputs — empty-but-defined outputs is terminal (P11)', () => {
  it('empty outputs:[] wins over lingering legacy choices (no zombie resurrection)', () => {
    // The live deletion path (removeChoice) empties `outputs` but a stale v1
    // `choices` array can still linger on the same node. Pre-fix this fell back
    // to `choices` and rendered clickable buttons that route nowhere.
    const n = node('a', {
      outputs: [],
      choices: [{ id: 'zombie', label: 'Ghost' }],
    });
    expect(getNodeOutputs(n)).toEqual([]);
    expect(isTerminalNode(n)).toBe(true);
  });

  it('absent outputs still converts legacy choices (never-migrated v1 node)', () => {
    const n = node('a', { choices: [{ id: 'c1', label: 'Old' }] });
    const outs = getNodeOutputs(n);
    expect(outs.map((o) => o.label)).toEqual(['Old']);
    expect(outs[0]).toMatchObject({ id: 'c1', type: 'button', order: 0 });
    expect(isTerminalNode(n)).toBe(false);
  });

  it('populated outputs are returned as-is, ignoring any legacy choices', () => {
    const n = node('a', {
      outputs: [{ id: 'o1', type: 'button', label: 'Go' }],
      choices: [{ id: 'c-old', label: 'Stale' }],
    });
    expect(getNodeOutputs(n).map((o) => o.id)).toEqual(['o1']);
  });
});

/*
 * COMPOSE normalizers — a DEFINED rule list is authoritative even when empty;
 * only an ABSENT list coerces the legacy single guarded rule, with a
 * DETERMINISTIC synthetic id (replay-safe) and empty legacy → [] (no-op).
 */
describe('getEnterRules / getExitRules / getEdgeRules — legacy→COMPOSE coercion', () => {
  const cond = { type: 'literal', value: true } as unknown as NonNullable<NodeLogic['enterIf']>;

  it('undefined logic → empty list', () => {
    expect(getEnterRules(undefined)).toEqual([]);
    expect(getExitRules(undefined)).toEqual([]);
    expect(getEdgeRules(undefined)).toEqual([]);
  });

  it('coerces legacy enterIf+onEnter into one deterministic rule', () => {
    const logic: NodeLogic = {
      enterIf: cond,
      onEnter: [{ op: 'set', target: 'x', value: cond }] as never,
    };
    const rules = getEnterRules(logic);
    expect(rules).toHaveLength(1);
    expect(rules[0].id).toBe('enter-legacy'); // stable id → replay-safe
    expect(rules[0].if).toBe(cond);
    expect(rules[0].do).toHaveLength(1);
  });

  it('coerces legacy onExit with no guard (if omitted = always)', () => {
    const logic: NodeLogic = { onExit: [{ op: 'add', target: 'score', value: cond }] as never };
    const rules = getExitRules(logic);
    expect(rules).toHaveLength(1);
    expect(rules[0].id).toBe('exit-legacy');
    expect(rules[0].if).toBeUndefined();
  });

  it('coerces legacy edge onChoice into rules[0]', () => {
    const logic: EdgeLogic = { onChoice: [{ op: 'set', target: 'y', value: cond }] as never };
    const rules = getEdgeRules(logic);
    expect(rules.map((r) => r.id)).toEqual(['choice-legacy']);
    expect(rules[0].if).toBeUndefined();
  });

  it('a DEFINED enter list wins over legacy fields, even when empty', () => {
    const logic: NodeLogic = {
      enter: [],
      enterIf: cond,
      onEnter: [{ op: 'set', target: 'x', value: cond }] as never,
    };
    expect(getEnterRules(logic)).toEqual([]); // author cleared every rule — legacy is NOT resurrected
  });

  it('returns the new list verbatim when present', () => {
    const logic: NodeLogic = {
      enter: [
        { id: 'r1', do: [] },
        { id: 'r2', if: cond, do: [] },
      ],
    };
    expect(getEnterRules(logic).map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('empty legacy (no guard, no actions) → [] (no phantom no-op rule)', () => {
    expect(getEnterRules({})).toEqual([]);
    expect(getExitRules({ onExit: [] })).toEqual([]);
    expect(getEdgeRules({})).toEqual([]);
  });
});
