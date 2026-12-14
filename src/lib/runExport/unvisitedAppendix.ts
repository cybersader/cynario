import type { Scenario } from '@/types/scenario';
import type { MarkupParserId } from '@/lib/markup/parser';
import {
  authoredPagesWithEngine,
  AuthoredPdfTooLarge,
  type AuthoredPdfPage,
} from '@/lib/scenarioHome/authoredPages';

export type UnvisitedPages = () => readonly AuthoredPdfPage[] | 'too-large' | 'unavailable';

/** Full facilitator, matching revision only. Nothing renders until the facilitator asks for
 * scene content, and the whole appendix shares the authored PDF surface budget. */
export function unvisitedPages(
  scenario: Scenario,
  visited: { has(id: string): boolean },
  engine: MarkupParserId | null
): UnvisitedPages {
  let cached: ReturnType<UnvisitedPages> | undefined;
  return () => {
    if (cached) return cached;
    if (!engine) return (cached = 'unavailable');
    try {
      cached = authoredPagesWithEngine(
        { ...scenario, nodes: scenario.nodes.filter((node) => !visited.has(node.id)) },
        engine
      );
    } catch (error) {
      if (!(error instanceof AuthoredPdfTooLarge)) throw error;
      cached = 'too-large';
    }
    return cached;
  };
}
