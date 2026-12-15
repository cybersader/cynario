import type { Edge, Node } from '@xyflow/svelte';
import type { LayoutOptions, LayoutResult } from './layoutEngines';
import { applyElkLayoutResult } from './layoutElk';

const NODE_GAP = 56;
const ROW_GAP = 88;

interface SizedNode {
  node: Node;
  width: number;
  height: number;
}

interface LayoutRow {
  nodes: SizedNode[];
  minY: number;
  averageY: number;
}

function distinctTargets(edges: readonly Edge[]): string[] {
  const seen = new Set<string>();
  const targets: string[] = [];
  for (const edge of edges) {
    if (seen.has(edge.target)) continue;
    seen.add(edge.target);
    targets.push(edge.target);
  }
  return targets;
}

function sizedNodes(nodes: readonly Node[]): SizedNode[] {
  return nodes.map((node) => ({
    node,
    width: node.measured?.width ?? 280,
    height: node.measured?.height ?? 150,
  }));
}

/** True when the author/import supplied enough spatial signal to preserve. */
export function hasMeaningfulAuthoredLayout(nodes: readonly Node[]): boolean {
  if (nodes.length <= 1) return true;
  if (
    nodes.some((node) => !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y))
  ) {
    return false;
  }

  const sized = sizedNodes(nodes);
  const xs = nodes.map((node) => node.position.x);
  const ys = nodes.map((node) => node.position.y);
  const rangeX = Math.max(...xs) - Math.min(...xs);
  const rangeY = Math.max(...ys) - Math.min(...ys);
  const medianWidth = [...sized].sort((a, b) => a.width - b.width)[Math.floor(sized.length / 2)]
    .width;
  const medianHeight = [...sized].sort((a, b) => a.height - b.height)[Math.floor(sized.length / 2)]
    .height;

  return rangeX >= medianWidth * 0.5 || rangeY >= medianHeight * 0.5;
}

/**
 * Recognize the common Cynario shape of one index/hub linking into several
 * linear sections. Each hub target becomes a readable lane; cross-lane
 * continuation edges stop traversal at the next lane anchor instead of forcing
 * the whole Scenario into one graph-theory rank strip.
 */
export function tidyHubLanes(nodes: readonly Node[], edges: readonly Edge[]): Node[] | null {
  if (nodes.length < 4) return null;
  const byId = new Map(sizedNodes(nodes).map((item) => [item.node.id, item]));
  const outgoing = new Map<string, Edge[]>();
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    const group = outgoing.get(edge.source) ?? [];
    group.push(edge);
    outgoing.set(edge.source, group);
  }

  const hub = [...byId.values()]
    .map((item) => ({ item, targets: distinctTargets(outgoing.get(item.node.id) ?? []) }))
    .filter(({ targets }) => targets.length >= 3)
    .sort((left, right) => right.targets.length - left.targets.length)[0];
  if (!hub) return null;

  const anchors = hub.targets.filter((id) => id !== hub.item.node.id && byId.has(id));
  if (anchors.length < 3) return null;
  const anchorSet = new Set(anchors);
  const assigned = new Set<string>([hub.item.node.id]);
  const lanes: SizedNode[][] = [];

  for (const anchor of anchors) {
    const lane: SizedNode[] = [];
    const queue = [anchor];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (assigned.has(id) || (id !== anchor && anchorSet.has(id))) continue;
      const item = byId.get(id);
      if (!item) continue;
      assigned.add(id);
      lane.push(item);
      for (const edge of outgoing.get(id) ?? []) {
        if (edge.target !== hub.item.node.id) queue.push(edge.target);
      }
    }
    if (lane.length > 0) lanes.push(lane);
  }
  if (lanes.length < 3) return null;

  const unassigned = [...byId.values()].filter((item) => !assigned.has(item.node.id));
  if (unassigned.length > 0) lanes.push(unassigned);

  const originX = Math.min(...nodes.map((node) => node.position.x));
  const originY = Math.min(...nodes.map((node) => node.position.y));
  const laneStartX = originX + hub.item.width + NODE_GAP;
  const positions = new Map<string, { x: number; y: number }>();
  positions.set(hub.item.node.id, { x: originX, y: originY + 40 });

  let laneY = originY;
  for (const lane of lanes) {
    let x = laneStartX;
    let laneHeight = 0;
    for (const item of lane) {
      positions.set(item.node.id, { x, y: laneY });
      x += item.width + NODE_GAP;
      laneHeight = Math.max(laneHeight, item.height);
    }
    laneY += laneHeight + ROW_GAP;
  }

  return nodes.map((node) => ({
    ...node,
    position: positions.get(node.id) ?? { ...node.position },
  }));
}

/**
 * Remove overlaps while preserving the author's rows, ordering, and broad map
 * shape. This is the normal tidy policy for a meaningful canvas; it does not
 * reinterpret a hand-built map as one long graph-theory rank strip.
 */
export function tidyAuthoredLayout(nodes: readonly Node[]): Node[] {
  if (nodes.length <= 1) return nodes.map((node) => ({ ...node, position: { ...node.position } }));

  const sized = sizedNodes(nodes).sort(
    (left, right) =>
      left.node.position.y - right.node.position.y || left.node.position.x - right.node.position.x
  );
  const medianHeight = [...sized].sort((a, b) => a.height - b.height)[Math.floor(sized.length / 2)]
    .height;
  const rowTolerance = Math.max(64, medianHeight * 0.75);
  const rows: LayoutRow[] = [];

  for (const item of sized) {
    const row = rows.find(
      (candidate) => Math.abs(item.node.position.y - candidate.averageY) <= rowTolerance
    );
    if (row) {
      row.nodes.push(item);
      row.minY = Math.min(row.minY, item.node.position.y);
      row.averageY =
        row.nodes.reduce((sum, member) => sum + member.node.position.y, 0) / row.nodes.length;
    } else {
      rows.push({ nodes: [item], minY: item.node.position.y, averageY: item.node.position.y });
    }
  }
  rows.sort((left, right) => left.minY - right.minY);

  const positions = new Map<string, { x: number; y: number }>();
  let previousBottom = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    row.nodes.sort((left, right) => left.node.position.x - right.node.position.x);
    const rowTop = Math.max(row.minY, previousBottom + ROW_GAP);
    let previousRight = Number.NEGATIVE_INFINITY;
    let rowBottom = rowTop;

    for (const item of row.nodes) {
      const x = Math.max(item.node.position.x, previousRight + NODE_GAP);
      const y = rowTop + (item.node.position.y - row.minY);
      positions.set(item.node.id, { x, y });
      previousRight = x + item.width;
      rowBottom = Math.max(rowBottom, y + item.height);
    }
    previousBottom = rowBottom;
  }

  return nodes.map((node) => ({
    ...node,
    position: positions.get(node.id) ?? { ...node.position },
  }));
}

/**
 * Narrative Map policy: preserve and de-overlap meaningful authored structure;
 * use ELK placement + orthogonal routing only when coordinates are absent or
 * collapsed and topology must supply the initial map.
 */
export async function applyNarrativeMapLayoutResult(
  nodes: Node[],
  edges: Edge[],
  options: LayoutOptions
): Promise<LayoutResult> {
  const hubLanes = tidyHubLanes(nodes, edges);
  if (hubLanes) {
    return {
      nodes: hubLanes,
      diagnostics: [
        {
          level: 'info',
          code: 'semantic-hub-lanes',
          message: 'Arranged the Scenario hub and its connected sections as readable lanes.',
        },
      ],
    };
  }

  if (hasMeaningfulAuthoredLayout(nodes)) {
    return {
      nodes: tidyAuthoredLayout(nodes),
      diagnostics: [
        {
          level: 'info',
          code: 'authored-structure-preserved',
          message: 'Preserved the authored map structure while removing overlap.',
        },
      ],
    };
  }

  return applyElkLayoutResult(nodes, edges, options);
}
