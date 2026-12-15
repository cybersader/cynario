import { describe, expect, it } from 'vitest';
import type {
  ResolvedDecisionPresentation,
  ResolvedMediaPresentation,
  ResolvedPresentationField,
  ResolvedReadingPresentation,
} from './presentationSettings';
import {
  DECISION_PRESENTATION_WIDTH_CAPS,
  projectPresentationStyle,
  type PresentationStyleExtras,
} from './presentationStyle';

function field<T>(value: T): ResolvedPresentationField<T> {
  return { value, source: 'scene' };
}

const READING: ResolvedReadingPresentation = {
  width: field('wide'),
  textSize: field('default'),
  spacing: field('default'),
};

const MEDIA: ResolvedMediaPresentation = {
  fit: field('contain'),
  aspect: field('auto'),
  height: field('default'),
};

function resolved(
  width: 'narrow' | 'comfortable' | 'wide',
  density: 'compact' | 'relaxed',
  placement: 'docked' | 'after-content'
): ResolvedDecisionPresentation {
  return {
    mode: 'decision',
    width: { value: width, source: 'scene' },
    density: { value: density, source: 'scenario' },
    placement: { value: placement, source: 'user' },
  };
}

describe('presentation style projection', () => {
  it('projects the exact approved Decision width caps and compact spacing', () => {
    expect(DECISION_PRESENTATION_WIDTH_CAPS).toEqual({
      narrow: '34rem',
      comfortable: '42rem',
      wide: '54rem',
    });
    expect(projectPresentationStyle(resolved('narrow', 'compact', 'docked'))).toMatchObject({
      mode: 'decision',
      width: 'narrow',
      density: 'compact',
      placement: 'docked',
      trackMaxWidth: '34rem',
      trackPaddingBlock: '0.875rem',
      sectionGap: '0.75rem',
      controlGap: '0.5rem',
    });
  });

  it('uses a bounded wide track for Modes without v1 presentation vocabulary', () => {
    expect(projectPresentationStyle(null)).toMatchObject({
      mode: 'other',
      width: 'wide',
      density: 'relaxed',
      placement: 'after-content',
      trackMaxWidth: '54rem',
    });
  });

  it('emits only closed trusted CSS variable values', () => {
    expect(projectPresentationStyle(resolved('wide', 'relaxed', 'after-content')).style).toBe(
      '--cy-presentation-track-max:54rem;--cy-presentation-track-pad-block:1.5rem;--cy-presentation-section-gap:1.5rem;--cy-presentation-control-gap:0.75rem;--cy-presentation-reading-scale:1;--cy-presentation-reading-leading:1.75;--cy-presentation-media-fit:contain'
    );
  });

  // ABSENCE PRESERVES OLD BEHAVIOUR. With nothing authored, the reading tokens
  // are byte-identical to the prose defaults (scale 1, leading 1.75), media
  // keeps the whole frame, and NEITHER the aspect nor the height cap is emitted
  // at all — so no declaration can alter a layout that nobody asked to change.
  it('emits no media aspect or height cap until one is authored', () => {
    const style = projectPresentationStyle(resolved('wide', 'relaxed', 'after-content')).style;
    expect(style).not.toContain('--cy-presentation-media-aspect');
    expect(style).not.toContain('--cy-presentation-media-max-h');
  });

  it('never emits a zoom, a transform, or a root font size', () => {
    const style = projectPresentationStyle(resolved('narrow', 'compact', 'docked'), {
      reading: { ...READING, textSize: field('x-large') },
      media: { ...MEDIA, height: field('tall'), aspect: field('16:9') },
      availableMediaHeightPx: 800,
    }).style;
    for (const forbidden of ['zoom', 'transform', 'scale(', 'font-size', ':root']) {
      expect(style).not.toContain(forbidden);
    }
  });

  it('caps media height against the MEASURED available space, never the media', () => {
    const extras: PresentationStyleExtras = {
      reading: READING,
      media: { ...MEDIA, height: field('tall') },
    };
    // No measurement yet (0 = unknown) ⇒ no cap at all rather than a guess.
    expect(
      projectPresentationStyle(null, { ...extras, availableMediaHeightPx: 0 }).style
    ).not.toContain('--cy-presentation-media-max-h');
    expect(
      projectPresentationStyle(null, { ...extras, availableMediaHeightPx: 1000 }).style
    ).toContain('--cy-presentation-media-max-h:850px');
  });

  it('lets the Decision width win over the reading width in Decision Mode', () => {
    const extras: PresentationStyleExtras = {
      reading: { ...READING, width: field('narrow') },
      media: MEDIA,
    };
    expect(
      projectPresentationStyle(resolved('wide', 'relaxed', 'after-content'), extras).trackMaxWidth
    ).toBe('54rem');
    // Outside Decision Mode the reading width is the only width there is.
    expect(projectPresentationStyle(null, extras).trackMaxWidth).toBe('34rem');
  });
});
