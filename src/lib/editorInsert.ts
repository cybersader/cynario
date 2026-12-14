/**
 * Pure insert/wrap logic behind `CodeMirrorEditor.insert()`, pulled out of the
 * component so the selection-preserving behaviour has a regression test.
 *
 * Given the document, the current selection and a snippet, it returns the one
 * change to dispatch and the selection to leave behind:
 *
 * - A snippet with a `$|` marker and a non-empty selection WRAPS the selection:
 *   the text before `$|` goes in front, the text after goes behind, and the
 *   original text stays selected (bold / italic / callout never delete it).
 * - A snippet with a `$|` marker and a collapsed cursor inserts the snippet
 *   without the marker and puts the caret where the marker was.
 * - A snippet without a marker replaces the selection and puts the caret after
 *   the inserted text.
 */
export interface EditorInsertResult {
  from: number;
  to: number;
  insert: string;
  anchor: number;
  /** Set only when a range stays selected (the wrap case). */
  head?: number;
}

export const CARET_MARKER = '$|';

export function computeInsert(
  doc: string,
  from: number,
  to: number,
  text: string
): EditorInsertResult {
  const caret = text.indexOf(CARET_MARKER);
  if (caret >= 0 && to > from) {
    const before = text.slice(0, caret);
    const after = text.slice(caret + CARET_MARKER.length);
    const selected = doc.slice(from, to);
    return {
      from,
      to,
      insert: before + selected + after,
      anchor: from + before.length,
      head: from + before.length + selected.length,
    };
  }
  const clean = caret >= 0 ? text.replace(CARET_MARKER, '') : text;
  const cursor = caret >= 0 ? from + caret : from + clean.length;
  return { from, to, insert: clean, anchor: cursor };
}

/** Apply a `computeInsert` result to a plain string (used by tests and any
 *  non-CodeMirror caller). */
export function applyInsert(doc: string, result: EditorInsertResult): string {
  return doc.slice(0, result.from) + result.insert + doc.slice(result.to);
}
