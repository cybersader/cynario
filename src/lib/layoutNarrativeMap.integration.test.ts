import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/svelte';
import { createMarkupBakeoffScenario } from './sampleScenario';
import { applyNarrativeMapLayoutResult } from './layoutNarrativeMap';
import { measureLayoutDisplacement, measureLayoutQuality, type LayoutNode } from './layoutQuality';

const NODE_WIDTH = 280;
const NODE_HEIGHT = 150;

describe('Narrative Map layout on the Builder Test Harness', () => {
  it('tidies the authored multi-lane map without collapsing it into a one-axis strip', async () => {
    const scenario = createMarkupBakeoffScenario();
    const nodes: Node[] = scenario.nodes.map((scenarioNode) => ({
      id: scenarioNode.id,
      type: scenarioNode.type,
      position: { ...scenarioNode.position },
      measured: { width: NODE_WIDTH, height: NODE_HEIGHT },
      data: { ...scenarioNode.data },
    }));
    const edges: Edge[] = scenario.edges.map((scenarioEdge) => ({
      id: scenarioEdge.id,
      source: scenarioEdge.source,
      target: scenarioEdge.target,
      sourceHandle: scenarioEdge.sourceHandle,
    }));

    const result = await applyNarrativeMapLayoutResult(nodes, edges, {
      direction: 'TB',
    });
    const beforeNodes: LayoutNode[] = nodes.map((node) => ({
      id: node.id,
      position: node.position,
      width: node.measured?.width ?? NODE_WIDTH,
      height: node.measured?.height ?? NODE_HEIGHT,
    }));
    const qualityNodes: LayoutNode[] = result.nodes.map((node) => ({
      id: node.id,
      position: node.position,
      width: node.measured?.width ?? NODE_WIDTH,
      height: node.measured?.height ?? NODE_HEIGHT,
    }));
    const quality = measureLayoutQuality({ nodes: qualityNodes, edges });
    const displacement = measureLayoutDisplacement(beforeNodes, qualityNodes);

    expect(result.diagnostics?.[0].code).toBe('semantic-hub-lanes');
    expect(result.edgeRoutes).toBeUndefined();
    expect(quality.nodeOverlaps.count).toBe(0);
    expect(quality.edgeCrossings.count).toBe(0);
    expect(quality.routeThroughNodes.count).toBe(0);
    // The expanded eight-Scene presentation lane is intentionally wider, but
    // the semantic layout should still make a modest average adjustment rather
    // than rebuilding the authored map from scratch.
    expect(displacement.mean).toBeLessThan(250);
    expect(displacement.max).toBeLessThan(600);
    expect(quality.bounds.aspectRatio).not.toBeNull();
    expect(quality.bounds.aspectRatio!).toBeGreaterThan(0.35);
    expect(quality.bounds.aspectRatio!).toBeLessThan(3.5);
  });
});
