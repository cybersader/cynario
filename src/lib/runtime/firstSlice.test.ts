/**
 * First-slice proof: the smallest end-to-end vertical of the builder engine.
 *
 * A two-node scenario:
 *   Node A asks a number question → a `capture` action writes the answer into a
 *   declared variable (recorded ONCE into the run log) → a `count`/comparison
 *   GUARD on Node A's outgoing arcs auto-routes (first-match-wins, eventless, on
 *   exit) to one of two target nodes → Node B reads the captured value.
 *
 * It must be authored, PLAYED, and — the must-have proof — REPLAYING the recorded
 * run must reproduce the identical path (the payload is recorded once and re-read
 * on replay, never re-prompted). This is what guarantees deterministic replay.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge, Output } from '../../types/scenario';
import {
  type RuntimeState,
  initState,
  buildContext,
  enterNode,
  chooseOutput,
  selectAutoEdge,
  advanceMacrostep,
} from './playerRuntime';
import { applyTemplate } from '../templating/render';
import type { PlayStep } from '../logic/implicitState';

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
  data?: ScenarioEdge['data']
): ScenarioEdge {
  return { id, source, target, data };
}

/**
 * The slice scenario.
 *
 * - `ioc` (number): the captured answer.
 * - Node A ("ask"): a number-input Output whose submit captures into `ioc`.
 *   onExit runs `capture ioc <- eventValue`. Two unguarded/guarded exit edges:
 *     edge-pass: guard `{>= [{var ioc}, 3]}`  → "pass"
 *     edge-fail: no guard (default fallback)   → "fail"
 * - Node B ("pass"/"fail"): terminal, content reads `{{ ioc }}`.
 */
function sliceScenario(): { scenario: Scenario; submit: Output } {
  const submit: Output = { id: 'ask-input', type: 'number', input: { var: 'ioc' } };
  const s = scenario({
    startNodeId: 'ask',
    variables: [{ id: 'ioc', label: 'IOCs found', type: 'number' }],
    nodes: [
      node('ask', {
        title: 'How many IOCs did you find?',
        outputs: [submit],
        logic: { onExit: [{ type: 'capture', var: 'ioc', from: 'eventValue' }] },
      }),
      node('pass', { title: 'Good work', content: 'You found {{ ioc }} IOCs — passing.' }),
      node('fail', { title: 'Keep looking', content: 'Only {{ ioc }} IOCs — not enough.' }),
    ],
    // Author order matters: the guarded "pass" edge is tried first, the
    // unguarded "fail" edge is the default fallback.
    edges: [
      edge('e-pass', 'ask', 'pass', { logic: { guard: { '>=': [{ var: 'ioc' }, 3] } } }),
      edge('e-fail', 'ask', 'fail'),
    ],
  });
  return { scenario: s, submit };
}

/**
 * Play the slice once with a given numeric input. Returns the final runtime
 * state, the node the player ended on, and the captured value rendered into
 * Node B's content (proving the read-back binding).
 */
function play(input: number): {
  endNodeId: string;
  state: RuntimeState;
  renderedContent: string;
} {
  const { scenario: s, submit } = sliceScenario();
  let rt = initState(s);
  rt = enterNode(s, rt, 'ask'); // arrive at the question

  // Submit the number: payload recorded once, captured into `ioc`, then routing.
  const res = chooseOutput(s, rt, 'ask', submit, input);
  rt = res.state;
  expect(res.targetId).not.toBeNull();
  rt = enterNode(s, rt, res.targetId!);

  const endNodeId = res.targetId!;
  const ctx = buildContext(s, rt);
  const content = s.nodes.find((n) => n.id === endNodeId)!.data.content;
  return { endNodeId, state: rt, renderedContent: applyTemplate(content, ctx) };
}

/**
 * Replay a recorded run: fold the recorded PlayStep[] back through the runtime,
 * re-reading each step's payload from the LOG (never re-prompting). Returns the
 * reconstructed end node + state. Identical input log ⇒ identical result.
 */
function replay(recorded: PlayStep[]): { endNodeId: string; state: RuntimeState } {
  const { scenario: s } = sliceScenario();
  let rt = initState(s);
  let endNodeId = recorded[0]?.nodeId ?? s.startNodeId!;
  rt = enterNode(s, rt, endNodeId);

  for (const step of recorded) {
    if (step.choice === undefined) continue; // no exit taken from this step
    const out = s.nodes
      .find((n) => n.id === step.nodeId)
      ?.data.outputs?.find((o) => o.id === step.choice) ?? { id: step.choice };
    // Re-read the recorded payload from the log — the determinism guarantee.
    const res = chooseOutput(s, rt, step.nodeId, out, step.payload);
    rt = res.state;
    if (res.targetId) {
      endNodeId = res.targetId;
      rt = enterNode(s, rt, endNodeId);
    }
  }
  return { endNodeId, state: rt };
}

describe('first slice — capture + guarded routing', () => {
  it('routes to the PASS node when the guard passes (count/comparison)', () => {
    const r = play(5);
    expect(r.endNodeId).toBe('pass');
    expect(r.state.vars.ioc).toBe(5); // captured as a number, not a string
    expect(r.renderedContent).toContain('You found 5 IOCs');
  });

  it('routes to the FAIL fallback when the guard fails (unguarded default)', () => {
    const r = play(1);
    expect(r.endNodeId).toBe('fail');
    expect(r.state.vars.ioc).toBe(1);
    expect(r.renderedContent).toContain('Only 1 IOCs');
  });

  it('boundary: guard {>= ioc 3} matches exactly 3', () => {
    expect(play(3).endNodeId).toBe('pass');
    expect(play(2).endNodeId).toBe('fail');
  });

  it('records the captured input ONCE into the run log (payload on the step)', () => {
    const { scenario: s, submit } = sliceScenario();
    let rt = initState(s);
    rt = enterNode(s, rt, 'ask');
    const res = chooseOutput(s, rt, 'ask', submit, 7);
    const askStep = res.state.path.find((st) => st.nodeId === 'ask');
    expect(askStep?.choice).toBe('ask-input');
    expect(askStep?.payload).toBe(7); // recorded exactly once, on the exit step
  });
});

describe('first slice — REPLAY determinism (the must-have proof)', () => {
  it('replaying the recorded log reproduces the identical PASS path + end state', () => {
    const live = play(5);
    const r = replay(live.state.path);
    expect(r.endNodeId).toBe(live.endNodeId); // identical path
    expect(r.endNodeId).toBe('pass');
    expect(r.state.vars).toEqual(live.state.vars); // identical end state
    expect(r.state.path.map((s) => s.nodeId)).toEqual(['ask', 'pass']);
  });

  it('replaying the recorded log reproduces the identical FAIL path + end state', () => {
    const live = play(1);
    const r = replay(live.state.path);
    expect(r.endNodeId).toBe(live.endNodeId);
    expect(r.endNodeId).toBe('fail');
    expect(r.state.vars).toEqual(live.state.vars);
    expect(r.state.path.map((s) => s.nodeId)).toEqual(['ask', 'fail']);
  });

  it('replay is path-deterministic across the guard boundary (3 vs 2)', () => {
    for (const [n, expected] of [
      [3, 'pass'],
      [2, 'fail'],
    ] as const) {
      const live = play(n);
      expect(replay(live.state.path).endNodeId).toBe(expected);
    }
  });
});

describe('selectAutoEdge — first-match-wins on exit', () => {
  it('first passing guard wins; unguarded edge is the default fallback', () => {
    const { scenario: s } = sliceScenario();
    // ioc = 4 → pass guard matches first.
    expect(selectAutoEdge(s, 'ask', { vars: { ioc: 4 } })?.target).toBe('pass');
    // ioc = 0 → pass guard fails, unguarded fail edge is the fallback.
    expect(selectAutoEdge(s, 'ask', { vars: { ioc: 0 } })?.target).toBe('fail');
  });

  it('a malformed guard fails closed (does not match, never throws)', () => {
    const s = scenario({
      nodes: [node('a'), node('x'), node('y')],
      edges: [
        edge('e1', 'a', 'x', { logic: { guard: { 'process.exit': [0] } as never } }),
        edge('e2', 'a', 'y'),
      ],
    });
    expect(() => selectAutoEdge(s, 'a', { vars: {} })).not.toThrow();
    expect(selectAutoEdge(s, 'a', { vars: {} })?.target).toBe('y'); // falls through to default
  });
});

describe('advanceMacrostep — bounded eventless auto-chase', () => {
  it('chases an eventless passthrough node to the input page, then stops', () => {
    // entry (no outputs, auto edge) → ask (input page). The macrostep should
    // chase past `entry` and stop on `ask` because `ask` needs player input.
    const { scenario: base } = sliceScenario();
    const s = scenario({
      ...base,
      startNodeId: 'entry',
      nodes: [node('entry', { title: 'Briefing' }), ...base.nodes],
      edges: [edge('e-go', 'entry', 'ask'), ...base.edges],
    });
    const res = advanceMacrostep(s, initState(s), 'entry');
    expect(res.nodeId).toBe('ask'); // chased entry → ask, stopped (needs input)
    expect(res.capped).toBe(false);
    expect(res.state.path.map((p) => p.nodeId)).toEqual(['entry', 'ask']);
  });

  it('terminates fail-closed on a cyclic auto-route (visited-set / hop cap)', () => {
    const s = scenario({
      nodes: [node('a'), node('b')],
      edges: [edge('e-ab', 'a', 'b'), edge('e-ba', 'b', 'a')], // a ⇄ b, no inputs
    });
    const res = advanceMacrostep(s, initState(s), 'a');
    expect(res.capped).toBe(true); // stopped, did not spin forever
  });
});
