import { describe, it, expect } from 'vitest';
import {
  resolveMobileToolbarAction,
  calloutsAvailable,
  mobileCalloutSnippet,
  PRIMARY_ACTIONS,
  MORE_ACTIONS,
} from './editorToolbar';

describe('resolveMobileToolbarAction', () => {
  it('resolves core CommonMark snippets identically for every engine (never invented syntax)', () => {
    for (const engine of ['legacy', 'markdoc', 'remark'] as const) {
      expect(resolveMobileToolbarAction('bold', engine).snippet).toBe('**$|**');
      expect(resolveMobileToolbarAction('italic', engine).snippet).toBe('_$|_');
      expect(resolveMobileToolbarAction('h1', engine).snippet).toBe('\n# $|\n');
      expect(resolveMobileToolbarAction('h2', engine).snippet).toBe('\n## $|\n');
      expect(resolveMobileToolbarAction('h3', engine).snippet).toBe('\n### $|\n');
      expect(resolveMobileToolbarAction('bullet', engine).snippet).toBe('\n- $|');
      expect(resolveMobileToolbarAction('blockquote', engine).snippet).toBe('\n> $|');
      expect(resolveMobileToolbarAction('link', engine).snippet).toBe('[$|](url)');
    }
  });

  it('every core action carries a caret marker for CodeMirrorEditor.insert()', () => {
    for (const id of [...PRIMARY_ACTIONS, ...MORE_ACTIONS]) {
      expect(resolveMobileToolbarAction(id, 'legacy').snippet).toContain('$|');
    }
  });

  it('gates strikethrough to legacy + markdoc, not remark', () => {
    expect(resolveMobileToolbarAction('strikethrough', 'legacy').enabled).toBe(true);
    expect(resolveMobileToolbarAction('strikethrough', 'markdoc').enabled).toBe(true);
    expect(resolveMobileToolbarAction('strikethrough', 'remark').enabled).toBe(false);
  });

  it('gates tables to legacy + markdoc, not remark', () => {
    // SUPERSEDED (2026-08-08): this row used to assert `markdoc → false`, which
    // was TRUE then — Markdoc's parser emitted table AST nodes but the
    // hand-walked renderer had no case for them, so a pipe table degraded to
    // concatenated cell text and the toolbar correctly refused the button. The
    // renderer now walks those nodes (src/lib/markup/markdocTables.test.ts
    // pins the output), so the capability — and this assertion — follow the
    // engine. remark still has no GFM (no remark-gfm), so it stays false.
    expect(resolveMobileToolbarAction('table', 'legacy').enabled).toBe(true);
    expect(resolveMobileToolbarAction('table', 'markdoc').enabled).toBe(true);
    expect(resolveMobileToolbarAction('table', 'remark').enabled).toBe(false);
  });

  it('offers task lists on NO engine — the legacy claim was false', () => {
    // Owner call (2026-08-06): `- [ ] todo` never rendered as a task list on
    // legacy — the sanitizer strips the checkbox `<input>` (correctly), so the
    // button inserted markup that silently degraded to a plain bullet.
    for (const engine of ['legacy', 'markdoc', 'remark'] as const) {
      expect(resolveMobileToolbarAction('taskList', engine).enabled).toBe(false);
    }
  });

  it('gates wiki-links to remark only', () => {
    expect(resolveMobileToolbarAction('wikiLink', 'remark').enabled).toBe(true);
    expect(resolveMobileToolbarAction('wikiLink', 'legacy').enabled).toBe(false);
    expect(resolveMobileToolbarAction('wikiLink', 'markdoc').enabled).toBe(false);
  });

  it('names the active engine in a disabled reason — never a silent hide', () => {
    // Was `('table', 'markdoc')` until markdoc grew table rendering
    // (2026-08-08); that pair is enabled now, so the property is re-pinned on a
    // pair that is still genuinely gated. The property under test is unchanged:
    // a disabled action explains itself and NAMES the engine.
    const r = resolveMobileToolbarAction('table', 'remark');
    expect(r.enabled).toBe(false);
    expect(r.disabledReason).toMatch(/remark/);
  });

  it('leaves ungated actions enabled on every engine', () => {
    for (const engine of ['legacy', 'markdoc', 'remark'] as const) {
      expect(resolveMobileToolbarAction('bold', engine).enabled).toBe(true);
      expect(resolveMobileToolbarAction('link', engine).enabled).toBe(true);
      expect(resolveMobileToolbarAction('hr', engine).enabled).toBe(true);
    }
  });
});

describe('callouts', () => {
  it('are only available under the markdoc engine', () => {
    expect(calloutsAvailable('markdoc')).toBe(true);
    expect(calloutsAvailable('legacy')).toBe(false);
    expect(calloutsAvailable('remark')).toBe(false);
  });

  it('produces the same tag shape the desktop toolbar inserts', () => {
    expect(mobileCalloutSnippet('warning')).toBe(
      '{% callout type="warning" %}\n$|\n{% /callout %}'
    );
  });
});
