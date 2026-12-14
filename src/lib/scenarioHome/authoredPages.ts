import { getNodeOutputs, type Scenario } from '@/types/scenario';
import { authoredStaticSurfaces } from './authoredStaticSurfaces';
import { parseDeck } from '@/lib/slides/parseDeck';
import type { MarkupParserId } from '@/lib/markup/parser';
import {
  renderStaticReportSource,
  renderStaticScenarioBody,
} from '@/lib/runExport/staticReportVisual';

// A browser print sheet holds the entire document at once. Refuse oversized documents
// before mounting any part of them, rather than quietly dropping the final branches.
export const MAX_AUTHORED_PDF_SURFACES = 500;
export class AuthoredPdfTooLarge extends Error {}

export interface AuthoredPdfPage {
  scene: number;
  title: string;
  slide: string | null;
  theme: string | null;
  html: string;
  choices: string[];
  mediaNote: string | null;
  varies: boolean;
}

/** Authored fields only. No runtime resolution, storage lookup or asset loading. The caller
 * chooses the markup engine (the saved declaration for history, the app setting for Home). */
export function authoredPagesWithEngine(
  scenario: Scenario,
  engine: MarkupParserId
): AuthoredPdfPage[] {
  const pages: AuthoredPdfPage[] = [];
  if (scenario.nodes.length > MAX_AUTHORED_PDF_SURFACES) throw new AuthoredPdfTooLarge();
  for (const [i, node] of scenario.nodes.entries()) {
    const data = node.data;
    const deck = data.sceneMode === 'slides' ? parseDeck(data.content) : null;
    const surfaces = deck?.slides.flatMap(({ stack }, h) =>
      stack.map(({ content }, v) => ({
        source: content,
        slide: `Slide ${h + 1}${stack.length > 1 ? `.${v + 1}` : ''}`,
      }))
    );
    const bodies = surfaces?.length
      ? surfaces
      : [{ source: deck ? '' : data.content, slide: null }];
    if (pages.length + bodies.length > MAX_AUTHORED_PDF_SURFACES) throw new AuthoredPdfTooLarge();
    const choices = getNodeOutputs(node)
      .map((output, index) => ({ output, order: output.order ?? index }))
      .sort((a, b) => a.order - b.order)
      .flatMap(({ output }) => (output.label?.trim() ? [output.label] : []));
    const dynamic = bodies.some((b) => /{{|{%/.test(b.source));
    const projected = dynamic ? authoredStaticSurfaces(bodies.map((b) => b.source)) : null;
    for (const [j, { source, slide }] of bodies.entries()) {
      const part = projected?.[j];
      // A conditional may span multiple surfaces. If its structure isn't understood, never
      // mistake an intermediate slide with no tokens of its own for unconditional content.
      const body = part?.body ?? (dynamic && deck ? '' : source);
      const image = data.image?.accessibility;
      pages.push({
        scene: i + 1,
        title: data.title?.trim() || 'Untitled scene',
        slide,
        theme: slide ? deck?.head.theme || 'black' : null,
        varies: part?.varies ?? (dynamic && !!deck),
        html: slide
          ? renderStaticReportSource(body, true)
          : renderStaticScenarioBody(body, engine, new Set(getNodeOutputs(node).map((o) => o.id))),
        choices: j + 1 === bodies.length ? choices : [],
        mediaNote:
          data.sceneMode === 'image'
            ? `Image omitted.${image?.kind === 'described' ? ` ${image.description}` : ''}`
            : data.sceneMode === 'video'
              ? 'Video playback is unavailable in print.'
              : null,
      });
    }
  }
  return pages;
}
