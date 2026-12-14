import { describe, expect, it } from 'vitest';
import type { RuntimeResultSummary } from '@/lib/runtime/resultSummary';
import { projectScorm12Completion, projectScorm12Score } from './projection';

function summary(
  complete: boolean,
  type?: 'success' | 'failure' | 'neutral',
  finalScore: number | null = null
): RuntimeResultSummary {
  return {
    complete,
    terminalNodeId: 'end',
    matchedOutcome: null,
    terminalOutcome: type ? { type } : null,
    finalScore,
    state: { vars: {}, path: [] },
  };
}

describe('SCORM result projection', () => {
  it('does not complete an open structural playthrough', () => {
    expect(projectScorm12Completion(summary(false, 'success'), { kind: 'none' })).toBeNull();
  });

  it.each([
    ['success', 'passed'],
    ['failure', 'failed'],
    ['neutral', 'completed'],
    [undefined, 'completed'],
  ] as const)('maps terminal %s semantics to %s', (type, status) => {
    expect(projectScorm12Completion(summary(true, type), { kind: 'none' })).toMatchObject({
      status,
    });
  });

  it('never emits a score under the default none policy', () => {
    expect(projectScorm12Score(91, { kind: 'none' })).toEqual({ ok: true });
  });

  it('preserves a declared percentage unchanged', () => {
    expect(projectScorm12Score(91.25, { kind: 'percentage' })).toEqual({
      ok: true,
      score: { raw: 91.25, min: 0, max: 100 },
    });
  });

  it('normalizes bounded points to the declared 0-100 reporting range', () => {
    expect(projectScorm12Score(30, { kind: 'bounded-points', min: 10, max: 50 })).toEqual({
      ok: true,
      score: { raw: 50, min: 0, max: 100 },
    });
  });

  it('omits unexpected absent, non-finite, and substantive out-of-range scores', () => {
    expect(projectScorm12Score(null, { kind: 'percentage' }).ok).toBe(false);
    expect(projectScorm12Score(Number.NaN, { kind: 'percentage' }).ok).toBe(false);
    expect(projectScorm12Score(101, { kind: 'percentage' }).ok).toBe(false);
    expect(projectScorm12Score(9, { kind: 'bounded-points', min: 10, max: 50 }).ok).toBe(false);
  });

  it('corrects only floating-point epsilon at exact boundaries', () => {
    expect(projectScorm12Score(-5e-10, { kind: 'percentage' })).toMatchObject({
      ok: true,
      score: { raw: 0 },
    });
    expect(projectScorm12Score(-1e-5, { kind: 'percentage' }).ok).toBe(false);
  });
});
