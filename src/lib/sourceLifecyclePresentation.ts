import { isValidSourceLifecycleSuccessorUrl } from './sourceLifecycle';
import type { SourceLifecycleObservation } from './sourceLifecycleObservation';

export interface SourceLifecyclePresentation {
  label: 'Active' | 'Deprecated' | 'Replaced' | 'Withdrawn' | 'Status unreadable';
  sentence: string;
  successorUrl?: string;
}

const REPLACEMENT_PREFILL_KEY = 'cynario_source_replacement_prefill';

export function sourceLifecyclePresentation(
  observation: SourceLifecycleObservation,
  { mentionSavedCopies = true }: { mentionSavedCopies?: boolean } = {}
): SourceLifecyclePresentation | null {
  if (observation.status === 'absent') return null;
  if (observation.status === 'invalid') {
    return {
      label: 'Status unreadable',
      sentence: mentionSavedCopies
        ? 'The current status in this source could not be read; copies people already saved stay on their devices.'
        : 'The current status in this source could not be read.',
    };
  }

  const subject =
    observation.claimBasis === 'verified-publisher'
      ? 'The publisher says'
      : 'The file at this source address says';
  const reasonSuffix = observation.reason ? ` (${observation.reason})` : '';
  const retention = mentionSavedCopies ? '; copies people already saved stay on their devices' : '';
  switch (observation.state) {
    case 'active':
      return {
        label: 'Active',
        sentence: `${subject} this source is active${reasonSuffix}${retention}.`,
      };
    case 'deprecated':
      return {
        label: 'Deprecated',
        sentence: `${subject} this source is no longer recommended${reasonSuffix}${retention}.`,
      };
    case 'replaced':
      return {
        label: 'Replaced',
        sentence: `${subject} this source has a replacement${reasonSuffix}${retention}${mentionSavedCopies ? ', and' : ';'} the suggested address is not automatically trusted.`,
        ...(observation.successorUrl ? { successorUrl: observation.successorUrl } : {}),
      };
    case 'withdrawn':
      return {
        label: 'Withdrawn',
        sentence: `${subject} this source was withdrawn${reasonSuffix}${retention}.`,
      };
    default:
      return null;
  }
}

export function withdrawnLifecycleSentence(observation: SourceLifecycleObservation): string {
  const subject =
    observation.claimBasis === 'verified-publisher'
      ? 'The publisher says'
      : 'The file at this source address says';
  return `${subject} this source was withdrawn; copies people already saved stay on their devices.`;
}

/** Queue a replacement URL without disclosing its query string to the app hosting origin. */
export function queueSourceReplacementPrefill(successorUrl: string): boolean {
  if (!isValidSourceLifecycleSuccessorUrl(successorUrl) || typeof sessionStorage === 'undefined') {
    return false;
  }
  try {
    sessionStorage.setItem(REPLACEMENT_PREFILL_KEY, successorUrl);
    return true;
  } catch {
    return false;
  }
}

export function openSourceReplacement(
  successorUrl: string,
  navigate: (href: string) => void = (href) => window.location.assign(href)
): boolean {
  if (!queueSourceReplacementPrefill(successorUrl)) return false;
  navigate('/marketplace/sources?add=replacement');
  return true;
}

export function consumeSourceReplacementPrefill(): string | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const value = sessionStorage.getItem(REPLACEMENT_PREFILL_KEY);
    sessionStorage.removeItem(REPLACEMENT_PREFILL_KEY);
    return isValidSourceLifecycleSuccessorUrl(value) ? value : null;
  } catch {
    return null;
  }
}
