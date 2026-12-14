import Dagre from '@dagrejs/dagre';
import type { NarrativeTopology } from '@/lib/scenarioTopology';

export interface DiagramPoint {
  x: number;
  y: number;
}

function routedPath(points: DiagramPoint[]): string {
  // Follow Dagre's obstacle-avoiding segments exactly, easing only the corners.
  const [start] = points;
  let d = `M${start.x} ${start.y}`;
  for (let index = 1; index < points.length - 1; index++) {
    const corner = points[index];
    const prev = points[index - 1];
    const next = points[index + 1];
    const before = Math.min(
      0.25,
      5 / Math.max(1, Math.hypot(prev.x - corner.x, prev.y - corner.y))
    );
    const after = Math.min(0.25, 5 / Math.max(1, Math.hypot(next.x - corner.x, next.y - corner.y)));
    d += `L${corner.x + (prev.x - corner.x) * before} ${corner.y + (prev.y - corner.y) * before}`;
    d += `Q${corner.x} ${corner.y} ${corner.x + (next.x - corner.x) * after} ${corner.y + (next.y - corner.y) * after}`;
  }
  const end = points[points.length - 1];
  return `${d}L${end.x} ${end.y}`;
}

/** The read-only diagram owns its own spacing and ignores editor coordinates. */
export function layoutNarrativeDiagram(topology: NarrativeTopology, direction: 'LR' | 'TB') {
  const nodeWidth = direction === 'LR' ? 180 : 168;
  const nodeHeight = 52;
  const graph = new Dagre.graphlib.Graph({ multigraph: true }).setGraph({
    rankdir: direction,
    ranker: 'network-simplex',
    nodesep: 24,
    ranksep: direction === 'LR' ? 46 : 36,
    edgesep: 16,
    marginx: 24,
    marginy: 24,
  });
  // Use internal ids so authored identifiers cannot collide with graphlib's reserved keys.
  const keys = new Map(topology.scenes.map((scene, index) => [scene.id, `n${index}`]));
  for (const key of keys.values()) graph.setNode(key, { width: nodeWidth, height: nodeHeight });
  const paths = topology.paths.map((path, index) => {
    const reverse = path.loop && path.source !== path.target;
    // Lay out closing edges in forward direction, then reverse their routed points.
    // This keeps the main story reading forward without losing routing or self-loops.
    const v = keys.get(reverse ? path.target : path.source)!;
    const w = keys.get(reverse ? path.source : path.target)!;
    const edge = { v, w, name: `e${index}` };
    const count = path.count > 1 ? `${path.count}×` : '';
    const label = path.loop ? (count ? `Loop (${count})` : 'Loop') : count;
    const labelWidth = label ? label.length * 6 + 10 : 0;
    graph.setEdge(edge, {
      weight: reverse ? 1 : 2,
      width: labelWidth,
      height: label ? 16 : 0,
      labelpos: 'c',
    });
    return { path, edge, reverse, label, labelWidth };
  });

  Dagre.layout(graph);
  const scenes = topology.scenes.map((scene) => {
    const { x, y } = graph.node(keys.get(scene.id)!);
    return { ...scene, x, y };
  });
  return {
    width: graph.graph().width ?? 0,
    height: graph.graph().height ?? 0,
    nodeWidth,
    nodeHeight,
    start: scenes.find((scene) => scene.id === topology.startId) ?? scenes[0],
    scenes,
    paths: paths.map(({ path, edge, reverse, label, labelWidth }) => {
      const { points, x, y } = graph.edge(edge);
      return {
        ...path,
        d: routedPath(reverse ? [...points].reverse() : points),
        label,
        labelWidth,
        labelX: x as number,
        labelY: y as number,
      };
    }),
  };
}
