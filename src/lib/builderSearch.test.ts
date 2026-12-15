import { describe, expect, it } from 'vitest';
import { createBuilderSearch, type SearchDocument, type SearchOptions } from './builderSearch';

const options = (query: string, overrides: Partial<SearchOptions> = {}): SearchOptions => ({
  query,
  regex: false,
  matchCase: false,
  ...overrides,
});
const doc = (id: string, data: Partial<SearchDocument> = {}): SearchDocument => ({
  id,
  title: id,
  source: '',
  rendered: '',
  choices: [],
  ...data,
});

function fixture(...documents: SearchDocument[]) {
  const search = createBuilderSearch();
  search.sync(documents);
  return search;
}

describe('Builder search', () => {
  it('ranks indexed titles first and separates source, title, rendered text, and choices', () => {
    const search = fixture(
      doc('source', { source: 'Try **signal routing**.', rendered: 'Try signal routing.' }),
      doc('rendered', { source: 'Start *signal* routing.', rendered: 'Start signal routing.' }),
      doc('choice', { choices: [{ id: 'route', label: 'Select signal routing' }] }),
      doc('title', { title: 'Signal routing' })
    );
    const results = search.search(options('signal routing'));
    expect(results.hits[0].field).toBe('title');
    expect(results.hits.map(({ field }) => field).sort()).toEqual([
      'choice',
      'rendered',
      'source',
      'title',
    ]);
    expect(results.total).toBe(4);
    expect(results.sourceCount).toBe(1);
    expect(results.hits.find(({ field }) => field === 'choice')?.outputId).toBe('route');
    expect(results.close).toEqual([]);
  });

  it('matches literally by default, keeps Unicode offsets, and supports case matching', () => {
    const search = fixture(doc('a', { source: '🌱 À+[b] later à+[b]' }));
    const insensitive = search.search(options('à+[b]'));
    expect(insensitive.hits.map(({ from, to, match }) => ({ from, to, match }))).toEqual([
      { from: 3, to: 8, match: 'À+[b]' },
      { from: 15, to: 20, match: 'à+[b]' },
    ]);
    expect(search.search(options('à+[b]', { matchCase: true })).sourceCount).toBe(1);
  });

  it('shows at most three ranked close matches, only if no exact match exists', () => {
    const search = fixture(
      doc('a', { title: 'Notebook' }),
      doc('b', { rendered: 'Notebook' }),
      doc('c', { choices: [{ id: 'read', label: 'Open notebook' }] }),
      doc('d', { title: 'Notebook' })
    );
    const close = search.search(options('notebok'));
    expect(close.total).toBe(0);
    expect(close.close).toHaveLength(3);
    expect(close.close.every(({ match }) => match.toLowerCase() === 'notebook')).toBe(true);
    expect(search.search(options('notebook')).close).toEqual([]);
    expect(search.search(options('notebok', { regex: true })).close).toEqual([]);
  });

  it('updates and removes documents without retaining old fuzzy results', () => {
    const search = fixture(doc('a', { title: 'Notebook' }), doc('b', { source: 'read' }));
    expect(search.search(options('notebok')).close.map(({ sceneId }) => sceneId)).toEqual(['a']);
    search.sync([doc('a', { title: 'Textbook' })], ['b']);
    expect(search.search(options('notebok')).close).toEqual([]);
    expect(search.search(options('read')).total).toBe(0);
    expect(search.search(options('textbuk')).close[0].sceneId).toBe('a');
  });

  it('reports invalid regex and supports zero-width source matches', () => {
    const search = fixture(doc('a', { source: 'a🌱a', title: 'aaa' }));
    expect(() => search.search(options('[', { regex: true }))).toThrow('valid regular expression');
    expect(
      search.search(options('(?=a)', { regex: true })).hits.map(({ from, to }) => [from, to])
    ).toEqual([
      [0, 0],
      [3, 3],
    ]);
    expect(
      search.preview(options('(?=a)', { regex: true }), { replacement: '!' }).edits[0].after
    ).toBe('!a🌱!a');
  });

  it('previews only source edits and expands regex capture groups exactly as applied', () => {
    const search = fixture(
      doc('a', { title: 'ID-1', source: 'ID-1 ID-23' }),
      doc('b', { rendered: 'ID-1', choices: [{ id: 'x', label: 'ID-1' }] })
    );
    const plan = search.preview(options('ID-(?<number>[0-9]+)', { regex: true }), {
      replacement: 'item $<number> ($1) $$',
    });
    expect(plan.count).toBe(2);
    expect(plan.edits).toEqual([
      { sceneId: 'a', before: 'ID-1 ID-23', after: 'item 1 (1) $ item 23 (23) $' },
    ]);
    expect(plan.examples.map(({ replacement }) => replacement)).toEqual([
      'item 1 (1) $',
      'item 23 (23) $',
    ]);
  });

  it('can preview a single occurrence; literal dollar syntax is preserved', () => {
    const search = fixture(doc('a', { source: 'a a' }), doc('b', { source: 'a' }));
    const query = options('a');
    const hit = search.search(query).hits[1];
    expect(search.preview(query, { hit, replacement: '$&' }).edits).toEqual([
      { sceneId: 'a', before: 'a a', after: 'a $&' },
    ]);
    expect(search.preview(query, { replacement: 'a' }).count).toBe(0);
  });

  it('bounds the displayed rows without truncating the replace-all plan', () => {
    const search = fixture(doc('a', { source: 'aaa '.repeat(250) }));
    const query = options('aaa');
    expect(search.search(query)).toMatchObject({ sourceCount: 250, total: 250 });
    expect(search.search(query).hits).toHaveLength(100);
    const plan = search.preview(query, { replacement: '' });
    expect(plan.examples).toHaveLength(12);
    expect(plan.count).toBe(250);
    expect(plan.edits[0].after).toBe(' '.repeat(250));
  });

  it('blocks oversized replacement output rather than creating an invalid scene', () => {
    const search = fixture(doc('a', { source: 'x'.repeat(200_000) }));
    expect(() => search.preview(options('x'), { replacement: 'xx' })).toThrow('too much text');
  });
});
