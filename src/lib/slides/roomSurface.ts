import { acceptsProjection, isMarkName } from './marks';

/** The only host information the opaque deck document may receive: the name of
 * the resolved app Appearance. Each value selects static CSS in the frame; never a
 * host color string, author token, or markup fragment. */
export const ROOM_CANVASES = ['light', 'soft-light', 'dark', 'dusk', 'high-contrast'] as const;
export type RoomCanvas = (typeof ROOM_CANVASES)[number];
export const isRoomCanvas = (value: unknown): value is RoomCanvas =>
  (ROOM_CANVASES as readonly unknown[]).includes(value);

function tokenColor(style: CSSStyleDeclaration, name: string): string | undefined {
  const channels = style.getPropertyValue(name).trim().split(/\s+/);
  return channels.length === 3 ? `rgb(${channels.join(', ')})` : undefined;
}

/** The resolved app Appearance when the frame sits on that Appearance's own page
 * or panel paint. A Scenario theme that repaints its canvas, or an image behind
 * the frame, keeps the slide's own colors (`undefined`). */
/** The app theme the frame sits under: a Builder "Preview as" screen can carry its
 * own Appearance (`data-preview-app-theme`); otherwise the document root's. */
function appTheme(frame: HTMLElement): { host: HTMLElement; theme: string } {
  const scoped = frame.closest<HTMLElement>('[data-preview-app-theme]');
  if (scoped?.dataset.previewAppTheme)
    return { host: scoped, theme: scoped.dataset.previewAppTheme };
  const root = frame.ownerDocument.documentElement;
  return {
    host: root,
    theme: root.dataset.appTheme ?? (root.classList.contains('dark') ? 'dark' : 'light'),
  };
}

export function readRoomCanvas(frame: HTMLElement): RoomCanvas | undefined {
  const { host: themeHost, theme } = appTheme(frame);
  if (!isRoomCanvas(theme)) return undefined;
  const tokens = getComputedStyle(themeHost);
  const appPaint = ['--canvas', '--surface', '--surface-2'].map((name) => tokenColor(tokens, name));
  for (let host = frame.parentElement; host; host = host.parentElement) {
    const { backgroundColor, backgroundImage } = getComputedStyle(host);
    if (backgroundImage && backgroundImage !== 'none') return undefined;
    if (
      !backgroundColor ||
      backgroundColor === 'transparent' ||
      backgroundColor === 'rgba(0, 0, 0, 0)'
    )
      continue;
    return appPaint.includes(backgroundColor) ? theme : undefined;
  }
  return undefined;
}

/** "Use app colors" is the viewer's explicit choice, so it applies on any backdrop.
 * `backdrop` is the app's own canvas color, returned only when the frame does not
 * already sit on app paint (a Scenario page color or image); the host paints it
 * behind the transparent slide. It is read from the document root, outside any
 * Scenario theme scope, and never enters the iframe. */
export function readAppCanvas(
  frame: HTMLElement
): { canvas: RoomCanvas; backdrop?: string } | undefined {
  const { host, theme } = appTheme(frame);
  if (!isRoomCanvas(theme)) return undefined;
  if (readRoomCanvas(frame) === theme) return { canvas: theme };
  return { canvas: theme, backdrop: tokenColor(getComputedStyle(host), '--canvas') };
}

/** Allow ordinary semantic prose and the versioned first-party briefing vocabulary.
 * A media element, author color/class, protection marker or unfamiliar construct
 * preserves the whole selected surface. Never read its text, URLs or notes. */
const tags = new Set(
  'a aside b blockquote br caption code dd del div dl dt em h1 h2 h3 h4 h5 h6 hr i kbd li mark ol p pre s small span strong sub sup table tbody td th thead tr ul'.split(
    ' '
  )
);
const classes = new Set(
  'notes briefing-scene briefing-kicker briefing-time briefing-lead briefing-grid briefing-card briefing-facts briefing-callout briefing-callout--evidence briefing-callout--risk briefing-timeline briefing-timeline--compact briefing-caption briefing-relationship briefing-entity briefing-link briefing-flow briefing-flow-inputs briefing-flow-hub briefing-flow-outputs briefing-accent--blue briefing-accent--violet briefing-accent--amber'.split(
    ' '
  )
);
const attributes = new Set([
  'class',
  'href',
  'title',
  'lang',
  'dir',
  'start',
  'scope',
  'colspan',
  'rowspan',
]);

/** Compatibility veto only, before the sanitizer strips unsupported tags/paint.
 * A false positive keeps the authored surface. This never parses or inserts raw DOM. */
export function supportsRoomSource(raw: string): boolean {
  if (/\s(?:style|background|bgcolor|color)\s*=/i.test(raw)) return false;
  // Stage projection removes unrecognized data attributes; they still veto Room paint.
  for (const [, name] of raw.matchAll(/\s(data-[\w-]+)\s*=/gi)) {
    if (!isMarkName(name.toLowerCase()) && name.toLowerCase() !== 'data-fragment-index')
      return false;
  }
  for (const [, tag] of raw.matchAll(/<([a-z][\w:-]*)/gi)) {
    if (!tags.has(tag.toLowerCase())) return false;
  }
  return true;
}

export function supportsRoomElement(element: Element): boolean {
  return (
    tags.has(element.localName) &&
    Array.from(element.classList).every((token) => classes.has(token)) &&
    element
      .getAttributeNames()
      .every(
        (name) => attributes.has(name) || acceptsProjection(name, element.getAttribute(name) ?? '')
      )
  );
}
