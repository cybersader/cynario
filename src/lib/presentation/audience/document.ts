import { CONTROLLED_REVEAL_SCRIPT, REVEAL_CSS, themeCss } from '@/lib/slides/revealAssets';
import { BRIEFING_THEME_CSS, SLIDE_SURFACE_CSS } from '@/lib/slides/briefingTheme';
import type { AudienceView } from './types';
import { base64url, utf8, validateAudienceView } from './codec';

let scriptHash: Promise<string> | null = null;
function trustedScriptHash(): Promise<string> {
  scriptHash ??= crypto.subtle
    .digest('SHA-256', utf8.encode(CONTROLLED_REVEAL_SCRIPT).buffer as ArrayBuffer)
    .then(
      (bytes) => base64url(new Uint8Array(bytes)).replace(/-/gu, '+').replace(/_/gu, '/') + '='
    );
  return scriptHash;
}
/** The caller must discard this async result if its live-view identity changed. */
export async function buildAudienceSlideDocument(
  view: Extract<AudienceView, { kind: 'slides' }>
): Promise<string> {
  const valid = validateAudienceView(view);
  if (!valid || valid.kind !== 'slides') throw new Error('invalid-view');
  const hash = await trustedScriptHash();
  const briefing = valid.theme === 'briefing-v1';
  const theme = themeCss(briefing ? 'white' : valid.theme)
    .replace(/@font-face\s*\{[^{}]*\}/gu, '')
    .replace(/@import\s+[^;]+;/gu, '');
  const csp = `default-src 'none'; base-uri 'none'; connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; object-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; manifest-src 'none'; form-action 'none'; script-src 'sha256-${hash}'; script-src-attr 'none'; style-src 'unsafe-inline'`;
  return `<!doctype html><html data-cynario-embedded="true" data-cynario-transition="none" data-cynario-theme="${briefing ? 'briefing-v1' : 'stock'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${REVEAL_CSS}\n${theme}\n${briefing ? BRIEFING_THEME_CSS : ''}\n:root{--r-main-font:system-ui,sans-serif;--r-heading-font:system-ui,sans-serif;--r-code-font:ui-monospace,monospace;}\n${SLIDE_SURFACE_CSS}</style></head><body><div data-slide-overflow-cue aria-live="polite"></div><div class="reveal"><div class="slides"><section><div data-slide-scroll tabindex="0" role="region" aria-label="Read-only slide content. Scroll to read."><div data-slide-content>${valid.bodyHtml}</div></div></section></div></div><script>${CONTROLLED_REVEAL_SCRIPT}</script></body></html>`;
}
