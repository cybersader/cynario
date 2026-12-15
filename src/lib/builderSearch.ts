import MiniSearch from 'minisearch';

export interface SearchDocument {
  id: string;
  title: string;
  source: string;
  rendered: string;
  choices: { id: string; label: string }[];
}

export interface SearchOptions {
  query: string;
  regex: boolean;
  matchCase: boolean;
}

export interface SearchHit {
  sceneId: string;
  title: string;
  field: 'source' | 'title' | 'choice' | 'rendered';
  outputId?: string;
  from: number;
  to: number;
  before: string;
  match: string;
  after: string;
}

export interface SearchResults {
  hits: SearchHit[];
  close: SearchHit[];
  total: number;
  sourceCount: number;
}

export interface SourceReplacement {
  sceneId: string;
  before: string;
  after: string;
}

export interface ReplacementPlan {
  edits: SourceReplacement[];
  examples: { hit: SearchHit; replacement: string }[];
  count: number;
}

export type ReplaceRequest = { replacement: string; hit?: SearchHit };
export type SearchRequest = {
  id: number;
  options: SearchOptions;
  update?: { upsert: SearchDocument[]; remove: string[] };
  replace?: ReplaceRequest;
};
export type SearchResponse = (
  | { results: SearchResults }
  | { plan: ReplacementPlan }
  | { error: string }
) & { id: number };

const SHOWN_HITS = 100;
const SHOWN_EXAMPLES = 12;
const CONTEXT = 36;
const MAX_REPLACED_SCENE = 262_144;
const MAX_REPLACEMENT_GROWTH = 4_000_000;

function makePattern({ query, regex, matchCase }: SearchOptions): RegExp {
  // Literal matching uses the same Unicode case folding and offsets as regex.
  const source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return new RegExp(source, matchCase ? 'gu' : 'giu');
  } catch {
    throw new Error('Enter a valid regular expression.');
  }
}

function hitAt(
  doc: SearchDocument,
  field: SearchHit['field'],
  text: string,
  from: number,
  to: number,
  outputId?: string
): SearchHit {
  return {
    sceneId: doc.id,
    title: doc.title,
    field,
    outputId,
    from,
    to,
    before: `${from > CONTEXT ? '…' : ''}${text.slice(Math.max(0, from - CONTEXT), from)}`,
    match: text.slice(from, to),
    after: `${text.slice(to, to + CONTEXT)}${to + CONTEXT < text.length ? '…' : ''}`,
  };
}

function findTerm(text: string, term: string): RegExpMatchArray | null {
  for (const word of text.matchAll(/[^\n\r\p{Z}\p{P}]+/gu)) {
    if (word[0].toLowerCase() === term) return word;
  }
  return null;
}

/** One incremental local index for an open Search panel. Exact ranges are never inferred from ranking. */
export function createBuilderSearch() {
  const documents = new Map<string, SearchDocument>();
  const fields = ['title', 'rendered', 'choiceLabels'];
  const index = new MiniSearch({ fields, searchOptions: { boost: { title: 4, choiceLabels: 2 } } });

  function sync(upsert: SearchDocument[], remove: string[] = []) {
    for (const id of remove) {
      if (documents.delete(id)) index.discard(id);
    }
    for (const doc of upsert) {
      const old = documents.get(doc.id);
      const choiceLabels = doc.choices.map(({ label }) => label).join('\n');
      if (
        !old ||
        old.title !== doc.title ||
        old.rendered !== doc.rendered ||
        old.choices.map(({ label }) => label).join('\n') !== choiceLabels
      ) {
        const indexed = { ...doc, choiceLabels };
        if (old) index.replace(indexed);
        else index.add(indexed);
      }
      documents.set(doc.id, doc);
    }
  }

  function search(options: SearchOptions): SearchResults {
    const hits: SearchHit[] = [];
    const close: SearchHit[] = [];
    let total = 0;
    let sourceCount = 0;
    if (!options.query) return { hits, close, total, sourceCount };

    const pattern = makePattern(options);
    const ranked = options.regex ? [] : index.search(options.query);
    const rankedIds = new Set(ranked.map(({ id }) => id as string));
    const ordered = [
      ...ranked.map(({ id }) => documents.get(id as string)!),
      ...[...documents.values()].filter((doc) => !rankedIds.has(doc.id)),
    ];

    for (const doc of ordered) {
      const scan = (field: SearchHit['field'], text: string, outputId?: string) => {
        let count = 0;
        for (const match of text.matchAll(pattern)) {
          const from = match.index!;
          count++;
          total++;
          if (hits.length < SHOWN_HITS) {
            hits.push(hitAt(doc, field, text, from, from + match[0].length, outputId));
          }
        }
        return count;
      };
      const inSource = scan('source', doc.source);
      sourceCount += inSource;
      if (!options.regex) {
        scan('title', doc.title);
        for (const choice of doc.choices) scan('choice', choice.label, choice.id);
        // Don't repeat a source hit as a rendered hit just because it is visible in the Player.
        if (!inSource) scan('rendered', doc.rendered);
      }
    }

    if (!total && !options.regex && options.query.trim().length >= 2) {
      for (const { id, match } of index.search(options.query, {
        prefix: (term) => term.length >= 2,
        fuzzy: (term) => (term.length >= 4 ? 0.25 : false),
        combineWith: 'AND',
      })) {
        const doc = documents.get(id as string)!;
        for (const [term, inFields] of Object.entries(match)) {
          const targets = [
            ...(inFields.includes('title') ? [{ field: 'title' as const, text: doc.title }] : []),
            ...(inFields.includes('choiceLabels')
              ? doc.choices.map(({ id, label }) => ({
                  field: 'choice' as const,
                  text: label,
                  outputId: id,
                }))
              : []),
            ...(inFields.includes('rendered')
              ? [
                  { field: 'source' as const, text: doc.source },
                  { field: 'rendered' as const, text: doc.rendered },
                ]
              : []),
          ];
          const target = targets.flatMap((target) => {
            const word = findTerm(target.text, term);
            return word ? [{ ...target, word }] : [];
          })[0];
          if (!target) continue;
          const from = target.word.index!;
          close.push(
            hitAt(
              doc,
              target.field,
              target.text,
              from,
              from + target.word[0].length,
              'outputId' in target ? target.outputId : undefined
            )
          );
          break;
        }
        if (close.length === 3) break;
      }
    }
    return { hits, close, total, sourceCount };
  }

  function preview(options: SearchOptions, request: ReplaceRequest): ReplacementPlan {
    const edits: SourceReplacement[] = [];
    const examples: ReplacementPlan['examples'] = [];
    let count = 0;
    let growth = 0;
    if (!options.query || (request.hit && request.hit.field !== 'source'))
      return { edits, examples, count };
    const pattern = makePattern(options);
    const selected = request.hit;
    for (const doc of documents.values()) {
      if (selected && selected.sceneId !== doc.id) continue;
      const chunks: string[] = [];
      let end = 0;
      let length = doc.source.length;
      for (const match of doc.source.matchAll(pattern)) {
        const from = match.index!;
        const to = from + match[0].length;
        if (
          selected &&
          (from !== selected.from || to !== selected.to || match[0] !== selected.match)
        )
          continue;
        const replacement = options.regex
          ? expandReplacement(request.replacement, match, doc.source)
          : request.replacement;
        if (replacement === match[0]) continue;
        length += replacement.length - match[0].length;
        if (
          length > Math.max(MAX_REPLACED_SCENE, doc.source.length) ||
          growth + length - doc.source.length > MAX_REPLACEMENT_GROWTH
        ) {
          throw new Error(
            'The replacement would add too much text. Narrow the search or shorten the replacement.'
          );
        }
        chunks.push(doc.source.slice(end, from), replacement);
        end = to;
        count++;
        if (examples.length < SHOWN_EXAMPLES) {
          examples.push({ hit: hitAt(doc, 'source', doc.source, from, to), replacement });
        }
        if (selected) break;
      }
      if (!chunks.length) continue;
      chunks.push(doc.source.slice(end));
      edits.push({ sceneId: doc.id, before: doc.source, after: chunks.join('') });
      growth += Math.max(0, length - doc.source.length);
    }
    return { edits, examples, count };
  }

  return { sync, search, preview };
}

/** JavaScript replacement notation, evaluated against the exact match seen in the preview. */
function expandReplacement(template: string, match: RegExpMatchArray, source: string): string {
  return template.replace(/\$([$&`']|\d\d?|<[^>]*>)/g, (token, key: string) => {
    switch (key) {
      case '$':
        return '$';
      case '&':
        return match[0];
      case '`':
        return source.slice(0, match.index);
      case "'":
        return source.slice(match.index! + match[0].length);
    }
    if (key.startsWith('<')) return match.groups ? (match.groups[key.slice(1, -1)] ?? '') : token;
    const number = Number(key);
    if (number > 0 && number < match.length) return match[number] ?? '';
    const first = Number(key[0]);
    return key.length === 2 && first > 0 && first < match.length
      ? `${match[first] ?? ''}${key[1]}`
      : token;
  });
}
