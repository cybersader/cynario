import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { Scenario } from '@/types/scenario';
import { engineForScenario, resolveTextBindings } from './markup/parser';
import {
  createScenario,
  exportScenario,
  getScenario,
  inspectImport,
  saveScenario,
} from './storage';
import { validateScenario } from './validateScenario';
import { currentScenario, newScenario, save } from '@/stores/scenarioStore';
import { settings, updateSetting } from '@/stores/settingsStore';

function withMarkup(engine: 'legacy' | 'markdoc' | 'remark'): Scenario {
  const scenario = createScenario(`Authored with ${engine}`);
  return {
    ...scenario,
    settings: {
      ...scenario.settings,
      markup: { v: 1, engine },
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  settings.update((value) => ({ ...value, markupParser: 'legacy' }));
});

afterEach(() => {
  settings.update((value) => ({ ...value, markupParser: 'legacy' }));
  currentScenario.set(null);
});

describe('engineForScenario', () => {
  it('gives a declared scenario engine precedence over the browser picker', () => {
    expect(engineForScenario(withMarkup('markdoc'), 'remark')).toBe('markdoc');
  });

  it('passes the browser picker through for an unstamped legacy-era scenario', () => {
    expect(engineForScenario(createScenario('Unstamped'), 'remark')).toBe('remark');
  });
});

describe('scenario markup persistence', () => {
  it('stamps Builder saves with the active engine at the single store save seam', () => {
    settings.update((value) => ({ ...value, markupParser: 'markdoc' }));
    const scenario = newScenario('Builder-authored');
    expect(scenario.settings?.markup).toBeUndefined();

    expect(save()).toBe(true);
    expect(get(currentScenario)?.settings?.markup).toEqual({ v: 1, engine: 'markdoc' });
    expect(getScenario(scenario.id)?.settings?.markup).toEqual({ v: 1, engine: 'markdoc' });
  });

  it('does not stamp the generic storage seam used by imports', () => {
    const scenario = createScenario('Imported legacy-era content');
    expect(saveScenario(scenario).scenario.settings?.markup).toBeUndefined();
    expect(getScenario(scenario.id)?.settings?.markup).toBeUndefined();
  });

  it('preserves the declaration through export, import inspection, and save', () => {
    const exported = exportScenario(withMarkup('remark'));
    const inspection = inspectImport(exported);
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) throw new Error(inspection.detail);

    expect(inspection.scenario.settings?.markup).toEqual({ v: 1, engine: 'remark' });
    const saved = saveScenario(inspection.scenario).scenario;
    expect(getScenario(saved.id)?.settings?.markup).toEqual({ v: 1, engine: 'remark' });
    expect(JSON.parse(exportScenario(saved)).scenario.settings.markup).toEqual({
      v: 1,
      engine: 'remark',
    });
  });
});

describe('scenario markup validation', () => {
  it('keeps legacy files without a declaration valid', () => {
    expect(validateScenario(createScenario('Legacy')).ok).toBe(true);
  });

  it.each([
    ['unknown version', { v: 2, engine: 'markdoc' }],
    ['unknown engine', { v: 1, engine: 'liquid' }],
    ['non-object stamp', 'markdoc'],
    ['unknown key', { v: 1, engine: 'markdoc', execute: true }],
  ])('rejects a corrupt declaration: %s', (_label, markup) => {
    const scenario = createScenario('Corrupt stamp');
    const settingsRecord = scenario.settings as unknown as Record<string, unknown>;
    settingsRecord.markup = markup;
    const result = validateScenario(scenario);
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('settings.markup');
  });
});

describe('review repairs (2026-08-08)', () => {
  it('save PRESERVES an existing declaration instead of clobbering it', () => {
    // Measured before the repair: opening a markdoc-stamped scenario with the
    // browser on legacy and saving rewrote the stamp to legacy without
    // converting the content, so its bindings rendered blank afterwards.
    updateSetting('markupParser', 'legacy');
    newScenario('stamped');
    currentScenario.update((s) =>
      s ? { ...s, settings: { ...s.settings, markup: { v: 1, engine: 'markdoc' } } } : s
    );
    save();
    expect(get(currentScenario)?.settings?.markup).toEqual({ v: 1, engine: 'markdoc' });
  });

  it('save does not stamp a malformed browser engine into the file', () => {
    // localStorage is untrusted: a corrupt markupParser was measured stamping
    // engine "__proto__" into a file that then failed its own import gate.
    settings.update((s) => ({ ...s, markupParser: '__proto__' as never }));
    newScenario('unstamped');
    save();
    expect(get(currentScenario)?.settings?.markup).toBeUndefined();
    updateSetting('markupParser', 'legacy');
  });

  it('resolveTextBindings resolves markdoc bindings and filters in text position', () => {
    const ctx = { vars: { score: 92, name: 'riley' } } as never;
    expect(resolveTextBindings('markdoc', 'Score {% $score %}', ctx)).toBe('Score 92');
    expect(resolveTextBindings('markdoc', 'Hi {% upper($name) %}', ctx)).toBe('Hi RILEY');
    // Unreadable stays verbatim — visible, never guessed.
    expect(resolveTextBindings('markdoc', 'Raw {% nonsense!! %}', ctx)).toBe(
      'Raw {% nonsense!! %}'
    );
    // Markdown structure is untouched (SlidesView needs source, not HTML).
    expect(resolveTextBindings('markdoc', '# Slide\n\n- {% $score %}', ctx)).toBe(
      '# Slide\n\n- 92'
    );
    // legacy text delegates to applyTemplate, unchanged.
    expect(resolveTextBindings('legacy', 'Score {{ score }}', ctx)).toBe('Score 92');
  });
});
