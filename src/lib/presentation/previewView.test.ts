import { describe, expect, it } from 'vitest';
import {
  EMPTY_PREVIEW_VIEW,
  PREVIEW_SCREENS,
  effectivePreviewView,
  matchPlayerSettings,
  previewScreen,
  previewScreenScale,
  previewSlidesLayout,
  setPreviewValue,
} from './previewView';
import { normalizeViewCascade, sceneKey, type ViewCascadeV1 } from './viewCascade';
import { DECISION_FIT_FLOOR, searchDecisionFitScale } from './decisionFit';

const cascade: ViewCascadeV1 = normalizeViewCascade({
  v: 1,
  all: { slideSize: 'readable' },
  decision: { textSize: 'large' },
  scenes: { [sceneKey('s1', 'n1')]: { decisionSize: 'fit-all', at: 1 } },
});
const slides = { type: 'slides' as const, scene: sceneKey('s1', 'n0') };
const decision = { type: 'decision' as const, scene: sceneKey('s1', 'n1') };

describe('effectivePreviewView', () => {
  it("starts from what this browser's Player uses for the Scene", () => {
    const view = effectivePreviewView(EMPTY_PREVIEW_VIEW, cascade, slides);
    expect(view.slideSize).toBe('readable');
    expect(view.textSize).toBe('standard');
    expect(view.screen).toBeNull();
    expect(view.changed).toEqual([]);
    const d = effectivePreviewView(EMPTY_PREVIEW_VIEW, cascade, decision);
    expect(d.textSize).toBe('large');
    expect(d.decisionSize).toBe('fit-all');
  });

  it('inherits slide choice text independently from slide body text', () => {
    const inherited = effectivePreviewView(EMPTY_PREVIEW_VIEW, cascade, slides);
    expect(inherited.textSize).toBe('standard');
    expect(inherited.choiceTextSize).toBe('large');
    const sceneOverride = normalizeViewCascade({
      ...cascade,
      scenes: { [slides.scene]: { choiceTextSize: 'extra-large', at: 1 } },
    });
    expect(
      effectivePreviewView(
        setPreviewValue(EMPTY_PREVIEW_VIEW, 'textSize', 'large'),
        sceneOverride,
        slides
      ).choiceTextSize
    ).toBe('extra-large');
  });

  it('a Preview value wins and is reported as changed', () => {
    const next = setPreviewValue(EMPTY_PREVIEW_VIEW, 'slideSize', 'fit-all');
    const view = effectivePreviewView(next, cascade, slides);
    expect(view.slideSize).toBe('fit-all');
    expect(view.changed).toEqual(['slideSize']);
  });

  it('never mutates the View cascade or the previous Preview state', () => {
    const before = JSON.stringify(cascade);
    const base = { ...EMPTY_PREVIEW_VIEW, values: {} };
    const next = setPreviewValue(base, 'textSize', 'extra-large');
    effectivePreviewView(next, cascade, decision);
    matchPlayerSettings(next);
    expect(JSON.stringify(cascade)).toBe(before);
    expect(base.values).toEqual({});
    expect(next).not.toBe(base);
  });

  it('Match Player clears values and Appearance but keeps the screen', () => {
    const changed = {
      screen: 'projector' as const,
      appearance: 'dark' as const,
      values: { slideSize: 'fit-all' as const },
    };
    expect(matchPlayerSettings(changed)).toEqual({
      screen: 'projector',
      appearance: null,
      values: {},
    });
  });
});

describe('screens', () => {
  it('lists the presets authors present on', () => {
    expect(PREVIEW_SCREENS.map((s) => s.label)).toEqual([
      'Laptop 1920x1080',
      'Scaled laptop 1366x768',
      '1280x720 at 150%',
      'Projector 1920x1080',
      'Tablet',
      'Phone',
    ]);
    expect(previewScreen('scaled-laptop')).toMatchObject({ width: 1366, height: 657 });
    expect(previewScreen('projector')).toMatchObject({ width: 1920, height: 1080 });
    expect(previewScreen('pane')).toBeNull();
  });

  it('touch screens keep the slide shape, like the Player', () => {
    const fitAll = setPreviewValue(
      { ...EMPTY_PREVIEW_VIEW, screen: 'phone' },
      'slideSize',
      'fit-all'
    );
    expect(previewSlidesLayout(effectivePreviewView(fitAll, cascade, slides))).toBe('fit');
    const laptop = { ...fitAll, screen: 'laptop' as const };
    expect(previewSlidesLayout(effectivePreviewView(laptop, cascade, slides))).toBe('fit-all');
  });

  it('scales a screen down to fit the pane and never up', () => {
    expect(previewScreenScale({ width: 1366, height: 657 }, 683, 1000)).toBe(0.5);
    expect(previewScreenScale({ width: 393, height: 660 }, 2000, 2000)).toBe(1);
    expect(previewScreenScale({ width: 1920, height: 1080 }, 0, 0)).toBe(1);
  });
});

describe('searchDecisionFitScale (shared with the Player)', () => {
  async function run(contentHeight: number, screenHeight: number) {
    let scale = 1;
    const result = await searchDecisionFitScale({
      settle: async (s) => {
        scale = s;
        return true;
      },
      overflows: () => contentHeight * scale > screenHeight + 1,
    });
    return { result, scale };
  }
  it('keeps normal size when the Scene already fits', async () => {
    expect(await run(500, 657)).toEqual({ result: 1, scale: 1 });
  });
  it('shrinks to the largest scale that fits', async () => {
    const { result, scale } = await run(900, 657);
    expect(result).toBe(scale);
    expect(scale).toBeLessThan(1);
    expect(900 * scale).toBeLessThanOrEqual(658);
    expect(900 * (scale + 0.02)).toBeGreaterThan(657);
  });
  it('falls back to normal size below the floor', async () => {
    expect(await run(657 / (DECISION_FIT_FLOOR - 0.1), 657)).toEqual({ result: 1, scale: 1 });
  });
  it('stops when a newer search starts', async () => {
    const result = await searchDecisionFitScale({
      settle: async () => false,
      overflows: () => true,
    });
    expect(result).toBeNull();
  });
});
