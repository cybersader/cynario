import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';
import { SCHEMA_VERSION } from '@/types/schemaVersion';

const resolveImageScene = vi.hoisted(() => vi.fn());
vi.mock('@/lib/image/imageScene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/image/imageScene')>();
  return { ...actual, resolveImageScene };
});

import PreviewPane from './PreviewPane.svelte';

let cleanup: (() => void) | null = null;
const ref = `asset:sha256-${'d'.repeat(64)}` as const;
const resolvedImage = () => ({
  url: 'blob:image-preview',
  type: 'image/png' as const,
  width: 1200,
  height: 800,
  revoke: vi.fn(),
});

function fixture(geometry: 'valid' | 'invalid' = 'valid'): Scenario {
  return {
    id: `image-preview-${geometry}`,
    version: SCHEMA_VERSION,
    startNodeId: 'image',
    meta: {
      title: 'Image preview',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'image',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Inspect the image',
          content: '',
          sceneMode: 'image',
          image: {
            v: 1,
            src: ref,
            accessibility: { kind: 'described', description: 'A control panel.' },
          },
          outputs: [
            {
              id: 'inspect',
              type: 'button',
              label: 'Inspect panel',
              presentations: {
                image: {
                  v: 2,
                  geometry:
                    geometry === 'valid'
                      ? { kind: 'rect', x: 0.1, y: 0.1, width: 0.3, height: 0.3 }
                      : { kind: 'rect', x: 0.9, y: 0.1, width: 0.3, height: 0.3 },
                },
              },
            },
          ],
        },
      },
      {
        id: 'next',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: { title: 'Done', content: '', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'image', sourceHandle: 'inspect', target: 'next' }],
  };
}

async function render(value: Scenario): Promise<HTMLElement> {
  currentScenario.set(value);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(PreviewPane as never, { target, props: { nodeId: 'image' } });
  flushSync();
  await tick();
  await Promise.resolve();
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function labelledButtons(target: HTMLElement, label: string): HTMLButtonElement[] {
  return [...target.querySelectorAll<HTMLButtonElement>('button')].filter((button) =>
    button.textContent?.includes(label)
  );
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  resolveImageScene.mockReset();
});

describe('PreviewPane Image Mode projection', () => {
  it('projects a valid region once on the resolved stage and keeps configured alt text', async () => {
    resolveImageScene.mockResolvedValue(resolvedImage());
    const target = await render(fixture());

    expect(target.querySelector('img')?.getAttribute('alt')).toBe('A control panel.');
    const scrollport = target.querySelector<HTMLElement>('[data-image-preview-scrollport]')!;
    expect(scrollport.className).toContain('[scrollbar-gutter:stable]');
    expect(target.querySelector('button[data-image-region-id="inspect"]')).toBeTruthy();
    expect(labelledButtons(target, 'Inspect panel')).toHaveLength(1);
  });

  it.each([
    ['missing image', null, 'valid'],
    ['malformed region', resolvedImage(), 'invalid'],
  ] as const)('keeps the ordinary preview control for %s', async (_name, resolved, geometry) => {
    resolveImageScene.mockResolvedValue(resolved);
    const target = await render(fixture(geometry));

    expect(target.querySelector('button[data-image-region-id="inspect"]')).toBeNull();
    const controls = labelledButtons(target, 'Inspect panel');
    expect(controls).toHaveLength(1);
    expect(controls[0].disabled).toBe(true);
  });
});
