import type { LayoutEdge, LayoutNode, LayoutSnapshot } from './layoutQuality';

export interface LayoutQualityFixture extends LayoutSnapshot {
  name: string;
}

const NODE_WIDTH = 120;
const NODE_HEIGHT = 80;

function node(id: string, x: number, y: number): LayoutNode {
  return {
    id,
    position: { x, y },
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
  };
}

function edge(source: string, target: string): LayoutEdge {
  return {
    id: `${source}-${target}`,
    source,
    target,
  };
}

export const hubPlusLinearPathsFixture: LayoutQualityFixture = {
  name: 'hub plus linear paths',
  nodes: [
    node('hub', 0, 160),
    node('upper-1', 220, 0),
    node('upper-2', 440, 0),
    node('middle-1', 220, 160),
    node('middle-2', 440, 160),
    node('lower-1', 220, 320),
    node('lower-2', 440, 320),
  ],
  edges: [
    edge('hub', 'upper-1'),
    edge('upper-1', 'upper-2'),
    edge('hub', 'middle-1'),
    edge('middle-1', 'middle-2'),
    edge('hub', 'lower-1'),
    edge('lower-1', 'lower-2'),
  ],
};

export const reconvergingDiamondFixture: LayoutQualityFixture = {
  name: 'reconverging diamond',
  nodes: [
    node('diamond-start', 0, 100),
    node('diamond-upper', 220, 0),
    node('diamond-lower', 220, 200),
    node('diamond-end', 440, 100),
  ],
  edges: [
    edge('diamond-start', 'diamond-upper'),
    edge('diamond-start', 'diamond-lower'),
    edge('diamond-upper', 'diamond-end'),
    edge('diamond-lower', 'diamond-end'),
  ],
};

export const cycleFixture: LayoutQualityFixture = {
  name: 'cycle',
  nodes: [node('cycle-a', 100, 0), node('cycle-b', 300, 160), node('cycle-c', 0, 240)],
  edges: [edge('cycle-a', 'cycle-b'), edge('cycle-b', 'cycle-c'), edge('cycle-c', 'cycle-a')],
};

export const disconnectedNodesFixture: LayoutQualityFixture = {
  name: 'disconnected nodes',
  nodes: [node('island-a', 0, 0), node('island-b', 240, 160), node('island-c', 480, 320)],
  edges: [],
};

export const layoutQualityFixtures = {
  hubPlusLinearPaths: hubPlusLinearPathsFixture,
  reconvergingDiamond: reconvergingDiamondFixture,
  cycle: cycleFixture,
  disconnectedNodes: disconnectedNodesFixture,
} as const;
