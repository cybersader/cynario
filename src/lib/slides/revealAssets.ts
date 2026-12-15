/**
 * Bundled reveal.js assets.
 *
 * The actual asset strings live in `revealAssets.generated.ts`, produced by
 * `scripts/generate-reveal-assets.mjs` (run via the pre* npm hooks). That
 * script reads reveal.js from node_modules and inlines it as string
 * constants, so a rendered deck ships everything it needs — no CDN at
 * runtime, no network, no localhost port (the slides-ng hard constraint and
 * Cynario's zero-infrastructure ethos).
 *
 * The generated file is gitignored; if it's missing, run
 * `bun run gen:reveal-assets`.
 */

import { BRIEFING_THEME, BRIEFING_THEME_CSS } from './briefingTheme';
import {
  REVEAL_JS as JS,
  REVEAL_CSS as CSS,
  THEMES_BY_NAME,
  LOCAL_FONT_STYLE,
  INLINE_FONT_STYLE,
  CONTROLLED_REVEAL_SCRIPT as CONTROLLED_SCRIPT,
} from './revealAssets.generated';

export const REVEAL_JS = JS;
export const REVEAL_CSS = CSS;
/**
 * Self-hosted @font-face (Inter/JetBrains Mono, same faces as the rest of the
 * app) + a `:root` override pointing every reveal theme's font vars at them.
 * Stock themes' own Google Fonts `@import`s are stripped at generation time
 * (see generate-reveal-assets.mjs) — this is what replaces them, so decks
 * render with local fonts everywhere, including air-gapped deploys.
 */
export const REVEAL_LOCAL_FONTS = LOCAL_FONT_STYLE;
/** Request-free local font faces for ordinary target-only opaque surfaces. */
export const REVEAL_INLINE_FONTS = INLINE_FONT_STYLE;
export const CONTROLLED_REVEAL_SCRIPT = CONTROLLED_SCRIPT;

export function themeCss(name?: string): string {
  if (name === BRIEFING_THEME)
    return `${THEMES_BY_NAME.white.replace(/@font-face\s*{[^{}]*}/g, '')}\n${BRIEFING_THEME_CSS}`;
  return THEMES_BY_NAME[name ?? 'black'] ?? THEMES_BY_NAME.black;
}

export function availableThemes(): string[] {
  return [...Object.keys(THEMES_BY_NAME), BRIEFING_THEME].sort();
}
