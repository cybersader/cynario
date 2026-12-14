import type { NavUnit } from './pdfPages';

/** What the preview arrows step through. */
export type StepUnit = 'scene' | 'page';

/**
 * One stop per printed page. A page that holds several scenes is named by the first scene on it,
 * and its detail lists every scene title it holds. A page that continues a scene keeps that name.
 */
export function pageStops(pageCount: number, scenes: readonly NavUnit[]): NavUnit[] {
  return Array.from({ length: pageCount }, (_, page) => {
    const here = scenes.filter((s) => s.first <= page && page <= s.last);
    const starting = here.filter((s) => s.first === page);
    const owner = starting[0] ?? here.at(-1);
    const titles = (starting.length ? starting : owner ? [owner] : [])
      .map((s) => s.detail || s.label)
      .filter(Boolean);
    // Several scenes starting here: "Scenes 1 to 5 of 8".
    const numbers = starting.map((s) => /^Scene (\d+) of (\d+)$/.exec(s.label));
    const range =
      starting.length > 1 && numbers.every(Boolean)
        ? `Scenes ${numbers[0]![1]} to ${numbers.at(-1)![1]} of ${numbers[0]![2]}`
        : null;
    return {
      label: range ?? owner?.label ?? `Page ${page + 1}`,
      detail: starting.length > 1 ? titles.join(', ') : (owner?.detail ?? ''),
      first: page,
      last: page,
    };
  });
}

/**
 * A short caption for a page in the grid. A page holding several scenes reads
 * "Scenes 1 to 5, Harbor alarm and 4 more" rather than listing every title.
 */
export function pageCaption(page: number, scenes: readonly NavUnit[]): string {
  const here = scenes.filter((s) => s.first <= page && page <= s.last);
  const starting = here.filter((s) => s.first === page);
  const list = starting.length ? starting : here.slice(-1);
  const [first] = list;
  if (!first) return '';
  const name = (s: NavUnit) => [s.label, s.detail].filter(Boolean).join(', ');
  if (list.length === 1) return name(first);
  const more = `and ${list.length - 1} more`;
  const numbers = list.map((s) => /^Scene (\d+) of \d+$/.exec(s.label)?.[1]);
  if (numbers.every(Boolean))
    return `Scenes ${numbers[0]} to ${numbers.at(-1)}, ${first.detail || first.label} ${more}`;
  return `${name(first)} ${more}`;
}

/** True when stepping by scene and by page would visit exactly the same stops. */
export function sameStops(a: readonly NavUnit[], b: readonly NavUnit[]): boolean {
  return a.length === b.length && a.every((x, i) => x.first === b[i].first && x.last === b[i].last);
}

/** The stop in `stops` that shows `page`: the one starting on it, else the latest one covering it. */
export function stopForPage(stops: readonly NavUnit[], page: number): number {
  const start = stops.findIndex((s) => s.first === page);
  if (start >= 0) return start;
  for (let i = stops.length - 1; i >= 0; i--)
    if (stops[i].first <= page && page <= stops[i].last) return i;
  for (let i = stops.length - 1; i >= 0; i--) if (stops[i].first <= page) return i;
  return 0;
}

/** "Page 3 of 9", or "Pages 3 to 4 of 9" when a scene runs across pages. */
export function pageCounter(stop: NavUnit | undefined, pageCount: number): string {
  if (!stop || !pageCount) return '';
  return stop.last > stop.first
    ? `Pages ${stop.first + 1} to ${stop.last + 1} of ${pageCount}`
    : `Page ${stop.first + 1} of ${pageCount}`;
}

/** Case-insensitive match on every word of the query, in any order. */
export function matchesQuery(haystack: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = haystack.toLowerCase().replace(/\s+/g, ' ');
  return words.every((w) => text.includes(w));
}
