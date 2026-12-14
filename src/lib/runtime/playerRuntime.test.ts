import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge } from '../../types/scenario';
import {
  initVars,
  initState,
  buildContext,
  enterNode,
  chooseOutput,
  gateOutput,
  resolveOutcome,
} from './playerRuntime';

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

describe('initVars / initState', () => {
  it('uses declared initial values and type defaults', () => {
    const s = scenario({
      variables: [
        { id: 'score', label: 'Score', type: 'number', initial: 50 },
        { id: 'reported', label: 'Reported', type: 'boolean' }, // no initial → default false
        { id: 'name', label: 'Name', type: 'string' },
      ],
    });
    expect(initVars(s)).toEqual({ score: 50, reported: false, name: '' });
    expect(initState(s).path).toEqual([]);
  });
});

describe('buildContext', () => {
  it('layers implicit state + computed values over the store', () => {
    const s = scenario({
      variables: [{ id: 'score', label: 'Score', type: 'number', initial: 80 }],
      computed: [
        {
          id: 'grade',
          label: 'Grade',
          type: 'string',
          expr: { if: [{ '>=': [{ var: 'score' }, 70] }, 'A', 'B'] },
        },
      ],
    });
    const state = { vars: { score: 80 }, path: [{ nodeId: 'a' }, { nodeId: 'a', choice: 'o1' }] };
    const ctx = buildContext(s, state);
    expect(ctx.vars.grade).toBe('A');
    expect((ctx.vars._visits as Record<string, number>).a).toBe(2);
  });
});

describe('enterNode (onEnter)', () => {
  it('records the visit and applies onEnter actions', () => {
    const s = scenario({
      nodes: [node('a', { logic: { onEnter: [{ type: 'inc', var: 'score', value: 30 }] } })],
    });
    const next = enterNode(s, { vars: { score: 0 }, path: [] }, 'a');
    expect(next.vars.score).toBe(30);
    expect(next.path).toEqual([{ nodeId: 'a' }]);
  });
});

describe('chooseOutput (onChoice + onExit + target)', () => {
  const s = scenario({
    nodes: [node('a'), node('b')],
    edges: [
      edge('e1', 'a', 'b', 'o-go', {
        logic: {
          onChoice: [
            { type: 'setFlag', var: 'reported' },
            { type: 'inc', var: 'score', value: 20 },
          ],
        },
      }),
    ],
  });
  it('records the choice, mutates state, returns the target', () => {
    const res = chooseOutput(
      s,
      { vars: { score: 0, reported: false }, path: [{ nodeId: 'a' }] },
      'a',
      {
        id: 'o-go',
      }
    );
    expect(res.targetId).toBe('b');
    expect(res.state.vars).toEqual({ score: 20, reported: true });
    expect(res.state.path.at(-1)).toEqual({ nodeId: 'a', choice: 'o-go' });
  });
});

describe('gateOutput', () => {
  const mk = (gate: 'show' | 'disable', condition: unknown) =>
    scenario({
      nodes: [node('a')],
      edges: [
        edge('e', 'a', 'b', 'o', {
          logic: { visibility: { condition: condition as never, gate, reason: 'locked' } },
        }),
      ],
    });
  const out = { id: 'o', label: 'go' };

  it('show: hidden until condition true', () => {
    const s = mk('show', { var: 'ready' });
    expect(
      gateOutput(
        s,
        'a',
        out,
        { vars: { ready: false }, path: [] },
        buildContext(s, { vars: { ready: false }, path: [] })
      ).visible
    ).toBe(false);
    expect(
      gateOutput(
        s,
        'a',
        out,
        { vars: { ready: true }, path: [] },
        buildContext(s, { vars: { ready: true }, path: [] })
      ).visible
    ).toBe(true);
  });
  it('disable: visible but disabled + reason until satisfied', () => {
    const s = mk('disable', { var: 'reported' });
    const g0 = gateOutput(
      s,
      'a',
      out,
      { vars: { reported: false }, path: [] },
      buildContext(s, { vars: { reported: false }, path: [] })
    );
    expect(g0).toMatchObject({ visible: true, enabled: false, reason: 'locked' });
    const g1 = gateOutput(
      s,
      'a',
      out,
      { vars: { reported: true }, path: [] },
      buildContext(s, { vars: { reported: true }, path: [] })
    );
    expect(g1).toMatchObject({ visible: true, enabled: true });
  });
  it('once: hides a choice already taken on a prior visit', () => {
    const s = scenario({
      nodes: [node('a')],
      edges: [edge('e', 'a', 'b', 'o', { logic: { once: true } })],
    });
    const taken = { vars: {}, path: [{ nodeId: 'a', choice: 'o' }, { nodeId: 'a' }] };
    expect(gateOutput(s, 'a', out, taken, buildContext(s, taken)).visible).toBe(false);
  });
});

describe('resolveOutcome', () => {
  const s = scenario({
    outcomeRules: [
      { id: 'r1', when: { var: 'enteredCreds' }, ending: 'Compromised' },
      { id: 'r2', when: { var: 'reported' }, ending: 'Human Firewall' },
      { id: 'r3', ending: 'Inconclusive' }, // fallback
    ],
  });
  it('returns the first matching rule (ranked)', () => {
    expect(resolveOutcome(s, { vars: { enteredCreds: true, reported: true } })?.ending).toBe(
      'Compromised'
    );
    expect(resolveOutcome(s, { vars: { reported: true } })?.ending).toBe('Human Firewall');
    expect(resolveOutcome(s, { vars: {} })?.ending).toBe('Inconclusive');
  });
});

describe('scene lifecycle WHEN/IF guards (enterIf / exitIf)', () => {
  const enterScenario = (enterIf: unknown) =>
    scenario({
      nodes: [
        node('a', {
          logic: {
            enterIf: enterIf as never,
            onEnter: [{ type: 'inc', var: 'score', value: 30 }],
          },
        }),
      ],
    });

  it('enterIf true → onEnter runs', () => {
    const s = enterScenario({ var: 'armed' });
    const next = enterNode(s, { vars: { armed: true, score: 0 }, path: [] }, 'a');
    expect(next.vars.score).toBe(30);
  });

  it('enterIf false → onEnter skipped, visit still recorded', () => {
    const s = enterScenario({ var: 'armed' });
    const next = enterNode(s, { vars: { armed: false, score: 0 }, path: [] }, 'a');
    expect(next.vars.score).toBe(0);
    expect(next.path).toEqual([{ nodeId: 'a' }]);
  });

  it('enterIf malformed → fail-closed skip, never throws', () => {
    const s = enterScenario({ 'process.exit': [0] });
    let next: ReturnType<typeof enterNode>;
    expect(() => (next = enterNode(s, { vars: { score: 0 }, path: [] }, 'a'))).not.toThrow();
    expect(next!.vars.score).toBe(0); // guard resolved falsy → actions skipped
  });

  it('enterIf reads the SAME context onEnter would (implicit _visits includes this visit)', () => {
    // guard: run the effect only on the FIRST visit — _visits.a == 1
    const s = scenario({
      nodes: [
        node('a', {
          logic: {
            enterIf: { '==': [{ var: '_visits.a' }, 1] },
            onEnter: [{ type: 'inc', var: 'score', value: 5 }],
          },
        }),
      ],
    });
    const first = enterNode(s, { vars: { score: 0 }, path: [] }, 'a');
    expect(first.vars.score).toBe(5);
    const second = enterNode(s, first, 'a'); // revisit → guard now false
    expect(second.vars.score).toBe(5);
  });

  const exitScenario = (exitIf: unknown) =>
    scenario({
      nodes: [
        node('a', {
          logic: { exitIf: exitIf as never, onExit: [{ type: 'setFlag', var: 'left' }] },
        }),
        node('b'),
      ],
      edges: [edge('e', 'a', 'b', 'o')],
    });

  it('exitIf true → onExit runs; routing unchanged', () => {
    const s = exitScenario({ var: 'armed' });
    const res = chooseOutput(
      s,
      { vars: { armed: true, left: false }, path: [{ nodeId: 'a' }] },
      'a',
      {
        id: 'o',
      }
    );
    expect(res.state.vars.left).toBe(true);
    expect(res.targetId).toBe('b');
  });

  it('exitIf false → onExit skipped; routing still resolves (guard never blocks the move)', () => {
    const s = exitScenario({ var: 'armed' });
    const res = chooseOutput(
      s,
      { vars: { armed: false, left: false }, path: [{ nodeId: 'a' }] },
      'a',
      { id: 'o' }
    );
    expect(res.state.vars.left).toBe(false);
    expect(res.targetId).toBe('b');
  });

  it('exitIf malformed → fail-closed skip, never throws', () => {
    const s = exitScenario({ eval: ['boom'] });
    expect(() =>
      chooseOutput(s, { vars: { left: false }, path: [{ nodeId: 'a' }] }, 'a', { id: 'o' })
    ).not.toThrow();
    const res = chooseOutput(s, { vars: { left: false }, path: [{ nodeId: 'a' }] }, 'a', {
      id: 'o',
    });
    expect(res.state.vars.left).toBe(false);
  });

  it('exitIf reads state AFTER onChoice mutated it (same order the DO actions see)', () => {
    const s = scenario({
      nodes: [
        node('a', {
          logic: { exitIf: { var: 'primed' }, onExit: [{ type: 'inc', var: 'score', value: 1 }] },
        }),
        node('b'),
      ],
      edges: [
        edge('e', 'a', 'b', 'o', { logic: { onChoice: [{ type: 'setFlag', var: 'primed' }] } }),
      ],
    });
    const res = chooseOutput(
      s,
      { vars: { primed: false, score: 0 }, path: [{ nodeId: 'a' }] },
      'a',
      {
        id: 'o',
      }
    );
    expect(res.state.vars.score).toBe(1); // onChoice set primed → exitIf passed
  });

  it('eventless macrostep exit honors exitIf fail-closed', async () => {
    const { advanceMacrostep } = await import('./playerRuntime');
    const mk = (armed: boolean) =>
      scenario({
        variables: [
          { id: 'armed', label: 'Armed', type: 'boolean', initial: armed },
          { id: 'score', label: 'Score', type: 'number', initial: 0 },
        ],
        nodes: [
          // 'a' has NO interactive outputs → auto-routes to 'b' on entry chase
          node('a', {
            logic: { exitIf: { var: 'armed' }, onExit: [{ type: 'inc', var: 'score', value: 7 }] },
          }),
          node('b', { outputs: [{ id: 'o1', type: 'button', label: 'stay' }] }),
        ],
        edges: [edge('e', 'a', 'b')],
      });
    const armedRun = advanceMacrostep(mk(true), { vars: { armed: true, score: 0 }, path: [] }, 'a');
    expect(armedRun.nodeId).toBe('b');
    expect(armedRun.state.vars.score).toBe(7);
    const disarmedRun = advanceMacrostep(
      mk(false),
      { vars: { armed: false, score: 0 }, path: [] },
      'a'
    );
    expect(disarmedRun.nodeId).toBe('b'); // routing untouched
    expect(disarmedRun.state.vars.score).toBe(0); // actions skipped
  });

  it('guards are RNG-free — evaluating one never draws (replay determinism)', () => {
    let draws = 0;
    const hooks = { rng: () => (draws++, 0.5), onRecord: () => {} };
    // a guard alone (no actions) must consume zero RNG
    const sGuardOnly = scenario({
      nodes: [node('a', { logic: { enterIf: { '>': [{ var: 'x' }, 0] } } })],
    });
    enterNode(sGuardOnly, { vars: { x: 1 }, path: [] }, 'a', hooks);
    expect(draws).toBe(0);

    // with a roll in DO: exactly ONE draw with or without the guard present —
    // the guard adds no draw, so a recorded playthrough replays identically
    const roll = { type: 'roll', var: 'hp', min: 1, max: 6 } as never;
    const sWithGuard = scenario({
      nodes: [node('a', { logic: { enterIf: { '==': [1, 1] }, onEnter: [roll] } })],
    });
    const sWithout = scenario({ nodes: [node('a', { logic: { onEnter: [roll] } })] });
    draws = 0;
    const guarded = enterNode(sWithGuard, { vars: {}, path: [] }, 'a', hooks);
    expect(draws).toBe(1);
    draws = 0;
    const bare = enterNode(sWithout, { vars: {}, path: [] }, 'a', hooks);
    expect(draws).toBe(1);
    expect(guarded.vars.hp).toBe(bare.vars.hp); // same draw → same value
  });

  it('replay: a recorded roll is re-read identically under a guard (no drift)', () => {
    const s = scenario({
      nodes: [
        node('a', {
          logic: {
            enterIf: { '==': [1, 1] },
            onEnter: [{ type: 'roll', var: 'hp', min: 1, max: 6 } as never],
          },
        }),
      ],
    });
    // live: draw + record
    const recorded: Record<string, unknown> = {};
    const live = enterNode(s, { vars: {}, path: [] }, 'a', {
      rng: () => 0.999,
      onRecord: (id, value) => (recorded[id] = value),
    });
    // replay: same recorded map, NO rng in reach → identical state
    const replay = enterNode(s, { vars: {}, path: [] }, 'a', { recorded });
    expect(replay.vars.hp).toBe(live.vars.hp);
  });
});

describe('hostile / malformed input never throws (fail closed)', () => {
  it('a disallowed-op visibility condition resolves falsy, not an exception', () => {
    const evil = { 'process.exit': [0] } as never; // not an allow-listed op
    const s = scenario({
      nodes: [node('a')],
      edges: [
        edge('e', 'a', 'b', 'o', { logic: { visibility: { condition: evil, gate: 'show' } } }),
      ],
    });
    const st = { vars: {}, path: [] };
    expect(() => gateOutput(s, 'a', { id: 'o' }, st, buildContext(s, st))).not.toThrow();
    expect(gateOutput(s, 'a', { id: 'o' }, st, buildContext(s, st)).visible).toBe(false);
  });
  it('a malformed onEnter action does not crash entering the node', () => {
    const s = scenario({
      nodes: [
        node('a', {
          logic: { onEnter: [{ type: 'set', var: '__proto__', value: { evil: 1 } } as never] },
        }),
      ],
    });
    expect(() => enterNode(s, { vars: {}, path: [] }, 'a')).not.toThrow();
    expect(({} as Record<string, unknown>).evil).toBeUndefined(); // no proto pollution
  });
});

/**
 * advanceMacrostep is NOT record-once capable and is NOT wired into the fielded
 * player (P16). Its signature threads no `RecordHooks`, so a `roll`/`capture` in
 * a chased (or entry) node draws and records NOTHING — a no-op. These pins guard
 * the truth-repaired JSDoc: the helper is deterministic only for hook-free
 * graphs, never "replayable" in the record-once sense.
 */
describe('advanceMacrostep — hookless chase draws nothing (P16)', () => {
  // 'a' auto-routes to 'b' (chased), 'b' auto-routes to interactive 'c' where
  // the chase stops. Both 'a' and 'b' carry an onEnter roll.
  const chased = () =>
    scenario({
      nodes: [
        node('a', { logic: { onEnter: [{ type: 'roll', var: 'ra', min: 1, max: 6 } as never] } }),
        node('b', { logic: { onEnter: [{ type: 'roll', var: 'rb', min: 1, max: 6 } as never] } }),
        node('c', { outputs: [{ id: 'o1', type: 'button', label: 'stay' }] }),
      ],
      edges: [edge('e1', 'a', 'b'), edge('e2', 'b', 'c')],
    });

  it('rolls in chased nodes draw nothing — no hooks threaded, so roll is a no-op', async () => {
    const { advanceMacrostep } = await import('./playerRuntime');
    const res = advanceMacrostep(chased(), { vars: {}, path: [] }, 'a');
    expect(res.nodeId).toBe('c'); // the chase ran a → b → c
    expect(res.state.vars.ra).toBeUndefined(); // entry-node roll never drew
    expect(res.state.vars.rb).toBeUndefined(); // chased-node roll never drew
  });

  it('contrast: the SAME roll DOES draw + record through the hook-carrying enterNode path', () => {
    let draws = 0;
    const live = enterNode(chased(), { vars: {}, path: [] }, 'b', {
      rng: () => (draws++, 0.5),
      onRecord: () => {},
    });
    expect(draws).toBe(1); // enterNode WITH hooks draws once…
    expect(typeof live.vars.rb).toBe('number'); // …and records the value
  });
});

/*
 * COMPOSE — a trigger carries an ORDERED LIST of independent WHEN/IF/DO rules.
 * Every rule whose IF passes runs, in order; a later rule sees an earlier rule's
 * writes (cascade-through-memory, the only coupling). Legacy single-rule fields
 * coerce to a one-element list (covered by the byte-identical legacy tests above).
 */
describe('COMPOSE — stacked enter/exit/edge rules', () => {
  const withScore = (extra: Partial<Scenario> = {}) =>
    scenario({
      variables: [{ id: 'score', label: 'Score', type: 'number', initial: 0 }],
      ...extra,
    });

  it('runs every enter rule, in author order', () => {
    const s = withScore({
      nodes: [
        node('a', {
          logic: {
            enter: [
              { id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 } as never] },
              { id: 'r2', do: [{ type: 'inc', var: 'score', value: 10 } as never] },
            ],
          },
        }),
      ],
    });
    const res = enterNode(s, initState(s), 'a');
    expect(res.path).toHaveLength(1);
    expect(res.vars.score).toBe(11); // 1 + 10, both rules fired
  });

  it('skips a rule whose IF is false, still runs the others (visit recorded)', () => {
    const s = withScore({
      nodes: [
        node('a', {
          logic: {
            enter: [
              {
                id: 'r1',
                if: { '==': [1, 2] } as never,
                do: [{ type: 'inc', var: 'score', value: 100 } as never],
              },
              { id: 'r2', do: [{ type: 'inc', var: 'score', value: 5 } as never] },
            ],
          },
        }),
      ],
    });
    const res = enterNode(s, initState(s), 'a');
    expect(res.vars.score).toBe(5); // r1 skipped, r2 ran
    expect(res.path).toHaveLength(1); // visit still recorded
  });

  it('cascade-through-memory: a later rule’s IF sees an earlier rule’s write', () => {
    const s = withScore({
      nodes: [
        node('a', {
          logic: {
            enter: [
              { id: 'prime', do: [{ type: 'setFlag', var: 'primed' } as never] },
              {
                id: 'gated',
                if: { var: 'primed' } as never,
                do: [{ type: 'inc', var: 'score', value: 7 } as never],
              },
            ],
          },
        }),
      ],
    });
    const res = enterNode(s, initState(s), 'a');
    expect(res.vars.primed).toBe(true);
    expect(res.vars.score).toBe(7); // gated rule fired because prime ran first
  });

  it('a malformed rule IF fails closed; later rules still run', () => {
    const s = withScore({
      nodes: [
        node('a', {
          logic: {
            enter: [
              {
                id: 'bad',
                if: { var: { deep: { __proto__: 1 } } } as never,
                do: [{ type: 'inc', var: 'score', value: 99 } as never],
              },
              { id: 'ok', do: [{ type: 'inc', var: 'score', value: 3 } as never] },
            ],
          },
        }),
      ],
    });
    const res = enterNode(s, initState(s), 'a');
    expect(res.vars.score).toBe(3); // bad rule skipped (never threw), ok ran
  });

  it('edge rules then exit rules both fire, exit sees the edge write', () => {
    const s = withScore({
      nodes: [
        node('a', {
          outputs: [{ id: 'o', type: 'button', label: 'Go' }],
          logic: {
            // exit rule only fires because the edge rule set `armed` first
            exit: [
              {
                id: 'x',
                if: { var: 'armed' } as never,
                do: [{ type: 'inc', var: 'score', value: 4 } as never],
              },
            ],
          },
        }),
        node('b'),
      ],
      edges: [
        edge('e', 'a', 'b', 'o', {
          logic: { rules: [{ id: 'c', do: [{ type: 'setFlag', var: 'armed' } as never] }] },
        }),
      ],
    });
    const start = enterNode(s, initState(s), 'a');
    const res = chooseOutput(s, start, 'a', { id: 'o', type: 'button', label: 'Go' });
    expect(res.state.vars.armed).toBe(true);
    expect(res.state.vars.score).toBe(4); // exit rule saw the edge rule's write
    expect(res.targetId).toBe('b');
  });

  it('replay is deterministic across stacked rolls: each records once, re-reads on replay', () => {
    // two enter rules, each rolling a DISTINCT var → distinct record keys → each
    // draws exactly once live; replay re-reads both with NO rng in reach.
    const s = scenario({
      nodes: [
        node('a', {
          logic: {
            enter: [
              { id: 'r1', do: [{ type: 'roll', var: 'hp', min: 1, max: 6 } as never] },
              { id: 'r2', do: [{ type: 'roll', var: 'mp', min: 1, max: 6 } as never] },
            ],
          },
        }),
      ],
    });
    let draws = 0;
    const recorded: Record<string, unknown> = {};
    const live = enterNode(s, { vars: {}, path: [] }, 'a', {
      rng: () => (draws++, 0.999),
      onRecord: (id, value) => (recorded[id] = value),
    });
    expect(draws).toBe(2); // one draw per rule's roll, no double-draw across the fold
    const replay = enterNode(s, { vars: {}, path: [] }, 'a', { recorded });
    expect(replay.vars.hp).toBe(live.vars.hp);
    expect(replay.vars.mp).toBe(live.vars.mp); // both re-read identically
  });
});
