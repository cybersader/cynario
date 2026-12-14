import { describe, expect, it } from 'vitest';
import {
  VIEW_SCENE_CAP,
  isSetAt,
  migrateComfortToViewCascade,
  normalizeViewCascade,
  overrideBelow,
  resolveChoiceTextSize,
  resolveViewValue,
  sceneKey,
  setViewValue,
  type ViewCascadeV1,
  type ViewTarget,
} from './viewCascade';

const scene = sceneKey('scenario-1', 'node-a');
const slide: ViewTarget = { type: 'slides', scene };
const decision: ViewTarget = { type: 'decision', scene: sceneKey('scenario-1', 'node-b') };

describe('View settings cascade', () => {
  it('uses built-in defaults when nothing is set (today’s behavior)', () => {
    const empty = normalizeViewCascade(undefined);
    expect(empty).toEqual({ v: 1 });
    expect(resolveViewValue(empty, 'textSize', slide)).toEqual({ value: 'standard', source: null });
    expect(resolveViewValue(empty, 'slideColors', slide).value).toBe('slide');
    expect(resolveViewValue(empty, 'slideSize', slide).value).toBe('fit');
    expect(resolveViewValue(empty, 'decisionSize', decision).value).toBe('normal');
  });

  it('resolves All scenes, then Scene type, then This Scene', () => {
    let c: ViewCascadeV1 = { v: 1 };
    c = setViewValue(c, 'textSize', 'large', 'all', slide);
    expect(resolveViewValue(c, 'textSize', decision)).toEqual({ value: 'large', source: 'all' });
    c = setViewValue(c, 'textSize', 'extra-large', 'type', slide);
    expect(resolveViewValue(c, 'textSize', slide)).toEqual({
      value: 'extra-large',
      source: 'type',
    });
    expect(resolveViewValue(c, 'textSize', decision).value).toBe('large');
    c = setViewValue(c, 'textSize', 'standard', 'scene', slide, 5);
    expect(resolveViewValue(c, 'textSize', slide)).toEqual({ value: 'standard', source: 'scene' });
    // Another slide in the same scenario keeps the type value.
    expect(
      resolveViewValue(c, 'textSize', { type: 'slides', scene: sceneKey('scenario-1', 'x') }).value
    ).toBe('extra-large');
    // Same scene id in another scenario does not inherit the override.
    expect(
      resolveViewValue(c, 'textSize', { type: 'slides', scene: sceneKey('other', 'node-a') }).value
    ).toBe('extra-large');
    expect(resolveViewValue(c, 'textSize', slide, 'all').value).toBe('large');
    expect(overrideBelow(c, 'textSize', slide, 'all')).toBe('scene');
    expect(overrideBelow(c, 'textSize', slide, 'scene')).toBeNull();
    expect(isSetAt(c, 'textSize', slide, 'type')).toBe(true);
  });

  it('Reset to default clears only that level and prunes empty levels', () => {
    let c = setViewValue({ v: 1 }, 'textSize', 'large', 'all', slide);
    c = setViewValue(c, 'textSize', 'extra-large', 'type', slide);
    c = setViewValue(c, 'decisionSize', 'fit-all', 'scene', decision, 1);
    c = setViewValue(c, 'textSize', undefined, 'type', slide);
    expect(c.slides).toBeUndefined();
    expect(resolveViewValue(c, 'textSize', slide).value).toBe('large');
    c = setViewValue(c, 'decisionSize', undefined, 'scene', decision);
    expect(c.scenes).toBeUndefined();
    // Choosing the default at All scenes clears it.
    c = setViewValue(c, 'textSize', 'standard', 'all', slide);
    expect(c).toEqual({ v: 1 });
  });

  it('round-trips through JSON and drops malformed values', () => {
    let c = setViewValue({ v: 1 }, 'slideColors', 'app', 'all', slide);
    c = setViewValue(c, 'slideSize', 'fit-all', 'scene', slide, 42);
    expect(normalizeViewCascade(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(
      normalizeViewCascade({
        v: 1,
        all: { textSize: 'huge', slideColors: 'app' },
        slides: 'bad',
        scenes: { k: { textSize: 'large' }, bad: { nope: 1 } },
      })
    ).toEqual({ v: 1, all: { slideColors: 'app' }, scenes: { k: { textSize: 'large', at: 0 } } });
    expect(normalizeViewCascade({ v: 2, all: { textSize: 'large' } })).toEqual({ v: 1 });
  });

  it('caps per-Scene overrides, keeping the most recently written', () => {
    let c: ViewCascadeV1 = { v: 1 };
    for (let i = 0; i < VIEW_SCENE_CAP + 25; i++) {
      c = setViewValue(c, 'textSize', 'large', 'scene', { type: 'slides', scene: `s${i}` }, i);
    }
    const keys = Object.keys(c.scenes ?? {});
    expect(keys).toHaveLength(VIEW_SCENE_CAP);
    expect(keys).toContain(`s${VIEW_SCENE_CAP + 24}`);
    expect(keys).not.toContain('s0');
  });

  describe('migration from per-type comfort values', () => {
    it('moves a shared Text size to All scenes', () => {
      expect(
        migrateComfortToViewCascade({
          v: 1,
          enabled: true,
          slides: { textSize: 'large' },
          decision: { textSize: 'large' },
        })
      ).toEqual({ v: 1, all: { textSize: 'large' } });
    });
    it('moves differing Text sizes to the type level', () => {
      expect(
        migrateComfortToViewCascade({
          v: 1,
          enabled: true,
          slides: { textSize: 'extra-large', layout: 'readable' },
          decision: { textSize: 'large', choiceLayout: 'cards' },
          slideColors: 'app',
        })
      ).toEqual({
        v: 1,
        all: { slideColors: 'app', slideSize: 'readable' },
        slides: { textSize: 'extra-large' },
        decision: { textSize: 'large' },
      });
    });
    it('migrates nothing from disabled, empty or malformed comfort', () => {
      expect(migrateComfortToViewCascade(undefined)).toEqual({ v: 1 });
      expect(migrateComfortToViewCascade({ v: 1, enabled: false })).toEqual({ v: 1 });
      expect(migrateComfortToViewCascade({ v: 1, enabled: true, room: 'reading' })).toEqual({
        v: 1,
      });
      expect(migrateComfortToViewCascade({ v: 1, enabled: true, slides: 'x' })).toEqual({ v: 1 });
    });
  });

  describe('choice buttons on a Slides Scene', () => {
    it('stay Standard when nothing is set (today’s behavior)', () => {
      expect(resolveChoiceTextSize({ v: 1 }, scene)).toEqual({ value: 'standard', source: null });
    });

    it('follow the Decision scenes Text size, not the slide Text size', () => {
      let c = setViewValue({ v: 1 }, 'textSize', 'large', 'type', slide);
      expect(resolveChoiceTextSize(c, scene).value).toBe('standard');
      c = setViewValue(c, 'textSize', 'extra-large', 'type', decision);
      expect(resolveChoiceTextSize(c, scene)).toEqual({ value: 'extra-large', source: 'type' });
      c = setViewValue(c, 'textSize', 'large', 'scene', slide);
      expect(resolveChoiceTextSize(c, scene).value).toBe('extra-large');
    });

    it('inherit All scenes through Decision scenes', () => {
      const c = setViewValue({ v: 1 }, 'textSize', 'large', 'all', slide);
      expect(resolveChoiceTextSize(c, scene)).toEqual({ value: 'large', source: 'all' });
    });

    it('use This Scene choice size over Decision scenes', () => {
      let c = setViewValue({ v: 1 }, 'textSize', 'extra-large', 'type', decision);
      c = setViewValue(c, 'choiceTextSize', 'large', 'scene', slide);
      expect(resolveChoiceTextSize(c, scene)).toEqual({ value: 'large', source: 'scene' });
      expect(resolveChoiceTextSize(c, scene, 'type').value).toBe('extra-large');
      expect(resolveChoiceTextSize(c, sceneKey('scenario-1', 'other')).value).toBe('extra-large');
      expect(normalizeViewCascade(JSON.parse(JSON.stringify(c)))).toEqual(c);
    });
  });
});
