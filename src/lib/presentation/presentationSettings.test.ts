import { describe, expect, it } from 'vitest';
import {
  PRESENTATION_PRESETS,
  PRODUCT_DECISION_PRESENTATION,
  PRODUCT_READING_PRESENTATION,
  applyParticipantComfortPatch,
  applyPresentationOperationPatch,
  applyPresentationPreset,
  getPresentationPreset,
  presentationPresetPatches,
  resolveMediaPresentation,
  resolveReadingPresentation,
  normalizeParticipantComfort,
  participantComfortProblem,
  DEFAULT_SLIDES_DISPLAY_LAYOUT,
  resolveSlidesDisplayLayout,
  resolveDecisionChoiceLayout,
  normalizePresentationByMode,
  presentationByModeProblem,
  resolvePresentationForMode,
} from './presentationSettings';

describe('Decision presentation resolution', () => {
  it('uses the product defaults when every authored/browser layer is absent', () => {
    expect(resolvePresentationForMode({ mode: 'decision' })).toEqual({
      mode: 'decision',
      width: { value: PRODUCT_DECISION_PRESENTATION.width, source: 'product' },
      density: { value: PRODUCT_DECISION_PRESENTATION.density, source: 'product' },
      placement: { value: PRODUCT_DECISION_PRESENTATION.placement, source: 'product' },
    });
  });

  it('resolves product → user → Scenario → Scene independently per field', () => {
    expect(
      resolvePresentationForMode({
        mode: 'decision',
        userDefaults: { decision: { v: 1, width: 'narrow', density: 'compact' } },
        scenarioDefaults: {
          decision: { v: 1, width: 'wide', placement: 'docked' },
        },
        sceneOverrides: { decision: { v: 1, density: 'relaxed' } },
      })
    ).toEqual({
      mode: 'decision',
      width: { value: 'wide', source: 'scenario' },
      density: { value: 'relaxed', source: 'scene' },
      placement: { value: 'docked', source: 'scenario' },
    });
  });

  it('uses legacy ScenarioTheme density only when no explicit presentation density exists', () => {
    expect(
      resolvePresentationForMode({ mode: 'decision', legacyTheme: { density: 'compact' } })?.density
    ).toEqual({ value: 'compact', source: 'legacy-theme' });
    expect(
      resolvePresentationForMode({ mode: 'decision', legacyTheme: { density: 'cozy' } })?.density
    ).toEqual({ value: 'relaxed', source: 'legacy-theme' });
    expect(
      resolvePresentationForMode({
        mode: 'decision',
        userDefaults: { decision: { v: 1, density: 'relaxed' } },
        legacyTheme: { density: 'compact' },
      })?.density
    ).toEqual({ value: 'relaxed', source: 'user' });
  });

  it('applies opt-in participant comfort to width/density only', () => {
    expect(
      resolvePresentationForMode({
        mode: 'decision',
        scenarioDefaults: {
          decision: { v: 1, width: 'narrow', density: 'compact', placement: 'docked' },
        },
        participantComfort: {
          v: 1,
          enabled: true,
          decision: { width: 'wide', density: 'relaxed' },
        },
      })
    ).toEqual({
      mode: 'decision',
      width: { value: 'wide', source: 'participant' },
      density: { value: 'relaxed', source: 'participant' },
      placement: { value: 'docked', source: 'scenario' },
    });
  });

  it('fails closed for unsupported active Modes', () => {
    expect(resolvePresentationForMode({ mode: 'slides' })).toBeNull();
    expect(resolvePresentationForMode({ mode: 'unknown' })).toBeNull();
  });
});

describe('presentation normalization and patching', () => {
  it.each([
    { decision: { v: 2, width: 'wide' } },
    { slides: { v: 1, width: 'wide' } },
    { decision: { v: 1, width: 'full' } },
    { decision: { v: 1, choiceStyle: 'cards' } },
    { decision: { v: 1, fullBackground: true } },
    { decision: { v: 1, placement: 'floating' } },
  ])('drops malformed or expanded data %#', (value) => {
    expect(presentationByModeProblem(value)).not.toBeNull();
    expect(normalizePresentationByMode(value)).toBeUndefined();
  });

  it('prunes valid empty Mode/root objects', () => {
    expect(normalizePresentationByMode({})).toBeUndefined();
    expect(normalizePresentationByMode({ decision: { v: 1 } })).toBeUndefined();
  });

  it('uses null as field removal and prunes the final empty container', () => {
    const initial = {
      decision: { v: 1 as const, width: 'wide' as const, density: 'compact' as const },
    };
    expect(
      applyPresentationOperationPatch(initial, {
        mode: 'decision',
        updates: { width: null },
      })
    ).toEqual({ decision: { v: 1, density: 'compact' } });
    expect(
      applyPresentationOperationPatch(
        { decision: { v: 1, width: 'wide' } },
        { mode: 'decision', updates: { width: null } }
      )
    ).toBeUndefined();
  });

  it('fails malformed participant comfort closed to disabled', () => {
    expect(
      normalizeParticipantComfort({
        v: 1,
        enabled: true,
        decision: { width: 'wide', placement: 'docked' },
      })
    ).toEqual({ v: 1, enabled: false });
    expect(normalizeParticipantComfort({ v: 9, enabled: true })).toEqual({
      v: 1,
      enabled: false,
    });
  });

  it('patches participant comfort one field at a time and prunes the final reset', () => {
    const width = applyParticipantComfortPatch(undefined, { width: 'narrow' });
    expect(width).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'narrow' },
    });

    const both = applyParticipantComfortPatch(width, { density: 'compact' });
    expect(both).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'narrow', density: 'compact' },
    });
    expect(applyParticipantComfortPatch(both, { width: null })).toEqual({
      v: 1,
      enabled: true,
      decision: { density: 'compact' },
    });
    expect(applyParticipantComfortPatch(both, { width: null, density: null })).toEqual({
      v: 1,
      enabled: false,
    });
  });

  it('defaults Slides to Fit, keeps Readable opt-in, and resets Slides and Decision independently', () => {
    expect(normalizeParticipantComfort(undefined)).toEqual({ v: 1, enabled: false });
    expect(DEFAULT_SLIDES_DISPLAY_LAYOUT).toBe('fit');
    expect(resolveSlidesDisplayLayout(undefined)).toBe('fit');
    expect(resolveSlidesDisplayLayout({ v: 1, enabled: false })).toBe('fit');
    expect(resolveSlidesDisplayLayout({ v: 1, enabled: true, decision: { width: 'wide' } })).toBe(
      'fit'
    );
    // Earlier explicit Fit saves stay valid and still resolve to Fit.
    expect(resolveSlidesDisplayLayout({ v: 1, enabled: true, slides: { layout: 'fit' } })).toBe(
      'fit'
    );
    expect(applyParticipantComfortPatch(undefined, { slidesLayout: 'fit' })).toEqual({
      v: 1,
      enabled: false,
    });

    const readable = applyParticipantComfortPatch(undefined, { slidesLayout: 'readable' });
    expect(readable).toEqual({ v: 1, enabled: true, slides: { layout: 'readable' } });
    expect(resolveSlidesDisplayLayout(readable)).toBe('readable');
    expect(normalizeParticipantComfort(readable)).toEqual(readable);
    const both = applyParticipantComfortPatch(readable, { width: 'wide' });
    expect(applyParticipantComfortPatch(both, { width: null })).toEqual(readable);
    expect(applyParticipantComfortPatch(both, { slidesLayout: 'fit' })).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'wide' },
    });
    expect(applyParticipantComfortPatch(readable, { slidesLayout: null })).toEqual({
      v: 1,
      enabled: false,
    });
    // A dormant saved Readable is not a hidden source.
    expect(resolveSlidesDisplayLayout({ ...readable, enabled: false })).toBe('fit');
    expect(
      applyParticipantComfortPatch({ ...readable, enabled: false }, { width: 'narrow' })
    ).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'narrow' },
    });
    expect(
      resolvePresentationForMode({ mode: 'decision', participantComfort: readable })?.width.source
    ).toBe('product');
    // The authored contract still refuses this viewer-only field.
    expect(presentationByModeProblem({ slides: { layout: 'fit' } })).not.toBeNull();
  });

  it('saves Fit all as an explicit opt-in and keeps older saved values valid', () => {
    const fitAll = applyParticipantComfortPatch(undefined, { slidesLayout: 'fit-all' });
    expect(fitAll).toEqual({ v: 1, enabled: true, slides: { layout: 'fit-all' } });
    expect(normalizeParticipantComfort(fitAll)).toEqual(fitAll);
    expect(normalizeParticipantComfort(JSON.parse(JSON.stringify(fitAll)))).toEqual(fitAll);
    expect(resolveSlidesDisplayLayout(fitAll)).toBe('fit-all');
    // Switching between explicit choices keeps one value.
    expect(applyParticipantComfortPatch(fitAll, { slidesLayout: 'readable' })).toEqual({
      v: 1,
      enabled: true,
      slides: { layout: 'readable' },
    });
    expect(applyParticipantComfortPatch(fitAll, { slidesLayout: 'fit' })).toEqual({
      v: 1,
      enabled: false,
    });
    // Other edits keep the saved Fit all.
    expect(applyParticipantComfortPatch(fitAll, { width: 'wide' })).toEqual({
      v: 1,
      enabled: true,
      decision: { width: 'wide' },
      slides: { layout: 'fit-all' },
    });
    // Dormant Fit all is not a hidden source.
    expect(resolveSlidesDisplayLayout({ ...fitAll, enabled: false })).toBe('fit');
    // Older saved values still validate.
    for (const layout of ['fit', 'readable', 'fit-all']) {
      expect(participantComfortProblem({ v: 1, enabled: true, slides: { layout } })).toBeNull();
    }
    // Unknown values fail closed to the default.
    expect(
      participantComfortProblem({ v: 1, enabled: true, slides: { layout: 'fitall' } })
    ).toMatch(/slides.layout/);
    expect(resolveSlidesDisplayLayout({ v: 1, enabled: true, slides: { layout: 'shrink' } })).toBe(
      'fit'
    );
  });

  it.each([{ layout: 'cover' }, { layout: 'fit', width: 'wide' }, true, 'fit'])(
    'fails malformed Slides comfort closed: %j',
    (slides) => {
      expect(normalizeParticipantComfort({ v: 1, enabled: true, slides })).toEqual({
        v: 1,
        enabled: false,
      });
    }
  );

  it('normalizes stored Readable and legacy Fit but prunes empty Slides objects', () => {
    for (const layout of ['readable', 'fit'] as const) {
      expect(normalizeParticipantComfort({ v: 1, enabled: true, slides: { layout } })).toEqual({
        v: 1,
        enabled: true,
        slides: { layout },
      });
    }
    expect(normalizeParticipantComfort({ v: 1, enabled: true, slides: {} })).toEqual({
      v: 1,
      enabled: true,
    });
  });

  it('starts clean when a disabled value carries dormant overrides', () => {
    expect(
      applyParticipantComfortPatch(
        {
          v: 1,
          enabled: false,
          decision: { width: 'wide', density: 'relaxed' },
        },
        { density: 'compact' }
      )
    ).toEqual({
      v: 1,
      enabled: true,
      decision: { density: 'compact' },
    });
  });
});

describe('browser-local choice layout', () => {
  it('keeps List as default and ignores dormant Cards', () => {
    expect(resolveDecisionChoiceLayout(undefined)).toBe('list');
    expect(resolveDecisionChoiceLayout({ v: 1, enabled: true, decision: { width: 'wide' } })).toBe(
      'list'
    );
    expect(
      resolveDecisionChoiceLayout({ v: 1, enabled: false, decision: { choiceLayout: 'cards' } })
    ).toBe('list');
  });

  it('normalizes Cards and resets List without clearing width, density, or Slides', () => {
    const other = applyParticipantComfortPatch(undefined, {
      width: 'wide',
      density: 'compact',
      slidesLayout: 'readable',
    });
    const cards = applyParticipantComfortPatch(other, { choiceLayout: 'cards' });
    expect(resolveDecisionChoiceLayout(cards)).toBe('cards');
    expect(normalizeParticipantComfort(cards)).toEqual(cards);
    expect(applyParticipantComfortPatch(cards, { choiceLayout: 'list' })).toEqual(other);
    expect(
      applyParticipantComfortPatch(
        applyParticipantComfortPatch(undefined, { choiceLayout: 'cards' }),
        { choiceLayout: null }
      )
    ).toEqual({ v: 1, enabled: false });
  });

  it('rejects malformed browser values and refuses layout in authored data', () => {
    expect(
      normalizeParticipantComfort({ v: 1, enabled: true, decision: { choiceLayout: 'shuffle' } })
    ).toEqual({ v: 1, enabled: false });
    expect(presentationByModeProblem({ decision: { v: 1, choiceLayout: 'cards' } })).not.toBeNull();
  });
});

describe('Reading and Media presentation', () => {
  it('resolves every aspect through the same cascade, field by field', () => {
    expect(
      resolveReadingPresentation({
        userDefaults: { reading: { v: 1, textSize: 'large' } },
        scenarioDefaults: { reading: { v: 1, width: 'narrow' } },
        sceneOverrides: { reading: { v: 1, spacing: 'loose' } },
      })
    ).toEqual({
      width: { value: 'narrow', source: 'scenario' },
      textSize: { value: 'large', source: 'user' },
      spacing: { value: 'loose', source: 'scene' },
    });
  });

  it('falls back to product values that reproduce the pre-existing layout', () => {
    expect(resolveReadingPresentation({})).toEqual({
      width: { value: PRODUCT_READING_PRESENTATION.width, source: 'product' },
      textSize: { value: PRODUCT_READING_PRESENTATION.textSize, source: 'product' },
      spacing: { value: PRODUCT_READING_PRESENTATION.spacing, source: 'product' },
    });
    expect(resolveMediaPresentation({})).toEqual({
      fit: { value: 'contain', source: 'product' },
      aspect: { value: 'auto', source: 'product' },
      height: { value: 'default', source: 'product' },
    });
  });

  it('patches one aspect without disturbing the others', () => {
    const base = {
      decision: { v: 1 as const, width: 'wide' as const },
      reading: { v: 1 as const, spacing: 'loose' as const },
    };
    const patched = applyPresentationOperationPatch(base, {
      mode: 'media',
      updates: { fit: 'cover' },
    });
    expect(patched).toEqual({
      decision: { v: 1, width: 'wide' },
      reading: { v: 1, spacing: 'loose' },
      media: { v: 1, fit: 'cover' },
    });
    expect(
      applyPresentationOperationPatch(patched, { mode: 'media', updates: { fit: null } })
    ).toEqual(base);
  });

  it('rejects an unknown value in any aspect', () => {
    expect(presentationByModeProblem({ reading: { v: 1, width: 'enormous' } })).not.toBeNull();
    expect(presentationByModeProblem({ media: { v: 1, fit: 'stretch' } })).not.toBeNull();
    expect(presentationByModeProblem({ media: { v: 1, aspect: '16:10' } })).not.toBeNull();
    expect(
      presentationByModeProblem({
        reading: { v: 1, width: 'full' },
        media: { v: 1, height: 'tall' },
      })
    ).toBeNull();
  });
});

describe('presentation presets', () => {
  it('stamps concrete field values and stores no preset identifier', () => {
    for (const preset of PRESENTATION_PRESETS) {
      const stamped = applyPresentationPreset(undefined, preset);
      // No mutable preset identifier is stored anywhere in the result: the
      // container holds the three aspects and nothing else, and the schema
      // guard rejects any key it does not know.
      expect(Object.keys(stamped ?? {}).sort()).toEqual(['decision', 'media', 'reading']);
      expect(presentationByModeProblem(stamped)).toBeNull();
      expect(presentationByModeProblem({ ...stamped, preset: preset.id })).not.toBeNull();
      // Concrete values, so a later edit to the preset table can never reach
      // back into an already-saved Scenario.
      expect(stamped?.decision).toMatchObject({ v: 1, ...preset.stamp.decision });
      expect(stamped?.reading).toMatchObject({ v: 1, ...preset.stamp.reading });
      expect(stamped?.media).toMatchObject({ v: 1, ...preset.stamp.media });
    }
  });

  it('never stamps a crop — a preset may change size, not what is visible', () => {
    for (const preset of PRESENTATION_PRESETS) {
      expect(preset.stamp.media.fit).toBe('contain');
    }
  });

  it('emits one ordinary patch per aspect rather than a new operation kind', () => {
    const preset = getPresentationPreset('reading')!;
    expect(presentationPresetPatches(preset).map((patch) => patch.mode)).toEqual([
      'decision',
      'reading',
      'media',
    ]);
    expect(getPresentationPreset('not-a-preset')).toBeNull();
  });
});
