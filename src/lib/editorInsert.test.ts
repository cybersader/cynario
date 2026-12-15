import { describe, it, expect } from 'vitest';
import { computeInsert, applyInsert } from './editorInsert';
import {
  resolveMobileToolbarAction,
  mobileCalloutSnippet,
  PRIMARY_ACTIONS,
  MORE_ACTIONS,
  CALLOUT_TYPES,
} from './mobile/editorToolbar';

describe('computeInsert', () => {
  it('wraps a selection with a $| snippet and keeps the text selected', () => {
    const doc = 'say hello there';
    const r = computeInsert(doc, 4, 9, '**$|**');
    expect(applyInsert(doc, r)).toBe('say **hello** there');
    expect(r.anchor).toBe(6);
    expect(r.head).toBe(11);
    expect(applyInsert(doc, r).slice(r.anchor, r.head)).toBe('hello');
  });

  it('places the caret at the marker for a collapsed cursor', () => {
    const doc = 'ab';
    const r = computeInsert(doc, 1, 1, '{% if $| %}');
    expect(applyInsert(doc, r)).toBe('a{% if  %}b');
    expect(r.anchor).toBe(1 + '{% if '.length);
    expect(r.head).toBeUndefined();
  });

  it('replaces the selection with plain text and puts the caret after it', () => {
    const doc = 'one two three';
    const r = computeInsert(doc, 4, 7, 'TWO!');
    expect(applyInsert(doc, r)).toBe('one TWO! three');
    expect(r.anchor).toBe(8);
    expect(r.head).toBeUndefined();
  });

  it('inserts plain text at a collapsed cursor', () => {
    const r = computeInsert('xy', 1, 1, 'Z');
    expect(applyInsert('xy', r)).toBe('xZy');
    expect(r.anchor).toBe(2);
  });

  it('keeps the selected text for every toolbar core action and callout', () => {
    const snippets = [
      ...[...PRIMARY_ACTIONS, ...MORE_ACTIONS].map(
        (id) => resolveMobileToolbarAction(id, 'legacy').snippet
      ),
      ...CALLOUT_TYPES.map((t) => mobileCalloutSnippet(t)),
    ];
    const doc = 'before SELECTED after';
    const from = 7;
    const to = 15;
    for (const snippet of snippets) {
      const r = computeInsert(doc, from, to, snippet);
      const next = applyInsert(doc, r);
      expect(next, snippet).toContain('SELECTED');
      expect(next.slice(r.anchor, r.head), snippet).toBe('SELECTED');
      expect(next.startsWith('before '), snippet).toBe(true);
      expect(next.endsWith(' after'), snippet).toBe(true);
    }
  });
});
