import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { parseDeck } from './parseDeck';
import {
  flattenSlides,
  isSlidesPosition,
  type SlidesPosition,
  type SlidesSurface,
} from './presenterAdapter';
import { availableThemes, themeCss } from './revealAssets';

marked.setOptions({ breaks: true, gfm: true });

/** Maximum authored bytes inspected while deriving one collection title. */
export const SLIDES_TITLE_MAX_SCAN_BYTES = 32 * 1024;
/** Maximum UTF-8 bytes returned for one title, including a truncation ellipsis. */
export const SLIDES_TITLE_MAX_BYTES = 256;
export const SLIDES_THUMBNAIL_MAX_SOURCE_BYTES = 64 * 1024;
export const SLIDES_THUMBNAIL_MAX_BODY_BYTES = 96 * 1024;
export const SLIDES_THUMBNAIL_MAX_DOCUMENT_BYTES = 128 * 1024;

const encoder = new TextEncoder();
const THEMES = new Set(availableThemes());
const UNTITLED_SLIDE = 'Untitled slide';
const FORMATTING_TAGS = [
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

const MEDIA_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['picture', 'Image'],
  ['img', 'Image'],
  ['video', 'Video'],
  ['audio', 'Audio'],
  ['iframe', 'Embedded content'],
  ['embed', 'Embedded content'],
  ['object', 'Embedded content'],
  ['canvas', 'Embedded content'],
  ['svg', 'Embedded content'],
];

const MEDIA_BEARING_SELECTOR = [
  '[background]',
  '[data-background]',
  '[data-background-image]',
  '[data-background-video]',
  '[data-background-iframe]',
  '[data-background-video-loop]',
  '[data-background-video-muted]',
].join(',');

const ACTIVE_SELECTOR = 'form, input, button, textarea, select, option, label, details, summary';
const REMOTE_URL_TEXT = /\bhttps?:\/\/[^\s<>"']+|(^|[\s(])\/\/[A-Za-z0-9.-]+[^\s<>"']*/gi;
const MEDIA_HTML_TAGS = new Set([
  'picture',
  'img',
  'video',
  'audio',
  'iframe',
  'embed',
  'object',
  'canvas',
  'svg',
  'source',
  'track',
]);
const VOID_MEDIA_HTML_TAGS = new Set(['img', 'embed', 'source', 'track']);
const HIDDEN_RAW_HTML_TAGS = new Set([...MEDIA_HTML_TAGS, 'script', 'style', 'template']);

export interface SlidesPresenterCollectionItem {
  key: string;
  position: SlidesPosition;
  ordinal: number;
  title: string;
  /** Exact authored surface markdown. Runtime bindings remain unresolved. */
  content: string;
}

export interface SlidesPresenterCollection {
  theme: string;
  total: number;
  items: SlidesPresenterCollectionItem[];
}

export type SlidesThumbnailUnavailableReason =
  | 'invalid-surface'
  | 'source-too-large'
  | 'body-too-large'
  | 'document-too-large'
  | 'render-failed';

export type SlidesStaticThumbnailResult =
  | { status: 'available'; html: string }
  | { status: 'unavailable'; reason: SlidesThumbnailUnavailableReason; html: string };

export interface SlidesStaticThumbnailOptions {
  theme?: string;
  maxSourceBytes?: number;
  maxBodyBytes?: number;
  maxDocumentBytes?: number;
}

function bytes(value: string): number {
  return encoder.encode(value).byteLength;
}

function validByteLimit(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function normalizeTheme(value: string | undefined): string {
  return value && THEMES.has(value) ? value : 'black';
}

function safeThemeCss(name: string): string {
  return themeCss(name).replace(/@font-face\s*{[^{}]*}/g, '');
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function utf8Prefix(value: string, maxBytes: number): string {
  let result = '';
  let used = 0;
  for (const character of value) {
    const size = bytes(character);
    if (used + size > maxBytes) break;
    result += character;
    used += size;
  }
  return result;
}

function boundedTitle(value: string): string {
  const normalized = normalizeText(value);
  if (!normalized) return UNTITLED_SLIDE;
  if (bytes(normalized) <= SLIDES_TITLE_MAX_BYTES) return normalized;

  const suffix = '…';
  return `${utf8Prefix(normalized, SLIDES_TITLE_MAX_BYTES - bytes(suffix)).trimEnd()}${suffix}`;
}

function isUnicodeScalarValue(value: number): boolean {
  return (
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 0x10ffff &&
    (value < 0xd800 || value > 0xdfff)
  );
}

function invalidNumericEntities(value: string): string {
  return value.replace(/&(?:#(\d+)|#x([\da-f]+));/gi, (entity, decimal, hex) => {
    const codePoint = decimal ? Number(decimal) : Number.parseInt(hex, 16);
    return isUnicodeScalarValue(codePoint) ? entity : '�';
  });
}

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
  };
  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (entity, decimal, hex, name) => {
    if (decimal || hex) {
      const codePoint = decimal ? Number(decimal) : Number.parseInt(hex, 16);
      if (!isUnicodeScalarValue(codePoint)) return '�';
      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return '�';
      }
    }
    return named[String(name).toLowerCase()] ?? entity;
  });
}

function tokenRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

interface RawHtmlTag {
  start: number;
  end: number;
  name: string;
  closing: boolean;
  selfClosing: boolean;
}

/** Scan real tag boundaries while ignoring tag-like strings inside quoted attributes. */
function scanRawHtmlTags(value: string): RawHtmlTag[] {
  const tags: RawHtmlTag[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const start = value.indexOf('<', cursor);
    if (start < 0) break;

    let index = start + 1;
    while (/\s/.test(value[index] ?? '')) index += 1;
    const closing = value[index] === '/';
    if (closing) {
      index += 1;
      while (/\s/.test(value[index] ?? '')) index += 1;
    }
    const nameMatch = /^[a-z][\w:-]*/i.exec(value.slice(index));
    if (!nameMatch) {
      cursor = start + 1;
      continue;
    }
    const name = nameMatch[0].toLowerCase();
    index += nameMatch[0].length;

    let quote: '"' | "'" | null = null;
    while (index < value.length) {
      const character = value[index];
      if (quote) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === '>') {
        const tagTail = value.slice(start, index);
        tags.push({
          start,
          end: index + 1,
          name,
          closing,
          selfClosing: !closing && (/\/\s*$/.test(tagTail) || VOID_MEDIA_HTML_TAGS.has(name)),
        });
        cursor = index + 1;
        break;
      }
      index += 1;
    }
    if (index >= value.length) break;
  }
  return tags;
}

function stripHtmlMediaPayloads(value: string): string {
  const source = value.replace(/<!--[\s\S]*?-->/g, '');
  const tags = scanRawHtmlTags(source);
  const hiddenStack: string[] = [];
  let result = '';
  let cursor = 0;

  for (const tag of tags) {
    if (hiddenStack.length === 0) result += source.slice(cursor, tag.start);

    if (tag.closing) {
      if (hiddenStack.length > 0) {
        const matching = hiddenStack.lastIndexOf(tag.name);
        if (matching >= 0) hiddenStack.length = matching;
      } else {
        result += source.slice(tag.start, tag.end);
      }
    } else if (HIDDEN_RAW_HTML_TAGS.has(tag.name)) {
      if (!tag.selfClosing) hiddenStack.push(tag.name);
    } else if (hiddenStack.length === 0) {
      result += source.slice(tag.start, tag.end);
    }
    cursor = tag.end;
  }

  if (hiddenStack.length === 0) result += source.slice(cursor);
  return result;
}

function stripRawHtmlTags(value: string): string {
  const tags = scanRawHtmlTags(value);
  let result = '';
  let cursor = 0;
  for (const tag of tags) {
    result += value.slice(cursor, tag.start);
    cursor = tag.end;
  }
  return result + value.slice(cursor);
}

function htmlTagDescriptor(
  value: string
): { name: string; closing: boolean; selfClosing: boolean; closesInline: boolean } | null {
  const tags = scanRawHtmlTags(value);
  const first = tags[0];
  if (!first || first.start !== 0) return null;
  return {
    name: first.name,
    closing: first.closing,
    selfClosing: first.selfClosing,
    closesInline:
      !first.closing && tags.slice(1).some((tag) => tag.closing && tag.name === first.name),
  };
}

function normalizedVisibleText(value: string): string {
  return normalizeText(redactRemoteUrl(decodeHtmlEntities(invalidNumericEntities(value))));
}

function appendVisibleTokenText(
  tokens: readonly unknown[],
  output: string[],
  state: { mediaDepth: number }
): void {
  for (const value of tokens) {
    const token = tokenRecord(value);
    if (!token) continue;

    if (token.type === 'image') continue;
    if (token.type === 'html' && typeof token.raw === 'string') {
      const tag = htmlTagDescriptor(token.raw);
      if (state.mediaDepth > 0) {
        if (tag?.closing && MEDIA_HTML_TAGS.has(tag.name)) state.mediaDepth -= 1;
        else if (
          tag &&
          !tag.closing &&
          MEDIA_HTML_TAGS.has(tag.name) &&
          !tag.selfClosing &&
          !tag.closesInline
        ) {
          state.mediaDepth += 1;
        }
        continue;
      }
      if (tag && MEDIA_HTML_TAGS.has(tag.name)) {
        if (!tag.closing && !tag.selfClosing && !tag.closesInline) state.mediaDepth += 1;
        continue;
      }
      const htmlText = stripRawHtmlTags(stripHtmlMediaPayloads(token.raw));
      if (htmlText) output.push(htmlText);
      continue;
    }
    if (state.mediaDepth > 0) continue;

    if (Array.isArray(token.tokens)) {
      appendVisibleTokenText(token.tokens, output, state);
      continue;
    }
    if (Array.isArray(token.items)) {
      appendVisibleTokenText(token.items, output, state);
      continue;
    }
    if (
      (token.type === 'text' ||
        token.type === 'codespan' ||
        token.type === 'code' ||
        token.type === 'escape') &&
      typeof token.text === 'string'
    ) {
      output.push(token.text);
    }
  }
}

function visibleTextFromTokens(tokens: readonly unknown[]): string {
  const output: string[] = [];
  appendVisibleTokenText(tokens, output, { mediaDepth: 0 });
  return normalizedVisibleText(output.join(' '));
}

function visibleTextFromMarkdown(value: string): string {
  try {
    return visibleTextFromTokens(marked.lexer(value));
  } catch {
    return '';
  }
}

function markdownLineText(line: string): string {
  return visibleTextFromMarkdown(line);
}

function rawHtmlHeading(value: string): string | null {
  const inertHtml = stripHtmlMediaPayloads(value);
  const tags = scanRawHtmlTags(inertHtml);
  for (let index = 0; index < tags.length; index += 1) {
    const opening = tags[index];
    if (opening.closing || opening.selfClosing || !/^h[1-3]$/.test(opening.name)) continue;
    const closing = tags.slice(index + 1).find((tag) => tag.closing && tag.name === opening.name);
    if (!closing) continue;
    return visibleTextFromMarkdown(inertHtml.slice(opening.end, closing.start)) || null;
  }
  return null;
}

function firstHeading(tokens: readonly unknown[]): string | null {
  for (const value of tokens) {
    const token = tokenRecord(value);
    if (!token) continue;
    if (
      token.type === 'heading' &&
      typeof token.depth === 'number' &&
      token.depth >= 1 &&
      token.depth <= 3
    ) {
      const title = Array.isArray(token.tokens)
        ? visibleTextFromTokens(token.tokens)
        : typeof token.text === 'string'
          ? visibleTextFromMarkdown(token.text)
          : '';
      if (title) return title;
    }
    if (token.type === 'html' && typeof token.raw === 'string') {
      const title = rawHtmlHeading(token.raw);
      if (title) return title;
    }
    if (Array.isArray(token.tokens)) {
      const nested = firstHeading(token.tokens);
      if (nested) return nested;
    }
    if (Array.isArray(token.items)) {
      const nested = firstHeading(token.items);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Derive one deterministic title without inspecting more than
 * `SLIDES_TITLE_MAX_SCAN_BYTES` or returning more than `SLIDES_TITLE_MAX_BYTES`.
 * Parsing is DOM-independent so browser and non-browser collection metadata match.
 */
export function extractAuthoredSlideTitle(content: string): string {
  const scan = utf8Prefix(content, SLIDES_TITLE_MAX_SCAN_BYTES);
  try {
    const heading = firstHeading(marked.lexer(scan));
    if (heading) return boundedTitle(heading);
  } catch {
    // Continue to the bounded, line-oriented fallback below.
  }

  for (const line of scan.split(/\r?\n/)) {
    const text = markdownLineText(line);
    if (text) return boundedTitle(text);
  }
  return UNTITLED_SLIDE;
}

export function slidesCoordinateKey(position: SlidesPosition): string {
  return `h${position.horizontal}-v${position.vertical}`;
}

function collectionItem(surface: SlidesSurface, index: number): SlidesPresenterCollectionItem {
  return {
    key: slidesCoordinateKey(surface.position),
    position: { ...surface.position },
    ordinal: index + 1,
    title: extractAuthoredSlideTitle(surface.subSlide.content),
    content: surface.subSlide.content,
  };
}

export function buildSlidesPresenterCollection(sceneContent: string): SlidesPresenterCollection {
  const deck = parseDeck(sceneContent);
  const items = flattenSlides(deck).map(collectionItem);
  return {
    theme: normalizeTheme(deck.head.theme),
    total: items.length,
    items,
  };
}

function samePosition(left: SlidesPosition, right: SlidesPosition): boolean {
  return left.horizontal === right.horizontal && left.vertical === right.vertical;
}

export function isSlidesCollectionItemCurrent(
  item: SlidesPresenterCollectionItem,
  confirmedPosition: unknown
): boolean {
  return isSlidesPosition(confirmedPosition) && samePosition(item.position, confirmedPosition);
}

export function isSlidesCollectionItemNext(
  item: SlidesPresenterCollectionItem,
  confirmedNext: unknown
): boolean {
  return isSlidesPosition(confirmedNext) && samePosition(item.position, confirmedNext);
}

function placeholder(label: string): HTMLSpanElement {
  const element = document.createElement('span');
  element.className = 'cynario-media-placeholder';
  element.textContent = `[${label} omitted]`;
  return element;
}

function replaceMedia(root: DocumentFragment): void {
  for (const element of root.querySelectorAll('[style]')) {
    if (
      /(?:url\s*\(|@import|background(?:-image)?\s*:)/i.test(element.getAttribute('style') ?? '')
    ) {
      element.replaceWith(placeholder('Background media'));
    }
  }
  for (const element of root.querySelectorAll(MEDIA_BEARING_SELECTOR)) {
    element.replaceWith(placeholder('Background media'));
  }
  for (const [selector, label] of MEDIA_REPLACEMENTS) {
    for (const element of root.querySelectorAll(selector)) {
      if (element.parentNode) element.replaceWith(placeholder(label));
    }
  }
  for (const element of root.querySelectorAll('source, track')) element.remove();
}

function unwrap(element: Element): void {
  element.replaceWith(...Array.from(element.childNodes));
}

function removeInteractivity(root: DocumentFragment): void {
  for (const anchor of root.querySelectorAll('a')) unwrap(anchor);
  for (const active of root.querySelectorAll(ACTIVE_SELECTOR)) unwrap(active);
}

function redactRemoteUrl(value: string): string {
  return value.replace(REMOTE_URL_TEXT, (_match, prefix: string | undefined) =>
    prefix ? `${prefix}[External URL omitted]` : '[External URL omitted]'
  );
}

function redactRemoteUrlsFailClosed(root: DocumentFragment): void {
  const visibleText = root.textContent ?? '';
  const redacted = redactRemoteUrl(visibleText);
  if (redacted === visibleText) return;

  // A URL can span formatting nodes (`ht<strong>tps://…</strong>`). Flatten
  // only this adversarial body so no reconstructed visible URL survives.
  const paragraph = document.createElement('p');
  paragraph.textContent = redacted;
  root.replaceChildren(paragraph);
}

function sanitizeStaticBody(rawHtml: string): string {
  const template = document.createElement('template');
  template.innerHTML = rawHtml;
  replaceMedia(template.content);
  removeInteractivity(template.content);

  const formattingOnly = DOMPurify.sanitize(template.innerHTML, {
    ALLOWED_TAGS: [...FORMATTING_TAGS],
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true,
  });
  template.innerHTML = formattingOnly;
  redactRemoteUrlsFailClosed(template.content);
  return template.innerHTML;
}

const PREVIEW_UNAVAILABLE_DOCUMENT = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; media-src 'none'; frame-src 'none'; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'">
<style>html,body{margin:0;height:100%;background:#171717;color:#e5e5e5;font:600 1rem/1.4 system-ui,sans-serif}body{display:grid;place-items:center}p{margin:1rem;text-align:center}</style>
</head>
<body><p>Preview unavailable</p></body>
</html>`;

function previewUnavailableHtml(maxDocumentBytes: number): string {
  if (bytes(PREVIEW_UNAVAILABLE_DOCUMENT) <= maxDocumentBytes) {
    return PREVIEW_UNAVAILABLE_DOCUMENT;
  }
  // Plain text is valid inert srcdoc content. Tiny caller caps receive the
  // longest UTF-8-safe prefix possible rather than an oversized fallback.
  return utf8Prefix('Preview unavailable', maxDocumentBytes);
}

function unavailable(
  reason: SlidesThumbnailUnavailableReason,
  maxDocumentBytes = SLIDES_THUMBNAIL_MAX_DOCUMENT_BYTES
): SlidesStaticThumbnailResult {
  return { status: 'unavailable', reason, html: previewUnavailableHtml(maxDocumentBytes) };
}

function staticDocument(body: string, theme: string): string {
  return `<!DOCTYPE html>
<html data-cynario-theme="${escapeHtmlAttribute(theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; media-src 'none'; frame-src 'none'; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'">
<style>${safeThemeCss(theme)}</style>
<style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:var(--r-background-color,#171717);color:var(--r-main-color,#fff)}
body{display:grid;place-items:center;font-family:var(--r-main-font,system-ui,sans-serif)}
.cynario-thumbnail{box-sizing:border-box;width:100%;max-height:100%;padding:5%;overflow:hidden;font-size:clamp(.55rem,2.2vw,1rem);line-height:1.35}
.cynario-thumbnail>:first-child{margin-top:0}.cynario-thumbnail>:last-child{margin-bottom:0}
.cynario-media-placeholder{display:block;padding:.75em;border:1px dashed currentColor;border-radius:.35em;opacity:.72;text-align:center}
</style>
</head>
<body><main class="reveal"><section class="cynario-thumbnail">${body}</section></main></body>
</html>`;
}

export function renderStaticSlideThumbnailHtml(
  surfaceContent: unknown,
  options: SlidesStaticThumbnailOptions = {}
): SlidesStaticThumbnailResult {
  const maxSourceBytes = options.maxSourceBytes ?? SLIDES_THUMBNAIL_MAX_SOURCE_BYTES;
  const maxBodyBytes = options.maxBodyBytes ?? SLIDES_THUMBNAIL_MAX_BODY_BYTES;
  const maxDocumentBytes = options.maxDocumentBytes ?? SLIDES_THUMBNAIL_MAX_DOCUMENT_BYTES;
  const fallbackCap = validByteLimit(maxDocumentBytes)
    ? maxDocumentBytes
    : SLIDES_THUMBNAIL_MAX_DOCUMENT_BYTES;

  if (
    typeof surfaceContent !== 'string' ||
    !validByteLimit(maxSourceBytes) ||
    !validByteLimit(maxBodyBytes) ||
    !validByteLimit(maxDocumentBytes) ||
    typeof document === 'undefined'
  ) {
    return unavailable('invalid-surface', fallbackCap);
  }
  if (bytes(surfaceContent) > maxSourceBytes) {
    return unavailable('source-too-large', maxDocumentBytes);
  }

  try {
    const raw = marked.parse(surfaceContent, { async: false }) as string;
    const body = sanitizeStaticBody(raw);
    if (bytes(body) > maxBodyBytes) return unavailable('body-too-large', maxDocumentBytes);

    const html = staticDocument(body, normalizeTheme(options.theme));
    if (bytes(html) > maxDocumentBytes) {
      return unavailable('document-too-large', maxDocumentBytes);
    }
    return { status: 'available', html };
  } catch {
    return unavailable('render-failed', maxDocumentBytes);
  }
}
