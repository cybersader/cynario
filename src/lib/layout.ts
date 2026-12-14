/**
 * Graph layout utilities using dagre
 */

import Dagre from '@dagrejs/dagre';
import type { Node, Edge } from '@xyflow/svelte';

interface LayoutOptions {
  direction?: 'TB' | 'LR' | 'BT' | 'RL'; // Top-Bottom, Left-Right, etc.
  nodeWidth?: number;
  nodeHeight?: number;
  rankSep?: number; // Vertical spacing between ranks
  nodeSep?: number; // Horizontal spacing between nodes
}

const defaultOptions: Required<LayoutOptions> = {
  direction: 'TB',
  nodeWidth: 280,
  nodeHeight: 150,
  rankSep: 80,
  nodeSep: 50,
};

/**
 * Apply dagre layout to nodes and edges
 * Returns new node positions (doesn't mutate original)
 */
export function applyDagreLayout(
  nodes: Node[],
  edges: Edge[],
  options: LayoutOptions = {}
): Node[] {
  const opts = { ...defaultOptions, ...options };

  // Create a new dagre graph
  const g = new Dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));

  // Set graph options
  g.setGraph({
    rankdir: opts.direction,
    ranksep: opts.rankSep,
    nodesep: opts.nodeSep,
  });

  // Add nodes to the graph — feed each node's REAL rendered size
  // (`node.measured`, populated by Svelte Flow once it mounts) instead of a
  // fixed guess. Real nodes vary in height (title + content clamp + optional
  // score/terminal rows + outputs), so telling dagre every node is the same
  // fixed box computes rank separation against a fiction: tall nodes overlap
  // their neighbors' ranks, short nodes leave dead air. This is also the root
  // of the minimap-misalignment bug — the MiniMap reads from the same
  // `measured` dimensions. A node not yet measured (e.g. created this tick,
  // before Svelte Flow has rendered it) falls back to the configured default.
  const dims = new Map<string, { width: number; height: number }>();
  for (const node of nodes) {
    const width = node.measured?.width ?? opts.nodeWidth;
    const height = node.measured?.height ?? opts.nodeHeight;
    dims.set(node.id, { width, height });
    g.setNode(node.id, { width, height });
  }

  // Add edges to the graph
  for (const edge of edges) {
    g.setEdge(edge.source, edge.target);
  }

  // Run the layout algorithm
  Dagre.layout(g);

  // Extract new positions
  return nodes.map((node) => {
    const nodeWithPosition = g.node(node.id);
    if (!nodeWithPosition) return node;
    const { width, height } = dims.get(node.id) ?? {
      width: opts.nodeWidth,
      height: opts.nodeHeight,
    };

    return {
      ...node,
      position: {
        // Dagre gives center position, adjust to top-left using THIS node's
        // own measured size (not the global default).
        x: nodeWithPosition.x - width / 2,
        y: nodeWithPosition.y - height / 2,
      },
    };
  });
}

/**
 * Find the start node (entry point)
 */
export function findStartNode(nodes: Node[]): Node | undefined {
  // First try to find a node with type 'start'
  const startNode = nodes.find((n) => n.type === 'start');
  if (startNode) return startNode;

  // Otherwise, find a node with no incoming edges would require edges
  // For now, return the first node
  return nodes[0];
}

/**
 * Calculate reasonable positions for a new node
 * Places it below the last node or to the side if there are many
 */
export function getNewNodePosition(
  existingNodes: Node[],
  preferredColumn: 'left' | 'center' | 'right' = 'center'
): { x: number; y: number } {
  if (existingNodes.length === 0) {
    return { x: 250, y: 100 };
  }

  // Find the lowest node
  const lowestY = Math.max(...existingNodes.map((n) => n.position.y));

  // Calculate column position
  const columnX = {
    left: 50,
    center: 250,
    right: 450,
  };

  return {
    x: columnX[preferredColumn],
    y: lowestY + 150,
  };
}
