import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { sanitizeHtml } from '@/lib/sanitize';
import { PRESENTER_PROTOCOL_MAX_HTML_BYTES } from './presenterProtocol';

const SAFE_FORMATTING_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'blockquote',
  'pre',
  'code',
  'hr',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'div',
  'span',
] as const;

const encoder = new TextEncoder();

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function boundedPlainHtml(value: string, maxBytes: number): string {
  const prefix = '<p>';
  const suffix = '…</p>';
  let bytes = encoder.encode(prefix + suffix).byteLength;
  if (maxBytes <= bytes) return '';

  let escaped = '';
  for (const character of value.trim()) {
    const next = escapeHtml(character);
    const nextBytes = encoder.encode(next).byteLength;
    if (bytes + nextBytes > maxBytes) break;
    escaped += next;
    bytes += nextBytes;
  }
  return escaped ? `${prefix}${escaped}${suffix}` : '';
}

function enforceHtmlCap(value: string, maxBytes: number): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) return '';
  if (encoder.encode(value).byteLength <= maxBytes) return value;
  if (typeof document === 'undefined') return boundedPlainHtml(value, maxBytes);
  const template = document.createElement('template');
  template.innerHTML = value;
  return boundedPlainHtml(template.content.textContent ?? '', maxBytes);
}

function mediaPlaceholder(label: string): HTMLSpanElement {
  const placeholder = document.createElement('span');
  placeholder.textContent = label;
  return placeholder;
}

function replaceMediaWithPlaceholders(root: DocumentFragment): void {
  const replacements: ReadonlyArray<readonly [string, string]> = [
    ['picture', '[Image omitted]'],
    ['img', '[Image omitted]'],
    ['video', '[Video omitted]'],
    ['audio', '[Audio omitted]'],
    ['iframe', '[Embedded content omitted]'],
    ['embed', '[Embedded content omitted]'],
    ['object', '[Embedded content omitted]'],
    ['canvas', '[Embedded content omitted]'],
    ['svg', '[Embedded content omitted]'],
  ];
  for (const [selector, label] of replacements) {
    for (const element of root.querySelectorAll(selector)) {
      element.replaceWith(mediaPlaceholder(label));
    }
  }
  for (const element of root.querySelectorAll('source, track')) element.remove();
}

export function sanitizePresentationFormattingHtml(
  value: string,
  maxBytes = PRESENTER_PROTOCOL_MAX_HTML_BYTES
): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return enforceHtmlCap(escapeHtml(sanitizeHtml(value)), maxBytes);
  }

  const template = document.createElement('template');
  template.innerHTML = value;
  replaceMediaWithPlaceholders(template.content);
  const baseline = sanitizeHtml(template.innerHTML);
  template.innerHTML = baseline;
  replaceMediaWithPlaceholders(template.content);
  const formattingOnly = DOMPurify.sanitize(template.innerHTML, {
    ALLOWED_TAGS: [...SAFE_FORMATTING_TAGS],
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true,
  });
  return enforceHtmlCap(formattingOnly, maxBytes);
}

/** The Presenter console is a formatting-only surface, never an authored SVG host.
 * Describe the already projected diagram so its current and next step are distinguishable. */
export function slideFormattingPreview(value: string, maxBytes: number): string {
  if (typeof document !== 'undefined' && /<svg[\s>]/i.test(value)) {
    const template = document.createElement('template');
    template.innerHTML = sanitizeHtml(value);
    for (const svg of template.content.querySelectorAll('svg')) {
      const labels = [
        svg.getAttribute('aria-label'),
        ...Array.from(svg.querySelectorAll('title,desc,text'), (el) => el.textContent),
      ].filter(Boolean);
      svg.replaceWith(mediaPlaceholder([...new Set(labels)].join(': ') || '[Diagram]'));
    }
    value = template.innerHTML;
  }
  return sanitizePresentationFormattingHtml(value, maxBytes);
}

export function renderPresentationMarkdownPreview(markdown: string, maxBytes: number): string {
  const raw = marked.parse(markdown, { async: false }) as string;
  return sanitizePresentationFormattingHtml(raw, maxBytes);
}
