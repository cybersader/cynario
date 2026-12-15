import { effectiveSceneMode } from '@/lib/sceneModeSummary';
import { resolveEndingStatus } from '@/lib/endingStatuses';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import { getNodeOutputs, getStartNode, inferVisualPreset } from '@/types/scenario';

/** Stable, app-wide node palette for read-only Scenario topology projections. */
export const TOPOLOGY_NODE_COLOR: Record<string, string> = {
  start: '#a855f7',
  decision: '#3b82f6',
  info: '#64748b',
  passthrough: '#64748b',
  success: '#22c55e',
  failure: '#ef4444',
  neutral: '#64748b',
  terminal: '#64748b',
  generic: '#64748b',
};

export interface TopologyOptions {
  width?: number;
  height?: number;
  paddingX?: number;
  paddingY?: number;
  nodeWidth?: number;
  nodeHeight?: number;
  labelLimit?: number;
  direction?: 'LR' | 'TB';
  /** Ignore authored coordinates when a presentation must enforce its own reading direction. */
  useAuthoredPositions?: boolean;
}

export interface TopoNode {
  id: string;
  title: string;
  x: number;
  y: number;
  color: string;
  preset: string;
  terminal: boolean;
  showLabel: boolean;
}

export interface TopoWire {
  /** SVG path `d` in the same coordinate space as nodes. */
  d: string;
  /** Neutral edges stay quiet; gated and true loop edges are warnings. */
  tone: 'mute' | 'accent' | 'warn';
  dashed: boolean;
}

export interface Topology {
  nodes: TopoNode[];
  wires: TopoWire[];
  /** viewBox dims the caller renders into. */
  w: number;
  h: number;
  nodeWidth: number;
  nodeHeight: number;
  source: 'authored' | 'derived';
}

interface Point {
  x: number;
  y: number;
}

const DEFAULTS: Required<TopologyOptions> = {
  width: 360,
  height: 124,
  paddingX: 28,
  paddingY: 22,
  nodeWidth: 14,
  nodeHeight: 14,
  labelLimit: 3,
  direction: 'LR',
  useAuthoredPositions: true,
};

function finitePosition(node: ScenarioNode): Point | null {
  const x = node.position?.x;
  const y = node.position?.y;
  return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)
    ? { x, y }
    : null;
}

function normalizeAuthoredPositions(
  nodes: readonly ScenarioNode[],
  options: Required<TopologyOptions>
): Map<string, Point> | null {
  const points = nodes.map((node) => ({ node, point: finitePosition(node) }));
  if (points.some(({ point }) => point === null)) return null;

  const xs = points.map(({ point }) => point!.x);
  const ys = points.map(({ point }) => point!.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const rangeX = maxX - minX;
  const rangeY = maxY - minY;
  if (rangeX < 24 && rangeY < 24) return null;

  const innerWidth = Math.max(1, options.width - options.paddingX * 2 - options.nodeWidth);
  const innerHeight = Math.max(1, options.height - options.paddingY * 2 - options.nodeHeight);
  const scaleX = rangeX > 0 ? innerWidth / rangeX : 0;
  const scaleY = rangeY > 0 ? innerHeight / rangeY : 0;
  const minCenterX = options.paddingX + options.nodeWidth / 2;
  const minCenterY = options.paddingY + options.nodeHeight / 2;
  const normalized = new Map<string, Point>();
  for (const { node, point } of points) {
    normalized.set(node.id, {
      x: rangeX > 0 ? minCenterX + (point!.x - minX) * scaleX : options.width / 2,
      y: rangeY > 0 ? minCenterY + (point!.y - minY) * scaleY : options.height / 2,
    });
  }
  return normalized;
}

function positionsOverlap(
  positions: ReadonlyMap<string, Point>,
  options: Required<TopologyOptions>
): boolean {
  const points = [...positions.values()];
  const requiredX = options.nodeWidth + 8;
  const requiredY = options.nodeHeight + 8;
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      if (
        Math.abs(points[first].x - points[second].x) < requiredX &&
        Math.abs(points[first].y - points[second].y) < requiredY
      ) {
        return true;
      }
    }
  }
  return false;
}

function deriveLayeredPositions(
  scenario: Scenario,
  options: Required<TopologyOptions>
): Map<string, Point> {
  const nodes = scenario.nodes ?? [];
  const edges = scenario.edges ?? [];
  const start = getStartNode(scenario) ?? nodes[0];
  const depth = new Map<string, number>();
  if (start) depth.set(start.id, 0);

  const queue = start ? [start.id] : [];
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    const currentDepth = depth.get(id) ?? 0;
    for (const edge of edges) {
      if (edge.source === id && !depth.has(edge.target)) {
        depth.set(edge.target, currentDepth + 1);
        queue.push(edge.target);
      }
    }
  }

  let maxDepth = Math.max(0, ...depth.values());
  for (const node of nodes) {
    if (!depth.has(node.id)) {
      maxDepth += 1;
      depth.set(node.id, maxDepth);
    }
  }

  const columns = new Map<number, ScenarioNode[]>();
  for (const node of nodes) {
    const column = depth.get(node.id) ?? 0;
    const group = columns.get(column) ?? [];
    group.push(node);
    columns.set(column, group);
  }

  const layerCount = Math.max(1, maxDepth + 1);
  const minX = options.paddingX + options.nodeWidth / 2;
  const maxX = options.width - options.paddingX - options.nodeWidth / 2;
  const minY = options.paddingY + options.nodeHeight / 2;
  const maxY = options.height - options.paddingY - options.nodeHeight / 2;
  const positions = new Map<string, Point>();

  if (options.direction === 'TB') {
    const layerGap = layerCount > 1 ? (maxY - minY) / (layerCount - 1) : 0;
    for (const [layer, group] of columns) {
      const y = minY + layer * layerGap;
      const itemGap = group.length > 1 ? (maxX - minX) / (group.length - 1) : 0;
      group.forEach((node, index) => {
        positions.set(node.id, {
          x: group.length > 1 ? minX + index * itemGap : options.width / 2,
          y,
        });
      });
    }
  } else {
    const layerGap = layerCount > 1 ? (maxX - minX) / (layerCount - 1) : 0;
    for (const [layer, group] of columns) {
      const x = minX + layer * layerGap;
      const itemGap = group.length > 1 ? (maxY - minY) / (group.length - 1) : 0;
      group.forEach((node, index) => {
        positions.set(node.id, {
          x,
          y: group.length > 1 ? minY + index * itemGap : options.height / 2,
        });
      });
    }
  }

  return positions;
}

function stronglyConnectedComponents(scenario: Scenario): Map<string, number> {
  const nodeIds = new Set((scenario.nodes ?? []).map((node) => node.id));
  const adjacency = new Map<string, string[]>();
  for (const id of nodeIds) adjacency.set(id, []);
  for (const edge of scenario.edges ?? []) {
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
      adjacency.get(edge.source)?.push(edge.target);
    }
  }

  let nextIndex = 0;
  let componentId = 0;
  const indexById = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const componentById = new Map<string, number>();

  function visit(id: string): void {
    indexById.set(id, nextIndex);
    lowLink.set(id, nextIndex);
    nextIndex += 1;
    stack.push(id);
    onStack.add(id);

    for (const target of adjacency.get(id) ?? []) {
      if (!indexById.has(target)) {
        visit(target);
        lowLink.set(id, Math.min(lowLink.get(id)!, lowLink.get(target)!));
      } else if (onStack.has(target)) {
        lowLink.set(id, Math.min(lowLink.get(id)!, indexById.get(target)!));
      }
    }

    if (lowLink.get(id) !== indexById.get(id)) return;
    while (stack.length > 0) {
      const member = stack.pop()!;
      onStack.delete(member);
      componentById.set(member, componentId);
      if (member === id) break;
    }
    componentId += 1;
  }

  for (const id of nodeIds) {
    if (!indexById.has(id)) visit(id);
  }
  return componentById;
}

function componentSizes(components: Map<string, number>): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const component of components.values()) {
    sizes.set(component, (sizes.get(component) ?? 0) + 1);
  }
  return sizes;
}

function edgePath(
  a: Point,
  b: Point,
  nodeWidth: number,
  nodeHeight: number,
  loop: boolean
): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const direction = dx >= 0 ? 1 : -1;
    const startX = a.x + direction * (nodeWidth / 2);
    const endX = b.x - direction * (nodeWidth / 2);
    const midX = (startX + endX) / 2;
    const loopLift = loop ? Math.max(18, Math.min(42, Math.abs(dx) * 0.25)) : 0;
    return `M${startX} ${a.y} C ${midX} ${a.y - loopLift}, ${midX} ${b.y - loopLift}, ${endX} ${b.y}`;
  }

  const direction = dy >= 0 ? 1 : -1;
  const startY = a.y + direction * (nodeHeight / 2);
  const endY = b.y - direction * (nodeHeight / 2);
  const midY = (startY + endY) / 2;
  const loopShift = loop ? Math.max(18, Math.min(42, Math.abs(dy) * 0.25)) : 0;
  return `M${a.x} ${startY} C ${a.x + loopShift} ${midY}, ${b.x + loopShift} ${midY}, ${b.x} ${endY}`;
}

function labelIds(scenario: Scenario, limit: number): Set<string> {
  const nodes = scenario.nodes ?? [];
  const start = getStartNode(scenario) ?? nodes[0];
  const outgoing = new Map<string, number>();
  for (const node of nodes) outgoing.set(node.id, getNodeOutputs(node).length);
  for (const edge of scenario.edges ?? []) {
    outgoing.set(edge.source, Math.max(outgoing.get(edge.source) ?? 0, 1));
  }

  const terminals = nodes.filter((node) => (outgoing.get(node.id) ?? 0) === 0);
  const branch = nodes
    .filter((node) => node.id !== start?.id)
    .sort((left, right) => (outgoing.get(right.id) ?? 0) - (outgoing.get(left.id) ?? 0))[0];
  const ordered = [start, branch, ...terminals].filter((node): node is ScenarioNode => !!node);
  return new Set(ordered.slice(0, Math.max(0, limit)).map((node) => node.id));
}

/**
 * Build deterministic preview geometry. Meaningful authored positions win; a
 * compact layered derivation is used only when coordinates are absent or collapsed.
 */
export function buildTopology(scenario: Scenario, input: TopologyOptions = {}): Topology {
  const options = { ...DEFAULTS, ...input };
  const nodes = scenario.nodes ?? [];
  if (nodes.length === 0) {
    return {
      nodes: [],
      wires: [],
      w: options.width,
      h: options.height,
      nodeWidth: options.nodeWidth,
      nodeHeight: options.nodeHeight,
      source: 'derived',
    };
  }

  const authoredCandidate = options.useAuthoredPositions
    ? normalizeAuthoredPositions(nodes, options)
    : null;
  const authored =
    authoredCandidate && !positionsOverlap(authoredCandidate, options) ? authoredCandidate : null;
  const positions = authored ?? deriveLayeredPositions(scenario, options);
  const components = stronglyConnectedComponents(scenario);
  const sizes = componentSizes(components);
  const labels = labelIds(scenario, options.labelLimit);
  const outgoingIds = new Set((scenario.edges ?? []).map((edge) => edge.source));

  const topoNodes = nodes.flatMap((node) => {
    const point = positions.get(node.id);
    if (!point) return [];
    const preset = inferVisualPreset(node, scenario);
    return [
      {
        id: node.id,
        title: node.data.title || 'Scene',
        x: point.x,
        y: point.y,
        color: TOPOLOGY_NODE_COLOR[preset] ?? TOPOLOGY_NODE_COLOR.generic,
        preset,
        terminal: getNodeOutputs(node).length === 0 && !outgoingIds.has(node.id),
        showLabel: labels.has(node.id),
      },
    ];
  });

  const wires = (scenario.edges ?? []).flatMap((edge) => {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target) return [];
    const component = components.get(edge.source);
    const sameComponent = component !== undefined && component === components.get(edge.target);
    const trueLoop =
      edge.source === edge.target || (sameComponent && (sizes.get(component) ?? 0) > 1);
    const gated =
      edge.data?.logic?.visibility !== undefined || edge.data?.logic?.guard !== undefined;
    return [
      {
        d: edgePath(source, target, options.nodeWidth, options.nodeHeight, trueLoop),
        tone: gated || trueLoop ? ('warn' as const) : ('mute' as const),
        dashed: gated || trueLoop,
      },
    ];
  });

  return {
    nodes: topoNodes,
    wires,
    w: options.width,
    h: options.height,
    nodeWidth: options.nodeWidth,
    nodeHeight: options.nodeHeight,
    source: authored ? 'authored' : 'derived',
  };
}

/** Map a wire tone to a stroke color (token-driven where possible). */
export const WIRE_STROKE: Record<TopoWire['tone'], string> = {
  mute: 'rgb(113 113 122)',
  accent: 'rgb(56 176 240)',
  warn: 'rgb(251 191 36)',
};

export type NarrativeSceneKind = 'start' | 'decision' | 'slides' | 'other' | 'ending' | 'failure';

export interface NarrativePath {
  source: string;
  target: string;
  count: number;
  labels: string[];
  /** A DFS back edge that closes a cycle, including self-loops. */
  loop: boolean;
}

export interface NarrativeScene {
  id: string;
  title: string;
  kind: NarrativeSceneKind;
  preview: string;
  terminal: boolean;
  optional: boolean;
  step: number;
  outgoing: NarrativePath[];
}

export interface NarrativeChapter {
  name: string;
  scenes: NarrativeScene[];
}

export interface NarrativeTopology {
  startId?: string;
  scenes: NarrativeScene[];
  paths: NarrativePath[];
  pathCount: number;
  chapters: NarrativeChapter[];
}

/** Iterative walk for scenarios with long runs of scenes. Back edges are left out of the sort. */
function forwardOrder(
  roots: Iterable<string>,
  outgoing: ReadonlyMap<string, NarrativePath[]>,
  visited: Map<string, 'active' | 'done'>
): string[] {
  const finished: string[] = [];
  for (const id of roots) {
    if (visited.has(id)) continue;
    const stack = [{ id, next: 0 }];
    visited.set(id, 'active');
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const path = outgoing.get(frame.id)?.[frame.next++];
      if (!path) {
        visited.set(frame.id, 'done');
        finished.push(frame.id);
        stack.pop();
      } else if (visited.get(path.target) === 'active') {
        path.loop = true;
      } else if (!visited.has(path.target)) {
        visited.set(path.target, 'active');
        stack.push({ id: path.target, next: 0 });
      }
    }
  }
  return finished.reverse();
}

/** A cut is safe only when every remaining scene in the forward order depends on it. */
function chapterGroups(
  order: string[],
  predecessors: ReadonlyMap<string, string[]>,
  outgoing: ReadonlyMap<string, NarrativePath[]>
): string[][] {
  if (order.length === 0) return [];
  const rank = new Map(order.map((id, index) => [id, index]));
  const immediateDominator = [0];
  for (let i = 1; i < order.length; i++) {
    const parents = (predecessors.get(order[i]) ?? []).flatMap((id) => {
      const position = rank.get(id);
      return position === undefined ? [] : [position];
    });
    // The first common ancestor in the dominator tree dominates all predecessors.
    immediateDominator.push(
      parents.reduce((a, b) => {
        while (a !== b) {
          if (a > b) a = immediateDominator[a];
          else b = immediateDominator[b];
        }
        return a;
      })
    );
  }
  const dominatedCount = order.map(() => 1);
  for (let i = order.length - 1; i > 0; i--) {
    dominatedCount[immediateDominator[i]] += dominatedCount[i];
  }
  const cuts: { index: number; loop: boolean }[] = [];
  for (let i = 0; i < order.length - 1; i++) {
    if (dominatedCount[i] !== order.length - i) continue;
    const paths = outgoing.get(order[i]) ?? [];
    const loop = paths.some((path) => path.loop);
    if (loop || paths.length === 1) cuts.push({ index: i, loop });
  }

  // Aim for about six scenes without cutting through a branch. Keep a loop with its lead-in.
  const groups: string[][] = [];
  let begin = 0;
  for (const [i, cut] of cuts.entries()) {
    const size = cut.index + 1 - begin;
    const next = (cuts[i + 1]?.index ?? order.length - 1) - cut.index;
    if (cut.loop || (size >= 4 && size + next > 6)) {
      groups.push(order.slice(begin, cut.index + 1));
      begin = cut.index + 1;
    }
  }
  const tail = order.slice(begin);
  if (tail.length < 3 && groups.length) groups[groups.length - 1].push(...tail);
  else groups.push(tail);
  return groups;
}

/** Short, inert plain-text preview. Never render or run the authored markup. */
function narrativePreview(source: string, title: string): string {
  let input = source.slice(0, 8192).replace(/\r\n?/g, '\n');
  const head = /^\s*---[^\S\n]*\n(?=[\t ]*[\w-]+:)[\s\S]*?\n[\t ]*---[\t ]*(?:\n|$)/;
  if (head.test(input)) input = input.replace(head, '');
  else if (/^\s*---[\t ]*\n[\t ]*[\w-]+:/.test(input)) return title;

  const clean = input
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|template|iframe)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<\/?[a-z][\w:-]*(?:[^<>"']|"[^"]*"|'[^']*')*(?:>|$)/gi, ' ')
    .replace(/^[\t ]*-{2,}[\t ]*$/gm, '')
    .replace(/\{%[\s\S]*?%\}|\{\{[\s\S]*?\}\}/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[\t ]*(?:#{1,6}|>|- |\+ )[\t ]*/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  const first = clean.match(/^.*?[.!?](?=\s|$)/u)?.[0] ?? '';
  return first && first.length <= 140 && /\p{L}/u.test(first) ? first : title;
}

/** Extract a deterministic read-only story projection without layout code or runtime state. */
export function buildNarrativeTopology(scenario: Scenario): NarrativeTopology {
  const startId = getStartNode(scenario)?.id;
  const nodes = new Map(scenario.nodes.map((node) => [node.id, node]));
  const outputLabels = new Map(
    scenario.nodes.map((node) => [
      node.id,
      new Map(getNodeOutputs(node).map((output) => [output.id, output.label])),
    ])
  );
  const merged = new Map<string, Map<string, NarrativePath>>();
  let pathCount = 0;
  for (const edge of scenario.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    pathCount++;
    const destinations = merged.get(edge.source) ?? new Map<string, NarrativePath>();
    merged.set(edge.source, destinations);
    const path = destinations.get(edge.target) ?? {
      source: edge.source,
      target: edge.target,
      count: 0,
      labels: [],
      loop: false,
    };
    path.count++;
    const label = outputLabels.get(edge.source)?.get(edge.sourceHandle ?? '') || edge.data?.label;
    if (label) path.labels.push(label);
    destinations.set(edge.target, path);
  }

  const outgoing = new Map([...merged].map(([id, targets]) => [id, [...targets.values()]]));
  const paths = [...outgoing.values()].flat();
  const visited = new Map<string, 'active' | 'done'>();
  const reachable = forwardOrder(startId === undefined ? [] : [startId], outgoing, visited);
  const unreachable = forwardOrder(nodes.keys(), outgoing, visited);
  const predecessors = new Map<string, string[]>();
  for (const path of paths) {
    if (path.loop) continue;
    const sources = predecessors.get(path.target) ?? [];
    sources.push(path.source);
    predecessors.set(path.target, sources);
  }

  const groups = chapterGroups(reachable, predecessors, outgoing);
  const isReachable = new Set(reachable);
  if (unreachable.length) groups.push(unreachable);
  const byId = new Map<string, NarrativeScene>();
  const scenes = [...reachable, ...unreachable].map((id, index): NarrativeScene => {
    const node = nodes.get(id)!;
    const choices = outgoing.get(id) ?? [];
    const terminal = !choices.length && outputLabels.get(id)?.size === 0;
    const ending =
      resolveEndingStatus(node.data.outcome, scenario.statuses)?.semanticType ??
      node.data.outcome?.type;
    const mode = effectiveSceneMode(node);
    // An explicit shortcut around a detour reaches the same next scene.
    const optional = (predecessors.get(id) ?? []).some(
      (predecessor) =>
        isReachable.has(predecessor) === isReachable.has(id) &&
        choices.some((path) => {
          const shortcut = merged.get(predecessor)?.get(path.target);
          return !path.loop && shortcut && !shortcut.loop;
        })
    );
    const title = node.data.title?.trim() || 'Untitled scene';
    const scene: NarrativeScene = {
      id,
      title,
      preview: narrativePreview(node.data.content ?? '', title),
      kind:
        id === startId
          ? 'start'
          : terminal
            ? ending === 'failure'
              ? 'failure'
              : 'ending'
            : mode === 'slides'
              ? 'slides'
              : mode === 'decision'
                ? 'decision'
                : 'other',
      terminal,
      optional,
      step: index + 1,
      outgoing: choices,
    };
    byId.set(id, scene);
    return scene;
  });
  const chapters = groups.map((ids): NarrativeChapter => {
    const chapterScenes = ids.map((id) => byId.get(id)!);
    return {
      name: isReachable.has(ids[0])
        ? chapterScenes[0].title.replace(/:\s*\d+\s+of\s+\d+$/i, '')
        : 'Unreachable scenes',
      scenes: chapterScenes,
    };
  });
  return { startId, scenes, paths, pathCount, chapters };
}
