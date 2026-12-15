/**
 * ELK ('layered', direction-aware) — the `layoutEngine: 'elk'` variant
 * (dd-2026-07-11 canvas-layout: geometry rework + elkjs engine folded into
 * one phase since both need the node-geometry rework as their gating work).
 *
 * elk gets the same real measured dims dagre does (`layout.ts`), but
 * computes rank spacing natively as part of the solve rather than needing a
 * hand-fed box — and gives real orthogonal edge routing + crossing
 * minimization on wide fan-outs, which is the thing dagre's spline-through-
 * center can't do.
 *
 * elk's constructor is heavy, so it is lazy-imported here — the bundle only
 * pays for it the first time Narrative Map layout runs. Dagre remains the
 * lightweight fallback when explicitly selected.
 *
 * elk's API is async (unlike dagre's synchronous `Dagre.layout(g)`), and it
 * already returns each node's TOP-LEFT position directly (no center-to-corner
 * correction needed, unlike dagre).
 */
import type { Node, Edge } from '@xyflow/svelte';
import type { ScenarioNode } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import type { LayoutEdgeRoute, LayoutEdgeSection, LayoutResult } from './layoutEngines';

export interface ElkLayoutOptions {
  direction?: 'TB' | 'LR';
  nodeWidth?: number;
  nodeHeight?: number;
  rankSep?: number; // spacing between layers
  nodeSep?: number; // spacing between nodes within a layer
}

const defaultOptions: Required<ElkLayoutOptions> = {
  direction: 'TB',
  nodeWidth: 280,
  nodeHeight: 150,
  rankSep: 80,
  nodeSep: 50,
};

interface ElkSection {
  id?: string;
  startPoint: { x: number; y: number };
  endPoint: { x: number; y: number };
  bendPoints?: Array<{ x: number; y: number }>;
  incomingShape?: string;
  outgoingShape?: string;
}

interface ElkResultEdge {
  id: string;
  sections?: ElkSection[];
}

interface ElkPort {
  id: string;
  width: number;
  height: number;
  layoutOptions: Record<string, string>;
}

function portToken(value: string): string {
  return encodeURIComponent(value);
}

function targetPortId(nodeId: string): string {
  return `port:${portToken(nodeId)}:target`;
}

function defaultSourcePortId(nodeId: string): string {
  return `port:${portToken(nodeId)}:source`;
}

function outputPortId(nodeId: string, outputId: string): string {
  return `port:${portToken(nodeId)}:output:${portToken(outputId)}`;
}

function sourcePortSide(options: Required<ElkLayoutOptions>): 'EAST' | 'SOUTH' {
  return options.direction === 'LR' ? 'EAST' : 'SOUTH';
}

function scenarioNodeFromFlow(node: Node): ScenarioNode {
  return {
    id: node.id,
    type: (node.type ?? 'node') as ScenarioNode['type'],
    position: { ...node.position },
    data: node.data as unknown as ScenarioNode['data'],
  };
}

function nodePorts(
  node: Node,
  sourceEdges: readonly Edge[],
  options: Required<ElkLayoutOptions>
): { ports: ElkPort[]; outputPorts: Map<string, string>; defaultSource: string; target: string } {
  const outputSide = sourcePortSide(options);
  const outputs = getNodeOutputs(scenarioNodeFromFlow(node));
  const outputIds = new Set(outputs.map((output) => output.id));
  const needsDefaultSource = sourceEdges.some(
    (edge) => !edge.sourceHandle || !outputIds.has(edge.sourceHandle)
  );
  const target = targetPortId(node.id);
  const defaultSource = defaultSourcePortId(node.id);
  const outputPorts = new Map<string, string>();
  const ports: ElkPort[] = [
    {
      id: target,
      width: 1,
      height: 1,
      layoutOptions: {
        'org.eclipse.elk.port.side': options.direction === 'LR' ? 'WEST' : 'NORTH',
        'org.eclipse.elk.port.index': '0',
      },
    },
  ];

  outputs.forEach((output, index) => {
    const id = outputPortId(node.id, output.id);
    outputPorts.set(output.id, id);
    ports.push({
      id,
      width: 1,
      height: 1,
      layoutOptions: {
        'org.eclipse.elk.port.side': outputSide,
        // ELK numbers SOUTH-side ports right-to-left; reverse the model index
        // so the first rendered bottom pill remains the left-most route.
        'org.eclipse.elk.port.index': String(
          outputSide === 'SOUTH' ? outputs.length - 1 - index : index
        ),
      },
    });
  });
  if (needsDefaultSource) {
    ports.push({
      id: defaultSource,
      width: 1,
      height: 1,
      layoutOptions: {
        'org.eclipse.elk.port.side': outputSide,
        'org.eclipse.elk.port.index': String(outputs.length),
      },
    });
  }

  return { ports, outputPorts, defaultSource, target };
}

type ElkInstance = {
  layout: (graph: unknown) => Promise<{
    children?: Array<{ id: string; x?: number; y?: number }>;
    edges?: ElkResultEdge[];
  }>;
};
type ElkCtor = new (options?: { workerFactory?: () => Worker }) => ElkInstance;

// Cached across calls within a session so repeated auto-layouts don't
// re-import the bundle.
let elkCtorPromise: Promise<ElkCtor> | undefined;

async function loadElkCtor(): Promise<ElkCtor> {
  if (!elkCtorPromise) {
    elkCtorPromise = import('elkjs/lib/elk.bundled.js').then(
      (mod) => (mod as { default?: ElkCtor }).default ?? (mod as unknown as ElkCtor)
    );
  }
  return elkCtorPromise;
}

function createElk(Elk: ElkCtor): ElkInstance {
  // Bun exposes the bundled fake-worker module as an empty CommonJS object,
  // so elk.bundled.js cannot construct its default Worker there. Give Bun a
  // real worker explicitly; browsers and Node keep elkjs' normal bundled path.
  if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
    const workerUrl = import.meta.resolve('elkjs/lib/elk-worker.min.js');
    return new Elk({ workerFactory: () => new Worker(workerUrl) });
  }

  return new Elk();
}

function copySection(section: ElkSection): LayoutEdgeSection {
  return {
    id: section.id,
    startPoint: { ...section.startPoint },
    endPoint: { ...section.endPoint },
    bendPoints: section.bendPoints?.map((point) => ({ ...point })),
    incomingShape: section.incomingShape,
    outgoingShape: section.outgoingShape,
  };
}

/**
 * Apply an elk `layered` layout and retain both positioned nodes and any
 * orthogonal edge sections returned by elk.
 */
export async function applyElkLayoutResult(
  nodes: Node[],
  edges: Edge[],
  options: ElkLayoutOptions = {}
): Promise<LayoutResult> {
  if (nodes.length === 0) return { nodes };

  const opts = { ...defaultOptions, ...options };
  const Elk = await loadElkCtor();
  const elk = createElk(Elk);

  const portsByNode = new Map(
    nodes.map((node) => [
      node.id,
      nodePorts(
        node,
        edges.filter((edge) => edge.source === node.id),
        opts
      ),
    ])
  );
  const elkGraph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': opts.direction === 'LR' ? 'RIGHT' : 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': String(opts.nodeSep),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(opts.rankSep),
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: nodes.map((node) => ({
      id: node.id,
      // Real rendered size when Svelte Flow has measured it; the configured
      // default box for a node that hasn't mounted yet (same fallback as
      // dagre — see layout.ts).
      width: node.measured?.width ?? opts.nodeWidth,
      height: node.measured?.height ?? opts.nodeHeight,
      ports: portsByNode.get(node.id)?.ports,
      layoutOptions: {
        'org.eclipse.elk.portConstraints': 'FIXED_ORDER',
      },
    })),
    edges: edges.map((edge) => {
      const sourcePorts = portsByNode.get(edge.source);
      const targetPorts = portsByNode.get(edge.target);
      const orderedSource = edge.sourceHandle
        ? sourcePorts?.outputPorts.get(edge.sourceHandle)
        : undefined;
      return {
        id: edge.id,
        sources: [orderedSource ?? sourcePorts?.defaultSource ?? edge.source],
        targets: [targetPorts?.target ?? edge.target],
      };
    }),
  };

  const result = await elk.layout(elkGraph);
  const positions = new Map<string, { x: number; y: number }>();
  for (const child of result.children ?? []) {
    positions.set(child.id, { x: child.x ?? 0, y: child.y ?? 0 });
  }

  const positionedNodes = nodes.map((node) => {
    const pos = positions.get(node.id);
    if (!pos) return node;
    // elk already gives the top-left corner (unlike dagre's center) — no
    // half-width/height correction needed.
    return { ...node, position: { x: pos.x, y: pos.y } };
  });

  const resultEdges = new Map((result.edges ?? []).map((edge) => [edge.id, edge]));
  const edgeRoutes: LayoutEdgeRoute[] = [];
  for (const edge of edges) {
    const sections = resultEdges.get(edge.id)?.sections;
    if (sections?.length) {
      edgeRoutes.push({
        edgeId: edge.id,
        sections: sections.map(copySection),
      });
    }
  }

  return {
    nodes: positionedNodes,
    edgeRoutes: edgeRoutes.length > 0 ? edgeRoutes : undefined,
  };
}

/** Backward-compatible node-only adapter used by existing callers. */
export async function applyElkLayout(
  nodes: Node[],
  edges: Edge[],
  options: ElkLayoutOptions = {}
): Promise<Node[]> {
  return (await applyElkLayoutResult(nodes, edges, options)).nodes;
}
