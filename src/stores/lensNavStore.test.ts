/**
 * lensNavStore — the R4 hybrid's cross-subtree deep-link side-channel.
 * Pins: each action publishes `{ id, nonce }`, the nonce is STRICTLY
 * monotonic (module-level counter, never Date.now/Math.random) so a repeat
 * click on the same id still produces a distinguishable request, and the two
 * request streams (reveal-variable / open-computed) are independent.
 */
import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import {
  revealStateRequest,
  openComputedRequest,
  openScenarioDefaultsRequest,
  revealStateEntry,
  openComputedDefinition,
  openScenarioDefaults,
} from './lensNavStore';

describe('lensNavStore', () => {
  it('revealStateEntry publishes the id with a nonce', () => {
    revealStateEntry('score');
    const req = get(revealStateRequest);
    expect(req?.id).toBe('score');
    expect(typeof req?.nonce).toBe('number');
  });

  it('openComputedDefinition publishes the id with a nonce', () => {
    openComputedDefinition('dangerHigh');
    const req = get(openComputedRequest);
    expect(req?.id).toBe('dangerHigh');
    expect(typeof req?.nonce).toBe('number');
  });

  it('a repeat click on the SAME id still bumps the nonce (re-fires)', () => {
    revealStateEntry('score');
    const first = get(revealStateRequest)!.nonce;
    revealStateEntry('score');
    const second = get(revealStateRequest)!.nonce;
    expect(second).toBeGreaterThan(first);
  });

  it('the two state request streams are independent', () => {
    revealStateEntry('score');
    const revealNonce = get(revealStateRequest)!.nonce;
    openComputedDefinition('dangerHigh');
    // firing openComputedDefinition must not touch the reveal request
    expect(get(revealStateRequest)!.nonce).toBe(revealNonce);
    expect(get(openComputedRequest)!.id).toBe('dangerHigh');
  });

  it('publishes typed Style context without storing DOM values', () => {
    openScenarioDefaults('decision', 'scene-1');
    expect(get(openScenarioDefaultsRequest)).toEqual({
      mode: 'decision',
      originSceneId: 'scene-1',
      sourceKind: 'style-lens',
      nonce: expect.any(Number),
    });
  });

  it('re-fires repeated Scenario-default requests with a monotonic nonce', () => {
    openScenarioDefaults('decision', 'scene-1');
    const first = get(openScenarioDefaultsRequest)!.nonce;
    openScenarioDefaults('decision', 'scene-1');
    expect(get(openScenarioDefaultsRequest)!.nonce).toBeGreaterThan(first);
  });
});
