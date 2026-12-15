/**
 * Left to right is the default flow (owner, 2026-08-18: "Left to right seems
 * fine... but still keep the other settings in there for experimental
 * purposes"), answering the older report that auto-layout "stacks everything
 * into a tall column".
 *
 * The engine is NOT part of this decision — ELK still does the routing, it just
 * flows the other way. The migration marker is deliberately separate from
 * `layoutPolicyVersion` for exactly that reason: reusing it would have reset
 * anyone who deliberately chose Dagre.
 */
import { describe, it, expect } from 'vitest';
import {
  LAYOUT_DIRECTION_POLICY_VERSION,
  normalizeLayoutDirection,
  normalizeLayoutEngine,
} from './settingsStore';

const CURRENT = LAYOUT_DIRECTION_POLICY_VERSION;

describe('the default', () => {
  it('is left to right when nothing is stored', () => {
    expect(normalizeLayoutDirection(undefined, undefined)).toBe('LR');
  });

  it('reaches sessions that already have the old default written to disk', () => {
    // The store persists the whole settings object on init, so every existing
    // session carries `TB`. Without the one-time migration the new default
    // would move nobody — including the author who asked for it.
    expect(normalizeLayoutDirection('TB', undefined)).toBe('LR');
    expect(normalizeLayoutDirection('TB', 0)).toBe('LR');
  });
});

describe('after the migration, the author is in charge', () => {
  it('keeps top to bottom when it was chosen under the current policy', () => {
    expect(normalizeLayoutDirection('TB', CURRENT)).toBe('TB');
  });

  it('keeps left to right too', () => {
    expect(normalizeLayoutDirection('LR', CURRENT)).toBe('LR');
  });

  it('falls back to the default for anything malformed', () => {
    for (const bad of ['sideways', 7, null, {}, 'lr']) {
      expect(normalizeLayoutDirection(bad, CURRENT)).toBe('LR');
    }
  });
});

describe('the engine is untouched by this decision', () => {
  it('does not reset a deliberate Dagre choice', () => {
    // Sharing `layoutPolicyVersion` would have done exactly that.
    expect(normalizeLayoutEngine('dagre', 2)).toBe('dagre');
  });
});
