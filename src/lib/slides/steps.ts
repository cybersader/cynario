import { marked } from 'marked';
import { sanitizeSlideHtml } from '@/lib/sanitize';
import { applyStepTransforms } from './vendor/slides-ng/src/render/stepTransforms';
import { projectStepPlan } from './stepPlan';
import { hasMarkInSource } from './marks';
import type { SubSlide } from './parseDeck';

/** Slides NG owns the markdown-to-fragment transform. The host owns disclosure. */
/**
 * The vendored annotation pass pairs tags with a regex that grows quadratically on many unclosed
 * tags before an element sentinel. Large slides that use annotations fail closed instead of
 * stalling the main thread.
 */
export const MAX_ANNOTATED_SLIDE_CHARS = 32 * 1024;

export function slideStepMarkup(content: string): string {
  if (content.length > MAX_ANNOTATED_SLIDE_CHARS && content.includes('<!--')) return '';
  try {
    return applyStepTransforms(marked.parse(content, { async: false }) as string);
  } catch {
    // An invalid annotation must never fall back to its unprojected source.
    return '';
  }
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const visibleLength = (text: string) => text.replace(/\s+/g, '').length;
const tagTokens = () => /<!--[^]*?-->|<(\/?)([a-z][\w:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
const isFragmentTag = (attrs: string) =>
  /\bclass\s*=\s*(["'])[^"']*\bfragment\b[^"']*\1/i.test(attrs);

/**
 * True when text the transform placed inside a reveal fragment ends up outside it after parsing,
 * or when unpaired reveal tags survive the transform. Compares visible character counts inside
 * fragments in the transform's own output with the parsed tree.
 */
function revealTextEscapes(raw: string): boolean {
  if (/<\/?v-clicks?\b/i.test(raw)) return true;
  if (!/\bfragment\b/.test(raw)) return false;
  const stack: Array<{ name: string; fragment: boolean }> = [];
  let expected = 0;
  let last = 0;
  const inside = () => stack.some((entry) => entry.fragment);
  const tags = tagTokens();
  const decoder = document.createElement('textarea');
  const sourceLength = (s: string) => visibleLength(decodeTextRun(s, decoder));
  for (let m = tags.exec(raw); m; m = tags.exec(raw)) {
    const gap = raw.slice(last, m.index);
    // A tag-shaped run skipped by the tokenizer may be a fragment opener that the
    // browser repaired. Its intended boundary is unknown, even if our stack is empty.
    if (/<\/?[a-z]/i.test(gap)) return true;
    if (inside()) expected += sourceLength(gap);
    last = tags.lastIndex;
    if (m[0].startsWith('<!--')) continue;
    const name = m[2].toLowerCase();
    if (m[1]) {
      // Pair by intent: a close tag ends only its own open tag, so a fragment stays open across
      // tags the browser would auto-close.
      const at = stack.map((entry) => entry.name).lastIndexOf(name);
      if (at >= 0) stack.splice(at, 1);
    } else if (!VOID_TAGS.has(name) && !m[3].trim().endsWith('/')) {
      stack.push({ name, fragment: isFragmentTag(m[3]) });
    }
  }
  const tail = raw.slice(last);
  if (/<\/?[a-z]/i.test(tail)) return true;
  if (inside()) expected += sourceLength(tail);
  const probe = document.createElement('template');
  probe.innerHTML = raw;
  let actual = 0;
  for (const el of probe.content.querySelectorAll('.fragment')) {
    if (!el.parentElement?.closest('.fragment')) actual += visibleLength(el.textContent ?? '');
  }
  return actual < expected;
}

/** Decode text only, never attributes or tags. Protect literal '<' so even a text
 * run resembling markup stays text inside the detached decoder. */
function decodeTextRun(text: string, decoder: HTMLTextAreaElement): string {
  if (!text.includes('&')) return text;
  decoder.innerHTML = text.replaceAll('<', '&lt;');
  return decoder.textContent ?? '';
}

/** Tokenize BEFORE decoding so a code example containing &lt;p&gt; can never be
 * mistaken for a structural tag. Keep text boundaries and opening/closing events distinct. */
export function markupShape(html: string, inferRowGroups = false): string {
  const decoder = document.createElement('textarea');
  const events: Array<[string, string]> = [];
  const tags = tagTokens();
  // Only synthesize tbody when a row is a direct source child of a table. Explicit
  // bodies (including marked bodies) and unrelated/nested tables stay independent.
  const open: string[] = [];
  const impliedBody = '#implied-tbody';
  let offset = 0;
  const text = (end: number) => {
    if (end <= offset) return;
    const value = decodeTextRun(html.slice(offset, end), decoder);
    const previous = events.at(-1);
    if (previous?.[0] === 'text') previous[1] += value;
    else events.push(['text', value]);
  };
  for (const match of html.matchAll(tags)) {
    text(match.index!);
    offset = match.index! + match[0].length;
    if (match[0].startsWith('<!--')) continue;
    const tag = match[2].toLowerCase();
    const closing = !!match[1];
    const selfClosing = !closing && !VOID_TAGS.has(tag) && match[3].trimEnd().endsWith('/');
    if (inferRowGroups) {
      if (
        open.at(-1) === impliedBody &&
        ((closing && tag === 'table') ||
          (!closing && /^(caption|colgroup|thead|tbody|tfoot)$/.test(tag)))
      ) {
        open.pop();
        events.push(['close', 'tbody']);
      }
      if (!closing && tag === 'tr' && open.at(-1) === 'table') {
        open.push(impliedBody);
        events.push(['open', 'tbody']);
      }
      if (closing && open.at(-1) === tag) open.pop();
      else if (!closing && !selfClosing && !VOID_TAGS.has(tag)) open.push(tag);
    }
    events.push([closing ? 'close' : 'open', tag]);
    if (selfClosing) events.push(['close', tag]);
  }
  text(html.length);
  return JSON.stringify(events);
}

export function sameRevealStructure(raw: string, parsed: string): boolean {
  return markupShape(raw, /<table[\s>]/i.test(raw)) === markupShape(parsed);
}

/**
 * No CSS-hidden future DOM. Project only the selected step out of the sanitized tree.
 * The one exception is `reserve` (Fit all only): future steps stay as invisible, inert,
 * aria-hidden placeholders so the slide's size is decided once for its final state.
 */
export function projectSlideMarkup(
  raw: string,
  step: number,
  animate = false,
  reserve = false
): { html: string; count: number } {
  if (typeof document === 'undefined') return { html: '', count: 0 };
  const template = document.createElement('template');
  template.innerHTML = sanitizeSlideHtml(raw);
  let repaired = revealTextEscapes(raw);
  if (!repaired && hasMarkInSource(raw)) repaired = !sameRevealStructure(raw, template.innerHTML);
  for (const note of template.content.querySelectorAll('aside.notes')) note.remove();
  const count = projectStepPlan(
    template.content,
    repaired ? Infinity : Number.isSafeInteger(step) ? step : 0,
    animate && !repaired,
    reserve && !repaired
  );
  return repaired
    ? { html: step >= 1 ? template.innerHTML : '', count: 1 }
    : { html: template.innerHTML, count };
}

const counts = new WeakMap<SubSlide, { source: string; count: number }>();
export function slideStepCount(slide: SubSlide): number {
  const cached = counts.get(slide);
  if (cached?.source === slide.content) return cached.count;
  const count = !slide.content.includes('<')
    ? 0
    : projectSlideMarkup(slideStepMarkup(slide.content), 0).count;
  counts.set(slide, { source: slide.content, count });
  return count;
}
