/**
 * Engine-native binding braces (A3 wave-A, item 6) — the Reads/bindings rows show
 * a variable read in the ACTIVE engine's own syntax, not a hardcoded `{{ name }}`.
 * The Reads lens renders `capabilitiesFor(engine).binding(b.name)`, so these pins
 * lock the per-engine forms it depends on: markdoc interpolates `{% $name %}`
 * (a `{{ }}` would render as literal text there); legacy/remark use `{{ name }}`.
 */
import { describe, it, expect } from 'vitest';
import { capabilitiesFor } from './markupCapabilities';

describe('binding() is engine-native', () => {
  it('markdoc → {% $name %} (the interpolation form, never {{ }})', () => {
    expect(capabilitiesFor('markdoc').binding('score')).toBe('{% $score %}');
    expect(capabilitiesFor('markdoc').binding('score')).not.toContain('{{');
  });

  it('legacy → {{ name }}', () => {
    expect(capabilitiesFor('legacy').binding('score')).toBe('{{ score }}');
  });

  it('remark → {{ name }}', () => {
    expect(capabilitiesFor('remark').binding('score')).toBe('{{ score }}');
  });
});
