/**
 * Editor Phase 1 — "Insert a logic block". The inline logic-block builder emits
 * ENGINE-CORRECT inline source for three presets (Show a value, Show text when…
 *, Format a value), reusing the engine capability matrix. These tests assert
 * that the emitted source actually ROUND-TRIPS through the real render path for
 * each engine — i.e. the builder can only emit things the engine renders.
 *
 * The builder produces source carrying a `$|` caret marker (consumed by
 * CodeMirrorEditor.insert); here we strip it (and seed a body) to simulate the
 * inserted-and-typed document before rendering.
 */
import { describe, it, expect } from 'vitest';
import { applyTemplate } from '@/lib/templating/render';
import { renderMarkup } from '@/lib/markup/parser';
import { capabilitiesFor, conditionalBlock } from './markupCapabilities';

const legacy = capabilitiesFor('legacy');
const markdoc = capabilitiesFor('markdoc');
const remark = capabilitiesFor('remark');

/** Drop the `$|` caret marker (and optionally seed body text in its place). */
const place = (src: string, body = '') => src.replace('$|', body);

describe('logic-block builder — "Show a value" (binding)', () => {
  it('legacy emits {{ var }} that renders the value', () => {
    expect(legacy.binding('score')).toBe('{{ score }}');
    expect(applyTemplate(legacy.binding('score'), { vars: { score: 7 } })).toBe('7');
  });

  it('markdoc emits {% $var %} that renders the value', () => {
    expect(markdoc.binding('score')).toBe('{% $score %}');
    expect(renderMarkup('markdoc', markdoc.binding('score'), { vars: { score: 7 } })).toContain(
      '7'
    );
  });

  it('remark emits {{ var }} that renders the value', () => {
    expect(remark.binding('name')).toBe('{{ name }}');
    expect(renderMarkup('remark', remark.binding('name'), { vars: { name: 'Ada' } })).toContain(
      'Ada'
    );
  });
});

describe('logic-block builder — "Show text when…" (single-var conditional)', () => {
  it('legacy if-only round-trips (truthiness)', () => {
    const src = place(conditionalBlock(legacy, 'danger', false), 'RUN');
    expect(src).toBe('{% if danger %}RUN{% endif %}');
    expect(applyTemplate(src, { vars: { danger: true } })).toBe('RUN');
    expect(applyTemplate(src, { vars: { danger: false } })).toBe('');
  });

  it('legacy if/else round-trips both branches', () => {
    // emitted: `{% if danger %}$|{% else %}{% endif %}` → seed both bodies
    const src = place(conditionalBlock(legacy, 'danger', true), 'A').replace(
      '{% else %}',
      '{% else %}B'
    );
    expect(src).toBe('{% if danger %}A{% else %}B{% endif %}');
    expect(applyTemplate(src, { vars: { danger: true } })).toBe('A');
    expect(applyTemplate(src, { vars: { danger: false } })).toBe('B');
  });

  it('markdoc emits the $-sigil var + self-closing else + /if close', () => {
    expect(conditionalBlock(markdoc, 'danger', false)).toBe('{% if $danger %}$|{% /if %}');
    const src = place(conditionalBlock(markdoc, 'danger', false), 'RUN');
    expect(renderMarkup('markdoc', src, { vars: { danger: true } })).toContain('RUN');
    expect(renderMarkup('markdoc', src, { vars: { danger: false } })).not.toContain('RUN');
  });

  it('markdoc if/else renders both branches', () => {
    const src = place(conditionalBlock(markdoc, 'danger', true), 'A').replace(
      '{% else /%}',
      '{% else /%}B'
    );
    expect(src).toBe('{% if $danger %}A{% else /%}B{% /if %}');
    expect(renderMarkup('markdoc', src, { vars: { danger: true } })).toContain('A');
    expect(renderMarkup('markdoc', src, { vars: { danger: false } })).toContain('B');
  });

  it('references a COMPUTED variable inline by name (the complex-condition path)', () => {
    // A computed var (e.g. `score > 10`) is resolved into ctx.vars by id, then
    // referenced inline as single-var truthiness.
    const src = place(conditionalBlock(legacy, 'dangerHigh', false), 'HIGH');
    expect(applyTemplate(src, { vars: { dangerHigh: true } })).toBe('HIGH');
    expect(applyTemplate(src, { vars: { dangerHigh: false } })).toBe('');
    // markdoc form of the same computed reference
    const mdSrc = place(conditionalBlock(markdoc, 'dangerHigh', false), 'HIGH');
    expect(renderMarkup('markdoc', mdSrc, { vars: { dangerHigh: true } })).toContain('HIGH');
  });
});

describe('logic-block builder — "Format a value" (filtered binding)', () => {
  it('legacy emits {{ var | filter }} that applies the filter', () => {
    expect(legacy.filteredBinding('score', 'round')).toBe('{{ score | round }}');
    expect(applyTemplate(legacy.filteredBinding('score', 'round'), { vars: { score: 3.7 } })).toBe(
      '4'
    );
    expect(applyTemplate(legacy.filteredBinding('name', 'upper'), { vars: { name: 'ada' } })).toBe(
      'ADA'
    );
  });

  it('no filter selected falls back to a plain binding on every engine', () => {
    expect(legacy.filteredBinding('score', '')).toBe('{{ score }}');
    expect(remark.filteredBinding('score', '')).toBe('{{ score }}');
    expect(markdoc.filteredBinding('score', '')).toBe('{% $score %}');
  });

  it('remark applies filters too', () => {
    expect(
      renderMarkup('remark', remark.filteredBinding('name', 'upper'), { vars: { name: 'ada' } })
    ).toContain('ADA');
  });

  // SUPERSEDED (was `expect(markdoc.filters).toBe(false)`): markdoc had no
  // filter path at all, so the preset was hidden there. It has one now — in
  // Markdoc's own CALL form, dispatching into the SAME closed filter table —
  // so the preset is offered and must emit the call, never the legacy pipe.
  it('markdoc emits the CALL form, which renders through the same filters', () => {
    expect(markdoc.filters).toBe(true);
    expect(markdoc.filteredBinding('score', 'round')).toBe('{% round($score) %}');
    expect(
      renderMarkup('markdoc', markdoc.filteredBinding('name', 'upper'), { vars: { name: 'ada' } })
    ).toContain('ADA');
  });

  it('no engine emits a filter form its own renderer leaves literal', () => {
    for (const [id, caps] of [
      ['legacy', legacy],
      ['markdoc', markdoc],
      ['remark', remark],
    ] as const) {
      const src = caps.filteredBinding('name', 'upper');
      const out = renderMarkup(id, src, { vars: { name: 'ada' } });
      expect(out, `${id}: ${src}`).toContain('ADA');
      expect(out, `${id}: ${src}`).not.toMatch(/\{%|%\}|\{\{|\}\}/);
    }
  });
});

describe('logic-block builder — emitted source is parseable (no stray tags)', () => {
  it('rendered output never leaks raw {% %} / {{ }} tokens', () => {
    const samples = [
      place(conditionalBlock(legacy, 'a', true), 'x').replace('{% else %}', '{% else %}y'),
      legacy.filteredBinding('score', 'round'),
      legacy.binding('score'),
    ];
    for (const s of samples) {
      const out = applyTemplate(s, { vars: { a: true, score: 1 } });
      expect(out).not.toMatch(/\{%|%\}|\{\{|\}\}/);
    }
  });
});
