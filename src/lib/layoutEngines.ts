/**
 * Layout-engine registry (dd-2026-07-11 canvas-layout) — one map both
 * `handleAutoLayout` (ScenarioBuilder) and the Settings picker (BuilderSettings)
 * read from, so adding a future engine variant is one entry, not a scattered
 * if/else. Both engines share the same async contract even though dagre's
 * underlying call is synchronous — ELK is the Narrative Map default while
 * Dagre remains the lightweight fallback and A/B diagnostic.
 */
import type { Node, Edge } from '@xyflow/svelte';
import { applyDagreLayout } from './layout';
import { applyNarrativeMapLayoutResult } from './layoutNarrativeMap';

export type LayoutEngineId = 'dagre' | 'elk';

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface LayoutEdgeSection {
  id?: string;
  startPoint: LayoutPoint;
  endPoint: LayoutPoint;
  bendPoints?: LayoutPoint[];
  incomingShape?: string;
  outgoingShape?: string;
}

export interface LayoutEdgeRoute {
  edgeId: string;
  sections: LayoutEdgeSection[];
}

export interface LayoutDiagnostic {
  level: 'info' | 'warning' | 'error';
  message: string;
  code?: string;
}

export interface LayoutResult {
  nodes: Node[];
  edgeRoutes?: LayoutEdgeRoute[];
  diagnostics?: LayoutDiagnostic[];
}

export interface LayoutOptions {
  direction: 'TB' | 'LR';
}
type LayoutResultFn = (
  _nodes: Node[],
  _edges: Edge[],
  _options: LayoutOptions
) => Promise<LayoutResult>;

export interface LayoutEngineDef {
  id: LayoutEngineId;
  label: string;
  /** Backward-compatible adapter for existing node-only callers. */
  layout: (_nodes: Node[], _edges: Edge[], _options: LayoutOptions) => Promise<Node[]>;
  /** Rich result seam for routed edges and future diagnostics. */
  layoutResult: LayoutResultFn;
}

function defineLayoutEngine(
  definition: Omit<LayoutEngineDef, 'layout'> & { layoutResult: LayoutResultFn }
): LayoutEngineDef {
  return {
    ...definition,
    layout: async (nodes, edges, options) =>
      (await definition.layoutResult(nodes, edges, options)).nodes,
  };
}

export const layoutEngines: Record<LayoutEngineId, LayoutEngineDef> = {
  dagre: defineLayoutEngine({
    id: 'dagre',
    label: 'Dagre (fallback)',
    layoutResult: async (nodes, edges, options) => ({
      nodes: applyDagreLayout(nodes, edges, options),
    }),
  }),
  elk: defineLayoutEngine({
    id: 'elk',
    label: 'Narrative Map (recommended)',
    layoutResult: (nodes, edges, options) => applyNarrativeMapLayoutResult(nodes, edges, options),
  }),
};

export const layoutEngineLabels: Record<LayoutEngineId, string> = {
  dagre: layoutEngines.dagre.label,
  elk: layoutEngines.elk.label,
};
