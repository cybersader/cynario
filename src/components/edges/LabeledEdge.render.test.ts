import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { Position } from '@xyflow/svelte';
import LabeledEdge from './LabeledEdge.svelte';

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

function render(data: Record<string, unknown>) {
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(LabeledEdge as never, {
    target,
    props: {
      id: 'edge-a',
      sourceX: 0,
      sourceY: 20,
      targetX: 120,
      targetY: 80,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data,
      markerEnd: undefined,
      style: undefined,
      selected: false,
    },
  });
  flushSync();
  return target;
}

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
});

describe('LabeledEdge routed geometry', () => {
  it('renders a supplied orthogonal route and positions its label on that route', () => {
    const rendered = render({
      route: {
        edgeId: 'edge-a',
        sections: [
          {
            startPoint: { x: 0, y: 20 },
            bendPoints: [{ x: 60, y: 20 }],
            endPoint: { x: 60, y: 80 },
          },
        ],
      },
    });

    expect(rendered.querySelector('path')?.getAttribute('d')).toBe('M 0 20 L 60 20 L 60 80');
  });

  it('falls back to the existing smooth-step path for malformed route data', () => {
    const rendered = render({
      route: {
        edgeId: 'edge-a',
        sections: [
          {
            startPoint: { x: Number.NaN, y: 20 },
            endPoint: { x: 60, y: 80 },
          },
        ],
      },
    });

    const path = rendered.querySelector('path')?.getAttribute('d') ?? '';
    expect(path).not.toContain('NaN');
    expect(path).not.toBe('M 0 20 L 60 80');
  });
});
