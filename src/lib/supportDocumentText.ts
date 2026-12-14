import { Text, type ChangeSet } from '@codemirror/state';

export type DocumentCounts = { characters: number; words: number };
export type DocumentHeading = { from: number; level: number; title: string };

// Only LF is a line separator here. Preserve CR characters in imported text,
// so opening it and editing elsewhere never rewrites its stored line endings.
export const supportDocumentText = (content: string) => Text.of(content.split('\n'));

export function documentCounts(content: string): DocumentCounts {
  return {
    characters: content.length - (content.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0),
    words: content.match(/\S+/g)?.length ?? 0,
  };
}

/** Count only around changed ranges. A word start or surrogate pair is
 * attributed to its last code unit. Include the first unit after an edit
 * and use the preceding unit for context. Merge touching ranges. */
export function changedDocumentCounts(
  counts: DocumentCounts,
  changes: ChangeSet,
  before: Text,
  after: Text
): DocumentCounts {
  const oldRanges: [number, number][] = [];
  const newRanges: [number, number][] = [];
  const include = (ranges: [number, number][], from: number, to: number, length: number) => {
    to = Math.min(length, to + 1);
    if (from >= to) return;
    const last = ranges.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  };
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    include(oldRanges, fromA, toA, before.length);
    include(newRanges, fromB, toB, after.length);
  });

  let characters = counts.characters;
  let words = counts.words;
  const sum = (doc: Text, ranges: [number, number][], sign: number) => {
    for (const [from, to] of ranges) {
      const fragment = doc.sliceString(Math.max(0, from - 1), to);
      const fragmentCounts = documentCounts(fragment);
      const context = from > 0 ? fragment[0] : '';
      characters += sign * (fragmentCounts.characters - context.length);
      words += sign * (fragmentCounts.words - (/\S/.test(context) ? 1 : 0));
    }
  };
  sum(before, oldRanges, -1);
  sum(after, newRanges, 1);
  return { characters, words };
}

/** Positions are CM code-unit offsets, unlike budget counts. */
export function documentHeadings(doc: Text): DocumentHeading[] {
  const headings: DocumentHeading[] = [];
  let fence: string | undefined;
  let previous: { from: number; title: string } | undefined;
  let from = 0;
  for (const line of doc.iterLines()) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && (!fence || (marker[1].startsWith(fence) && !marker[2].trim()))) {
      fence = fence ? undefined : marker[1];
      previous = undefined;
    } else if (!fence) {
      const heading = /^ {0,3}(#{1,6})(?:[ \t]+|$)(.*)$/.exec(line);
      const underline = /^ {0,3}(=+|-+)[ \t\r]*$/.exec(line);
      if (heading) {
        const title = heading[2].replace(/[ \t]+#+[ \t\r]*$/, '').trim();
        if (title) headings.push({ from, level: heading[1].length, title });
        previous = undefined;
      } else if (underline && previous) {
        headings.push({ ...previous, level: underline[1][0] === '=' ? 1 : 2 });
        previous = undefined;
      } else {
        const title = line.trim();
        previous =
          title && !/^(?: {4}|\t| {0,3}(?:>|[-+*]\s|\d+[.)]\s))/.test(line)
            ? { from, title }
            : undefined;
      }
    }
    from += line.length + 1;
  }
  return headings;
}
