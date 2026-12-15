import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { saveScenario, SCHEMA_VERSION } from '@/lib/storage';
import { readLogEntry, rebuildStateFromLog } from '@/lib/runtime/playLog';
import type { Scenario } from '@/types/scenario';

const resolveImageScene = vi.hoisted(() => vi.fn());
const getScenarioOverride = vi.hoisted(() => vi.fn());
vi.mock('@/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage')>();
  return {
    ...actual,
    getScenario: (id: string) => getScenarioOverride(id) ?? actual.getScenario(id),
  };
});
vi.mock('@/lib/image/imageScene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/image/imageScene')>();
  return { ...actual, resolveImageScene };
});

import ScenarioPlayer from './ScenarioPlayer.svelte';

let cleanup: (() => void) | null = null;
const ref = `asset:sha256-${'c'.repeat(64)}` as const;
const resolvedImage = () => ({
  url: 'blob:image-player',
  type: 'image/png' as const,
  width: 1200,
  height: 800,
  revoke: vi.fn(),
});

type FixtureOptions = {
  geometry?: 'valid' | 'invalid';
  gate?: 'enabled' | 'disabled' | 'disabled-without-reason' | 'hidden';
  connected?: boolean;
};

function fixture({
  geometry = 'valid',
  gate = 'enabled',
  connected = true,
}: FixtureOptions = {}): Scenario {
  const visibility =
    gate === 'enabled'
      ? undefined
      : {
          condition: { var: 'allowed' },
          gate: gate === 'hidden' ? ('show' as const) : ('disable' as const),
          reason: gate === 'disabled' ? 'Find the key first' : undefined,
        };
  return {
    id: `image-player-${geometry}-${gate}-${connected ? 'connected' : 'loose'}`,
    version: SCHEMA_VERSION,
    startNodeId: 'start',
    meta: {
      title: 'Image player',
      created: new Date(0).toISOString(),
      modified: new Date(0).toISOString(),
    },
    settings: { undoModel: 'linear' },
    variables: [
      { id: 'allowed', label: 'Allowed', type: 'boolean', initial: false },
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
    ],
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Inspect the panel',
          content: '',
          sceneMode: 'image',
          image: {
            v: 1,
            src: ref,
            accessibility: { kind: 'described', description: 'A control panel.' },
          },
          outputs: [
            {
              id: 'go',
              type: 'button',
              label: 'Open panel',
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
        id: 'middle',
        type: 'node',
        position: { x: 100, y: 0 },
        data: {
          title: 'Panel opened',
          content: '',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish' }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 200, y: 0 },
        data: { title: 'Done', content: '' },
      },
    ],
    edges: [
      ...(connected
        ? [
            {
              id: 'edge',
              source: 'start',
              sourceHandle: 'go',
              target: 'middle',
              data: {
                logic: {
                  ...(visibility ? { visibility } : {}),
                  onChoice: [{ type: 'inc' as const, var: 'score', value: 1 }],
                },
              },
            },
          ]
        : []),
      { id: 'finish-edge', source: 'middle', sourceHandle: 'finish', target: 'end' },
    ],
  };
}

async function render(value: Scenario, persistScenario = true) {
  if (persistScenario) saveScenario(value);
  window.history.replaceState(null, '', `/player?id=${value.id}`);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioPlayer as never, { target });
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

function button(target: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...target.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.includes(text)
  );
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  resolveImageScene.mockReset();
  getScenarioOverride.mockReset();
  vi.restoreAllMocks();
});

describe('ScenarioPlayer Image Mode projection', () => {
  it('runs the original Output through effects, path resolution, persisted PlayLog, reload, and Back', async () => {
    const value = fixture();
    resolveImageScene.mockResolvedValue(resolvedImage());
    const target = await render(value);
    const hotspot = target.querySelector<HTMLButtonElement>('button[data-image-region-id="go"]')!;

    expect(hotspot).not.toBeNull();
    expect(button(target, 'Open panel')).toBe(hotspot);
    hotspot.click();
    flushSync();
    expect(target.textContent).toContain('Panel opened');

    const recorded = readLogEntry(value.id);
    expect(recorded.status).toBe('ok');
    if (recorded.status !== 'ok') throw new Error('expected persisted play log');
    expect(recorded.log.steps[0]).toMatchObject({ nodeId: 'start', choice: 'go' });
    expect(rebuildStateFromLog(value, recorded.log)).toMatchObject({
      vars: { allowed: false, score: 1 },
      path: [{ nodeId: 'start', choice: 'go' }, { nodeId: 'middle' }],
    });

    cleanup?.();
    cleanup = null;
    const resumed = await render(value, false);
    expect(resumed.textContent).toContain('Panel opened');
    resumed.querySelector<HTMLButtonElement>('[data-player-back]')!.click();
    flushSync();
    expect(resumed.textContent).toContain('Inspect the panel');
    await tick();
    await Promise.resolve();
    flushSync();
    expect(resumed.querySelector('button[data-image-region-id="go"]')).not.toBeNull();

    const rewound = readLogEntry(value.id);
    expect(rewound.status).toBe('ok');
    if (rewound.status !== 'ok') throw new Error('expected rewound play log');
    expect(rewound.log.steps).toEqual([{ nodeId: 'start', at: expect.any(String) }]);
    expect(rebuildStateFromLog(value, rewound.log).vars.score).toBe(0);
  });

  it('keeps a disabled hotspot native, focusable, described, and inert', async () => {
    resolveImageScene.mockResolvedValue(resolvedImage());
    const target = await render(fixture({ gate: 'disabled' }));
    const hotspot = target.querySelector<HTMLButtonElement>('button[data-image-region-id="go"]')!;

    expect(hotspot).not.toBeNull();
    expect(hotspot.disabled).toBe(false);
    expect(hotspot.tabIndex).toBe(0);
    expect(hotspot.getAttribute('aria-disabled')).toBe('true');
    expect(hotspot.getAttribute('aria-describedby')).toBeTruthy();
    expect(target.textContent).toContain('Find the key first');
    hotspot.click();
    flushSync();
    expect(target.textContent).toContain('Inspect the panel');
    const log = readLogEntry(fixture({ gate: 'disabled' }).id);
    expect(log.status === 'ok' ? log.log.steps : []).toEqual([
      { nodeId: 'start', at: expect.any(String) },
    ]);
  });

  it('supplies a rendered default reason when a valid disabled gate omits one', async () => {
    resolveImageScene.mockResolvedValue(resolvedImage());
    const target = await render(fixture({ gate: 'disabled-without-reason' }));
    const hotspot = target.querySelector<HTMLButtonElement>('button[data-image-region-id="go"]')!;
    const describedBy = hotspot.getAttribute('aria-describedby');

    expect(hotspot.getAttribute('aria-disabled')).toBe('true');
    expect(describedBy).toBeTruthy();
    expect(target.querySelector(`#${describedBy}`)?.textContent).toBe(
      'This choice is unavailable until its requirement is met.'
    );
  });

  it('renders neither hotspot nor fallback for a gate-hidden Output', async () => {
    resolveImageScene.mockResolvedValue(resolvedImage());
    const target = await render(fixture({ gate: 'hidden' }));
    expect(target.querySelector('button[data-image-region-id="go"]')).toBeNull();
    expect(button(target, 'Open panel')).toBeUndefined();
  });

  it.each([
    ['missing image', null, 'valid'],
    ['invalid geometry', resolvedImage(), 'invalid'],
  ] as const)(
    'keeps the original ordinary Output fallback for %s',
    async (_name, resolved, shape) => {
      resolveImageScene.mockResolvedValue(resolved);
      const value = fixture({ geometry: shape });
      if (shape === 'invalid') getScenarioOverride.mockReturnValue(value);
      const target = await render(value, shape !== 'invalid');
      expect(target.querySelector('button[data-image-region-id="go"]')).toBeNull();
      const fallback = button(target, 'Open panel');
      expect(fallback).toBeTruthy();
      fallback!.click();
      flushSync();
      expect(target.textContent).toContain('Panel opened');
    }
  );

  it('keeps the ordinary Output available while raster resolution is pending', async () => {
    let finish!: (value: ReturnType<typeof resolvedImage>) => void;
    resolveImageScene.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const target = await render(fixture());
    expect(target.querySelector('button[data-image-region-id="go"]')).toBeNull();
    expect(button(target, 'Open panel')).toBeTruthy();

    finish(resolvedImage());
    await tick();
    await Promise.resolve();
    flushSync();
    expect(target.querySelector('button[data-image-region-id="go"]')).not.toBeNull();
    expect(
      [...target.querySelectorAll('button')].filter((candidate) =>
        candidate.textContent?.includes('Open panel')
      )
    ).toHaveLength(1);
  });

  it('preserves the existing unconnected-output notice without mutating the PlayLog', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const value = fixture({ connected: false });
    resolveImageScene.mockResolvedValue(resolvedImage());
    const target = await render(value);
    target.querySelector<HTMLButtonElement>('button[data-image-region-id="go"]')!.click();
    flushSync();

    expect(alert).toHaveBeenCalledWith('This path is not connected yet.');
    expect(target.textContent).toContain('Inspect the panel');
    const log = readLogEntry(value.id);
    expect(log.status === 'ok' ? log.log.steps : []).toEqual([
      { nodeId: 'start', at: expect.any(String) },
    ]);
  });
});
