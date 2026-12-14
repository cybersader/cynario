import type { Deck } from '@/lib/slides/parseDeck';
import { authoredStaticSurfaces } from '@/lib/scenarioHome/authoredStaticSurfaces';
import { renderAudienceSlideBody } from '@/lib/presentation/audience/surface';
import { fitReportGraphics } from './staticReportVisual';
import { printSlideVisual } from './printSlideVisual';

/** Full facilitator only. Work across surface boundaries so a conditional that starts on one
 * slide cannot be mistaken for unconditional material on the next. Never read today's revision. */
export function facilitatorDeckReferences(deck: Deck) {
  const slides = deck.slides.flatMap((s) => s.stack);
  const parts = authoredStaticSurfaces(slides.map((s) => s.content));
  return new Map(slides.map((s, i) => [s, parts?.[i]?.body ?? null]));
}

/** An authored reference, never an observed reconstruction. Try the closed participant renderer
 * first, then the player's own sanitized slide reduced to the closed vocabulary. The caller labels
 * it once, outside the slide: nothing is added inside the slide itself. */
export function facilitatorSlideReference(
  body: string | null | undefined,
  step = 0
): string | null {
  if (!body?.trim() || body.length > 262144 || typeof document === 'undefined') return null;
  if (/\{\{|\{%/.test(body)) return null;
  const html = renderAudienceSlideBody(body, step) || printSlideVisual(body, step);
  return html?.trim() ? fitReportGraphics(html) : null;
}
