/**
 * Player entry resolution (P1) — the contract §4 MUST that a deleted recorded
 * position routes into restart-or-continue, NEVER a silent fresh start that
 * overwrites the saved playthrough.
 *
 * Pins all four `resolveEntry` branches (resume, stale-prompt, refused, fresh),
 * proves the saved log stays byte-identical through the decision, and pins the
 * vanished-resume-pointer Continue landing (`resumeRewound` rewinds to the last
 * still-existing step; returns null when nothing survives).
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge } from '../../types/scenario';
import {
  type PlayLog,
  type LogReadResult,
  startSession,
  recordChoice,
  serializeLog,
} from './playLog';
import { resolveEntry, resumeRewound } from './resolveEntry';

function node(id: string): ScenarioNode {
  return { id, type: 'node', position: { x: 0, y: 0 }, data: { title: id, content: '' } };
}
function edge(id: string, source: string, target: string): ScenarioEdge {
  return { id, source, target };
}

/** start → mid → tail, all passthrough (no outputs); advanced via 'continue'. */
function chainScenario(modified = 'M1'): Scenario {
  return {
    id: 'sc-entry',
    version: '2.0',
    meta: { title: 'entry', created: 'C', modified },
    startNodeId: 'start',
    settings: { undoModel: 'linear' },
    nodes: [node('start'), node('mid'), node('tail')],
    edges: [edge('e1', 'start', 'mid'), edge('e2', 'mid', 'tail')],
  };
}

/** The same graph with some nodes (and their edges) deleted — a later edit. */
function chainWithout(deleted: string[], modified = 'M1'): Scenario {
  const full = chainScenario(modified);
  return {
    ...full,
    nodes: full.nodes.filter((n) => !deleted.includes(n.id)),
    edges: full.edges.filter((e) => !deleted.includes(e.source) && !deleted.includes(e.target)),
  };
}

/** A completed 3-step log: [start→, mid→, tail(open)], stamped against `M1`. */
function buildSavedLog(scenario = chainScenario()): PlayLog {
  let s = startSession(scenario, { seed: 1 });
  s = recordChoice(scenario, s, { id: 'continue' }); // start → mid
  s = recordChoice(scenario, s, { id: 'continue' }); // mid → tail
  return s.log;
}

const ok = (log: PlayLog): LogReadResult => ({ status: 'ok', log });

describe('resolveEntry — the four branches', () => {
  it('refused: an unknown-version log surfaces (never overwritten)', () => {
    const d = resolveEntry({ status: 'refused-version' }, chainScenario());
    expect(d).toEqual({ kind: 'refused', reason: 'refused-version' });
  });

  it('refused: a corrupt log surfaces', () => {
    const d = resolveEntry({ status: 'corrupt' }, chainScenario());
    expect(d).toEqual({ kind: 'refused', reason: 'corrupt' });
  });

  it('fresh: nothing saved', () => {
    expect(resolveEntry({ status: 'none' }, chainScenario())).toEqual({ kind: 'fresh' });
  });

  it('fresh: a readable but empty log has no playthrough to resume', () => {
    const empty = { ...buildSavedLog(), steps: [] };
    expect(resolveEntry(ok(empty), chainScenario())).toEqual({ kind: 'fresh' });
  });

  it('resume: a readable, non-stale log whose position still exists', () => {
    const log = buildSavedLog();
    // Same scenario version (meta.modified === log.scenarioModified), tail exists.
    const d = resolveEntry(ok(log), chainScenario('M1'));
    expect(d).toEqual({ kind: 'resume', log });
  });

  it('stale-prompt: the scenario was edited (meta.modified bumped)', () => {
    const log = buildSavedLog(); // stamped M1
    const d = resolveEntry(ok(log), chainScenario('M2'));
    expect(d).toEqual({ kind: 'stale-prompt', log });
  });

  // THE P1 regression: a deleted recorded position, even when meta.modified is
  // UNCHANGED, must route to the prompt. Pre-fix this branch checked node-
  // existence first and fell through to beginSession → persist(), destroying the
  // saved log with no player action (a contract §4 MUST violation).
  it('stale-prompt: the recorded current position was deleted (not a fresh start)', () => {
    const log = buildSavedLog(); // ends open at `tail`, stamped M1
    const loaded = chainWithout(['tail'], 'M1'); // tail gone, but NOT stale-by-stamp
    const d = resolveEntry(ok(log), loaded);
    expect(d).toEqual({ kind: 'stale-prompt', log });
    // The regression guard: it must NOT be a fresh start.
    expect(d.kind).not.toBe('fresh');
  });

  it('never mutates the saved log while deciding (byte-identical until the player acts)', () => {
    const log = buildSavedLog();
    const before = serializeLog(log);
    resolveEntry(ok(log), chainScenario('M2')); // stale-prompt
    resolveEntry(ok(log), chainWithout(['tail'])); // deleted-position prompt
    resolveEntry(ok(log), chainScenario('M1')); // resume
    expect(serializeLog(log)).toBe(before);
  });
});

describe('resumeRewound — vanished-resume-pointer landing', () => {
  it('pointer still exists: a plain resume, log left byte-identical', () => {
    const scenario = chainScenario('M1');
    const log = buildSavedLog(scenario);
    const before = serializeLog(log);
    const session = resumeRewound(scenario, log);
    expect(session).not.toBeNull();
    expect(session!.nodeId).toBe('tail');
    expect(serializeLog(session!.log)).toBe(before);
  });

  it('deleted position: rewinds to the last still-existing step and re-opens it', () => {
    const log = buildSavedLog(); // [start→, mid→, tail(open)]
    const loaded = chainWithout(['tail']); // tail deleted
    const session = resumeRewound(loaded, log);
    expect(session).not.toBeNull();
    expect(session!.nodeId).toBe('mid');
    expect(session!.log.steps).toHaveLength(2);
    // The landing step is RE-OPENED — the player continues from mid, not from a
    // step already closed by a choice that now routes nowhere.
    expect(session!.log.steps[session!.log.steps.length - 1].choice).toBeUndefined();
  });

  it('deletes cascade: rewinds past several deleted steps to the last survivor', () => {
    const log = buildSavedLog();
    const loaded = chainWithout(['mid', 'tail']); // only start survives
    const session = resumeRewound(loaded, log);
    expect(session).not.toBeNull();
    expect(session!.nodeId).toBe('start');
    expect(session!.log.steps).toHaveLength(1);
  });

  it('nothing survives: returns null so the caller restarts (restart-only fallback)', () => {
    const log = buildSavedLog();
    // A graph with no node the log ever recorded.
    const loaded: Scenario = { ...chainScenario(), nodes: [node('other')], edges: [] };
    expect(resumeRewound(loaded, log)).toBeNull();
  });
});
