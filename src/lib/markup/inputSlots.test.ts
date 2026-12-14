/**
 * Unit pins for `splitInputSlots` — the render-side split of sanitized HTML into
 * ordered html / input segments on the engine's `<div class="cy-input-slot"
 * data-input-id="ID"></div>` placeholders (markup-first constructs §7). The
 * player + preview walk these segments, rendering html through the Markdown sink
 * and mounting the real input component at each slot.
 */
import { describe, it, expect } from 'vitest';
import {
  splitInputSlots,
  splitContentSlots,
  hasInputSlots,
  hasVideoStageSlot,
  hasContentSlots,
  type ContentSegment,
} from './inputSlots';

const slot = (id: string) => `<div class="cy-input-slot" data-input-id="${id}"></div>`;
const stage = '<div class="cy-video-stage-slot"></div>';

describe('hasInputSlots', () => {
  it('is false for content with no slot placeholder (fast-path gate)', () => {
    expect(hasInputSlots('<p>Just prose.</p>')).toBe(false);
  });
  it('is true once a slot placeholder is present', () => {
    expect(hasInputSlots(`<p>x</p>${slot('a')}`)).toBe(true);
  });
});

describe('splitInputSlots', () => {
  it('NONE: marker-free HTML → a single html segment (byte-identical fast path)', () => {
    const html = '<p>Nothing to place here.</p>';
    expect(splitInputSlots(html)).toEqual<ContentSegment[]>([{ kind: 'html', html }]);
  });

  it('ONE: a slot between two html runs → html, input, html', () => {
    const html = `<p>Before </p>${slot('ans')} after`;
    expect(splitInputSlots(html)).toEqual<ContentSegment[]>([
      { kind: 'html', html: '<p>Before </p>' },
      { kind: 'input', id: 'ans' },
      { kind: 'html', html: ' after' },
    ]);
  });

  it('MID-PARAGRAPH: a slot the sanitizer hoisted out of a <p> still splits cleanly', () => {
    // DOMPurify reparents a block <div> out of the <p>, leaving balanced siblings.
    const html = `<p>Type </p>${slot('ans')}<p> then continue.</p>`;
    expect(splitInputSlots(html)).toEqual<ContentSegment[]>([
      { kind: 'html', html: '<p>Type </p>' },
      { kind: 'input', id: 'ans' },
      { kind: 'html', html: '<p> then continue.</p>' },
    ]);
  });

  it('MULTIPLE: two slots with text around each', () => {
    const html = `A${slot('one')}B${slot('two')}C`;
    expect(splitInputSlots(html)).toEqual<ContentSegment[]>([
      { kind: 'html', html: 'A' },
      { kind: 'input', id: 'one' },
      { kind: 'html', html: 'B' },
      { kind: 'input', id: 'two' },
      { kind: 'html', html: 'C' },
    ]);
  });

  it('ADJACENT: back-to-back slots emit consecutive input segments (no empty html between)', () => {
    const html = `${slot('one')}${slot('two')}`;
    expect(splitInputSlots(html)).toEqual<ContentSegment[]>([
      { kind: 'input', id: 'one' },
      { kind: 'input', id: 'two' },
    ]);
  });

  it('LEADING/TRAILING: a slot at the very start and end has no empty html padding', () => {
    expect(splitInputSlots(slot('solo'))).toEqual<ContentSegment[]>([
      { kind: 'input', id: 'solo' },
    ]);
  });

  it('preserves the id charset cap (does not match a malformed placeholder)', () => {
    // An over-long id can never be emitted by the engine, but the strict regex
    // must not match it if it somehow appeared — the chunk stays inert html.
    const html = `<div class="cy-input-slot" data-input-id="${'a'.repeat(65)}"></div>`;
    const segs = splitInputSlots(html);
    expect(segs.every((s) => s.kind === 'html')).toBe(true);
  });
});

describe('video-stage slot detection', () => {
  it('hasVideoStageSlot is false without the placeholder, true with it', () => {
    expect(hasVideoStageSlot('<p>prose</p>')).toBe(false);
    expect(hasVideoStageSlot(`<p>x</p>${stage}`)).toBe(true);
  });
  it('hasContentSlots is true for EITHER slot kind, false for neither', () => {
    expect(hasContentSlots('<p>prose</p>')).toBe(false);
    expect(hasContentSlots(`x${slot('a')}`)).toBe(true);
    expect(hasContentSlots(`x${stage}`)).toBe(true);
  });
});

describe('splitContentSlots (input + video-stage superset)', () => {
  it('NONE: marker-free HTML → a single html segment (fast path)', () => {
    const html = '<p>Just prose.</p>';
    expect(splitContentSlots(html)).toEqual<ContentSegment[]>([{ kind: 'html', html }]);
  });

  it('STAGE: a stage marker between two html runs → html, stage, html', () => {
    const html = `<p>Intro </p>${stage}<p> then more.</p>`;
    expect(splitContentSlots(html)).toEqual<ContentSegment[]>([
      { kind: 'html', html: '<p>Intro </p>' },
      { kind: 'stage' },
      { kind: 'html', html: '<p> then more.</p>' },
    ]);
  });

  it('MIXED: input and stage placeholders interleave in document order', () => {
    const html = `A${slot('one')}B${stage}C`;
    expect(splitContentSlots(html)).toEqual<ContentSegment[]>([
      { kind: 'html', html: 'A' },
      { kind: 'input', id: 'one' },
      { kind: 'html', html: 'B' },
      { kind: 'stage' },
      { kind: 'html', html: 'C' },
    ]);
  });

  it('FIRST-WINS: a second stage placeholder is dropped (a scene has one stage)', () => {
    const html = `${stage}mid${stage}end`;
    expect(splitContentSlots(html)).toEqual<ContentSegment[]>([
      { kind: 'stage' },
      { kind: 'html', html: 'mid' },
      { kind: 'html', html: 'end' },
    ]);
  });
});
