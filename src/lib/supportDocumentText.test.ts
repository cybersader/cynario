import { ChangeSet } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  changedDocumentCounts,
  documentCounts,
  documentHeadings,
  supportDocumentText,
} from './supportDocumentText';

describe('support document text', () => {
  it('counts Unicode code points rather than UTF-16 units and preserves CRLF', () => {
    const text = 'é 🌐\r\nnext\n';
    expect(supportDocumentText(text).toString()).toBe(text);
    expect(documentCounts(text)).toEqual({ characters: 10, words: 3 });
  });

  it('counts multi-range changes, including newly paired and split surrogates', () => {
    const before = supportDocumentText('one two\r\n\ud83cX\udf10 🌐 last');
    const changes = ChangeSet.of(
      [
        { from: 3, to: 4 },
        { from: 10, to: 11 },
        { from: 14, insert: 'snow ' },
      ],
      before.length,
      '\n'
    );
    const after = changes.apply(before);
    expect(after.toString()).toBe('onetwo\r\n🌐 \ud83csnow \udf10 last');
    expect(
      changedDocumentCounts(documentCounts(before.toString()), changes, before, after)
    ).toEqual(documentCounts(after.toString()));
  });

  it('matches a full recount across adjacent edits and document boundaries', () => {
    for (const text of ['', 'ab c\r\n', 'é🌐xy', '\ud83c \udf10']) {
      const before = supportDocumentText(text);
      for (let from = 0; from <= before.length; from++) {
        for (let to = from; to <= before.length; to++) {
          const changes = ChangeSet.of(
            [
              { from, to, insert: '\t\udf10' },
              { from: to, insert: '\ud83c' },
            ],
            before.length,
            '\n'
          );
          const after = changes.apply(before);
          expect(changedDocumentCounts(documentCounts(text), changes, before, after)).toEqual(
            documentCounts(after.toString())
          );
        }
      }
    }
  });

  it('indexes ATX and Setext headings without indexing fenced examples', () => {
    const content = '# First 🌐 ###\n\n```md\n## Example\n```\n\nSecond\n------\n';
    expect(documentHeadings(supportDocumentText(content))).toEqual([
      { from: 0, level: 1, title: 'First 🌐' },
      { from: content.indexOf('Second'), level: 2, title: 'Second' },
    ]);
  });
});
