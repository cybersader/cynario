import {
  INLINE_SVG_TAGS,
  isSvgElement,
  isInlineSvgAttribute,
  keepInlineSvgAttribute,
} from '@/lib/safeInlineSvg';
import { sanitizeSlideHtml, sanitizeProjectedSlideSvg } from '@/lib/sanitize';
import {
  hasMarkInSource,
  normalizeMark,
  isMarkName,
  acceptsProjection,
  isProjectionName,
} from '@/lib/slides/marks';
import { slideStepMarkup, projectSlideMarkup, sameRevealStructure } from '@/lib/slides/steps';
import { AUDIENCE_LIMITS, type AudienceView } from './types';

const svgTags = new Set(INLINE_SVG_TAGS);
const TAGS = new Set(
  'h1 h2 h3 h4 h5 h6 p div span strong em b i u s mark blockquote ul ol li dl dt dd table thead tbody tfoot tr th td pre code br hr aside small sub sup'.split(
    ' '
  )
);
const CLASSES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  aside: [
    'briefing-callout',
    'briefing-accent--amber',
    'briefing-accent--blue',
    'briefing-accent--violet',
  ],
  div: [
    'briefing-entity',
    'briefing-flow',
    'briefing-flow-hub',
    'briefing-flow-inputs',
    'briefing-flow-outputs',
    'briefing-relationship',
    'briefing-scene',
    'briefing-accent--blue',
  ],
  dl: ['briefing-facts', 'briefing-accent--blue', 'briefing-accent--violet'],
  ol: ['briefing-timeline', 'briefing-accent--blue', 'briefing-accent--violet'],
  p: ['briefing-caption', 'briefing-kicker', 'briefing-lead', 'briefing-link'],
  strong: ['briefing-time'],
});
/** The closed audience vocabulary, for callers that reduce sanitized HTML to it before validating. */
export const isAudienceSlideTag = (tag: string) => TAGS.has(tag) || isSlideHtmlTag(tag);
export const audienceClassesFor = (tag: string): readonly string[] => CLASSES[tag] ?? [];
const encoder = new TextEncoder();
export function audienceTextValid(value: unknown, maxBytes: number): value is string {
  if (typeof value !== 'string' || value.length > maxBytes || value.includes('\0')) return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return encoder.encode(value).byteLength <= maxBytes;
}

const isSlideHtmlTag = (tag: string) =>
  tag === 'figure' || tag === 'figcaption' || tag === 'caption' || tag === 'wbr';

function permitsAttribute(tag: string, name: string, svg: boolean, stepSource: boolean) {
  if (stepSource && name.startsWith('data-')) return true;
  if (svg) return isInlineSvgAttribute(name, tag) && !isMarkName(name);
  if (tag === 'a') return name === 'href' || name === 'title';
  return name === 'class' || (stepSource && name === 'data-fragment-index');
}

/** Reject unsupported syntax before the inert HTML parser can repair/drop it. */
function preflight(
  html: string,
  convertLinks: boolean,
  stepSource: boolean,
  slide: boolean
): boolean {
  if (/<!--|<!|<\?/u.test(html)) return false;
  const starts = [...html.matchAll(/<\s*\/?\s*([a-zA-Z][\w:-]*)/gu)];
  if (starts.length > AUDIENCE_LIMITS.bodyNodes * 2) return false;
  for (const match of starts) {
    const tag = match[1].toLowerCase();
    const svg = slide && svgTags.has(tag);
    if (!svg && !TAGS.has(tag) && !(slide && isSlideHtmlTag(tag)) && !(convertLinks && tag === 'a'))
      return false;
    const rest = html.slice(match.index!);
    const token = /^<\s*(\/?)\s*([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/u.exec(rest);
    if (!token) return false;
    if (token[1]) {
      if (token[3].trim()) return false;
      continue;
    }
    let attrs = token[3];
    if (/\/\s*$/u.test(attrs)) {
      if (!svg && tag !== 'br' && tag !== 'hr' && !(slide && tag === 'wbr')) return false;
      attrs = attrs.replace(/\/\s*$/u, '');
    }
    const seen = new Set<string>();
    while (attrs.trim()) {
      const attr =
        /^\s+([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?(?=\s|$)/u.exec(attrs);
      if (!attr) return false;
      const name = attr[1].toLowerCase();
      const mark = stepSource && name.startsWith('data-');
      if (!attr[0].includes('=') && !mark) return false;
      if (
        seen.has(name) ||
        (!(slide && !stepSource && isProjectionName(name)) &&
          !permitsAttribute(tag, name, svg, stepSource))
      )
        return false;
      seen.add(name);
      attrs = attrs.slice(attr[0].length);
    }
    if (tag === 'a' && !seen.has('href')) return false;
  }
  return true;
}

/** The returned string contains only the closed manifest, never resource targets. */
export function validateAudienceHtml(html: unknown, convertLinks = false): string | null {
  return admitHtml(html, convertLinks, false, false);
}

/** Slide documents run in an opaque frame. Native decision views retain the HTML-only manifest. */
export function validateAudienceSlideHtml(html: unknown): string | null {
  return admitHtml(html, false, false, true);
}

function admitHtml(
  html: unknown,
  convertLinks: boolean,
  stepSource: boolean,
  slide: boolean
): string | null {
  if (
    !audienceTextValid(html, AUDIENCE_LIMITS.viewBytes) ||
    typeof document === 'undefined' ||
    !preflight(html, convertLinks, stepSource, slide)
  )
    return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  // On a stepped surface, parser repair could move text outside its hidden parent
  // (e.g. a block inside an inline paragraph). Refuse ambiguous markup rather
  // than publish text the author placed inside a fragment.
  if (
    stepSource &&
    (hasMarkInSource(html) || template.content.querySelector('.fragment')) &&
    !sameRevealStructure(html, template.innerHTML)
  )
    return null;
  let count = 0;
  function visit(node: Node, depth: number): boolean {
    if (++count > AUDIENCE_LIMITS.bodyNodes || depth > AUDIENCE_LIMITS.bodyDepth) return false;
    if (node.nodeType === 3)
      return audienceTextValid(node.textContent ?? '', AUDIENCE_LIMITS.viewBytes);
    if (node.nodeType !== 1) return false;
    const element = node as Element;
    const tag = element.localName;
    if (stepSource) {
      // Marked annotates fenced code with an optional language. The audience shows
      // the code as text; do not send the highlighting hint over the wire.
      if (
        tag === 'code' &&
        element.parentElement?.localName === 'pre' &&
        /^language-[\w+-]{1,32}$/.test(element.getAttribute('class') ?? '')
      )
        element.removeAttribute('class');
      for (const a of [...element.attributes]) {
        if (!a.name.startsWith('data-') || a.name === 'data-fragment-index') continue;
        const value = normalizeMark(a.name, a.value);
        if (value === null) element.removeAttribute(a.name);
        else if (value !== a.value) element.setAttribute(a.name, value);
      }
    }
    const projected = (a: Attr) => slide && !stepSource && acceptsProjection(a.name, a.value);
    if (isSvgElement(element)) {
      if (
        !slide ||
        !svgTags.has(tag.toLowerCase()) ||
        (tag === 'svg' && element.parentElement?.closest('svg')) ||
        ((tag === 'title' || tag === 'desc') && element.childElementCount) ||
        [...element.attributes].some(
          (a) =>
            (!stepSource && isMarkName(a.name)) ||
            (!projected(a) &&
              !keepInlineSvgAttribute(tag.toLowerCase(), a.name.toLowerCase(), a.value))
        )
      )
        return false;
      for (const child of element.childNodes) if (!visit(child, depth + 1)) return false;
      if (tag === 'svg') {
        // Enforce the shared per-graphic size/depth/reference bounds on BOTH sides of the wire.
        // The receiver additionally demands the canonical serialization (viewToTuple).
        const clean = stepSource
          ? sanitizeSlideHtml(element.outerHTML)
          : sanitizeProjectedSlideSvg(element.outerHTML);
        if (!clean.startsWith('<svg')) return false;
        // Chromium rejects setting outerHTML on a top-level template child. Replace it in
        // the inert fragment without changing the SVG admission or sanitizer policy.
        const replacement = document.createElement('template');
        replacement.innerHTML = clean;
        element.replaceWith(replacement.content);
      }
      return true;
    }
    if (
      element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      (!TAGS.has(tag) && !(slide && isSlideHtmlTag(tag)) && !(convertLinks && tag === 'a'))
    )
      return false;
    if (tag === 'a') {
      if (
        !element.hasAttribute('href') ||
        [...element.attributes].some(
          (a) => a.name !== 'href' && a.name !== 'title' && !(stepSource && isMarkName(a.name))
        )
      )
        return false;
    } else {
      if (
        [...element.attributes].some(
          (a) =>
            a.name !== 'class' &&
            !projected(a) &&
            !(stepSource && isMarkName(a.name)) &&
            !(
              stepSource &&
              element.classList.contains('fragment') &&
              a.name === 'data-fragment-index' &&
              /^\d+$/.test(a.value)
            )
        )
      )
        return false;
      if (element.hasAttribute('class')) {
        const tokens = (element.getAttribute('class') ?? '').trim().split(/[\t\n\f\r ]+/u);
        if (
          !tokens.length ||
          tokens.length > AUDIENCE_LIMITS.classes ||
          new Set(tokens).size !== tokens.length ||
          tokens.some(
            (c) =>
              !(CLASSES[tag] ?? []).includes(c) &&
              !(stepSource && tokens.includes('fragment') && (c === 'fragment' || c === 'fade-in'))
          )
        )
          return false;
        element.setAttribute('class', tokens.sort().join(' '));
      }
    }
    for (const child of [...element.childNodes]) if (!visit(child, depth + 1)) return false;
    if (tag === 'a') {
      const replacement = document.createElement('span');
      for (const attr of [...element.attributes])
        if (isMarkName(attr.name)) replacement.setAttribute(attr.name, attr.value);
      replacement.append(...element.childNodes);
      element.replaceWith(replacement);
    }
    return true;
  }
  for (const child of [...template.content.childNodes]) if (!visit(child, 1)) return null;
  const result = template.innerHTML;
  return audienceTextValid(result, AUDIENCE_LIMITS.viewBytes) ? result : null;
}

export function audienceUnavailable(
  reason: 'pending' | 'unsupported' | 'oversized' = 'unsupported'
): AudienceView {
  return Object.freeze({ version: 1, kind: 'unavailable', reason });
}
/** Input must already be the one locally materialized content string, not a SubSlide. */
export function renderAudienceSlideBody(
  selectedContent: string,
  step = 0,
  animate = false
): string | null {
  if (
    !Number.isSafeInteger(step) ||
    step < 0 ||
    !audienceTextValid(selectedContent, AUDIENCE_LIMITS.viewBytes)
  )
    return null;
  try {
    const raw = slideStepMarkup(selectedContent);
    const admitted = admitHtml(raw, true, true, true);
    if (admitted === null) return null;
    // Project the same sanitized tree as the participant, then enforce the wire manifest.
    const visible = projectSlideMarkup(admitted, step, animate);
    return step <= visible.count ? validateAudienceSlideHtml(visible.html) : null;
  } catch {
    return null;
  }
}
