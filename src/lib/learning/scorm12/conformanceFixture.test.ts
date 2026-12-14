import { describe, expect, it } from 'vitest';
import { deriveRuntimeResultSummary } from '@/lib/runtime/resultSummary';
import { recordChoice, startSession, undo } from '@/lib/runtime/playLog';
import { getNodeOutputs, type Scenario } from '@/types/scenario';
import { projectScorm12Completion } from './projection';
import { createScorm12ConformanceScenario } from './conformanceFixture';

const assets = {
  image: `asset:sha256-${'1'.repeat(64)}` as const,
  video: `asset:sha256-${'2'.repeat(64)}` as const,
  poster: `asset:sha256-${'3'.repeat(64)}` as const,
};

function choose(
  scenario: Scenario,
  session: ReturnType<typeof startSession>,
  outputId: string,
  input?: unknown
) {
  const node = scenario.nodes.find((candidate) => candidate.id === session.nodeId)!;
  const output = getNodeOutputs(node).find((candidate) => candidate.id === outputId)!;
  return recordChoice(scenario, session, output, input);
}

describe('SCORM representative Scenario fixture', () => {
  it('proves branching, convergence, captured input, loops/once, Slides, media, and completion', () => {
    const scenario = createScorm12ConformanceScenario(assets);
    let session = startSession(scenario, { seed: 7 });
    session = choose(scenario, session, 'branch-b');
    expect(session.state.vars).toMatchObject({ score: 20, ordered: 'B' });
    session = choose(scenario, session, 'b-converge');
    expect(session.nodeId).toBe('converge');
    session = choose(scenario, session, 'to-input');
    session = choose(scenario, session, 'alias-input', 'operator-7');
    expect(session.state.vars).toMatchObject({ alias: 'operator-7', ordered: 'B>input' });

    session = choose(scenario, session, 'once-loop');
    expect(session.nodeId).toBe('loop');
    expect(session.state.vars).toMatchObject({ looped: true, ordered: 'B>input>loop', score: 50 });
    const loop = scenario.nodes.find((node) => node.id === 'loop')!;
    const onceEdge = scenario.edges.find((edge) => edge.id === 'loop-once')!;
    expect(onceEdge.data?.logic?.once).toBe(true);
    expect(getNodeOutputs(loop).map((output) => output.id)).toContain('once-loop');

    session = choose(scenario, session, 'to-slides');
    expect(session.nodeId).toBe('slides');
    expect(scenario.nodes.find((node) => node.id === 'slides')?.data).toMatchObject({
      sceneMode: 'slides',
      content: expect.stringContaining('Packaged final slide'),
    });
    session = choose(scenario, session, 'to-image');
    expect(scenario.nodes.find((node) => node.id === 'image')?.data.image?.src).toBe(assets.image);
    session = choose(scenario, session, 'to-video');
    expect(scenario.nodes.find((node) => node.id === 'video')?.data.video).toEqual({
      src: assets.video,
      poster: assets.poster,
    });
    session = choose(scenario, session, 'finish');

    const summary = deriveRuntimeResultSummary(scenario, session.log);
    expect(summary).toMatchObject({
      complete: true,
      finalScore: 50,
      terminalOutcome: { type: 'success' },
    });
    expect(projectScorm12Completion(summary, { kind: 'percentage' })).toEqual({
      status: 'passed',
      score: { raw: 50, min: 0, max: 100 },
    });
  });

  it('rewinds captured input and ordered exit effects on Back, then accepts a different replay-safe input', () => {
    const scenario = createScorm12ConformanceScenario(assets);
    let session = startSession(scenario, { seed: 11 });
    session = choose(scenario, session, 'branch-a');
    session = choose(scenario, session, 'a-converge');
    session = choose(scenario, session, 'to-input');
    session = choose(scenario, session, 'alias-input', 'first');
    expect(session.state.vars).toMatchObject({ alias: 'first', ordered: 'A>input' });

    session = undo(scenario, session);
    expect(session.nodeId).toBe('input');
    expect(session.state.vars).toMatchObject({ alias: '', ordered: 'A' });
    session = choose(scenario, session, 'alias-input', 'second');
    expect(session.state.vars).toMatchObject({ alias: 'second', ordered: 'A>input' });
  });
});
