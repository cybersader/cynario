/**
 * The player's own deck theme CSS, scoped to one printed slide stage each.
 *
 * The player loads one reveal theme per slide document (`:root` variables, `.reveal-viewport`
 * background, `.reveal` typography). A printed run holds many slides, possibly from decks with
 * different themes, in one document, so each theme is rewritten to apply only inside
 * `.stage[data-stage-theme="<name>"]`. The viewer's "Use app colors" palettes from
 * SLIDE_SURFACE_CSS are scoped the same way to `.stage[data-room="<appearance>"]`.
 *
 * Only style rules (and the media rules around them) are kept: no @font-face, @import or
 * keyframes, so nothing can request a resource. The preview's closed content policy would block
 * one anyway.
 */
import { themeCss } from '@/lib/slides/revealAssets';
import { SLIDE_SURFACE_CSS } from '@/lib/slides/briefingTheme';
import type { RoomCanvas } from '@/lib/slides/roomSurface';

/** Themes the player ships; anything else plays as `black`. */
export const STAGE_THEMES = ['briefing-v1', 'black', 'white', 'simple', 'night', 'league'] as const;

/** The app canvas each Appearance paints behind a transparent "Use app colors" slide
 * (src/styles/tokens.css `--canvas`). */
export const ROOM_CANVAS_PAINT: Readonly<Record<RoomCanvas, string>> = {
  light: 'rgb(250, 250, 250)',
  'soft-light': 'rgb(232, 228, 217)',
  dark: 'rgb(9, 9, 11)',
  dusk: 'rgb(43, 48, 62)',
  'high-contrast': 'rgb(7, 11, 16)',
};

type Mapper = (selector: string) => string | null;

function rules(css: string): CSSRuleList | null {
  try {
    if (typeof CSSStyleSheet === 'function' && 'replaceSync' in CSSStyleSheet.prototype) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css.replace(/@import[^;]*;/g, ''));
      return sheet.cssRules;
    }
  } catch {
    /* Fall through to an inert document. */
  }
  if (typeof document === 'undefined') return null;
  const doc = document.implementation.createHTMLDocument('');
  const style = doc.createElement('style');
  style.textContent = css.replace(/@import[^;]*;/g, '');
  doc.head.append(style);
  return style.sheet?.cssRules ?? null;
}

function rewrite(list: CSSRuleList, map: Mapper): string {
  const out: string[] = [];
  for (const rule of Array.from(list)) {
    if (rule instanceof CSSStyleRule || rule.constructor?.name === 'CSSStyleRule') {
      const style = rule as CSSStyleRule;
      const selectors = splitSelectors(style.selectorText)
        .map(map)
        .filter((s): s is string => !!s);
      if (selectors.length && style.style.cssText)
        out.push(`${selectors.join(', ')} { ${style.style.cssText} }`);
    } else if ('media' in rule && 'cssRules' in rule) {
      const media = rule as CSSMediaRule;
      const inner = rewrite(media.cssRules, map);
      if (inner) out.push(`@media ${media.media.mediaText} { ${inner} }`);
    }
  }
  return out.join('\n');
}

/** Split a selector list on top-level commas (not those inside :is(...) or [..]). */
function splitSelectors(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

/** Map one selector from a slide document into the stage scope. */
export function scopeSelector(selector: string, scope: string): string {
  const root = /^(?::root|html)(?![\w-])/.exec(selector);
  let rest = root ? selector.slice(root[0].length) : selector;
  // `:root body`, `html .reveal-viewport`: the document, body and viewport are all the stage.
  rest = rest.replace(/^\s*(?:body|\.reveal-viewport)(?![\w-])/, '');
  if (!root && rest === selector) return `${scope} ${selector}`;
  return `${scope}${rest}`;
}

const themeCache = new Map<string, string>();

/** Scoped CSS for one stage theme name (unknown names are not emitted). */
export function stageThemeCss(name: string): string {
  if (!(STAGE_THEMES as readonly string[]).includes(name)) return '';
  const cached = themeCache.get(name);
  if (cached !== undefined) return cached;
  const scope = `.stage[data-stage-theme="${name}"]`;
  const list = rules(themeCss(name));
  const css = list ? rewrite(list, (s) => scopeSelector(s, scope)) : '';
  themeCache.set(name, css);
  return css;
}

let roomCache: string | undefined;

/** The preview's paper options Grayscale and No backgrounds. */
export const INK_SCOPE = 'body:is(.monochrome, .no-decoration)';
const COLOUR_SCOPE = 'body:not(.monochrome, .no-decoration)';

/** Map one "Use app colors" selector to the stages. In Colour, a stage takes the palette it
 * carries in `data-room`. Grayscale and No backgrounds print every slide on white paper, so
 * every stage (deck colors included) takes the light app palette: dark ink, light accents,
 * never light text left on a removed dark background. */
export function roomSelectors(selector: string): string[] {
  if (!selector.includes('data-cynario-room')) return [];
  const scoped = `.stage${scopeSelector(selector, '')}`.replaceAll(
    'data-cynario-room',
    'data-room'
  );
  const rooms = [...selector.matchAll(/data-cynario-room="([^"]+)"/g)].map((m) => m[1]);
  if (rooms.some((room) => room !== 'light')) return [`${COLOUR_SCOPE} ${scoped}`];
  const ink = scoped.replace(/^\.stage\[data-room(?:="light")?\]/, `${INK_SCOPE} .stage`);
  return [scoped, ...(ink !== scoped ? [ink] : [])];
}

/** "Use app colors" palettes for stages that carry `data-room`, and the paper palette. */
export function stageRoomCss(): string {
  if (roomCache !== undefined) return roomCache;
  const list = rules(SLIDE_SURFACE_CSS);
  const css = list
    ? rewrite(list, (s) => {
        const out = roomSelectors(s);
        return out.length ? out.join(', ') : null;
      })
    : '';
  const paint = Object.entries(ROOM_CANVAS_PAINT)
    .map(
      ([room, color]) =>
        `${COLOUR_SCOPE} .stage.stage[data-room="${room}"] { background: ${color}; }`
    )
    .join('\n');
  roomCache = `${css}\n${paint}`;
  return roomCache;
}

/** Every theme the stages may use, then the app color palettes, in the cascade order the player
 * applies them (theme first, app colors over it). */
export function allStageCss(): string {
  return [...STAGE_THEMES.map(stageThemeCss), stageRoomCss()].join('\n');
}
