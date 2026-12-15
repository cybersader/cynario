/**
 * P0 acceptance proof: the playthrough LOG is the SOURCE OF TRUTH for state.
 *
 * Plays a sequence with at least one `roll` (record-once RNG), one `capture`
 * (player input), AND a back/undo, then:
 *   log → save (localStorage) → reload → rebuildStateFromLog → ASSERT the
 *   reconstructed state is bit-for-bit identical to the live state.
 *
 * It also proves record-once: corrupting the seed on the reloaded log does NOT
 * change the reconstructed roll — replay re-reads the recorded value, it never
 * re-rolls.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge, Output } from '../../types/scenario';
import {
  PLAY_LOG_VERSION,
  startSession,
  resumeSession,
  recordChoice,
  probeTarget,
  undo,
  rebuildStateFromLog,
  saveLog,
  loadLog,
  clearLog,
  serializeLog,
  deserializeLog,
  makeRng,
  isLogStale,
  restampLog,
  validatePlayLogAgainstScenario,
} from './playLog';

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
 * Scenario exercising all P0 surfaces:
 * - `start`: onEnter ROLL `bonus` 1..100 (record-once). A number-input submit
 *   CAPTUREs `answer`; onExit also `inc score`. Guarded routing on `answer`.
 * - `high` (answer >= 5): terminal, onEnter ROLL `loot` 1..6.
 * - `low`  (else): terminal.
 */
function buildScenario(): { scenario: Scenario; ask: Output } {
  const ask: Output = { id: 'ask', type: 'number', input: { var: 'answer' } };
  const scenario: Scenario = {
    id: 'sc-playlog',
    version: '2.0',
    meta: { title: 'log-as-truth', created: '', modified: '' },
    startNodeId: 'start',
    settings: { undoModel: 'linear' },
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'answer', label: 'Answer', type: 'number' },
      { id: 'bonus', label: 'Bonus', type: 'number' },
      { id: 'loot', label: 'Loot', type: 'number' },
    ],
    nodes: [
      node('start', {
        title: 'How many IOCs?',
        outputs: [ask],
        logic: {
          onEnter: [{ type: 'roll', var: 'bonus', min: 1, max: 100 }],
          onExit: [
            { type: 'capture', var: 'answer', from: 'eventValue' },
            { type: 'inc', var: 'score', value: 1 },
          ],
        },
      }),
      node('high', {
        title: 'Strong',
        logic: { onEnter: [{ type: 'roll', var: 'loot', min: 1, max: 6 }] },
      }),
      node('low', { title: 'Weak' }),
    ],
    edges: [
      edge('e-high', 'start', 'high', { logic: { guard: { '>=': [{ var: 'answer' }, 5] } } }),
      edge('e-low', 'start', 'low'),
    ],
  };
  return { scenario, ask };
}

const SEED = 1234567;

describe('seeded rng — controlled + deterministic', () => {
  it('two rngs with the same seed produce the identical stream', () => {
    const a = makeRng(SEED);
    const b = makeRng(SEED);
    const seqA = [a(), a(), a(), a()];
    const seqB = [b(), b(), b(), b()];
    expect(seqA).toEqual(seqB);
    expect(seqA.every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('playthrough log — rebuild-from-log determinism', () => {
  it('save → reload → rebuild reproduces bit-for-bit identical state (roll + capture + undo)', () => {
    const { scenario, ask } = buildScenario();
    clearLog(scenario.id);

    // Live play: start (rolls bonus) → submit 8 (→ high, rolls loot) → UNDO
    // (back to start) → submit 2 (→ low).
    let s = startSession(scenario, { seed: SEED });
    expect(s.nodeId).toBe('start');
    const bonusLive = s.state.vars.bonus; // rolled once, recorded
    expect(typeof bonusLive).toBe('number');

    s = recordChoice(scenario, s, ask, 8);
    expect(s.nodeId).toBe('high'); // answer 8 >= 5 → guarded edge
    expect(s.state.vars.answer).toBe(8);
    expect(typeof s.state.vars.loot).toBe('number');

    s = undo(scenario, s); // linear: truncate tail, rewind to start
    expect(s.nodeId).toBe('start');
    expect(s.state.vars.answer).toBe(0); // capture undone
    expect(s.state.vars.score).toBe(0); // inc undone
    expect(s.state.vars.bonus).toBe(bonusLive); // onEnter roll retained (never re-rolled)

    s = recordChoice(scenario, s, ask, 2);
    expect(s.nodeId).toBe('low'); // answer 2 < 5 → fallback
    const live = s.state;
    expect(live.vars.answer).toBe(2);
    expect(live.vars.score).toBe(1);

    // Persist LOCALLY, reload, reconstruct.
    saveLog(s.log);
    const reloaded = loadLog(scenario.id);
    expect(reloaded).not.toBeNull();
    expect(reloaded!.v).toBe(PLAY_LOG_VERSION);

    const rebuilt = rebuildStateFromLog(scenario, reloaded!);

    // THE acceptance criterion: bit-for-bit identical reconstructed state.
    expect(rebuilt.vars).toEqual(live.vars);
    expect(rebuilt.path).toEqual(live.path);
    expect(rebuilt.path.map((p) => p.nodeId)).toEqual(['start', 'low']);

    clearLog(scenario.id);
  });

  it('record-once: replay re-reads the stored roll even if the seed is corrupted', () => {
    const { scenario, ask } = buildScenario();
    let s = startSession(scenario, { seed: SEED });
    const bonusLive = s.state.vars.bonus;
    s = recordChoice(scenario, s, ask, 9); // → high, rolls loot
    const lootLive = s.state.vars.loot;

    // Corrupt the seed on a reloaded copy. If replay re-rolled it would diverge;
    // record-once means the stored values are re-read regardless of the seed.
    const copy = deserializeLog(serializeLog(s.log))!;
    copy.seed = 999999999;
    const rebuilt = rebuildStateFromLog(scenario, copy);

    expect(rebuilt.vars.bonus).toBe(bonusLive);
    expect(rebuilt.vars.loot).toBe(lootLive);
    expect(rebuilt.vars).toEqual(s.state.vars);
  });

  it('linear undo truncates the log tail and re-opens the previous step', () => {
    const { scenario, ask } = buildScenario();
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 7); // start → high
    expect(s.log.steps.length).toBe(2);
    expect(s.log.steps[0].choice).toBe('ask'); // start step closed

    s = undo(scenario, s);
    expect(s.log.steps.length).toBe(1); // tail dropped
    expect(s.log.steps[0].choice).toBeUndefined(); // start re-opened
    expect(s.nodeId).toBe('start');
  });

  it('serialize → deserialize round-trips the log with fidelity', () => {
    const { scenario, ask } = buildScenario();
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 6);
    const round = deserializeLog(serializeLog(s.log));
    expect(round).toEqual(s.log);
  });

  it('captures an ARRAY payload (multi-select) into a list var and replays it deterministically', () => {
    // A `multi` input records a string[] as the step's event value; the capture
    // action assigns it verbatim and the log serialization (JSON) round-trips it.
    const pick: Output = { id: 'pick', type: 'multi', input: { var: 'picks' } };
    const scenario: Scenario = {
      id: 'sc-multi',
      version: '2.0',
      meta: { title: 'multi-capture', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [{ id: 'picks', label: 'Picks', type: 'list' }],
      nodes: [
        node('start', {
          title: 'Pick controls',
          outputs: [pick],
          logic: { onExit: [{ type: 'capture', var: 'picks', from: 'eventValue' }] },
        }),
        node('done', { title: 'Done' }),
      ],
      edges: [edge('e', 'start', 'done')],
    };
    clearLog(scenario.id);

    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, pick, ['ids', 'edr']);
    // Live: the array landed in ctx.vars as an actual array.
    expect(Array.isArray(s.state.vars.picks)).toBe(true);
    expect(s.state.vars.picks).toEqual(['ids', 'edr']);

    // Persist → reload → rebuild: the array survives JSON + record re-read.
    saveLog(s.log);
    const reloaded = loadLog(scenario.id)!;
    const rebuilt = rebuildStateFromLog(scenario, reloaded);
    expect(Array.isArray(rebuilt.vars.picks)).toBe(true);
    expect(rebuilt.vars.picks).toEqual(['ids', 'edr']);
    expect(rebuilt.vars).toEqual(s.state.vars);

    clearLog(scenario.id);
  });

  it('player wiring: save → reload → resumeSession restores state + node + recorded values', () => {
    const { scenario, ask } = buildScenario();
    clearLog(scenario.id);

    // Live play through the SAME seam the player uses (startSession/recordChoice):
    // start rolls `bonus`, submit 8 → `high` rolls `loot`.
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 8);
    expect(s.nodeId).toBe('high');
    const live = s.state;
    const bonusLive = live.vars.bonus;
    const lootLive = live.vars.loot;
    expect(typeof bonusLive).toBe('number');
    expect(typeof lootLive).toBe('number');

    // Persist locally, reload, and RESUME exactly as the player does on mount.
    saveLog(s.log);
    const reloaded = loadLog(scenario.id);
    expect(reloaded).not.toBeNull();
    const resumed = resumeSession(scenario, reloaded!);

    // Bit-for-bit: same reconstructed state, same current-node pointer.
    expect(resumed.state.vars).toEqual(live.vars);
    expect(resumed.state.path).toEqual(live.path);
    expect(resumed.nodeId).toBe(s.nodeId);

    // Same RECORDED values (record-once): the resumed/reloaded log carries the
    // identical roll/capture payloads — never re-rolled, never re-prompted.
    const recOf = (log: typeof s.log, nodeId: string) =>
      log.steps.find((st) => st.nodeId === nodeId)?.payload?.records;
    expect(recOf(reloaded!, 'start')?.bonus?.value).toBe(bonusLive);
    expect(recOf(reloaded!, 'high')?.loot?.value).toBe(lootLive);
    expect(reloaded!).toEqual(s.log); // full log round-trips with fidelity

    clearLog(scenario.id);
  });

  it('rejects a version-mismatched persisted log (fail closed)', () => {
    const { scenario, ask } = buildScenario();
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 4);
    const bad = JSON.parse(serializeLog(s.log));
    bad.v = 999;
    expect(deserializeLog(JSON.stringify(bad))).toBeNull();
  });
});

describe('strict play-log validation — synthetic implicit Continue', () => {
  function implicitScenario(): Scenario {
    return {
      id: 'sc-implicit-continue',
      version: '2.0',
      meta: { title: 'implicit continue', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [{ id: 'route', label: 'Route', type: 'number', initial: 0 }],
      nodes: [
        node('start', {
          outputs: [],
          logic: { onExit: [{ type: 'inc', var: 'route', value: 1 }] },
        }),
        node('end', { outputs: [] }),
        node('wrong', { outputs: [] }),
      ],
      edges: [
        edge('eligible-auto', 'start', 'end', {
          logic: { guard: { '>=': [{ var: 'route' }, 1] } },
        }),
      ],
    };
  }

  function syntheticLog(
    scenario: Scenario,
    options: { choice?: string; target?: string; includeNext?: boolean } = {}
  ) {
    const log = structuredClone(startSession(scenario, { seed: SEED }).log);
    log.steps[0].choice = options.choice ?? 'continue';
    if (options.includeNext !== false) {
      log.steps.push({ nodeId: options.target ?? 'end' });
    }
    return log;
  }

  it('accepts outputless Continue only through the authoritative eligible auto-edge', () => {
    const scenario = implicitScenario();
    const log = syntheticLog(scenario);

    expect(validatePlayLogAgainstScenario(scenario, log)).toBe(true);
    expect(rebuildStateFromLog(scenario, log)).toMatchObject({
      vars: { route: 1 },
      path: [{ nodeId: 'start', choice: 'continue' }, { nodeId: 'end' }],
    });
  });

  it('accepts a zero-payload capture no-op without evidence and rejects supplied extras', () => {
    const scenario = implicitScenario();
    scenario.nodes[0].data.logic = {
      onExit: [{ type: 'capture', var: 'route', from: 'eventValue' }],
    };
    scenario.edges = [edge('fallback', 'start', 'end')];
    const noPayload = syntheticLog(scenario);

    expect(validatePlayLogAgainstScenario(scenario, noPayload)).toBe(true);

    const forgedEvidence = structuredClone(noPayload);
    forgedEvidence.steps[0].payload = {
      v: PLAY_LOG_VERSION,
      records: {
        route: { kind: 'capture', value: 1, at: 'exit' },
      },
    };
    expect(validatePlayLogAgainstScenario(scenario, forgedEvidence)).toBe(false);
  });

  it('rejects a wrong target and a missing next step', () => {
    const scenario = implicitScenario();
    expect(
      validatePlayLogAgainstScenario(scenario, syntheticLog(scenario, { target: 'wrong' }))
    ).toBe(false);
    expect(
      validatePlayLogAgainstScenario(scenario, syntheticLog(scenario, { includeNext: false }))
    ).toBe(false);
  });

  it('rejects absent and guard-ineligible auto-edges', () => {
    const absent = implicitScenario();
    absent.edges = [];
    expect(validatePlayLogAgainstScenario(absent, syntheticLog(absent))).toBe(false);

    const ineligible = implicitScenario();
    ineligible.edges[0] = edge('ineligible-auto', 'start', 'end', {
      logic: { guard: { '>': [{ var: 'route' }, 1] } },
    });
    expect(validatePlayLogAgainstScenario(ineligible, syntheticLog(ineligible))).toBe(false);
  });

  it('rejects synthetic Continue on a node with declared outputs', () => {
    const scenario = implicitScenario();
    scenario.nodes[0].data.outputs = [{ id: 'go', type: 'button', label: 'Go' }];
    scenario.edges[0] = {
      ...scenario.edges[0],
      sourceHandle: 'go',
    };
    expect(validatePlayLogAgainstScenario(scenario, syntheticLog(scenario))).toBe(false);
  });

  function recordedRouteScenario(): Scenario {
    return {
      id: 'sc-recorded-implicit-continue',
      version: '2.0',
      meta: { title: 'recorded implicit continue', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [{ id: 'route', label: 'Route', type: 'number', initial: 0 }],
      nodes: [
        node('start', {
          outputs: [],
          logic: {
            onExit: [{ type: 'roll', id: 'route-roll', var: 'route', min: 1, max: 1 }],
          },
        }),
        node('legitimate', { outputs: [] }),
        node('forged', { outputs: [] }),
      ],
      edges: [
        edge('guarded-legitimate', 'start', 'legitimate', {
          logic: { guard: { '==': [{ var: 'route' }, 1] } },
        }),
        edge('fallback-forged', 'start', 'forged'),
      ],
    };
  }

  it('requires the real recorded roll before accepting the guarded legitimate route', () => {
    const scenario = recordedRouteScenario();
    const recorded = recordChoice(scenario, startSession(scenario, { seed: SEED }), {
      id: 'continue',
    });

    expect(recorded.nodeId).toBe('legitimate');
    expect(recorded.log.steps[0].payload?.records).toEqual({
      'route-roll': { kind: 'roll', value: 1, at: 'exit' },
    });
    expect(validatePlayLogAgainstScenario(scenario, recorded.log)).toBe(true);
  });

  it('rejects an omitted roll that can only route to the forged fallback', () => {
    const scenario = recordedRouteScenario();
    const forged = recordChoice(scenario, startSession(scenario, { seed: SEED }), {
      id: 'continue',
    }).log;
    delete forged.steps[0].payload?.records['route-roll'];
    forged.steps[1].nodeId = 'forged';

    expect(validatePlayLogAgainstScenario(scenario, forged)).toBe(false);
  });

  it('rejects mismatched roll value, identity, and kind evidence', () => {
    const scenario = recordedRouteScenario();
    const recorded = recordChoice(scenario, startSession(scenario, { seed: SEED }), {
      id: 'continue',
    }).log;

    const wrongValue = structuredClone(recorded);
    wrongValue.steps[0].payload!.records['route-roll'].value = 2;
    wrongValue.steps[1].nodeId = 'forged';
    expect(validatePlayLogAgainstScenario(scenario, wrongValue)).toBe(false);

    const wrongIdentity = structuredClone(recorded);
    wrongIdentity.steps[0].payload!.records['wrong-roll'] =
      wrongIdentity.steps[0].payload!.records['route-roll'];
    delete wrongIdentity.steps[0].payload!.records['route-roll'];
    wrongIdentity.steps[1].nodeId = 'forged';
    expect(validatePlayLogAgainstScenario(scenario, wrongIdentity)).toBe(false);

    const wrongKind = structuredClone(recorded);
    wrongKind.steps[0].payload!.records['route-roll'].kind = 'capture';
    expect(validatePlayLogAgainstScenario(scenario, wrongKind)).toBe(false);

    const wrongPhase = structuredClone(recorded);
    wrongPhase.steps[0].payload!.records['route-roll'].at = 'enter';
    expect(validatePlayLogAgainstScenario(scenario, wrongPhase)).toBe(false);
  });

  it('rejects unconsumed extra record-once evidence', () => {
    const scenario = recordedRouteScenario();
    const recorded = recordChoice(scenario, startSession(scenario, { seed: SEED }), {
      id: 'continue',
    }).log;
    recorded.steps[0].payload!.records.extra = { kind: 'roll', value: 1, at: 'exit' };

    expect(validatePlayLogAgainstScenario(scenario, recorded)).toBe(false);
  });

  it('rejects arbitrary undeclared synthetic choice ids', () => {
    const scenario = implicitScenario();
    expect(
      validatePlayLogAgainstScenario(scenario, syntheticLog(scenario, { choice: 'advance' }))
    ).toBe(false);
  });
});

describe('strict play-log validation — declared-output evidence consistency', () => {
  function declaredRouteScenario(includeCapture = false): { scenario: Scenario; output: Output } {
    const output: Output = includeCapture
      ? { id: 'submit', type: 'text', input: { var: 'answer' } }
      : { id: 'go', type: 'button', label: 'Go' };
    const scenario: Scenario = {
      id: 'sc-declared-recorded-route',
      version: '2.0',
      meta: { title: 'declared recorded route', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [
        { id: 'route', label: 'Route', type: 'number', initial: 0 },
        { id: 'answer', label: 'Answer', type: 'string', initial: '' },
      ],
      nodes: [
        node('start', {
          outputs: [output],
          logic: {
            onExit: [
              ...(includeCapture
                ? ([{ type: 'capture', var: 'answer', from: 'eventValue' }] as const)
                : []),
              { type: 'roll', id: 'route-roll', var: 'route', min: 1, max: 1 },
            ],
          },
        }),
        node('legitimate', { outputs: [] }),
        node('forged', { outputs: [] }),
        node('terminal', { outputs: [] }),
      ],
      edges: [
        edge('guarded-legitimate', 'start', 'legitimate', {
          logic: {
            guard: includeCapture
              ? {
                  and: [{ '==': [{ var: 'route' }, 1] }, { '==': [{ var: 'answer' }, 'approved'] }],
                }
              : { '==': [{ var: 'route' }, 1] },
          },
        }),
        edge('fallback-forged', 'start', 'forged'),
        edge('legitimate-continue', 'legitimate', 'terminal'),
        edge('forged-continue', 'forged', 'terminal'),
      ],
    };
    return { scenario, output };
  }

  function completeDeclaredLog(
    scenario: Scenario,
    output: Output,
    input?: unknown
  ): ReturnType<typeof startSession>['log'] {
    let session = startSession(scenario, { seed: SEED });
    session = recordChoice(scenario, session, output, input);
    expect(session.nodeId).toBe('legitimate');
    session = recordChoice(scenario, session, { id: 'continue' });
    expect(session.nodeId).toBe('terminal');
    return session.log;
  }

  it('keeps onEnter capture payload-free while later submitted input closes the step', () => {
    const output: Output = { id: 'submit', type: 'text', input: { var: 'answer' } };
    const scenario: Scenario = {
      id: 'sc-enter-capture-noop',
      version: '2.0',
      meta: { title: 'enter capture no-op', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [
        { id: 'entered', label: 'Entered', type: 'string', initial: '' },
        { id: 'answer', label: 'Answer', type: 'string', initial: '' },
      ],
      nodes: [
        node('start', {
          outputs: [output],
          logic: {
            onEnter: [{ type: 'capture', var: 'entered', from: 'eventValue' }],
            onExit: [{ type: 'capture', var: 'answer', from: 'eventValue' }],
          },
        }),
        node('end', { outputs: [] }),
      ],
      edges: [edge('submit-auto', 'start', 'end')],
    };
    const recorded = recordChoice(
      scenario,
      startSession(scenario, { seed: SEED }),
      output,
      'submitted'
    ).log;

    expect(recorded.steps[0].payload).toMatchObject({
      input: 'submitted',
      records: {
        answer: { kind: 'capture', value: 'submitted', at: 'exit' },
      },
    });
    expect(recorded.steps[0].payload?.records.entered).toBeUndefined();
    expect(validatePlayLogAgainstScenario(scenario, recorded)).toBe(true);

    const forgedEnterCapture = structuredClone(recorded);
    forgedEnterCapture.steps[0].payload!.records.entered = {
      kind: 'capture',
      value: 'submitted',
      at: 'enter',
    };
    expect(validatePlayLogAgainstScenario(scenario, forgedEnterCapture)).toBe(false);
  });

  it('validates a preceding declared-output fixed roll and later Continue', () => {
    const { scenario, output } = declaredRouteScenario();
    const log = completeDeclaredLog(scenario, output);

    expect(log.steps.map((step) => step.nodeId)).toEqual(['start', 'legitimate', 'terminal']);
    expect(log.steps[0].payload?.records).toEqual({
      'route-roll': { kind: 'roll', value: 1, at: 'exit' },
    });
    expect(validatePlayLogAgainstScenario(scenario, log)).toBe(true);
  });

  it('rejects omitted or mismatched declared-output evidence selecting a fallback', () => {
    const { scenario, output } = declaredRouteScenario();
    const recorded = completeDeclaredLog(scenario, output);

    const omitted = structuredClone(recorded);
    delete omitted.steps[0].payload!.records['route-roll'];
    omitted.steps[1].nodeId = 'forged';
    expect(validatePlayLogAgainstScenario(scenario, omitted)).toBe(false);

    const mismatched = structuredClone(recorded);
    mismatched.steps[0].payload!.records['route-roll'].value = 2;
    mismatched.steps[1].nodeId = 'forged';
    expect(validatePlayLogAgainstScenario(scenario, mismatched)).toBe(false);
  });

  it('preserves complete matching declared-output roll and capture evidence', () => {
    const { scenario, output } = declaredRouteScenario(true);
    const log = completeDeclaredLog(scenario, output, 'approved');

    expect(log.steps[0].payload).toMatchObject({
      input: 'approved',
      records: {
        answer: { kind: 'capture', value: 'approved', at: 'exit' },
        'route-roll': { kind: 'roll', value: 1, at: 'exit' },
      },
    });
    expect(validatePlayLogAgainstScenario(scenario, log)).toBe(true);
  });
});

describe('strict play-log validation — final open-step enter evidence', () => {
  function openRollScenario(): Scenario {
    return {
      id: 'sc-open-enter-roll',
      version: '2.0',
      meta: { title: 'open enter roll', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [{ id: 'route', label: 'Route', type: 'number', initial: 0 }],
      nodes: [
        node('start', {
          outputs: [],
          logic: {
            onEnter: [{ type: 'roll', id: 'enter-roll', var: 'route', min: 2, max: 2 }],
          },
        }),
      ],
      edges: [],
    };
  }

  it('accepts complete onEnter evidence and rejects missing or contradictory records', () => {
    const scenario = openRollScenario();
    const recorded = startSession(scenario, { seed: SEED }).log;

    expect(recorded.steps[0]).toMatchObject({
      nodeId: 'start',
      payload: {
        records: {
          'enter-roll': { kind: 'roll', value: 2, at: 'enter' },
        },
      },
    });
    expect(validatePlayLogAgainstScenario(scenario, recorded)).toBe(true);

    const missing = structuredClone(recorded);
    delete missing.steps[0].payload!.records['enter-roll'];
    expect(validatePlayLogAgainstScenario(scenario, missing)).toBe(false);

    const wrongValue = structuredClone(recorded);
    wrongValue.steps[0].payload!.records['enter-roll'].value = 3;
    expect(validatePlayLogAgainstScenario(scenario, wrongValue)).toBe(false);

    const wrongIdentity = structuredClone(recorded);
    wrongIdentity.steps[0].payload!.records['wrong-roll'] =
      wrongIdentity.steps[0].payload!.records['enter-roll'];
    delete wrongIdentity.steps[0].payload!.records['enter-roll'];
    expect(validatePlayLogAgainstScenario(scenario, wrongIdentity)).toBe(false);

    const wrongKind = structuredClone(recorded);
    wrongKind.steps[0].payload!.records['enter-roll'].kind = 'capture';
    expect(validatePlayLogAgainstScenario(scenario, wrongKind)).toBe(false);

    const wrongPhase = structuredClone(recorded);
    wrongPhase.steps[0].payload!.records['enter-roll'].at = 'exit';
    expect(validatePlayLogAgainstScenario(scenario, wrongPhase)).toBe(false);
  });

  it('rejects open-step input and unconsumed evidence that cannot exist yet', () => {
    const scenario = openRollScenario();
    const recorded = startSession(scenario, { seed: SEED }).log;

    const submittedInput = structuredClone(recorded);
    submittedInput.steps[0].payload!.input = 'not-closed';
    expect(validatePlayLogAgainstScenario(scenario, submittedInput)).toBe(false);

    const extraExitEvidence = structuredClone(recorded);
    extraExitEvidence.steps[0].payload!.records.extra = {
      kind: 'capture',
      value: 'not-closed',
      at: 'exit',
    };
    expect(validatePlayLogAgainstScenario(scenario, extraExitEvidence)).toBe(false);
  });

  it('preserves a final open step with no record-once work or an onEnter capture no-op', () => {
    const plain: Scenario = {
      id: 'sc-open-plain',
      version: '2.0',
      meta: { title: 'open plain', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [{ id: 'answer', label: 'Answer', type: 'string', initial: '' }],
      nodes: [node('start', { outputs: [] })],
      edges: [],
    };
    expect(validatePlayLogAgainstScenario(plain, startSession(plain, { seed: SEED }).log)).toBe(
      true
    );

    const captureNoop = structuredClone(plain);
    captureNoop.id = 'sc-open-capture-noop';
    captureNoop.nodes[0].data.logic = {
      onEnter: [{ type: 'capture', var: 'answer', from: 'eventValue' }],
    };
    const noEvidence = startSession(captureNoop, { seed: SEED }).log;
    expect(validatePlayLogAgainstScenario(captureNoop, noEvidence)).toBe(true);

    const forged = structuredClone(noEvidence);
    forged.steps[0].payload = {
      v: PLAY_LOG_VERSION,
      records: {
        answer: { kind: 'capture', value: 'forged', at: 'enter' },
      },
    };
    expect(validatePlayLogAgainstScenario(captureNoop, forged)).toBe(false);
  });
});

/**
 * Connectivity probe. The player dry-runs a choice (probeTarget) before
 * recording it, to catch an unwired output ("not connected yet"). The probe must
 * draw from the SAME seeded rng position recordChoice will, so a routing guard
 * that depends on the edge's own `roll` resolves identically — and probing must
 * not desync the stream (the log is untouched, so the real draw is unchanged).
 */
describe('connectivity probe — probeTarget', () => {
  // start --[go]--> dest, where taking `go` ROLLS `r` (onChoice) and the edge is
  // GUARDED on that freshly-rolled value. The old no-rng probe saw r=0.
  function rollGuardScenario(min: number, max: number, threshold: number): Scenario {
    const go: Output = { id: 'go', type: 'button', label: 'Go' };
    return {
      id: 'sc-probe',
      version: '2.0',
      meta: { title: 'probe', created: '', modified: '' },
      startNodeId: 'start',
      settings: { undoModel: 'linear' },
      variables: [{ id: 'r', label: 'Roll', type: 'number', initial: 0 }],
      nodes: [node('start', { outputs: [go] }), node('dest', { title: 'Arrived' })],
      edges: [
        {
          id: 'e-go',
          source: 'start',
          target: 'dest',
          sourceHandle: 'go',
          data: {
            logic: {
              onChoice: [{ type: 'roll', var: 'r', min, max }],
              guard: { '>=': [{ var: 'r' }, threshold] },
            },
          },
        },
      ],
    };
  }
  const go: Output = { id: 'go', type: 'button', label: 'Go' };

  it('runs the edge onChoice roll, so a roll-dependent guard is not a false "not connected"', () => {
    const scenario = rollGuardScenario(5, 5, 5); // r rolls 5; guard r>=5 passes
    const s = startSession(scenario, { seed: SEED });
    // The old no-rng probe saw r=0 → 0>=5 false → null (false "not connected").
    expect(probeTarget(scenario, s, go)).toBe('dest');
    const after = recordChoice(scenario, s, go);
    expect(after.nodeId).toBe('dest');
    expect(after.state.vars.r).toBe(5);
  });

  it('does not desync the rng — recordChoice draws the same value with or without prior probes', () => {
    const scenario = rollGuardScenario(1, 6, 1); // ranged roll, guard always passes
    const probed = startSession(scenario, { seed: SEED });
    probeTarget(scenario, probed, go);
    probeTarget(scenario, probed, go); // probe twice — must not shift the stream
    const afterProbe = recordChoice(scenario, probed, go);
    const clean = recordChoice(scenario, startSession(scenario, { seed: SEED }), go);
    expect(afterProbe.state.vars.r).toBe(clean.state.vars.r);
  });

  it('returns null for an output whose node has no outgoing edge (the real "not connected")', () => {
    const scenario = rollGuardScenario(5, 5, 5);
    scenario.edges = []; // unwire it
    const s = startSession(scenario, { seed: SEED });
    expect(probeTarget(scenario, s, go)).toBeNull();
  });
});

/**
 * Staleness — replay assumes scenario IMMUTABILITY, but authors edit scenarios.
 * The log carries the scenario's `meta.modified` from when it was recorded, so
 * a later edit is detectable and the player can ask restart-or-continue instead
 * of silently resuming into a desynced replay.
 */
describe('playlog staleness — meta.modified stamp', () => {
  it('startSession stamps the scenario meta.modified into the log', () => {
    const { scenario } = buildScenario();
    scenario.meta.modified = '2026-07-01T00:00:00.000Z';
    const s = startSession(scenario, { seed: SEED });
    expect(s.log.scenarioModified).toBe('2026-07-01T00:00:00.000Z');
    expect(isLogStale(scenario, s.log)).toBe(false);
  });

  it('editing the scenario after recording makes the log stale; a fresh log is not', () => {
    const { scenario, ask } = buildScenario();
    scenario.meta.modified = '2026-07-01T00:00:00.000Z';
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 8);
    expect(isLogStale(scenario, s.log)).toBe(false);

    // Author edits + saves the scenario (storage stamps a new modified date).
    const edited = {
      ...scenario,
      meta: { ...scenario.meta, modified: '2026-07-02T09:30:00.000Z' },
    };
    expect(isLogStale(edited, s.log)).toBe(true);
  });

  it('a legacy log without a stamp reads as stale (fail toward asking)', () => {
    const { scenario, ask } = buildScenario();
    scenario.meta.modified = '2026-07-01T00:00:00.000Z';
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 3);
    const legacy = deserializeLog(serializeLog(s.log))!;
    delete legacy.scenarioModified;
    expect(isLogStale(scenario, legacy)).toBe(true);
  });

  it('restampLog accepts the drift once: the log stops reading as stale but keeps its steps', () => {
    const { scenario, ask } = buildScenario();
    scenario.meta.modified = '2026-07-01T00:00:00.000Z';
    let s = startSession(scenario, { seed: SEED });
    s = recordChoice(scenario, s, ask, 8);
    const stepsBefore = structuredClone(s.log.steps);

    const edited = {
      ...scenario,
      meta: { ...scenario.meta, modified: '2026-07-02T09:30:00.000Z' },
    };
    expect(isLogStale(edited, s.log)).toBe(true);
    restampLog(edited, s.log);
    expect(isLogStale(edited, s.log)).toBe(false);
    expect(s.log.steps).toEqual(stepsBefore); // continue keeps the playthrough

    // Determinism unaffected: the re-stamped log still rebuilds bit-for-bit.
    expect(rebuildStateFromLog(scenario, s.log).vars).toEqual(s.state.vars);
  });

  it('the stamp round-trips through save → load', () => {
    const { scenario } = buildScenario();
    scenario.meta.modified = '2026-07-01T00:00:00.000Z';
    const s = startSession(scenario, { seed: SEED });
    saveLog(s.log);
    const reloaded = loadLog(scenario.id)!;
    expect(reloaded.scenarioModified).toBe('2026-07-01T00:00:00.000Z');
    clearLog(scenario.id);
  });
});

/** Persistence honesty: a quota-exceeded write must not throw out of saveLog. */
describe('saveLog — reports write failure instead of throwing', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns true on success, false (no throw) when localStorage is full', () => {
    const { scenario } = buildScenario();
    const s = startSession(scenario, { seed: SEED });
    expect(saveLog(s.log)).toBe(true);
    clearLog(scenario.id);

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('exceeded the quota', 'QuotaExceededError');
    });
    expect(() => saveLog(s.log)).not.toThrow();
    expect(saveLog(s.log)).toBe(false);
  });
});
