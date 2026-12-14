/**
 * "Test this scene" variable overrides — the fail-closed sink guard.
 *
 * Pins that `sanitizeOverrides` (1) DROPS a key that is not a declared variable
 * (never introduces a var), (2) coerces the obvious string forms but DROPS an
 * un-coercible value rather than forcing junk (fail closed → the declared initial
 * stands), and that (3) a sanitized override actually SEEDS a session that enters
 * at a mid-graph node — the entry-at-this-scene + overrides composition.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge } from '../../types/scenario';
import { sanitizeOverrides } from './testOverrides';
import { startSession } from './playLog';

function node(id: string): ScenarioNode {
  return { id, type: 'node', position: { x: 0, y: 0 }, data: { title: id, content: '' } };
}
function edge(id: string, source: string, target: string): ScenarioEdge {
  return { id, source, target };
}

/** start → mid → tail, with a declared variable of every type. */
function scen(): Scenario {
  return {
    id: 'sc-ov',
    version: '2.0',
    meta: { title: 'ov', created: 'C', modified: 'M1' },
    startNodeId: 'start',
    settings: { undoModel: 'linear' },
    nodes: [node('start'), node('mid'), node('tail')],
    edges: [edge('e1', 'start', 'mid'), edge('e2', 'mid', 'tail')],
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 5 },
      { id: 'alert', label: 'Alert', type: 'boolean', initial: false },
      { id: 'name', label: 'Name', type: 'string', initial: 'ann' },
      { id: 'sev', label: 'Severity', type: 'enum', initial: 'low', enumValues: ['low', 'high'] },
      { id: 'tags', label: 'Tags', type: 'list' },
    ],
  };
}

describe('sanitizeOverrides — fail-closed against declared vars/types', () => {
  it('drops an unknown variable key', () => {
    const out = sanitizeOverrides(scen(), { score: 9, bogus: 1 });
    expect(out).toEqual({ score: 9 });
    expect('bogus' in out).toBe(false);
  });

  it('coerces the obvious string forms', () => {
    const out = sanitizeOverrides(scen(), {
      score: '12',
      alert: 'true',
      name: 42,
    });
    expect(out).toEqual({ score: 12, alert: true, name: '42' });
  });

  it('drops un-coercible values (fail closed), keeping the rest', () => {
    const out = sanitizeOverrides(scen(), {
      score: 'not-a-number',
      alert: 'maybe',
      sev: 'critical', // not a declared enum member
      tags: 'a,b', // a list needs an array, not a string
    });
    // Every override was invalid → nothing survives.
    expect(out).toEqual({});
  });

  it('keeps a valid enum member and a real array list', () => {
    const out = sanitizeOverrides(scen(), { sev: 'high', tags: ['x', 'y'] });
    expect(out).toEqual({ sev: 'high', tags: ['x', 'y'] });
  });

  it('ignores non-object / nullish blobs', () => {
    expect(sanitizeOverrides(scen(), undefined)).toEqual({});
    expect(sanitizeOverrides(scen(), null)).toEqual({});
    expect(sanitizeOverrides(scen(), 'nope')).toEqual({});
  });

  it('drops a non-finite number', () => {
    expect(sanitizeOverrides(scen(), { score: Infinity })).toEqual({});
    expect(sanitizeOverrides(scen(), { score: NaN })).toEqual({});
  });
});

describe('entry-at-this-scene + overrides — the composition', () => {
  it('enters at a mid-graph node with the declared initials by default', () => {
    const s = startSession(scen(), { seed: 1, startNodeId: 'mid' });
    expect(s.nodeId).toBe('mid');
    expect(s.log.startNodeId).toBe('mid');
    expect(s.state.vars.score).toBe(5); // declared initial
    expect(s.state.vars.sev).toBe('low');
  });

  it('seeds the mid-graph entry with sanitized overrides', () => {
    const raw = { score: '20', alert: 'true', sev: 'high', bogus: 9 };
    const overrides = sanitizeOverrides(scen(), raw);
    const s = startSession(scen(), { seed: 1, startNodeId: 'mid', overrides });
    expect(s.nodeId).toBe('mid');
    expect(s.state.vars.score).toBe(20); // overridden
    expect(s.state.vars.alert).toBe(true); // overridden
    expect(s.state.vars.sev).toBe('high'); // overridden
    expect(s.state.vars.name).toBe('ann'); // untouched → declared initial
    expect('bogus' in s.state.vars).toBe(false); // unknown var never introduced
  });
});
