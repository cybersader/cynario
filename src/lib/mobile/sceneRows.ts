/**
 * Shared, pure scene-row logic for the three mobile Scenes-tab landing
 * variants (Notebook / Cards / Outline — dd-2026-07-12 mobile beginning-page
 * design review). One source of truth for "what does a scene row show" so
 * the three variants stay data-consistent and only differ in LAYOUT, and so
 * this logic is unit-testable without mounting a component.
 */

import {
  getNodeOutputs,
  getStartNode,
  isTerminalNode,
  type Scenario,
  type ScenarioNode,
} from '@/types/scenario';

export interface SceneRow {
  id: string;
  title: string;
  /** First non-empty line of the scene's source, markup-stripped, truncated. */
  preview: string;
  pathCount: number;
  terminal: boolean;
  isStart: boolean;
  mode: string; // node.data.sceneMode, defaulted — a display label, not a type
  /** BFS depth from the start scene (0 = start); -1 = unreached by any path. */
  depth: number;
}

const MODE_LABELS: Record<string, string> = {
  decision: 'Decision',
  slides: 'Slides',
  quiz: 'Quiz',
  video: 'Video',
  image: 'Image',
  custom: 'Custom',
};

export function sceneModeLabel(mode: string | undefined): string {
  return MODE_LABELS[mode ?? 'decision'] ?? 'Decision';
}

/**
 * Strip the project's markup tokens down to plain text for a one-line
 * preview — this is display-only text interpolation (never `{@html}`), so it
 * does not need to be a security-reviewed render path, just readable.
 */
export function previewLine(content: string | undefined, maxLen = 90): string {
  if (!content) return '';
  const firstLine =
    content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? '';
  const stripped = firstLine
    .replace(/\{%[^}]*%\}/g, '')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/^#+\s*/, '')
    .replace(/[*_`#>-]/g, '')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, label) => label ?? target)
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length <= maxLen) return stripped;
  return `${stripped.slice(0, maxLen - 1).trimEnd()}…`;
}

function summarize(node: ScenarioNode, scenario: Scenario, depth: number): SceneRow {
  return {
    id: node.id,
    title: node.data.title?.trim() || 'Untitled scene',
    preview: previewLine(node.data.content),
    pathCount: getNodeOutputs(node).length,
    terminal: isTerminalNode(node),
    isStart: getStartNode(scenario)?.id === node.id,
    mode: sceneModeLabel(node.data.sceneMode),
    depth,
  };
}

/**
 * Authored order — the scenario's own `nodes` array order. Used by the
 * Notebook and Cards variants (clean rows, not necessarily the flow order).
 */
export function buildAuthoredRows(scenario: Scenario | null): SceneRow[] {
  if (!scenario) return [];
  const start = getStartNode(scenario);
  return scenario.nodes.map((n) => summarize(n, scenario, n.id === start?.id ? 0 : -1));
}

/**
 * One outgoing path from a scene — an output, resolved against `edges` to
 * whatever it currently connects to (or nothing yet).
 */
export interface OutgoingNeighbor {
  outputId: string;
  label: string;
  targetId: string | null;
  targetTitle: string | null;
  targetMode: string | null;
  targetTerminal: boolean;
}

/** One incoming path into a scene — another scene's output that leads here. */
export interface IncomingNeighbor {
  sourceId: string;
  sourceTitle: string;
  sourceMode: string;
  label: string;
}

export interface SceneNeighbors {
  incoming: IncomingNeighbor[];
  outgoing: OutgoingNeighbor[];
}

/**
 * Resolve a scene's immediate neighborhood (dd-2026-07-12 phone scene-detail
 * explorations) — everything a scene-detail surface needs to render a
 * center-focused scene with its incoming/outgoing paths, without any
 * component owning graph-walking logic itself. Pure + unit-testable.
 */
export function buildNodeNeighbors(scenario: Scenario | null, nodeId: string): SceneNeighbors {
  const empty: SceneNeighbors = { incoming: [], outgoing: [] };
  if (!scenario) return empty;
  const byId = new Map(scenario.nodes.map((n) => [n.id, n]));
  const node = byId.get(nodeId);
  if (!node) return empty;

  const edgeByOutputId = new Map<string, string>(); // outputId -> targetId
  for (const e of scenario.edges) {
    if (e.source === nodeId && e.sourceHandle) edgeByOutputId.set(e.sourceHandle, e.target);
  }

  const outgoing: OutgoingNeighbor[] = getNodeOutputs(node).map((o) => {
    const targetId = edgeByOutputId.get(o.id) ?? null;
    const target = targetId ? byId.get(targetId) : undefined;
    return {
      outputId: o.id,
      label: o.label?.trim() || 'Continue',
      targetId: target?.id ?? null,
      targetTitle: target ? target.data.title?.trim() || 'Untitled scene' : null,
      targetMode: target ? sceneModeLabel(target.data.sceneMode) : null,
      targetTerminal: target ? isTerminalNode(target) : false,
    };
  });

  const incoming: IncomingNeighbor[] = scenario.edges
    .filter((e) => e.target === nodeId && byId.has(e.source))
    .map((e) => {
      const source = byId.get(e.source)!;
      const output = getNodeOutputs(source).find((o) => o.id === e.sourceHandle);
      return {
        sourceId: source.id,
        sourceTitle: source.data.title?.trim() || 'Untitled scene',
        sourceMode: sceneModeLabel(source.data.sceneMode),
        label: output?.label?.trim() || 'Continue',
      };
    });

  return { incoming, outgoing };
}

/**
 * Flow order — BFS from the start scene, following each output's connected
 * target. Powers the Outline variant's "start → branches" structure. Nodes
 * unreachable from start (orphans) are appended afterward with depth -1, in
 * authored order, so nothing silently disappears from the list.
 */
export function buildFlowRows(scenario: Scenario | null): SceneRow[] {
  if (!scenario) return [];
  const start = getStartNode(scenario);
  if (!start) return buildAuthoredRows(scenario);

  const byId = new Map(scenario.nodes.map((n) => [n.id, n]));
  const edgesBySource = new Map<string, string[]>();
  for (const e of scenario.edges) {
    const list = edgesBySource.get(e.source) ?? [];
    list.push(e.target);
    edgesBySource.set(e.source, list);
  }

  const visited = new Set<string>();
  const ordered: { node: ScenarioNode; depth: number }[] = [];
  let queue: { id: string; depth: number }[] = [{ id: start.id, depth: 0 }];

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node) continue;
    ordered.push({ node, depth });
    const targets = edgesBySource.get(id) ?? [];
    for (const t of targets) {
      if (!visited.has(t)) queue.push({ id: t, depth: depth + 1 });
    }
  }

  const rows = ordered.map(({ node, depth }) => summarize(node, scenario, depth));
  const orphanRows = scenario.nodes
    .filter((n) => !visited.has(n.id))
    .map((n) => summarize(n, scenario, -1));

  return [...rows, ...orphanRows];
}
