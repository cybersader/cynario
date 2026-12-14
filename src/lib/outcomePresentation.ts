import { resolveEndingStatus } from '@/lib/endingStatuses';
import type { EndingStatus, OutcomeData, OutcomeRule } from '@/types/scenario';

export type OutcomePresentationType = OutcomeData['type'] | 'unspecified';

export interface OutcomePresentation {
  type: OutcomePresentationType;
  label: string;
  heading: string;
  feedback: string | null;
  scoreBand: string | null;
  score: number | null;
  /** Present only for a resolved, validated custom status with an authored colour. */
  colour?: string;
}

export interface OutcomePresentationInput {
  /** Node-local presentation/evidence metadata. It never determines completion. */
  terminalOutcome?: OutcomeData | null;
  /** Scenario-level reusable status definitions. Missing/dangling references fail closed to type. */
  statuses?: readonly EndingStatus[] | null;
  /** Ranked runtime result. Authoring previews deliberately omit this. */
  matchedOutcome?: OutcomeRule | null;
  /** Runtime-resolved score. Omit to use the node-local score in an inert preview. */
  finalScore?: number | null;
}

const LABELS: Record<OutcomePresentationType, OutcomePresentation['label']> = {
  success: 'Successful outcome',
  failure: 'Unsuccessful outcome',
  neutral: 'Neutral outcome',
  unspecified: 'Scenario complete',
};

/** Shorten built-in dense labels without replacing an authored or neutral status. */
export function denseOutcomeLabel(presentation: OutcomePresentation): string {
  if (presentation.label !== LABELS[presentation.type]) return presentation.label;
  switch (presentation.type) {
    case 'success':
      return 'Success';
    case 'failure':
      return 'Failure';
    case 'unspecified':
      return 'Complete';
    default:
      return presentation.label;
  }
}

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Pure presentation projection over already-resolved outcome data.
 *
 * This function intentionally does not inspect outputs, edges, routing, or play
 * state. Callers decide whether a Scene is structurally terminal or runtime-
 * complete; `outcome.type` remains presentation/evidence metadata only.
 */
export function outcomePresentation({
  terminalOutcome = null,
  statuses = null,
  matchedOutcome = null,
  finalScore,
}: OutcomePresentationInput = {}): OutcomePresentation {
  const resolvedStatus = resolveEndingStatus(terminalOutcome, statuses);
  const type: OutcomePresentationType =
    resolvedStatus?.semanticType ?? terminalOutcome?.type ?? 'unspecified';
  const rankedHeading = nonEmpty(matchedOutcome?.ending);
  const rankedFeedback = nonEmpty(matchedOutcome?.feedback);
  const terminalFeedback = nonEmpty(terminalOutcome?.feedback);
  const score = finalScore === undefined ? (terminalOutcome?.score ?? null) : finalScore;
  const presentation: OutcomePresentation = {
    type,
    label: resolvedStatus?.name ?? LABELS[type],
    heading: rankedHeading ?? 'Scenario complete',
    feedback: rankedFeedback ?? terminalFeedback,
    scoreBand: nonEmpty(matchedOutcome?.scoreBand),
    score,
  };

  // Preserve the exact legacy object shape when no valid coloured status resolves.
  return resolvedStatus?.colour ? { ...presentation, colour: resolvedStatus.colour } : presentation;
}
