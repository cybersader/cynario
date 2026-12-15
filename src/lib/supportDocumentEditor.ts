import { searchPanelOpen } from '@codemirror/search';
import { EditorState, StateField, type Text } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { Token } from 'marked';
import { lexReferenceMarkdown, renderReferenceMarkdown } from './sanitize';
import { changedDocumentCounts, documentCounts } from './supportDocumentText';

export const supportDocumentCounts = StateField.define({
  create: (state: EditorState) => documentCounts(state.doc.toString()),
  update: (counts, tr) =>
    tr.docChanged
      ? changedDocumentCounts(counts, tr.changes, tr.startState.doc, tr.newDoc)
      : counts,
});

export type SupportDocumentPosition = { at: number; withinLine: number };

export function documentPosition(view: EditorView): SupportDocumentPosition {
  const y = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
  const block = view.lineBlockAtHeight(Math.max(0, y));
  return { at: block.from, withinLine: Math.max(0, y - block.top) };
}

export function scrollToDocumentPosition(view: EditorView, position: SupportDocumentPosition) {
  const at = Math.min(view.state.doc.length, position.at);
  view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 0 }) });
  // Restore within the same measured block, even if it wrapped differently.
  if (position.withinLine > 0) {
    requestAnimationFrame(() => {
      if (!view.dom.isConnected) return;
      const block = view.lineBlockAt(at);
      view.scrollDOM.scrollTop += Math.min(
        position.withinLine,
        Math.max(0, block.height - view.defaultLineHeight)
      );
    });
  }
}

class MarkdownBlock extends WidgetType {
  constructor(
    private readonly token: Token,
    private readonly from: number,
    private readonly to: number,
    private readonly lines: number
  ) {
    super();
  }

  get estimatedHeight() {
    return 26 * this.lines;
  }

  // CodeMirror only invokes toDOM for mounted blocks. No full-document HTML
  // is generated, even though the lexer indexes source and link definitions.
  toDOM(view: EditorView): HTMLElement {
    const block = view.dom.ownerDocument.createElement('div');
    block.className = 'support-markdown-block';
    block.dataset.supportBlockFrom = String(this.from);
    block.dataset.supportBlockTo = String(this.to);
    block.innerHTML = renderReferenceMarkdown(this.token);
    for (const link of block.querySelectorAll('a[href]')) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    }
    return block;
  }

  coordsAt(dom: HTMLElement) {
    // A Find match inside the replaced source should scroll to its block,
    // rather than CodeMirror's default bottom edge for a widget interior.
    const { top, left, right } = dom.getBoundingClientRect();
    return { top, bottom: top, left, right };
  }
}

function markdownBlocks(doc: Text): DecorationSet {
  const source = doc.toString();
  const crlf: number[] = [];
  // Marked normalizes line endings. Keep source offsets so outline and search
  // still address the unchanged CodeMirror document, including imported CRLF.
  const normalized = source.replace(/\r\n?/g, (match: string, at: number) => {
    if (match.length === 2) crlf.push(at - crlf.length);
    return '\n';
  });
  const originalOffset = (at: number) => {
    let lo = 0;
    let hi = crlf.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (crlf[mid] < at) lo = mid + 1;
      else hi = mid;
    }
    return at + lo;
  };
  const ranges: ReturnType<Decoration['range']>[] = [];
  let at = 0;
  for (const token of lexReferenceMarkdown(normalized)) {
    const start = at;
    at += token.raw.length;
    if (token.type === 'space') continue;
    const raw = token.raw.replace(/\n+$/, '');
    const from = originalOffset(start);
    let to = originalOffset(start + raw.length);
    if (source[to] === '\r' && source[to + 1] === '\n') to++;
    if (from >= to) continue;
    const widget =
      token.type === 'def' || token.type === 'html'
        ? undefined
        : new MarkdownBlock(token, from, to, (raw.match(/\n/g)?.length ?? 0) + 1);
    ranges.push(Decoration.replace({ block: true, widget }).range(from, to));
  }
  return Decoration.set(ranges, true);
}

const readerBlocks = StateField.define({
  create: (state) => markdownBlocks(state.doc),
  update: (blocks, tr) => (tr.docChanged ? markdownBlocks(tr.newDoc) : blocks),
  provide: (field) => EditorView.decorations.from(field),
});

// Find uses the original source offsets in both modes. Read mode can have an
// entire Markdown block replacing that range, so show the active block.
const readerSearchHighlight = EditorView.updateListener.of(({ view }) => {
  const { from, to, empty } = view.state.selection.main;
  const finding = searchPanelOpen(view.state) && !empty;
  for (const block of view.contentDOM.querySelectorAll<HTMLElement>('.support-markdown-block')) {
    block.toggleAttribute(
      'data-support-find-match',
      finding &&
        from < Number(block.dataset.supportBlockTo) &&
        to > Number(block.dataset.supportBlockFrom)
    );
  }
});

export const documentReadView = [readerBlocks, readerSearchHighlight];
