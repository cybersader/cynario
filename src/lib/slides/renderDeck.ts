/**
 * Render a parsed deck to a self-contained HTML document string, suitable for
 * an `<iframe srcdoc>`. Mirrors the slides-ng approach: bundled reveal.js +
 * theme, markdown converted with `marked`, speaker notes as reveal `<aside>`.
 *
 * Inline delivery is the safe default. Ordinary Player and offline SCORM opt
 * into same-origin external runtime files; facilitated surfaces stay inline.
 */

import { projectSlideMarkup, slideStepMarkup } from './steps';
import { renderMarkdownSafe } from '@/lib/sanitize';
import { BRIEFING_THEME, BRIEFING_THEME_CSS, SLIDE_SURFACE_CSS } from './briefingTheme';
import type { Deck, SubSlide } from './parseDeck';
import {
  isRoomCanvas,
  supportsRoomElement,
  supportsRoomSource,
  type RoomCanvas,
} from './roomSurface';
import { getSubSlideAt, isSlidesPositionInDeck, type SlidesPosition } from './presenterAdapter';
import {
  CONTROLLED_REVEAL_SCRIPT,
  REVEAL_JS,
  REVEAL_CSS,
  REVEAL_INLINE_FONTS,
  themeCss,
} from './revealAssets';
import { SLIDES_RUNTIME_ASSETS } from './revealAssets.generated';

export type SlidesRuntimeDelivery = 'inline' | 'external';

export interface RenderOptions {
  /** Only for a forward reveal within the same slide. */
  animateStep?: boolean;
  /** Request-free by default; only ordinary Player and SCORM opt into external files. */
  runtimeDelivery?: SlidesRuntimeDelivery;
  /** Theme name; falls back to deck head `theme`, then 'black'. */
  theme?: string;
  /** Reveal transition (none/fade/slide/convex/concave/zoom). */
  transition?: string;
  /** embedded:true → no fullscreen grab, controls minimal (in-player default). */
  embedded?: boolean;
  /** Legacy package option; fonts are now embedded in inline or external CSS. */
  fontBase?: string;
  /**
   * Target-only surfaces serve two distinct callers. Ordinary Player/package
   * playback preserves the full local-font deck styling; facilitated playback
   * stays request-free with explicit system stacks inside its opaque iframe.
   */
  surfacePolicy?: 'ordinary' | 'facilitated';
  /** Ephemeral host-issued token, only for standalone, unlocked external playback. */
  slideKeyToken?: string;
  /** Per-document geometry capability; honored only by compatible external ordinary surfaces. */
  slideFitToken?: string;
  /** Keep authored descendants inert while the trusted content region remains scrollable. */
  contentInteractionLocked?: boolean;
  /** Opt-in "Use app colors": the resolved app Appearance whose static ink palette the
   * surface adopts over any theme. Authored SVG artwork and media keep their own paint. */
  roomCanvas?: RoomCanvas;
  viewerTextSize?: import('@/lib/presentation/presentationSettings').ViewerTextSize;
  /** Viewer "Fit all" slide size: shrink graphics, then the content, before scrolling. */
  fitAll?: boolean;
  /** Whether the slide passes the prose compatibility check (same sanitization pass);
   * it gates touch auto-fit, not Text size. */
  onTextCapability?: (available: boolean) => void;
}

const OPAQUE_SURFACE_FONT_STYLE = `:root {
  --r-main-font: system-ui, sans-serif;
  --r-heading-font: system-ui, sans-serif;
  --r-code-font: ui-monospace, monospace;
}`;

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function themeCssWithoutFontFaces(name: string): string {
  return themeCss(name).replace(/@font-face\s*{[^{}]*}/g, '');
}

const SAFE_TRANSITIONS = new Set(['none', 'fade', 'slide', 'convex', 'concave', 'zoom']);

function safeTransition(value: string): string {
  return SAFE_TRANSITIONS.has(value) ? value : 'slide';
}

/** JSON for an inline script text node, including the HTML parser boundary. */
export function serializeInlineScriptJson(value: string | boolean): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll(String.fromCharCode(0x2028), '\\u2028')
    .replaceAll(String.fromCharCode(0x2029), '\\u2029');
}

function runtimeUrl(name: keyof typeof SLIDES_RUNTIME_ASSETS): string {
  // Astro uses / (or its deployment base); the offline SCO build uses ./.
  return escapeHtmlAttribute(`${import.meta.env.BASE_URL}runtime/${SLIDES_RUNTIME_ASSETS[name]}`);
}

function stylesheet(name: keyof typeof SLIDES_RUNTIME_ASSETS): string {
  return `<link rel="stylesheet" href="${runtimeUrl(name)}">`;
}

function themeStylesheet(theme: string): string {
  const name = `theme-${theme}`;
  const key = Object.hasOwn(SLIDES_RUNTIME_ASSETS, name)
    ? (name as keyof typeof SLIDES_RUNTIME_ASSETS)
    : 'theme-black';
  return stylesheet(key);
}

function renderDeckMarkdown(content: string, observeRawHtml?: (raw: string) => void): string {
  // `section` belongs exclusively to the authored deck topology. DOMPurify makes
  // the fragment safe; unwrapping any surviving authored section tags prevents
  // raw markup from becoming a nested Reveal stack.
  return renderMarkdownSafe(content, observeRawHtml).replace(/<\/?section(?:\s[^>]*)?>/gi, '');
}

function prepareSurface(value: string, compatible: boolean) {
  if (!compatible || typeof document === 'undefined') return { html: value, compatible: false };
  const template = document.createElement('template');
  template.innerHTML = value;
  return {
    html: value,
    compatible:
      compatible && [...template.content.querySelectorAll('*')].every(supportsRoomElement),
  };
}

function renderBody(sub: SubSlide, observeRawHtml?: (raw: string) => void): string {
  const content = renderDeckMarkdown(sub.content, observeRawHtml);
  const note = sub.note ? `<aside class="notes">${renderDeckMarkdown(sub.note)}</aside>` : '';
  return `${content}${note}`;
}

function renderSub(sub: SubSlide): string {
  return `<section>${renderBody(sub)}</section>`;
}

function renderSlides(deck: Deck): string {
  return deck.slides
    .map((slide) => {
      if (slide.stack.length === 1) return renderSub(slide.stack[0]);
      // vertical stack → nested <section>
      return `<section>${slide.stack.map((sub) => renderSub(sub)).join('\n')}</section>`;
    })
    .join('\n');
}

export function renderDeckHtml(deck: Deck, opts: RenderOptions = {}): string {
  const theme = opts.theme ?? deck.head.theme ?? 'black';
  const transition = safeTransition(opts.transition ?? deck.head.transition ?? 'slide');
  const embedded = opts.embedded !== false;
  if (opts.runtimeDelivery === 'external') {
    return `<!DOCTYPE html>
<html data-cynario-embedded="${embedded}" data-cynario-transition="${escapeHtmlAttribute(transition)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${stylesheet('reveal-style')}
${themeStylesheet(theme)}
${stylesheet('fonts')}
${stylesheet('deck')}
</head>
<body>
<div class="reveal"><div class="slides">${renderSlides(deck)}</div></div>
<script src="${runtimeUrl('reveal')}"></script>
<script src="${runtimeUrl('initialize')}"></script>
</body>
</html>`;
  }
  const localFonts = REVEAL_INLINE_FONTS;

  const slidesHtml = renderSlides(deck);

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${REVEAL_CSS}</style>
<style>${themeCss(theme)}</style>
<style>${localFonts}</style>
<style>
  html, body { margin: 0; height: 100%; background: transparent; }
  .reveal { height: 100%; }
</style>
</head>
<body>
<div class="reveal"><div class="slides">${slidesHtml}</div></div>
<script>${REVEAL_JS}</script>
<script>
  Reveal.initialize({
    embedded: ${serializeInlineScriptJson(embedded)},
    controls: true,
    progress: true,
    hash: false,
    transition: ${serializeInlineScriptJson(transition)},
    keyboardCondition: 'focused',
    // Let content keep growing with room-sized frames (Reveal's default stops at 2x).
    maxScale: 6,
    // Reveal auto-switches to its SCROLL view once the presentation is narrower
    // than \`scrollActivationWidth\` (stock default 435px): which the Scene
    // editor's preview rail always is. That view reads/writes \`sessionStorage\`,
    // and sessionStorage THROWS a SecurityError inside our opaque-origin
    // \`allow-scripts\` sandbox (no allow-same-origin, deliberately: see
    // SlidesView.svelte). Activation aborts mid-flight, leaving
    // \`.loading-scroll-mode\` (visibility:hidden) stuck on the viewport, the
    // controls collapsed to 0×0 and the deck non-navigable: a Slides Scene
    // simply "didn't work". Decks here always render into a fitted, fixed-aspect
    // stage, so the narrow-viewport scroll view has no purpose: disable it.
    // \`null\` fails the renderer's own \`typeof === 'number'\` guard.
    scrollActivationWidth: null
  });
</script>
</body>
</html>`;
}

/** Render one validated host-selected H/V surface with Reveal navigation disabled. */
export function renderDeckSurfaceHtml(
  deck: Deck,
  position: SlidesPosition,
  opts: RenderOptions = {}
): string {
  if (!isSlidesPositionInDeck(deck, position)) {
    throw new RangeError('Slides position does not exist in the parsed deck.');
  }
  const subSlide = getSubSlideAt(deck, position);
  if (!subSlide) {
    throw new RangeError('Slides position does not exist in the parsed deck.');
  }

  const theme = opts.theme ?? deck.head.theme ?? 'black';
  const transition = safeTransition(opts.transition ?? deck.head.transition ?? 'slide');
  const embedded = opts.embedded !== false;
  const surfacePolicy = opts.surfacePolicy ?? 'facilitated';
  const briefing = theme === BRIEFING_THEME;
  const themeStyle = briefing
    ? `${themeCssWithoutFontFaces('white')}\n${BRIEFING_THEME_CSS}`
    : surfacePolicy === 'ordinary'
      ? themeCss(theme)
      : themeCssWithoutFontFaces(theme);
  const fontStyle =
    !briefing && surfacePolicy === 'ordinary' ? REVEAL_INLINE_FONTS : OPAQUE_SURFACE_FONT_STYLE;
  const inspect =
    briefing &&
    deck.head.theme === BRIEFING_THEME &&
    (opts.viewerTextSize !== undefined || !!opts.slideFitToken || !!opts.onTextCapability) &&
    Object.keys(deck.head).every((key) => key === 'theme' || key === 'transition');
  const raw = slideStepMarkup(subSlide.content);
  const step = position.step ?? 0;
  const visible = projectSlideMarkup(raw, step, opts.animateStep);
  const stripSections = (html: string) => html.replace(/<\/?section(?:\s[^>]*)?>/gi, '');
  const prepared = prepareSurface(stripSections(visible.html), inspect && supportsRoomSource(raw));
  opts.onTextCapability?.(prepared.compatible);
  // App colors apply to every theme and slide. The value is one of a closed set of
  // names; the frame maps it to static CSS (SLIDE_SURFACE_CSS).
  const roomAttribute = isRoomCanvas(opts.roomCanvas)
    ? ` data-cynario-room="${opts.roomCanvas}"`
    : '';
  // Text size applies to every ordinary slide, designed ones included. The frame
  // scales the content's font size only; SVG and media keep their own geometry.
  // The compatibility check above still decides touch auto-fit.
  const textAttribute =
    surfacePolicy === 'ordinary' &&
    (opts.viewerTextSize === 'large' || opts.viewerTextSize === 'extra-large')
      ? ` data-view-text="${opts.viewerTextSize}"`
      : '';
  // A fixed valueless attribute; touch auto-height (data-cynario-auto-fit) wins.
  const fitAllAttribute = (fit: boolean) =>
    opts.fitAll === true && !fit ? ' data-cynario-fit-all' : '';
  // Fit all measures each slide once, in its final state: later steps keep their
  // space as invisible placeholders, so the graphic and scale never change mid-slide.
  const autoFit =
    opts.runtimeDelivery === 'external' &&
    surfacePolicy === 'ordinary' &&
    prepared.compatible &&
    !opts.contentInteractionLocked &&
    /^[0-9a-f]{32}$/.test(opts.slideFitToken ?? '');
  const body =
    fitAllAttribute(autoFit) && visible.count > step
      ? stripSections(projectSlideMarkup(raw, step, opts.animateStep, true).html)
      : prepared.html;
  const surface = `<section><div data-slide-scroll tabindex="0" role="region" aria-label="${opts.contentInteractionLocked ? 'Read-only slide content. Scroll to read.' : 'Slide content'}"><div data-slide-content${opts.contentInteractionLocked ? ' inert' : ''}>${body}</div></div></section>`;

  // Facilitated surfaces stay request-free even if a caller requests external delivery.
  if (opts.runtimeDelivery === 'external' && surfacePolicy === 'ordinary') {
    const fit = autoFit;
    const fitScript = fit
      ? `<script src="${runtimeUrl('frame-fit')}" data-slide-fit="${opts.slideFitToken}"></script>`
      : '';
    const keyScript =
      !opts.contentInteractionLocked && opts.slideKeyToken
        ? `<script src="${runtimeUrl('frame-keys')}" data-slide-keys="${escapeHtmlAttribute(opts.slideKeyToken)}"></script>`
        : '';
    return `<!DOCTYPE html>
<html data-cynario-embedded="${embedded}" data-cynario-transition="${escapeHtmlAttribute(transition)}" data-cynario-surface-policy="${surfacePolicy}" data-cynario-theme="${briefing ? BRIEFING_THEME : 'stock'}"${roomAttribute}${textAttribute}${fit ? ' data-cynario-auto-fit' : ''}${fitAllAttribute(fit)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${stylesheet('reveal-style')}
${themeStylesheet(theme)}
${stylesheet(!briefing && surfacePolicy === 'ordinary' ? 'fonts' : 'system-fonts')}
${stylesheet('surface')}
</head>
<body>
<div data-slide-overflow-cue aria-live="polite"></div>
<div class="reveal"><div class="slides">${surface}</div></div>
<script src="${runtimeUrl('controlled')}"></script>${keyScript}${fitScript}
</body>
</html>`;
  }

  return `<!DOCTYPE html>
<html data-cynario-embedded="${embedded}" data-cynario-transition="${escapeHtmlAttribute(transition)}" data-cynario-surface-policy="${surfacePolicy}" data-cynario-theme="${briefing ? BRIEFING_THEME : 'stock'}"${roomAttribute}${textAttribute}${fitAllAttribute(false)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${REVEAL_CSS}</style>
<style>${themeStyle}</style>
<style>${fontStyle}</style>
<style>${SLIDE_SURFACE_CSS}</style>
</head>
<body>
<div data-slide-overflow-cue aria-live="polite"></div>
<div class="reveal"><div class="slides">${surface}</div></div>
<script>${CONTROLLED_REVEAL_SCRIPT}</script>
</body>
</html>`;
}
