import { acceptsMark, isMarkName } from './slides/marks';

// Deliberately narrower than DOMPurify's full SVG profile. No active elements,
// embedded content, filters, link navigation, or reference-based cloning (<use>).
const SVG_NS = 'http://www.w3.org/2000/svg';
export const INLINE_SVG_TAGS = [
  'svg',
  'g',
  'title',
  'desc',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
];
const svgTags = new Set(INLINE_SVG_TAGS);
const gradientTags = new Set(['lineargradient', 'radialgradient']);

// Match lowercase names for DOMPurify and for the SVG DOM's camel-case names.
const svgAttrs = new Set([
  'xmlns',
  'xmlns:xlink',
  'viewbox',
  'preserveaspectratio',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'dx',
  'dy',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'fr',
  'd',
  'points',
  'pathlength',
  'transform',
  'vector-effect',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'color',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'textlength',
  'lengthadjust',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'offset',
  'stop-color',
  'stop-opacity',
  'href',
  'xlink:href',
  'id',
  'role',
  'aria-label',
  'aria-hidden',
]);

export const HAS_INLINE_SVG = /<svg(?=[\s/>])/i;
const MAX_SVG_SIZE = 64 * 1024;
const MAX_SVG_NODES = 1024;
const MAX_SVG_DEPTH = 24;
const ID = '[a-zA-Z_][a-zA-Z0-9_.:-]{0,127}';
const idPattern = new RegExp(`^${ID}$`);
const fragment = new RegExp(`^#(${ID})$`);
const paintReference = new RegExp(`^url\\(\\s*(?:(['"])#(${ID})\\1|#(${ID}))\\s*\\)$`, 'i');
// Positive CSS grammar: no escapes, variables, multiple functions, or URL fallback.
const color = /^(?:[a-z]+|#[\da-f]{3,8}|(?:rgba?|hsla?)\([\d\s.,+%/-]+\))$/i;

export function isSvgElement(node: Node): node is SVGElement {
  return node.nodeType === 1 && (node as Element).namespaceURI === SVG_NS;
}

export function isInlineSvgAttribute(attr: string, tag: string): boolean {
  return svgTags.has(tag) && (svgAttrs.has(attr) || isMarkName(attr));
}

export function keepInlineSvgAttribute(tag: string, name: string, value: string): boolean {
  if (!isInlineSvgAttribute(name, tag)) return false;
  if (isMarkName(name)) return acceptsMark(name, value);
  if (name === 'href' || name === 'xlink:href') {
    return gradientTags.has(tag) && fragment.test(value);
  }
  if (name === 'fill' || name === 'stroke') return color.test(value) || paintReference.test(value);
  if (name === 'color' || name === 'stop-color') return color.test(value);
  if (name === 'id') return gradientTags.has(tag) && idPattern.test(value);
  if (name === 'xmlns') return tag === 'svg' && value === SVG_NS;
  if (name === 'xmlns:xlink') return tag === 'svg' && value === 'http://www.w3.org/1999/xlink';
  // Every other admitted attribute is inert presentation/geometry or accessibility text.
  return !/url\s*\(/i.test(value);
}

/** Keep the restricted SVG vocabulary and bound rendering work per graphic. */
export function constrainInlineSvg(body: HTMLElement): void {
  const trees: Array<HTMLElement | DocumentFragment> = [body];
  while (trees.length) {
    for (const node of trees.pop()!.querySelectorAll('svg, title, template')) {
      if (!node.parentNode || node.parentElement?.closest('svg')) continue;
      if (isSvgElement(node)) {
        if (node.localName === 'svg' && !constrainGraphic(node)) node.remove();
      } else if (node.localName === 'title') {
        // Only SVG gains <title>; the original HTML-only profile drops it.
        node.remove();
      } else if (node instanceof HTMLTemplateElement) {
        trees.push(node.content);
      }
    }
  }
}

function constrainGraphic(root: Element): boolean {
  const elements: Element[] = [];
  const gradients = new Map<string, Element | null>();
  const pending = [{ node: root as Node, depth: 1 }];
  let nodes = 0;
  let size = 0;
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (node !== root && !node.parentNode) continue;
    if (++nodes > MAX_SVG_NODES || depth > MAX_SVG_DEPTH) return false;
    if (!isSvgElement(node)) {
      if (node.nodeType === 3) size += node.nodeValue?.length ?? 0;
      else node.parentNode?.removeChild(node);
    } else {
      const tag = node.localName.toLowerCase();
      if (!svgTags.has(tag) || (tag === 'svg' && node !== root)) {
        node.remove();
        continue;
      }
      elements.push(node);
      size += tag.length + 2;
      for (const attr of Array.from(node.attributes)) size += attr.name.length + attr.value.length;
      const id = node.getAttribute('id');
      if (id) gradients.set(id, gradients.has(id) ? null : node);
      for (let child = node.lastChild; child; child = child.previousSibling) {
        if (pending.length + nodes >= MAX_SVG_NODES) return false;
        pending.push({ node: child, depth: depth + 1 });
      }
      // These SVG names are HTML integration points; keep them text-only.
      if (tag === 'title' || tag === 'desc') {
        for (const child of Array.from(node.children)) child.remove();
      }
    }
    if (size > MAX_SVG_SIZE) return false;
  }

  const linkedGradients = new Set(
    Array.from(gradients.values()).filter(
      (node) => node?.hasAttribute('href') || node?.hasAttribute('xlink:href')
    )
  );
  for (const node of elements) {
    for (const name of ['fill', 'stroke']) {
      const match = node.getAttribute(name)?.trim().match(paintReference);
      if (match && !gradients.get(match[2] ?? match[3])) node.removeAttribute(name);
    }
    // Gradient inheritance is allowed one hop, only to a distinct definition
    // in this SVG. Snapshot links before removal to avoid order-dependent chains.
    for (const name of ['href', 'xlink:href']) {
      const value = node.getAttribute(name);
      if (!value) continue;
      const ref = value.trim().match(fragment)?.[1];
      const target = ref && gradients.get(ref);
      if (!target || target === node || linkedGradients.has(target)) node.removeAttribute(name);
    }
  }
  scopeGradientIds(root, elements, gradients);
  return true;
}

/** Gradient ids resolve page-wide, so two graphics that both define `#g` would paint
 * with whichever comes first. Prefix every kept id, and the references to it, with a
 * hash of this graphic so each one paints with its own definitions. The hash keeps
 * the output deterministic: identical graphics share ids, which is harmless. */
const SCOPE_PREFIX = /^s[0-9a-f]{8}-/;
const SCOPE_PREFIX_G = /\bs[0-9a-f]{8}-/g;

function scopeGradientIds(
  root: Element,
  elements: readonly Element[],
  gradients: ReadonlyMap<string, Element | null>
): void {
  if (!gradients.size) return;
  // Strip an earlier pass's prefix so sanitizing twice yields the same output.
  const source = root.outerHTML.replace(SCOPE_PREFIX_G, '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const prefix = `s${(hash >>> 0).toString(16).padStart(8, '0')}-`;
  const scoped = new Map<string, string | null>();
  for (const [id, node] of gradients) {
    const next = prefix + id.replace(SCOPE_PREFIX, '');
    scoped.set(id, node && idPattern.test(next) ? next : null);
  }
  for (const node of elements) {
    const id = node.getAttribute('id');
    if (id !== null) {
      const next = scoped.get(id);
      if (next) node.setAttribute('id', next);
      else node.removeAttribute('id');
    }
    for (const name of ['fill', 'stroke']) {
      const match = node.getAttribute(name)?.trim().match(paintReference);
      if (!match) continue;
      const next = scoped.get(match[2] ?? match[3]);
      if (next) node.setAttribute(name, `url(#${next})`);
      else node.removeAttribute(name);
    }
    for (const name of ['href', 'xlink:href']) {
      const ref = node.getAttribute(name)?.trim().match(fragment)?.[1];
      if (!ref) continue;
      const next = scoped.get(ref);
      if (next) node.setAttribute(name, `#${next}`);
      else node.removeAttribute(name);
    }
  }
}

/** The non-HTML scene engines admit complete, static SVG blocks only. */
export function isStandaloneSvgBlock(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length <= MAX_SVG_SIZE &&
    /^<svg(?=[\s>])/i.test(trimmed) &&
    /<\/svg\s*>$/i.test(trimmed) &&
    !/[{}﷐﷑]/.test(trimmed)
  );
}
