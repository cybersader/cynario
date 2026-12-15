/**
 * Minimal slide-deck parser.
 *
 * Faithful to the slides-ng / Slides-Extended convention so the same deck
 * markdown that powers obsidian-slides-ng (and the real IR tabletop decks)
 * is valid Cynario node content:
 *
 *   ---                 ← optional top-of-file (head) frontmatter
 *   theme: black
 *   ---
 *   # Slide one
 *   ---                 ← horizontal slide separator
 *   ## Slide two
 *   - point
 *   --                  ← vertical sub-slide separator
 *   ### sub-slide
 *   <!-- notes: speaker note -->
 *
 * Authored structure is parsed exactly once into a DeckTemplate. Runtime text
 * resolution can then materialize each already-delimited value and surface,
 * but it can never add, remove, merge, renumber, or retarget H/V coordinates.
 */

export interface SubSlide {
  /** Materialized markdown of the slide body (notes stripped). */
  content: string;
  /** Materialized speaker note, if any. */
  note?: string;
}

export interface Slide {
  /** One entry per vertical sub-slide; length >= 1. */
  stack: SubSlide[];
}

export interface Deck {
  head: Record<string, string>;
  slides: Slide[];
}

export interface DeckSurfaceTemplate {
  /** Exact authored surface chunk before note extraction. */
  source: string;
}

export interface DeckSlideTemplate {
  /** Authored, accepted vertical surfaces in their fixed order. */
  stack: DeckSurfaceTemplate[];
}

export interface DeckTemplate {
  /** Authored flat frontmatter keys and their independently resolvable values. */
  head: Record<string, string>;
  /** Authored, accepted H/V topology. */
  slides: DeckSlideTemplate[];
}

export type DeckTextResolver = (source: string) => string;
export type DeckSurfaceResolver = (sources: readonly string[]) => readonly string[] | null;

const NOTE_RE = /<!--\s*notes?:\s*([\s\S]*?)-->/i;
const HORIZONTAL_SEPARATOR_RE = /^[\t ]*---[\t ]*\r?$/m;
const VERTICAL_SEPARATOR_RE = /^[\t ]*--[\t ]*\r?$/m;

/** Parse top-of-file YAML-ish frontmatter (flat key: value only). */
function parseHead(block: string): Record<string, string> {
  const head: Record<string, string> = {};
  for (const line of block.split(/\r\n|\n|\r/)) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (m) head[m[1]] = m[2].trim();
  }
  return head;
}

function splitHead(md: string): { head: Record<string, string>; body: string } {
  // Leading blank lines plus LF/CRLF/mixed frontmatter are structural only; body
  // text retains its authored line endings until the materialization boundary.
  const newline = '(?:\\r\\n|\\n|\\r)';
  const m = md.match(
    new RegExp(
      `^(?:[\\t ]*${newline})*[\\t ]*---[\\t ]*${newline}([\\s\\S]*?)${newline}[\\t ]*---[\\t ]*(?:${newline}|$)`
    )
  );
  if (!m) return { head: {}, body: md };
  return { head: parseHead(m[1]), body: md.slice(m[0].length) };
}

function toSubSlide(raw: string): SubSlide {
  const normalized = raw.replace(/\r\n|\r/g, '\n');
  const end = normalized.trimEnd().length;
  const notes: string[] = [];
  const content = normalized
    .replace(/<!--[\s\S]*?-->/g, (comment, offset: number) => {
      const named = comment.match(NOTE_RE);
      const body = comment.slice(4, -3).trim();
      if (named) notes.push(named[1].trim());
      else if (offset + comment.length === end && !/^(?:slide|element):?\s/i.test(body))
        notes.push(body);
      else return comment;
      return '';
    })
    .trim();
  const note = notes.length ? notes.join('\n\n') : undefined;
  return { content, note };
}

function authoredSurfaceIsPresent(raw: string): boolean {
  const identity = toSubSlide(raw);
  return identity.content.length > 0 || !!identity.note;
}

/**
 * Parse authored frontmatter and H/V separators exactly once.
 *
 * Empty authored chunks remain filtered out, while note-only authored surfaces
 * remain coordinates. No runtime-resolved value is accepted here.
 */
export function parseDeckTemplate(authoredMarkdown: string): DeckTemplate {
  const { head, body } = splitHead(authoredMarkdown);
  const slides = body
    .split(HORIZONTAL_SEPARATOR_RE)
    .map(
      (horizontal): DeckSlideTemplate => ({
        stack: horizontal
          .split(VERTICAL_SEPARATOR_RE)
          .filter(authoredSurfaceIsPresent)
          .map((source) => ({ source })),
      })
    )
    .filter((slide) => slide.stack.length > 0);

  return { head, slides };
}

/**
 * Materialize a fixed authored template without reparsing or filtering it.
 *
 * Frontmatter values remain independent. Callers may resolve all accepted
 * surfaces as one logical text document while returning one value per authored
 * surface; notes are extracted afterward, so neither conditions nor resolved
 * separators can affect topology.
 */
export function resolveDeckTemplate(
  template: DeckTemplate,
  resolveText: DeckTextResolver,
  resolveSurfaces?: DeckSurfaceResolver
): Deck {
  const head = Object.fromEntries(
    Object.entries(template.head).map(([key, value]) => [key, resolveText(value)])
  );
  const authoredSurfaces = template.slides.flatMap((slide) =>
    slide.stack.map((surface) => surface.source)
  );
  const materializedSurfaces = resolveSurfaces
    ? resolveSurfaces(authoredSurfaces)
    : authoredSurfaces.map(resolveText);
  if (!materializedSurfaces || materializedSurfaces.length !== authoredSurfaces.length) {
    throw new Error('Slides surface resolution failed closed.');
  }
  let index = 0;
  const slides = template.slides.map(
    (slide): Slide => ({
      stack: slide.stack.map(() => toSubSlide(materializedSurfaces[index++] ?? '')),
    })
  );
  return { head, slides };
}

/** Compatibility API: identity-materialize an authored deck. */
export function parseDeck(markdown: string): Deck {
  return resolveDeckTemplate(parseDeckTemplate(markdown), (source) => source);
}

/** True if the authored markdown contains more than a single slide of content. */
export function isMultiSlide(markdown: string): boolean {
  const { slides } = parseDeckTemplate(markdown);
  return slides.length > 1 || (slides[0]?.stack.length ?? 0) > 1;
}
