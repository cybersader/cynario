/**
 * Security regression: "a forged inline anchor in Scene markup, pointing at an
 * output that is gated hidden/disabled, must NOT navigate and must NOT be
 * recorded in the play log."
 *
 * Source-text ordering cannot prove that access decision. This mounts the real
 * player and clicks forged legacy-markup anchors, with an ungated anchor as the
 * positive control that proves the click path itself still works.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { readLogEntry } from '@/lib/runtime/playLog';
import { saveScenario, SCHEMA_VERSION } from '@/lib/storage';
import { updateSetting } from '@/stores/settingsStore';
import { currentScenario } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from '@/components/ScenarioPlayer.svelte';

let cleanup: (() => void) | null = null;

function forgedAnchorScenario(): Scenario {
  return {
    id: 'forged-anchor-gate-render',
    version: SCHEMA_VERSION,
    startNodeId: 'start',
    meta: {
      title: 'Forged anchor gate',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    variables: [{ id: 'unlocked', label: 'Unlocked', type: 'boolean', initial: false }],
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start scene',
          content: [
            '<a href="#" class="cy-choice" data-choice-id="locked">Forged locked path</a>',
            '<a href="#" class="cy-choice" data-choice-id="open">Forged open path</a>',
          ].join(' '),
          outputs: [
            { id: 'locked', type: 'button', label: 'Locked path', order: 0 },
            { id: 'open', type: 'button', label: 'Open path', order: 1 },
          ],
        },
      },
      {
        id: 'locked-destination',
        type: 'node',
        position: { x: 0, y: 200 },
        data: { title: 'Sensitive destination', content: 'Locked material', outputs: [] },
      },
      {
        id: 'open-destination',
        type: 'node',
        position: { x: 200, y: 200 },
        data: { title: 'Open destination', content: 'Public material', outputs: [] },
      },
    ],
    edges: [
      {
        id: 'locked-edge',
        source: 'start',
        sourceHandle: 'locked',
        target: 'locked-destination',
        data: {
          logic: {
            visibility: {
              condition: { var: 'unlocked' },
              gate: 'disable',
              reason: 'Unlock this path first',
            },
          },
        },
      },
      {
        id: 'open-edge',
        source: 'start',
        sourceHandle: 'open',
        target: 'open-destination',
      },
    ],
  };
}

function persistedSteps(scenarioId: string) {
  const entry = readLogEntry(scenarioId);
  expect(entry.status).toBe('ok');
  if (entry.status !== 'ok') throw new Error('expected persisted play log');
  // The standalone Player stamps each step's entry time for solo run history; routes only here.
  return entry.log.steps.map(({ at: _at, ...step }) => step);
}

function renderPlayer(scenario: Scenario) {
  updateSetting('markupParser', 'legacy');
  saveScenario(scenario);
  window.history.replaceState(null, '', `/player?id=${scenario.id}`);

  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioPlayer as never, { target });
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
  localStorage.clear();
  updateSetting('markupParser', 'legacy');
  window.history.replaceState(null, '', '/');
});

describe('a forged inline Scene anchor cannot outrank its output gate', () => {
  it('leaves a disabled route and its play log untouched, while the same click path advances and records an ungated output', () => {
    const scenario = forgedAnchorScenario();
    const target = renderPlayer(scenario);
    const locked = target.querySelector<HTMLAnchorElement>('[data-choice-id="locked"]');
    const open = target.querySelector<HTMLAnchorElement>('[data-choice-id="open"]');

    // Both forged elements must be live DOM anchors; otherwise the negative half
    // could pass merely because there was nothing capable of reaching the handler.
    expect(locked).not.toBeNull();
    expect(open).not.toBeNull();
    expect(persistedSteps(scenario.id)).toEqual([{ nodeId: 'start' }]);

    locked!.click();
    flushSync();

    expect(target.textContent).toContain('Start scene');
    expect(target.textContent).not.toContain('Sensitive destination');
    expect(persistedSteps(scenario.id)).toEqual([{ nodeId: 'start' }]);

    // The ungated control uses the same delegated anchor-click path. If the
    // player were generally broken, these navigation and recording checks fail.
    open!.click();
    flushSync();

    expect(target.textContent).toContain('Open destination');
    expect(persistedSteps(scenario.id)).toEqual([
      { nodeId: 'start', choice: 'open' },
      { nodeId: 'open-destination' },
    ]);
  });
});
