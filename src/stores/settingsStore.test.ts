/**
 * settingsStore — onboarding-tour seen-state helpers (dd-2026-07-11 §6): a
 * per-tour, per-version map (`seenTours`), same `dismissWarning` persistence
 * idiom. Isolated, direct coverage of `hasSeenTour`/`markTourSeen` — the
 * tourStore's own tests exercise them through the run-state machine instead.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import {
  hasSeenTour,
  markTourSeen,
  resetSeenTours,
  settings,
  updateSetting,
  normalizeAutoLoadRemoteVideos,
  normalizeLayoutEngine,
  LIVE_PREVIEW_POLICY_VERSION,
  normalizeConnectionMode,
  resetSettings,
} from './settingsStore';

beforeEach(() => {
  localStorage.clear();
  resetSeenTours();
  updateSetting('autoLoadRemoteVideos', null);
});

describe('hasSeenTour / markTourSeen', () => {
  it('is unseen by default', () => {
    expect(hasSeenTour('builder-first-run', 1)).toBe(false);
  });

  it('marking seen at a version satisfies hasSeenTour at that version and below', () => {
    markTourSeen('builder-first-run', 2);
    expect(hasSeenTour('builder-first-run', 1)).toBe(true);
    expect(hasSeenTour('builder-first-run', 2)).toBe(true);
  });

  it('does NOT satisfy a higher version (a reworked loop re-offers once)', () => {
    markTourSeen('builder-first-run', 1);
    expect(hasSeenTour('builder-first-run', 2)).toBe(false);
  });

  it('marking a lower version after a higher one never regresses the stored highest', () => {
    markTourSeen('builder-first-run', 3);
    markTourSeen('builder-first-run', 1);
    expect(hasSeenTour('builder-first-run', 3)).toBe(true);
  });

  it('tracks multiple tours independently', () => {
    markTourSeen('builder-first-run', 1);
    expect(hasSeenTour('video-first-scene', 1)).toBe(false);
  });

  it('persists to the cynario_settings localStorage blob', () => {
    markTourSeen('builder-first-run', 1);
    const raw = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    expect(raw.seenTours['builder-first-run']).toBe(1);
  });

  it('resetSeenTours clears every entry', () => {
    markTourSeen('builder-first-run', 1);
    markTourSeen('video-first-scene', 1);
    resetSeenTours();
    expect(hasSeenTour('builder-first-run', 1)).toBe(false);
    expect(hasSeenTour('video-first-scene', 1)).toBe(false);
  });
});

describe('remote video loading preference', () => {
  it('defaults to unanswered', () => {
    expect(get(settings).autoLoadRemoteVideos).toBeNull();
  });

  it.each([true, false])('persists an explicit %s answer', (value) => {
    updateSetting('autoLoadRemoteVideos', value);
    expect(get(settings).autoLoadRemoteVideos).toBe(value);
    const raw = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    expect(raw.autoLoadRemoteVideos).toBe(value);
  });

  it.each([undefined, 'false', 0, {}, []])('normalizes malformed %j to unanswered', (value) => {
    expect(normalizeAutoLoadRemoteVideos(value)).toBeNull();
  });
});

describe('Narrative Map layout default', () => {
  it('defaults new and pre-policy settings to ELK while preserving later explicit choices', () => {
    expect(normalizeLayoutEngine(undefined, undefined)).toBe('elk');
    expect(normalizeLayoutEngine('dagre', 1)).toBe('elk');
    expect(normalizeLayoutEngine('dagre', 2)).toBe('dagre');
    expect(normalizeLayoutEngine('elk', 2)).toBe('elk');
    expect(normalizeLayoutEngine('unknown', 2)).toBe('elk');
  });
});

describe('graduated settings defaults', () => {
  it('enables live preview and nested condition groups while keeping Lens experimental', () => {
    resetSettings();
    expect(get(settings)).toMatchObject({
      livePreview: true,
      conditionGroups: true,
      lensPreview: false,
    });
  });
});

describe('connection mode migration', () => {
  it.each(['bottom-pills', 'right-handles', 'click-to-connect', undefined, 'unknown'])(
    'normalizes persisted %j to click-to-connect',
    (value) => {
      expect(normalizeConnectionMode(value)).toBe('click-to-connect');
    }
  );

  it('loads and silently rewrites an old persisted mode without changing graduated choices', async () => {
    // `livePreviewPolicyVersion` marks this as a CURRENT-era session, so live
    // preview's own one-time graduation has already happened and the author's
    // `false` is a real choice. Without it the session would be Lab-era and
    // live preview would graduate — covered separately in the policy tests.
    localStorage.setItem(
      'cynario_settings',
      JSON.stringify({
        connectionMode: 'right-handles',
        livePreview: false,
        livePreviewPolicyVersion: LIVE_PREVIEW_POLICY_VERSION,
        conditionGroups: false,
      })
    );
    vi.resetModules();

    const freshModule = await import('./settingsStore');
    expect(get(freshModule.settings)).toMatchObject({
      connectionMode: 'click-to-connect',
      livePreview: false,
      conditionGroups: false,
      lensPreview: false,
    });
    expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}')).toMatchObject({
      connectionMode: 'click-to-connect',
      livePreview: false,
      conditionGroups: false,
    });
  });
});

describe('Lens preview persistence', () => {
  it.each([true, false])(
    'restores an explicit %s opt-in value after a fresh load',
    async (enabled) => {
      updateSetting('lensPreview', enabled);
      expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').lensPreview).toBe(
        enabled
      );
      vi.resetModules();
      const freshModule = await import('./settingsStore');
      expect(get(freshModule.settings).lensPreview).toBe(enabled);
      updateSetting('lensPreview', false);
    }
  );
});

describe('onboardingHints default', () => {
  it('defaults on (the persistent empty-state floor ships enabled)', () => {
    expect(get(settings).onboardingHints).toBe(true);
  });
});

describe('chipOverflowMode (narrow Explorer rail A/B, owner decision 2026-08-10)', () => {
  it('defaults to two-line wrap (owner pick 2026-08-10 after live comparison)', () => {
    expect(get(settings).chipOverflowMode).toBe('wrap');
  });

  it('persists the two-line wrapping alternative', () => {
    updateSetting('chipOverflowMode', 'wrap');
    expect(get(settings).chipOverflowMode).toBe('wrap');
    const raw = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    expect(raw.chipOverflowMode).toBe('wrap');
  });
});

describe('mobileLandingVariant (mobile beginning-page A/B, dd-2026-07-12)', () => {
  it('defaults to "a" (Notebook)', () => {
    expect(get(settings).mobileLandingVariant).toBe('a');
  });

  it('updateSetting flips the variant and persists it', () => {
    updateSetting('mobileLandingVariant', 'b');
    expect(get(settings).mobileLandingVariant).toBe('b');
    const raw = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    expect(raw.mobileLandingVariant).toBe('b');
  });
});
