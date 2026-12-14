import type { RuntimeResultSummary } from '@/lib/runtime/resultSummary';
import type { LearningCompletion } from '../contract';

export type ScormScorePolicy =
  | { kind: 'none' }
  | { kind: 'percentage' }
  | { kind: 'bounded-points'; min: number; max: number };

const SCORE_EPSILON = 1e-9;

export type Scorm12LessonStatus = 'incomplete' | 'completed' | 'passed' | 'failed';

export interface CompletionProjection {
  status: LearningCompletion['status'];
  score?: LearningCompletion['score'];
  diagnostic?: string;
}

/** Project the existing structural result into one SCORM activity status. */
export function projectScorm12Completion(
  summary: RuntimeResultSummary,
  scorePolicy: ScormScorePolicy
): CompletionProjection | null {
  if (!summary.complete) return null;

  const semantic = summary.terminalOutcome?.type;
  const status: LearningCompletion['status'] =
    semantic === 'success' ? 'passed' : semantic === 'failure' ? 'failed' : 'completed';
  const score = projectScorm12Score(summary.finalScore, scorePolicy);
  return score.ok
    ? { status, ...(score.score ? { score: score.score } : {}) }
    : { status, diagnostic: score.message };
}

export type ScoreProjectionResult =
  | { ok: true; score?: LearningCompletion['score'] }
  | { ok: false; message: string };

export function validateScormScorePolicy(policy: ScormScorePolicy | unknown): string | null {
  if (!policy || typeof policy !== 'object' || !('kind' in policy)) {
    return 'An LMS score policy is required.';
  }
  const candidate = policy as Record<string, unknown>;
  if (candidate.kind === 'none' || candidate.kind === 'percentage') {
    return Object.keys(candidate).length === 1 ? null : 'The LMS score policy is malformed.';
  }
  if (candidate.kind !== 'bounded-points') return 'The LMS score policy is unsupported.';
  if (
    Object.keys(candidate).some((key) => !['kind', 'min', 'max'].includes(key)) ||
    typeof candidate.min !== 'number' ||
    typeof candidate.max !== 'number' ||
    !Number.isFinite(candidate.min) ||
    !Number.isFinite(candidate.max)
  ) {
    return 'Bounded score limits must be finite.';
  }
  return candidate.min < candidate.max ? null : 'Bounded score minimum must be less than maximum.';
}

/** Score is explicit, independent from status, and always reported on a declared 0-100 scale. */
export function projectScorm12Score(
  finalScore: number | null,
  policy: ScormScorePolicy
): ScoreProjectionResult {
  const policyProblem = validateScormScorePolicy(policy);
  if (policyProblem) return { ok: false, message: `${policyProblem} Score was omitted.` };
  if (policy.kind === 'none') return { ok: true };
  if (finalScore === null || !Number.isFinite(finalScore)) {
    return {
      ok: false,
      message: 'The declared LMS score is absent or non-finite; score was omitted.',
    };
  }

  let raw: number;
  if (policy.kind === 'percentage') {
    raw = finalScore;
  } else {
    raw = ((finalScore - policy.min) / (policy.max - policy.min)) * 100;
  }

  raw = correctBoundaryEpsilon(raw);
  if (raw < 0 || raw > 100 || !Number.isFinite(raw)) {
    return {
      ok: false,
      message: 'The runtime score is outside the declared range; score was omitted.',
    };
  }
  return { ok: true, score: { raw, min: 0, max: 100 } };
}

function correctBoundaryEpsilon(value: number): number {
  if (value < 0 && value >= -SCORE_EPSILON) return 0;
  if (value > 100 && value <= 100 + SCORE_EPSILON) return 100;
  return value;
}
