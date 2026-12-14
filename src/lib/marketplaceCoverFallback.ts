import type { MarketplaceEntry } from '@/lib/marketplace';
import { sanitizeSceneModeSummary } from '@/lib/sceneModeSummary';
import type { Scenario, ScenarioNode } from '@/types/scenario';

/**
 * Build the spoiler-safe input consumed by the existing Scenario cover fallback.
 * The source-qualified listing identity is the stable visual seed; sanitized Mode
 * presence remains only as the shared, vocabulary-level decorative cue.
 */
export function marketplaceCoverFallbackScenario(
  entry: Pick<MarketplaceEntry, 'id' | 'source' | 'sceneModes'>
): Pick<Scenario, 'id' | 'nodes'> {
  const summary = sanitizeSceneModeSummary(entry.sceneModes);
  const nodes: ScenarioNode[] = (summary?.modes ?? []).map(({ mode }, index) => ({
    id: `mode-${index}`,
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: '',
      content: '',
      outputs: [],
      sceneMode: mode,
    },
  }));
  return {
    id: JSON.stringify([entry.source, entry.id]),
    nodes,
  };
}
