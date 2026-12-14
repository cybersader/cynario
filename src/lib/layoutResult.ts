import type { LayoutEdgeRoute, LayoutPoint, LayoutResult } from './layoutEngines';

const EPSILON = 1e-9;

export interface RoutedEdgeGeometry {
  path: string;
  labelX: number;
  labelY: number;
}

function finitePoint(point: LayoutPoint | undefined): point is LayoutPoint {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function sectionPoints(route: LayoutEdgeRoute): LayoutPoint[][] | null {
  if (route.sections.length === 0) return null;

  const sections: LayoutPoint[][] = [];
  for (const section of route.sections) {
    const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
    if (points.length < 2 || !points.every(finitePoint)) return null;
    sections.push(points);
  }
  return sections;
}

/** Convert complete ELK sections into one SVG path and a distance-based label midpoint. */
export function routedEdgeGeometry(route: LayoutEdgeRoute | undefined): RoutedEdgeGeometry | null {
  if (!route) return null;
  const sections = sectionPoints(route);
  if (!sections) return null;

  const path = sections
    .map((points) => `M ${points.map((point) => `${point.x} ${point.y}`).join(' L ')}`)
    .join(' ');
  const segments: Array<{ start: LayoutPoint; end: LayoutPoint; length: number }> = [];
  let totalLength = 0;

  for (const points of sections) {
    for (let index = 0; index < points.length - 1; index += 1) {
      const start = points[index];
      const end = points[index + 1];
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      if (length <= EPSILON) continue;
      segments.push({ start, end, length });
      totalLength += length;
    }
  }

  if (segments.length === 0) return null;
  let remaining = totalLength / 2;
  for (const segment of segments) {
    if (remaining <= segment.length) {
      const ratio = remaining / segment.length;
      return {
        path,
        labelX: segment.start.x + (segment.end.x - segment.start.x) * ratio,
        labelY: segment.start.y + (segment.end.y - segment.start.y) * ratio,
      };
    }
    remaining -= segment.length;
  }

  const last = segments[segments.length - 1].end;
  return { path, labelX: last.x, labelY: last.y };
}

/** Validate a complete engine result before any positions or routes are committed. */
export function validateLayoutResult(
  result: LayoutResult,
  inputNodeIds: readonly string[],
  inputEdgeIds: readonly string[]
): string | null {
  const expectedNodes = new Set(inputNodeIds);
  const seenNodes = new Set<string>();

  if (result.nodes.length !== expectedNodes.size) {
    return 'Layout returned a different node count.';
  }
  for (const node of result.nodes) {
    if (!expectedNodes.has(node.id)) return `Layout returned unknown node “${node.id}”.`;
    if (seenNodes.has(node.id)) return `Layout returned duplicate node “${node.id}”.`;
    if (!Number.isFinite(node.position.x) || !Number.isFinite(node.position.y)) {
      return `Layout returned a non-finite position for node “${node.id}”.`;
    }
    seenNodes.add(node.id);
  }
  if (seenNodes.size !== expectedNodes.size) return 'Layout omitted one or more nodes.';

  if (result.diagnostics?.some((diagnostic) => diagnostic.level === 'error')) {
    return result.diagnostics.find((diagnostic) => diagnostic.level === 'error')!.message;
  }

  const expectedEdges = new Set(inputEdgeIds);
  const seenRoutes = new Set<string>();
  for (const route of result.edgeRoutes ?? []) {
    if (!expectedEdges.has(route.edgeId)) return `Layout returned unknown edge “${route.edgeId}”.`;
    if (seenRoutes.has(route.edgeId)) return `Layout returned duplicate route “${route.edgeId}”.`;
    if (!routedEdgeGeometry(route)) return `Layout returned invalid route “${route.edgeId}”.`;
    seenRoutes.add(route.edgeId);
  }

  return null;
}

/** Monotonic latest-request gate for asynchronous layout solves. */
export class LatestLayoutRequest {
  #generation = 0;

  begin(): number {
    this.#generation += 1;
    return this.#generation;
  }

  invalidate(): void {
    this.#generation += 1;
  }

  isCurrent(requestId: number): boolean {
    return requestId === this.#generation;
  }
}
