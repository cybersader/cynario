import { describe, it, expect } from 'vitest';
import {
  normalizeChannelTriple,
  scenarioThemeVars,
  scenarioThemeStyle,
  resolveScenarioTheme,
  coerceScenarioTheme,
  themeHasEffect,
  THEME_PRESETS,
  THEME_CONTRACT_VERSION,
  type ScenarioTheme,
} from './scenarioTheme';

describe('normalizeChannelTriple — the fail-closed colour boundary', () => {
  it('accepts a valid "r g b" channel triple', () => {
    expect(normalizeChannelTriple('13 150 233')).toBe('13 150 233');
    expect(normalizeChannelTriple('  0 0 0  ')).toBe('0 0 0');
    expect(normalizeChannelTriple('255 255 255')).toBe('255 255 255');
  });

  it('normalizes #hex (3- and 6-digit) to channels', () => {
    expect(normalizeChannelTriple('#000000')).toBe('0 0 0');
    expect(normalizeChannelTriple('#fff')).toBe('255 255 255');
    expect(normalizeChannelTriple('#0d96e9')).toBe('13 150 233');
  });

  it('DROPS out-of-range channels', () => {
    expect(normalizeChannelTriple('256 0 0')).toBeNull();
    expect(normalizeChannelTriple('999 999 999')).toBeNull();
  });

  it('DROPS anything that is not a bare colour value (injection vectors)', () => {
    const hostile = [
      'red; position: fixed; top: 0',
      'url(https://evil.example/x.png)',
      'expression(alert(1))',
      'var(--fg)',
      '13 150 233;',
      'rgb(13,150,233)',
      '13,150,233',
      '13 150 233 0.5',
      '<script>',
      '',
      '   ',
      'inherit',
    ];
    for (const h of hostile) expect(normalizeChannelTriple(h)).toBeNull();
  });

  it('DROPS non-string input', () => {
    expect(normalizeChannelTriple(undefined)).toBeNull();
    expect(normalizeChannelTriple(null)).toBeNull();
    expect(normalizeChannelTriple(123)).toBeNull();
    expect(normalizeChannelTriple({})).toBeNull();
  });
});

describe('scenarioThemeVars — resolution + fail-closed emission', () => {
  it('emits nothing for an empty / undefined theme (inherit app tokens)', () => {
    expect(scenarioThemeVars(undefined, 'light')).toEqual({});
    expect(scenarioThemeVars({}, 'dark')).toEqual({});
  });

  it('maps palette roles to the right CSS vars, per mode', () => {
    const t: ScenarioTheme = {
      light: { accent: '10 20 30', fg: '0 0 0' },
      dark: { accent: '200 200 200' },
    };
    expect(scenarioThemeVars(t, 'light')).toEqual({ '--accent': '10 20 30', '--fg': '0 0 0' });
    expect(scenarioThemeVars(t, 'dark')).toEqual({ '--accent': '200 200 200' });
  });

  it('maps font/radius/density enums to their token values', () => {
    const vars = scenarioThemeVars({ font: 'mono', radius: 'lg', density: 'compact' }, 'light');
    expect(vars['--font-scenario']).toContain('JetBrains Mono');
    expect(vars['--radius-scenario']).toBe('1rem');
    expect(vars['--pad-scenario']).toBe('0.75rem');
  });

  it('DROPS invalid palette values but keeps sibling valid ones', () => {
    const t: ScenarioTheme = {
      light: { accent: 'url(evil)', fg: '20 20 20', border: '300 0 0' },
    };
    expect(scenarioThemeVars(t, 'light')).toEqual({ '--fg': '20 20 20' });
  });

  it('DROPS invalid enum values (unknown font/radius/density)', () => {
    const t = { font: 'comic-sans', radius: 'huge', density: 'airy' } as unknown as ScenarioTheme;
    expect(scenarioThemeVars(t, 'light')).toEqual({});
  });
});

describe('resolveScenarioTheme — preset + override layering', () => {
  it('applies a named preset', () => {
    const vars = scenarioThemeVars({ preset: 'slate' }, 'light');
    expect(vars['--accent']).toBe('71 85 105');
    expect(vars['--radius-scenario']).toBe('0.75rem');
  });

  it('lets explicit fields WIN over the preset', () => {
    const resolved = resolveScenarioTheme({ preset: 'slate', radius: 'none' });
    expect(resolved.radius).toBe('none');
    // preset's font survives where not overridden
    expect(resolved.font).toBe('sans');
  });

  it('merges preset + explicit palette overrides', () => {
    const vars = scenarioThemeVars({ preset: 'slate', light: { fg: '1 1 1' } }, 'light');
    expect(vars['--accent']).toBe('71 85 105'); // from preset
    expect(vars['--fg']).toBe('1 1 1'); // explicit
  });

  it('ignores an unknown preset id', () => {
    expect(scenarioThemeVars({ preset: 'does-not-exist' }, 'light')).toEqual({});
  });

  it('every shipped preset resolves without throwing and stays fail-closed', () => {
    for (const p of THEME_PRESETS) {
      expect(() => scenarioThemeVars(p.theme, 'light')).not.toThrow();
      expect(() => scenarioThemeVars(p.theme, 'dark')).not.toThrow();
    }
  });
});

describe('scenarioThemeStyle — inline style serialization', () => {
  it('returns an empty string for no effect', () => {
    expect(scenarioThemeStyle(undefined, 'light')).toBe('');
  });

  it('serializes vars and appends font-family when a font is set', () => {
    const style = scenarioThemeStyle({ font: 'serif', light: { accent: '1 2 3' } }, 'light');
    expect(style).toContain('--accent: 1 2 3');
    expect(style).toContain('--font-scenario:');
    expect(style).toContain('font-family: var(--font-scenario)');
  });

  it('never emits a raw declaration from a hostile value', () => {
    const style = scenarioThemeStyle({ light: { accent: 'red; position: fixed' } }, 'light');
    expect(style).toBe('');
    expect(style).not.toContain('position');
  });
});

describe('coerceScenarioTheme — load-time validation & legacy migration', () => {
  it('coerces a legacy string preset id → { preset }', () => {
    expect(coerceScenarioTheme('warm')).toEqual({ v: THEME_CONTRACT_VERSION, preset: 'warm' });
  });

  it('drops a legacy string that is not a known preset', () => {
    expect(coerceScenarioTheme('bogus')).toBeUndefined();
  });

  it('keeps valid object fields and drops invalid ones', () => {
    const out = coerceScenarioTheme({
      preset: 'slate',
      font: 'mono',
      radius: 'nope',
      light: { accent: '1 2 3', fg: 'url(x)' },
      dark: 'not-an-object',
    });
    expect(out).toEqual({
      v: THEME_CONTRACT_VERSION,
      preset: 'slate',
      font: 'mono',
      light: { accent: '1 2 3' },
    });
  });

  it('returns undefined for null / non-object / all-invalid', () => {
    expect(coerceScenarioTheme(null)).toBeUndefined();
    expect(coerceScenarioTheme(undefined)).toBeUndefined();
    expect(coerceScenarioTheme(42)).toBeUndefined();
    expect(coerceScenarioTheme({ font: 'bad', light: { accent: 'evil()' } })).toBeUndefined();
  });

  it('is idempotent on already-clean specs', () => {
    const clean: ScenarioTheme = {
      v: 1,
      preset: 'slate',
      font: 'sans',
      light: { accent: '1 2 3' },
    };
    expect(coerceScenarioTheme(clean)).toEqual(clean);
  });
});

describe('themeHasEffect', () => {
  it('is false for empty and true for a real override', () => {
    expect(themeHasEffect(undefined)).toBe(false);
    expect(themeHasEffect({})).toBe(false);
    expect(themeHasEffect({ preset: 'default' })).toBe(false);
    expect(themeHasEffect({ preset: 'slate' })).toBe(true);
    expect(themeHasEffect({ font: 'serif' })).toBe(true);
  });
});
