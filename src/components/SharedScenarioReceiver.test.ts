import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';

const mocks = vi.hoisted(() => ({
  parseShareLink: vi.fn(),
  inspectImport: vi.fn(),
  saveScenario: vi.fn(),
  deleteScenario: vi.fn(),
}));

vi.mock('@/lib/shareLink', () => ({ parseShareLink: mocks.parseShareLink }));
vi.mock('@/lib/storage', () => ({
  inspectImport: mocks.inspectImport,
  saveScenario: mocks.saveScenario,
  deleteScenario: mocks.deleteScenario,
}));

import SharedScenarioReceiver from './SharedScenarioReceiver.svelte';

const SCENARIO: Scenario = {
  id: 'legacy-live-copy',
  version: '2',
  meta: {
    title: 'Legacy live copy',
    created: '2026-07-31T00:00:00.000Z',
    modified: '2026-07-31T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: { title: 'Start', content: '', outputs: [] },
    },
  ],
  edges: [],
  startNodeId: 'start',
};

let component: ReturnType<typeof mount> | null = null;
let target: HTMLElement | null = null;

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
  vi.clearAllMocks();
  history.replaceState(null, '', '/');
});

function render() {
  history.replaceState(null, '', '/shared#legacy-fragment');
  mocks.parseShareLink.mockResolvedValue({
    ok: true,
    scenarioJson: JSON.stringify(SCENARIO),
    live: true,
    key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  });
  mocks.inspectImport.mockReturnValue({
    ok: true,
    scenario: SCENARIO,
    summary: {
      title: SCENARIO.meta.title,
      description: '',
      nodes: 1,
      edges: 0,
      outcomes: 0,
      estimatedMinutes: 1,
    },
  });
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(SharedScenarioReceiver, { target });
  flushSync();
  return target;
}

describe('legacy .live snapshot receiver', () => {
  it('fails closed and removes a partial Scenario when persistence fails', async () => {
    mocks.saveScenario.mockReturnValue({ persisted: false, scenario: SCENARIO });
    const root = render();

    await vi.waitFor(() => expect(root.textContent).toContain('Save & join live session'));
    const join = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Save & join live session')
    );
    join!.click();
    flushSync();

    expect(mocks.deleteScenario).toHaveBeenCalledWith(SCENARIO.id);
    expect(root.textContent).toContain('could not save the Scenario locally');
    expect(window.location.pathname).toBe('/shared');
  });
});
