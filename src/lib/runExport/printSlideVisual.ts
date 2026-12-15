/**
 * The authored slide as the player draws it, reduced to the closed audience vocabulary for print.
 *
 * The player renders a slide with `slideStepMarkup` + `projectSlideMarkup`, which sanitize with
 * the slide DOMPurify policy and silently drop what they do not allow (an unknown SVG attribute,
 * a style attribute, an author class). The audience wire validator is stricter: it refuses the
 * whole slide when the unsanitized source carries any of those, so a slide with one
 * `letter-spacing` attribute printed as raw text or not at all. This starts from the player's own
 * sanitized and projected tree, drops (never refuses) what the closed vocabulary does not hold,
 * then runs the unchanged audience validator over the result.
 *
 * Full facilitator only: it reads authored source. Observer-safe keeps the strict participant
 * window record.
 */
import { slideStepMarkup, projectSlideMarkup } from '@/lib/slides/steps';
import {
  audienceClassesFor,
  isAudienceSlideTag,
  validateAudienceHtml,
  validateAudienceSlideHtml,
} from '@/lib/presentation/audience/surface';
import { INLINE_SVG_TAGS, isSvgElement, keepInlineSvgAttribute } from '@/lib/safeInlineSvg';

const svgTags = new Set(INLINE_SVG_TAGS);
const REMOVE =
  'aside.notes,[hidden],script,style,template,source,track,button,input,select,textarea,form,label,link,meta,noscript';
/** Media the print cannot play or load. Each leaves a short line so the reader knows it was there. */
const MEDIA: Readonly<Record<string, string>> = {
  video: 'Video not included in print',
  audio: 'Audio not included in print',
  iframe: 'Embedded page not included in print',
  object: 'Embedded content not included in print',
  embed: 'Embedded content not included in print',
  canvas: 'Drawing not included in print',
};
const BLOCK = new Set(
  'address article details dialog fieldset footer header hgroup main nav section summary center'.split(
    ' '
  )
);

/** Replace media with a short plain line; nested media inside replaced media go with it. */
function replaceMedia(root: DocumentFragment) {
  for (const node of [...root.querySelectorAll(Object.keys(MEDIA).join(','))]) {
    if (!root.contains(node)) continue;
    const note = node.ownerDocument.createElement('em');
    note.textContent = MEDIA[node.localName];
    node.replaceWith(note);
  }
}

/**
 * A decision page body as the player showed it, reduced for a Full facilitator print: starts from
 * the player's sanitized HTML, drops what the closed audience vocabulary does not hold (author
 * classes, inline styles, alignment and language hints, comments), turns an image into its
 * description and media into a short line, then runs the unchanged audience validator. Never used
 * for Observer-safe or participant copies, which keep the strict check.
 */
export function printBodyHtml(html: string | null | undefined): string | null {
  if (!html?.trim() || html.length > 262144 || typeof document === 'undefined') return null;
  try {
    const t = document.createElement('template');
    t.innerHTML = html;
    const comments = document.createTreeWalker(t.content, NodeFilter.SHOW_COMMENT);
    const drop: Node[] = [];
    for (let n = comments.nextNode(); n; n = comments.nextNode()) drop.push(n);
    for (const n of drop) n.parentNode?.removeChild(n);
    replaceMedia(t.content);
    // A task list checkbox prints as its state.
    for (const box of t.content.querySelectorAll('input[type="checkbox"]'))
      box.replaceWith((box as HTMLInputElement).hasAttribute('checked') ? '[x] ' : '[ ] ');
    for (const n of t.content.querySelectorAll(REMOVE)) n.remove();
    // Graphics print through the slide path; here one that could not be admitted leaves a line.
    for (const svg of [...t.content.querySelectorAll('svg')]) {
      if (!t.content.contains(svg)) continue;
      const note = document.createElement('em');
      note.textContent = 'Graphic not included in print';
      svg.replaceWith(note);
    }
    for (const node of [...t.content.querySelectorAll('*')].reverse()) {
      if (!t.content.contains(node)) continue;
      const tag = node.localName;
      if (tag === 'img') {
        const alt = node.getAttribute('alt')?.trim();
        const note = node.ownerDocument.createElement('em');
        note.textContent = alt ? `Image: ${alt}` : 'Image not included in print';
        node.replaceWith(note);
        continue;
      }
      if (tag === 'a') {
        const href = node.getAttribute('href');
        for (const a of [...node.attributes]) node.removeAttribute(a.name);
        node.setAttribute('href', href || '#');
        continue;
      }
      if (
        !isAudienceSlideTag(tag) ||
        tag === 'figure' ||
        tag === 'figcaption' ||
        tag === 'caption'
      ) {
        const keep = node.ownerDocument.createElement(
          BLOCK.has(tag) || tag === 'figure' ? 'div' : 'span'
        );
        keep.append(...node.childNodes);
        node.replaceWith(keep);
        continue;
      }
      const allowed = audienceClassesFor(tag);
      const classes = [...node.classList].filter((c) => allowed.includes(c));
      for (const a of [...node.attributes]) node.removeAttribute(a.name);
      if (classes.length) node.setAttribute('class', [...new Set(classes)].sort().join(' '));
    }
    const out = t.innerHTML.trim();
    return out ? validateAudienceHtml(out, true) : null;
  } catch {
    return null;
  }
}

export function printSlideVisual(content: string | null | undefined, step = 0): string | null {
  if (
    !content?.trim() ||
    content.length > 262144 ||
    typeof document === 'undefined' ||
    !Number.isSafeInteger(step) ||
    step < 0 ||
    /\{\{|\{%/.test(content)
  )
    return null;
  try {
    const raw = slideStepMarkup(content);
    if (!raw) return null;
    const projected = projectSlideMarkup(raw, step);
    if (step > projected.count) return null;
    const t = document.createElement('template');
    t.innerHTML = projected.html.replace(/<\/?section(?:\s[^>]*)?>/gi, '');
    for (const n of t.content.querySelectorAll(REMOVE)) n.remove();
    replaceMedia(t.content);
    // Deepest first, so a replaced parent never revisits detached children.
    for (const node of [...t.content.querySelectorAll('*')].reverse()) {
      if (!t.content.contains(node)) continue;
      if (isSvgElement(node)) {
        reduceSvg(node);
        continue;
      }
      reduceHtml(node);
    }
    const html = t.innerHTML.trim();
    if (!html) return null;
    return validateAudienceSlideHtml(html);
  } catch {
    return null;
  }
}

function reduceSvg(node: Element) {
  const tag = node.localName.toLowerCase();
  const nested = tag === 'svg' && node.parentElement?.closest('svg');
  if (!svgTags.has(tag) || nested) {
    node.remove();
    return;
  }
  if ((tag === 'title' || tag === 'desc') && node.childElementCount)
    node.textContent = node.textContent ?? '';
  for (const a of [...node.attributes])
    if (!keepInlineSvgAttribute(tag, a.name.toLowerCase(), a.value)) node.removeAttribute(a.name);
}

function reduceHtml(node: Element) {
  const doc = node.ownerDocument;
  const tag = node.localName;
  if (tag === 'img') {
    // The preview cannot load images (closed content policy). Keep the author's description.
    const alt = node.getAttribute('alt')?.trim();
    if (alt) {
      const figure = doc.createElement('figure');
      const caption = doc.createElement('figcaption');
      caption.textContent = alt;
      figure.append(caption);
      node.replaceWith(figure);
    } else node.remove();
    return;
  }
  if (!isAudienceSlideTag(tag)) {
    const keep = doc.createElement(BLOCK.has(tag) ? 'div' : 'span');
    keep.append(...node.childNodes);
    node.replaceWith(keep);
    return;
  }
  const allowed = audienceClassesFor(tag);
  const classes = [...node.classList].filter((c) => allowed.includes(c));
  for (const a of [...node.attributes]) node.removeAttribute(a.name);
  if (classes.length) node.setAttribute('class', [...new Set(classes)].sort().join(' '));
}
