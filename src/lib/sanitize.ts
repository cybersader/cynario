/**
 * Safe markdown/HTML rendering.
 *
 * Scenario content can arrive from an untrusted peer over P2P, so any HTML we
 * inject via Svelte's `{@html}` MUST be sanitized — no `<script>`, no inline
 * event handlers (`onerror`, …), no `javascript:` URLs. The pipeline is:
 *   markdown --marked--> raw HTML --DOMPurify(allowlist)--> safe HTML
 *
 * This is the single chokepoint; the Liquid-subset templating layer (later)
 * feeds its output through `sanitizeHtml` too.
 */
import { Marked, marked, type Token } from 'marked';
import {
  normalizeMark,
  isMarkName,
  isSourceMarkName,
  isProjectionName,
  acceptsProjection,
  ENTER,
  SPEED,
  SIZE,
} from './slides/marks';
import DOMPurify, { type Config } from 'dompurify';
import {
  constrainInlineSvg,
  HAS_INLINE_SVG,
  INLINE_SVG_TAGS,
  isInlineSvgAttribute,
  isStandaloneSvgBlock,
  isSvgElement,
  keepInlineSvgAttribute,
} from './safeInlineSvg';

const markdownOptions = { breaks: true, gfm: true };
marked.setOptions(markdownOptions);

// Support references are plain authored Markdown, not a template or an HTML
// surface. Strip HTML and images before parsing generated markup into the DOM.
const referenceMarkdown = new Marked({
  ...markdownOptions,
  renderer: { html: () => '', image: () => '' },
});

/** Index the whole document once so reference-style links resolve across blocks. */
export function lexReferenceMarkdown(source: string): Token[] {
  return referenceMarkdown.lexer(source);
}

/** Render a mounted reader block through the same final sanitizer as Scene prose. */
export function renderReferenceMarkdown(token: Token): string {
  return sanitizeHtml(referenceMarkdown.parser([token]));
}

// Attributes the browser FETCHES automatically (zero click) — the beacon/
// exfiltration vector. Untrusted content may only point these at inline data:/
// blob: or same-document/relative targets; anything reaching a remote origin is
// dropped. This mirrors the CSP `img-src 'self' data: blob:` (defense in depth).
const FETCHING_ATTRS = new Set(['src', 'srcset', 'poster', 'background', 'xlink:href']);
// Inline data/blob, fragment, or a relative path (but NOT protocol-relative //host).
const INLINE_OR_LOCAL = /^(?:data:|blob:|#|\.\.?\/|\/(?!\/))/i;
// Schemes allowed on link/navigation attributes (href). These need a click, so
// remote https links stay usable; dangerous schemes (javascript:, etc.) are out.
const SAFE_LINK_URI = /^(?:https?:|mailto:|tel:|#|\.\.?\/|\/(?!\/))/i;

let hookInstalled = false;
/** Install the per-attribute URL policy once (needs a DOM; browser/jsdom only). */
function installUrlHook(): void {
  if (hookInstalled) return;
  hookInstalled = true;
  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    const value = (data.attrValue ?? '').trim();
    if (isProjectionName(data.attrName)) {
      data.keepAttr = acceptsProjection(data.attrName, data.attrValue);
      return;
    }
    if (isSourceMarkName(data.attrName)) {
      const mark = normalizeMark(data.attrName, node.getAttribute(data.attrName) ?? '');
      if (mark === null) data.keepAttr = false;
      else data.attrValue = mark;
      return;
    }
    if (isSvgElement(node)) {
      if (!keepInlineSvgAttribute(node.localName.toLowerCase(), data.attrName, value)) {
        data.keepAttr = false;
      }
      return;
    }
    if (!value) return;
    const fetching = FETCHING_ATTRS.has(data.attrName);
    if (fetching || data.attrName === 'href' || data.attrName === 'action') {
      // Match the browser's treatment of path separators and embedded URL whitespace.
      const url = value.replace(/[\t\r\n]/g, '').replaceAll('\\', '/');
      const policy = fetching ? INLINE_OR_LOCAL : SAFE_LINK_URI;
      if (!policy.test(value) || !policy.test(url)) data.keepAttr = false;
    }
  });
}

/** Render untrusted markdown to sanitized HTML. */
export function renderMarkdownSafe(
  content: string,
  observeRawHtml?: (raw: string) => void
): string {
  if (!content) {
    observeRaw('', observeRawHtml);
    return '';
  }
  const raw = marked.parse(content, { async: false }) as string;
  observeRaw(raw, observeRawHtml);
  return sanitizeHtml(raw);
}

/** Per-call observation only: no replacement value or observer failure reaches rendering. */
function observeRaw(raw: string, observer?: (raw: string) => void): void {
  try {
    const result: unknown = observer?.(raw);
    // Async observers never delay rendering; rejected observer work stays isolated.
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      void Promise.resolve(result).catch(() => {});
    }
  } catch {
    /* Local sanitization and its ordering are unchanged. */
  }
}

/** Sanitize an HTML string against an allowlist (XSS-safe). */
export function sanitizeHtml(html: string): string {
  return sanitize(html, htmlPolicy);
}

/** Slides have no Scene slots or app data attributes. */
export function sanitizeSlideHtml(html: string): string {
  return sanitize(html, slidePolicy);
}

function sanitize(html: string, policy: Config): string {
  if (!html) return '';
  // DOMPurify needs a DOM (browser / jsdom). If it's ever called without one
  // (e.g. unexpected SSR), strip all tags rather than emit unsanitized HTML —
  // fail closed, never open.
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return html.replace(/<[^>]*>/g, '');
  }
  installUrlHook();
  if (html.length > MAX_HTML_WITH_SVG || !HAS_INLINE_SVG.test(html)) {
    return DOMPurify.sanitize(html, policy);
  }
  return sanitizeWithSvg(html, policy).innerHTML;
}

const MAX_HTML_WITH_SVG = 512 * 1024;
const htmlPolicy: Config = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'],
  FORBID_ATTR: ['style', ENTER, SPEED, SIZE],
};

const slidePolicy: Config = {
  ...htmlPolicy,
  FORBID_TAGS: [...(htmlPolicy.FORBID_TAGS ?? []), 'template'],
  ALLOW_DATA_ATTR: false,
  ADD_ATTR: (name: string) => isMarkName(name) || name === 'data-fragment-index',
};

/** Audience wire only, after closed attribute validation. Preserve projected presets
 * through the same per-SVG limits and local reference canonicalization as source. */
export function sanitizeProjectedSlideSvg(html: string): string {
  return sanitize(html, {
    ...slidePolicy,
    FORBID_ATTR: ['style'],
    ADD_ATTR: (name: string) => isProjectionName(name),
  });
}

function sanitizeWithSvg(html: string, policy: Config = htmlPolicy): HTMLElement {
  // RETURN_DOM with WHOLE_DOCUMENT disabled returns the sanitized HTML body.
  const body = DOMPurify.sanitize(html, {
    ...policy,
    ADD_TAGS: INLINE_SVG_TAGS,
    ADD_ATTR: (name, tag) =>
      isInlineSvgAttribute(name, tag) ||
      (typeof policy.ADD_ATTR === 'function' && policy.ADD_ATTR(name, tag)),
    RETURN_DOM: true,
  }) as HTMLElement;
  constrainInlineSvg(body);
  return body;
}

/** Admit only one SVG, never neighboring or namespace-escaped raw HTML. */
export function sanitizeStandaloneSvg(source: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  if (!isStandaloneSvgBlock(source)) return '';
  installUrlHook();
  const body = sanitizeWithSvg(source.trim());
  const root = body.firstElementChild;
  if (
    !root ||
    !isSvgElement(root) ||
    root.localName !== 'svg' ||
    Array.from(body.childNodes).some((node) => node !== root && !!node.textContent?.trim()) ||
    body.childElementCount !== 1
  )
    return '';
  return root.outerHTML;
}
