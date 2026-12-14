import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeSourceReplacementPrefill,
  openSourceReplacement,
  queueSourceReplacementPrefill,
  sourceLifecyclePresentation,
  withdrawnLifecycleSentence,
} from './sourceLifecyclePresentation';
import type { SourceLifecycleObservation } from './sourceLifecycleObservation';

function observation(
  state: SourceLifecycleObservation['state'],
  claimBasis: SourceLifecycleObservation['claimBasis'] = 'source-address'
): SourceLifecycleObservation {
  return {
    format: 'source-lifecycle-observation/1',
    sourceUrl: 'https://example.test/index.json',
    status: 'declared',
    state,
    observedAt: '2026-08-02T20:00:00.000Z',
    claimBasis,
    ...(state === 'replaced'
      ? { successorUrl: 'https://next.example.test/index.json?tenant=alpha' }
      : {}),
  };
}

beforeEach(() => sessionStorage.clear());

describe('source lifecycle presentation', () => {
  it('uses honest source-address wording for unverified plain claims', () => {
    expect(sourceLifecyclePresentation(observation('withdrawn'))).toEqual({
      label: 'Withdrawn',
      sentence:
        'The file at this source address says this source was withdrawn; copies people already saved stay on their devices.',
    });
  });

  it('uses publisher wording only for independently verified claims', () => {
    expect(withdrawnLifecycleSentence(observation('withdrawn', 'verified-publisher'))).toBe(
      'The publisher says this source was withdrawn; copies people already saved stay on their devices.'
    );
  });

  it('discloses that a replacement remains untrusted', () => {
    const result = sourceLifecyclePresentation(observation('replaced'));
    expect(result?.label).toBe('Replaced');
    expect(result?.sentence).toContain('the suggested address is not automatically trusted');
  });

  it('queues a replacement without placing it in the app URL and consumes it once', () => {
    const successor = 'https://next.example.test/index.json?tenant=alpha';
    const navigate = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(openSourceReplacement(successor, navigate)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/marketplace/sources?add=replacement');
    expect(window.location.href).not.toContain(encodeURIComponent(successor));
    expect(consumeSourceReplacementPrefill()).toBe(successor);
    expect(consumeSourceReplacementPrefill()).toBeNull();
  });

  it('rejects unsafe replacement prefill values', () => {
    expect(queueSourceReplacementPrefill('javascript:alert(1)')).toBe(false);
    sessionStorage.setItem(
      'cynario_source_replacement_prefill',
      'https://user@example.test/index.json'
    );
    expect(consumeSourceReplacementPrefill()).toBeNull();
  });
});
