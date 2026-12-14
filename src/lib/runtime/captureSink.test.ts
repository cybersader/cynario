import { describe, it, expect } from 'vitest';
import {
  coerceCapturedText,
  coerceCapturedNumber,
  coerceCapturedEnum,
  coerceCapturedList,
  coerceCapturedBoolean,
  MAX_TEXT_LEN,
} from './captureSink';

// Hostile-input checklist for the player-input capture sink (security pass C7,
// dd-2026-06-25-logic-engine-security §2). The XSS escape is render.ts's job;
// this sink defends resource/DoS (length) and display-spoof (control/bidi/ZW).

const ch = (code: number) => String.fromCodePoint(code);

describe('coerceCapturedText — free-text capture sink', () => {
  it('length-caps a multi-MB paste to MAX_TEXT_LEN', () => {
    const huge = 'a'.repeat(5_000_000);
    expect(coerceCapturedText(huge).length).toBe(MAX_TEXT_LEN);
  });

  it('strips control, bidi-override, zero-width and BOM characters', () => {
    const nasty = `a${ch(0x0000)}b${ch(0x202e)}c${ch(0x200b)}d${ch(0xfeff)}e${ch(0x009f)}f`;
    expect(coerceCapturedText(nasty)).toBe('abcdef');
  });

  it('keeps tab, newline and ordinary text', () => {
    expect(coerceCapturedText('  hi\tthere\n  ')).toBe('hi\tthere');
  });

  it('NFC-normalizes equivalent sequences', () => {
    // "é" as e + combining acute (NFD) should fold to the single NFC codepoint.
    const nfd = `e${ch(0x0301)}`;
    expect(coerceCapturedText(nfd)).toBe('é');
  });

  it('does NOT mangle markup chars — escaping is the binding sink’s job', () => {
    // The sink preserves these as text; render.ts HTML-escapes at output.
    const payload = '<img src=x onerror=alert(1)>';
    expect(coerceCapturedText(payload)).toBe(payload);
  });
});

describe('coerceCapturedNumber — number capture sink (fail closed)', () => {
  it('rejects empty / non-finite / out-of-range, never stores NaN/Infinity', () => {
    expect('error' in coerceCapturedNumber('')).toBe(true);
    expect('error' in coerceCapturedNumber('NaN')).toBe(true);
    expect('error' in coerceCapturedNumber('Infinity')).toBe(true);
    expect('error' in coerceCapturedNumber('1e400')).toBe(true); // → Infinity
    expect('error' in coerceCapturedNumber('not a number')).toBe(true);
  });

  it('accepts a finite number with surrounding whitespace', () => {
    expect(coerceCapturedNumber('  12  ')).toEqual({ value: 12 });
  });

  it('enforces min/max bounds', () => {
    expect(coerceCapturedNumber('5', 3, 10)).toEqual({ value: 5 });
    expect('error' in coerceCapturedNumber('2', 3, 10)).toBe(true);
    expect('error' in coerceCapturedNumber('11', 3, 10)).toBe(true);
  });
});

describe('coerceCapturedEnum — one-of capture sink (fail closed)', () => {
  const opts = ['low', 'medium', 'high'];

  it('accepts only an exact member of options', () => {
    expect(coerceCapturedEnum('medium', opts)).toEqual({ value: 'medium' });
  });

  it('rejects a value outside the set, the empty string, and a forged payload', () => {
    expect('error' in coerceCapturedEnum('', opts)).toBe(true);
    expect('error' in coerceCapturedEnum('critical', opts)).toBe(true);
    expect('error' in coerceCapturedEnum('MEDIUM', opts)).toBe(true); // case-sensitive
    expect('error' in coerceCapturedEnum('__proto__', opts)).toBe(true);
  });

  it('fails closed when no options are configured', () => {
    expect('error' in coerceCapturedEnum('anything', [])).toBe(true);
    expect('error' in coerceCapturedEnum('anything', undefined)).toBe(true);
  });
});

describe('coerceCapturedList — multi-select capture sink (fail closed)', () => {
  const opts = ['fw', 'ids', 'edr', 'siem'];

  it('accepts a valid subset, order-preserving', () => {
    expect(coerceCapturedList(['ids', 'edr'], opts)).toEqual({ value: ['ids', 'edr'] });
  });

  it('accepts the full set and the empty selection when no min', () => {
    expect(coerceCapturedList([...opts], opts)).toEqual({ value: [...opts] });
    expect(coerceCapturedList([], opts)).toEqual({ value: [] });
  });

  it('rejects a value outside options, naming the offender', () => {
    const res = coerceCapturedList(['ids', 'router'], opts);
    expect('error' in res).toBe(true);
    if ('error' in res) expect(res.error).toContain('router');
  });

  it('rejects a forged __proto__ member', () => {
    expect('error' in coerceCapturedList(['__proto__'], opts)).toBe(true);
  });

  it('collapses duplicates to a set (first occurrence wins)', () => {
    expect(coerceCapturedList(['edr', 'ids', 'edr', 'ids'], opts)).toEqual({
      value: ['edr', 'ids'],
    });
  });

  it('rejects a non-array shape rather than coercing it', () => {
    expect('error' in coerceCapturedList('ids' as unknown, opts)).toBe(true);
    expect('error' in coerceCapturedList(null as unknown, opts)).toBe(true);
    expect('error' in coerceCapturedList(undefined as unknown, opts)).toBe(true);
    expect('error' in coerceCapturedList({ 0: 'ids' } as unknown, opts)).toBe(true);
  });

  it('fails closed when no options are configured', () => {
    expect('error' in coerceCapturedList(['x'], [])).toBe(true);
    expect('error' in coerceCapturedList([], undefined)).toBe(true);
  });

  it('enforces min/max on the deduped count', () => {
    expect('error' in coerceCapturedList(['ids'], opts, 2)).toBe(true); // below min
    expect(coerceCapturedList(['ids', 'edr'], opts, 2)).toEqual({ value: ['ids', 'edr'] });
    expect('error' in coerceCapturedList(['ids', 'edr', 'fw'], opts, 1, 2)).toBe(true); // above max
    // dupes collapse BEFORE the count check — 3 raw → 2 distinct passes max 2
    expect(coerceCapturedList(['ids', 'edr', 'edr'], opts, 1, 2)).toEqual({
      value: ['ids', 'edr'],
    });
  });
});

describe('coerceCapturedBoolean — boolean capture sink (fail closed)', () => {
  it('accepts the two truth values in boolean or string form', () => {
    expect(coerceCapturedBoolean(true)).toEqual({ value: true });
    expect(coerceCapturedBoolean(false)).toEqual({ value: false });
    expect(coerceCapturedBoolean('true')).toEqual({ value: true });
    expect(coerceCapturedBoolean('false')).toEqual({ value: false });
  });

  it('rejects anything else rather than treating it as falsy', () => {
    expect('error' in coerceCapturedBoolean('')).toBe(true);
    expect('error' in coerceCapturedBoolean('yes')).toBe(true);
    expect('error' in coerceCapturedBoolean('1')).toBe(true);
    expect('error' in coerceCapturedBoolean(1)).toBe(true);
    expect('error' in coerceCapturedBoolean(null)).toBe(true);
    expect('error' in coerceCapturedBoolean(undefined)).toBe(true);
  });
});
