import type { ScenarioEdge, ScenarioNode } from '@/types/scenario';

const EPSILON = 1e-9;

export interface LayoutPoint {
  x: number;
  y: number;
}

/** A laid-out Scenario node plus the rendered footprint used by geometry checks. */
export type LayoutNode = Pick<ScenarioNode, 'id' | 'position'> & {
  width: number;
  height: number;
};

/**
 * A Scenario edge with an optional complete polyline, including its start and end
 * points. Without points, crossing checks use a straight center-to-center segment.
 */
export type LayoutEdge = Pick<ScenarioEdge, 'id' | 'source' | 'target'> & {
  points?: readonly LayoutPoint[];
};

export interface LayoutSnapshot {
  nodes: readonly LayoutNode[];
  edges: readonly LayoutEdge[];
}

export interface NodeOverlap {
  nodeIds: readonly [string, string];
  area: number;
}

export interface EdgeCrossing {
  edgeIds: readonly [string, string];
  segmentIndexes: readonly [number, number];
  point: LayoutPoint;
}

export interface RouteNodeIntersection {
  edgeId: string;
  nodeId: string;
}

export interface LayoutBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  area: number;
  /** Width divided by height; null when the bounds have no positive height. */
  aspectRatio: number | null;
}

export interface LayoutQualityMetrics {
  nodeOverlaps: {
    count: number;
    totalArea: number;
    overlaps: readonly NodeOverlap[];
  };
  edgeCrossings: {
    count: number;
    crossings: readonly EdgeCrossing[];
  };
  routeThroughNodes: {
    count: number;
    intersections: readonly RouteNodeIntersection[];
  };
  bounds: LayoutBounds;
}

export interface NodeDisplacement {
  nodeId: string;
  dx: number;
  dy: number;
  distance: number;
}

export interface LayoutDisplacement {
  matchedNodeCount: number;
  total: number;
  mean: number;
  rootMeanSquare: number;
  max: number;
  byNodeId: readonly NodeDisplacement[];
  missingFromBefore: readonly string[];
  missingFromAfter: readonly string[];
}

interface Rectangle {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Segment {
  start: LayoutPoint;
  end: LayoutPoint;
}

function rectangleFor(node: LayoutNode): Rectangle {
  return {
    left: node.position.x,
    top: node.position.y,
    right: node.position.x + node.width,
    bottom: node.position.y + node.height,
  };
}

function centerOf(node: LayoutNode): LayoutPoint {
  return {
    x: node.position.x + node.width / 2,
    y: node.position.y + node.height / 2,
  };
}

function segmentsFor(edge: LayoutEdge, nodesById: ReadonlyMap<string, LayoutNode>): Segment[] {
  let points: readonly LayoutPoint[];

  if (edge.points && edge.points.length >= 2) {
    points = edge.points;
  } else {
    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    if (!source || !target) return [];
    points = [centerOf(source), centerOf(target)];
  }

  const segments: Segment[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (Math.abs(start.x - end.x) <= EPSILON && Math.abs(start.y - end.y) <= EPSILON) {
      continue;
    }
    segments.push({ start, end });
  }
  return segments;
}

function cross(a: LayoutPoint, b: LayoutPoint): number {
  return a.x * b.y - a.y * b.x;
}

/** Returns only proper interior crossings; touching endpoints and collinear overlap do not count. */
function properSegmentCrossing(first: Segment, second: Segment): LayoutPoint | null {
  const firstVector = {
    x: first.end.x - first.start.x,
    y: first.end.y - first.start.y,
  };
  const secondVector = {
    x: second.end.x - second.start.x,
    y: second.end.y - second.start.y,
  };
  const startDelta = {
    x: second.start.x - first.start.x,
    y: second.start.y - first.start.y,
  };
  const denominator = cross(firstVector, secondVector);

  if (Math.abs(denominator) <= EPSILON) return null;

  const firstParameter = cross(startDelta, secondVector) / denominator;
  const secondParameter = cross(startDelta, firstVector) / denominator;
  if (
    firstParameter <= EPSILON ||
    firstParameter >= 1 - EPSILON ||
    secondParameter <= EPSILON ||
    secondParameter >= 1 - EPSILON
  ) {
    return null;
  }

  return {
    x: first.start.x + firstParameter * firstVector.x,
    y: first.start.y + firstParameter * firstVector.y,
  };
}

function openAxisInterval(
  start: number,
  delta: number,
  minimum: number,
  maximum: number
): readonly [number, number] | null {
  if (Math.abs(delta) <= EPSILON) {
    return start > minimum + EPSILON && start < maximum - EPSILON
      ? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]
      : null;
  }

  const first = (minimum - start) / delta;
  const second = (maximum - start) / delta;
  return [Math.min(first, second), Math.max(first, second)];
}

/** True only when some positive-length part of the segment lies inside the rectangle. */
function segmentIntersectsRectangleInterior(segment: Segment, rectangle: Rectangle): boolean {
  const xInterval = openAxisInterval(
    segment.start.x,
    segment.end.x - segment.start.x,
    rectangle.left,
    rectangle.right
  );
  const yInterval = openAxisInterval(
    segment.start.y,
    segment.end.y - segment.start.y,
    rectangle.top,
    rectangle.bottom
  );
  if (!xInterval || !yInterval) return false;

  const entry = Math.max(0, xInterval[0], yInterval[0]);
  const exit = Math.min(1, xInterval[1], yInterval[1]);
  return exit - entry > EPSILON;
}

export function measureLayoutQuality(layout: LayoutSnapshot): LayoutQualityMetrics {
  const nodesById = new Map(layout.nodes.map((node) => [node.id, node]));
  const overlaps: NodeOverlap[] = [];

  for (let firstIndex = 0; firstIndex < layout.nodes.length; firstIndex += 1) {
    const first = layout.nodes[firstIndex];
    const firstRectangle = rectangleFor(first);

    for (let secondIndex = firstIndex + 1; secondIndex < layout.nodes.length; secondIndex += 1) {
      const second = layout.nodes[secondIndex];
      const secondRectangle = rectangleFor(second);
      const width =
        Math.min(firstRectangle.right, secondRectangle.right) -
        Math.max(firstRectangle.left, secondRectangle.left);
      const height =
        Math.min(firstRectangle.bottom, secondRectangle.bottom) -
        Math.max(firstRectangle.top, secondRectangle.top);

      if (width > EPSILON && height > EPSILON) {
        overlaps.push({ nodeIds: [first.id, second.id], area: width * height });
      }
    }
  }

  const routedEdges = layout.edges.map((edge) => ({
    edge,
    segments: segmentsFor(edge, nodesById),
  }));
  const crossings: EdgeCrossing[] = [];

  for (let firstIndex = 0; firstIndex < routedEdges.length; firstIndex += 1) {
    const first = routedEdges[firstIndex];
    for (let secondIndex = firstIndex + 1; secondIndex < routedEdges.length; secondIndex += 1) {
      const second = routedEdges[secondIndex];

      for (
        let firstSegmentIndex = 0;
        firstSegmentIndex < first.segments.length;
        firstSegmentIndex += 1
      ) {
        for (
          let secondSegmentIndex = 0;
          secondSegmentIndex < second.segments.length;
          secondSegmentIndex += 1
        ) {
          const point = properSegmentCrossing(
            first.segments[firstSegmentIndex],
            second.segments[secondSegmentIndex]
          );
          if (point) {
            crossings.push({
              edgeIds: [first.edge.id, second.edge.id],
              segmentIndexes: [firstSegmentIndex, secondSegmentIndex],
              point,
            });
          }
        }
      }
    }
  }

  const routeNodeIntersections: RouteNodeIntersection[] = [];
  for (const { edge, segments } of routedEdges) {
    if (!edge.points || edge.points.length < 2) continue;

    for (const node of layout.nodes) {
      if (node.id === edge.source || node.id === edge.target) continue;
      const rectangle = rectangleFor(node);
      if (segments.some((segment) => segmentIntersectsRectangleInterior(segment, rectangle))) {
        routeNodeIntersections.push({ edgeId: edge.id, nodeId: node.id });
      }
    }
  }

  return {
    nodeOverlaps: {
      count: overlaps.length,
      totalArea: overlaps.reduce((sum, overlap) => sum + overlap.area, 0),
      overlaps,
    },
    edgeCrossings: {
      count: crossings.length,
      crossings,
    },
    routeThroughNodes: {
      count: routeNodeIntersections.length,
      intersections: routeNodeIntersections,
    },
    bounds: measureLayoutBounds(layout.nodes),
  };
}

export function measureLayoutBounds(nodes: readonly LayoutNode[]): LayoutBounds {
  if (nodes.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0, area: 0, aspectRatio: null };
  }

  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;

  for (const node of nodes) {
    const rectangle = rectangleFor(node);
    left = Math.min(left, rectangle.left);
    top = Math.min(top, rectangle.top);
    right = Math.max(right, rectangle.right);
    bottom = Math.max(bottom, rectangle.bottom);
  }

  const width = right - left;
  const height = bottom - top;
  return {
    x: left,
    y: top,
    width,
    height,
    area: width * height,
    aspectRatio: height > EPSILON ? width / height : null,
  };
}

/** Measures Euclidean top-left position movement for node IDs present in both layouts. */
export function measureLayoutDisplacement(
  before: readonly LayoutNode[],
  after: readonly LayoutNode[]
): LayoutDisplacement {
  const beforeById = new Map(before.map((node) => [node.id, node]));
  const afterById = new Map(after.map((node) => [node.id, node]));
  const matchedIds = [...beforeById.keys()]
    .filter((nodeId) => afterById.has(nodeId))
    .sort((first, second) => first.localeCompare(second));

  const byNodeId = matchedIds.map((nodeId): NodeDisplacement => {
    const beforeNode = beforeById.get(nodeId)!;
    const afterNode = afterById.get(nodeId)!;
    const dx = afterNode.position.x - beforeNode.position.x;
    const dy = afterNode.position.y - beforeNode.position.y;
    return { nodeId, dx, dy, distance: Math.hypot(dx, dy) };
  });

  const total = byNodeId.reduce((sum, displacement) => sum + displacement.distance, 0);
  const squaredTotal = byNodeId.reduce((sum, displacement) => sum + displacement.distance ** 2, 0);
  const matchedNodeCount = byNodeId.length;

  return {
    matchedNodeCount,
    total,
    mean: matchedNodeCount > 0 ? total / matchedNodeCount : 0,
    rootMeanSquare: matchedNodeCount > 0 ? Math.sqrt(squaredTotal / matchedNodeCount) : 0,
    max: byNodeId.reduce((maximum, displacement) => Math.max(maximum, displacement.distance), 0),
    byNodeId,
    missingFromBefore: [...afterById.keys()]
      .filter((nodeId) => !beforeById.has(nodeId))
      .sort((first, second) => first.localeCompare(second)),
    missingFromAfter: [...beforeById.keys()]
      .filter((nodeId) => !afterById.has(nodeId))
      .sort((first, second) => first.localeCompare(second)),
  };
}
