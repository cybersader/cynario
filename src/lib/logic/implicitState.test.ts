import { describe, it, expect } from 'vitest';
import { deriveImplicitState, isFirstVisit } from './implicitState';

describe('deriveImplicitState', () => {
  const steps = [
    { nodeId: 'intro', choice: 'o-go' },
    { nodeId: 'soc' },
    { nodeId: 'soc', choice: 'o-retry' },
    { nodeId: 'end' },
  ];

  it('counts visits', () => {
    const s = deriveImplicitState(steps);
    expect(s._visits).toEqual({ intro: 1, soc: 2, end: 1 });
  });
  it('tracks visited + ordered path', () => {
    const s = deriveImplicitState(steps);
    expect(s._visited.soc).toBe(true);
    expect(s._visited.unseen).toBeUndefined();
    expect(s._path).toEqual(['intro', 'soc', 'soc', 'end']);
  });
  it('records the most recent choice per node', () => {
    const s = deriveImplicitState(steps);
    expect(s._choices).toEqual({ intro: 'o-go', soc: 'o-retry' });
  });
  it('first-visit detection', () => {
    const s = deriveImplicitState(steps);
    expect(isFirstVisit(s, 'intro')).toBe(true); // visited once
    expect(isFirstVisit(s, 'soc')).toBe(false); // visited twice
    expect(isFirstVisit(s, 'never')).toBe(true); // not visited → treat as first
  });
  it('empty history', () => {
    const s = deriveImplicitState([]);
    expect(s._path).toEqual([]);
    expect(s._visits).toEqual({});
  });
});
