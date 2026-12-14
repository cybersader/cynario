import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { currentScenario, selectedNodeId } from '@/stores/scenarioStore';
import { updateSetting } from '@/stores/settingsStore';
import type { Scenario } from '@/types/scenario';
import AiryExplorer from './AiryExplorer.svelte';

let cleanup: (() => void) | null = null;

function render(value: Scenario): HTMLElement {
  currentScenario.set(value);
  selectedNodeId.set(null);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(AiryExplorer as never, {
    target,
    props: { onSelectNode: () => {} },
  });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  selectedNodeId.set(null);
  updateSetting('chipOverflowMode', 'truncate');
});

describe('AiryExplorer outcome rows', () => {
  it('renders a compact outcome dot with a full accessible status name', () => {
    const target = render({
      id: 'explorer-outcome',
      version: '2',
      startNodeId: 'start',
      meta: {
        title: 'Explorer outcome fixture',
        created: '2026-01-01T00:00:00.000Z',
        modified: '2026-01-01T00:00:00.000Z',
      },
      nodes: [
        {
          id: 'start',
          type: 'node',
          position: { x: 0, y: 0 },
          data: { title: 'Start', content: '', outputs: [{ id: 'next', label: 'Next' }] },
        },
        {
          id: 'end',
          type: 'node',
          position: { x: 100, y: 0 },
          data: {
            title: 'Styled differently',
            content: '',
            outputs: [],
            visualPreset: 'decision',
            outcome: { type: 'neutral' },
          },
        },
      ],
      edges: [{ id: 'edge', source: 'start', sourceHandle: 'next', target: 'end' }],
    });

    const dot = target.querySelector<HTMLElement>('[data-outcome-dot="neutral"]');
    expect(dot).toBeTruthy();
    expect(dot!.getAttribute('title')).toBe('Neutral outcome');
    expect(dot!.getAttribute('aria-label')).toBe('Neutral outcome');
    expect(dot!.getAttribute('role')).toBe('img');
    expect(target.textContent).not.toContain('Neutral outcome');
  });

  it('shows a custom status name and safe colour swatch from the scenario definition', () => {
    const target = render({
      id: 'explorer-custom-status',
      version: '2',
      startNodeId: 'end',
      meta: {
        title: 'Custom status fixture',
        created: '2026-01-01T00:00:00.000Z',
        modified: '2026-01-01T00:00:00.000Z',
      },
      statuses: [
        {
          id: 'contained',
          name: 'Contained',
          semanticType: 'success',
          colour: '#0d9488',
        },
      ],
      nodes: [
        {
          id: 'end',
          type: 'node',
          position: { x: 0, y: 0 },
          data: {
            title: 'End',
            content: '',
            outputs: [],
            outcome: { type: 'success', statusId: 'contained' },
          },
        },
      ],
      edges: [],
    });

    // TRANSLATED, not deleted (owner decision #8 supersedes the visible text
    // badge): the compact dot carries the custom status's validated colour and
    // the full name lives in the ACCESSIBLE name + tooltip — the accessibility
    // contract survives the density change.
    const dot = target.querySelector<HTMLElement>('[data-outcome-dot]');
    expect(dot).toBeTruthy();
    expect(dot!.getAttribute('aria-label')).toBe('Contained');
    expect(dot!.getAttribute('title')).toBe('Contained');
    expect(dot!.style.backgroundColor).toBe('rgb(13, 148, 136)');
    // The custom colour REPLACES the semantic token class on the dot.
    expect(dot!.className).not.toMatch(/bg-(success|failure|fg-muted|fg-faint)/);
  });
});
