import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';
import PreviewPane from './scene-editor/PreviewPane.svelte';
import { currentScenario } from '@/stores/scenarioStore';
import { resetSettings, updateSetting } from '@/stores/settingsStore';
import { createPlaygroundScenario } from '@/lib/playgroundScenario';

const CREATED = '2026-09-03T10:00:00.000Z';
const mounted: ReturnType<typeof mount>[] = [];

function scenario(): Scenario {
  return {
    id: 'presentation-surfaces',
    version: '3',
    startNodeId: 'decision',
    meta: { title: 'Synthetic presentation', created: CREATED, modified: CREATED },
    settings: {
      allowReplay: true,
      presentation: {
        decision: { v: 1, width: 'comfortable', density: 'relaxed' },
      },
    },
    nodes: [
      {
        id: 'decision',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Decision',
          content: 'Choose the synthetic route.',
          sceneMode: 'decision',
          presentation: { decision: { v: 1, width: 'wide' } },
          outputs: [{ id: 'go', type: 'button', label: 'Continue', order: 0 }],
        },
      },
      {
        id: 'terminal',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: { title: 'Done', content: 'Complete.', outputs: [] },
      },
    ],
    edges: [{ id: 'edge-go', source: 'decision', target: 'terminal', sourceHandle: 'go' }],
  };
}

function mountComponent(component: unknown, props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  mounted.push(mount(component as never, { target, props }));
  flushSync();
  return target;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSettings();
  updateSetting('presentationDefaults', {
    decision: { v: 1, placement: 'docked' },
  });
  updateSetting('participantComfort', {
    v: 1,
    enabled: true,
    decision: { density: 'compact' },
  });
  updateSetting('markupParser', 'markdoc');
});

afterEach(() => {
  while (mounted.length) unmount(mounted.pop()!);
  currentScenario.set(null);
  resetSettings();
  document.body.innerHTML = '';
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

async function expectProjection(
  target: HTMLElement,
  expected: { width: string; density: string; placement: string }
): Promise<HTMLElement> {
  let track: HTMLElement | null = null;
  await vi.waitFor(() => {
    track = target.querySelector<HTMLElement>('[data-presentation-mode="decision"]');
    expect(track).toBeTruthy();
  });
  expect(track!.getAttribute('data-presentation-width')).toBe(expected.width);
  expect(track!.getAttribute('data-presentation-density')).toBe(expected.density);
  expect(track!.getAttribute('data-presentation-placement')).toBe(expected.placement);
  return track!;
}

describe('shared Player and Preview presentation projection', () => {
  it('switches the real Decision Player to Cards through Display without changing authored Preview or package mounts', async () => {
    const value = scenario();
    const player = mountComponent(ScenarioPlayer, { liveScenario: value });
    await vi.waitFor(() =>
      expect(player.querySelector('[data-choice-layout="list"]')).toBeTruthy()
    );
    const authored = JSON.stringify(value);
    player.querySelector<HTMLButtonElement>('[data-runtime-display-trigger] button')!.click();
    flushSync();
    const choices = [...document.body.querySelectorAll('fieldset')].find(
      (group) => group.querySelector('legend')?.textContent?.trim() === 'Choices'
    )!;
    [...choices.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Cards')!
      .click();
    flushSync();
    expect(player.querySelector('[data-choice-layout="cards"]')).toBeTruthy();
    expect(player.querySelector('[data-choice-number]')?.textContent?.trim()).toBe('1');
    expect(JSON.stringify(value)).toBe(authored);

    currentScenario.set(value);
    const preview = mountComponent(PreviewPane, { nodeId: 'decision' });
    expect(preview.querySelector('[data-choice-number]')).toBeNull();
    const packaged = mountComponent(ScenarioPlayer, {
      liveScenario: value,
      packageMode: true,
      embedded: true,
      presentationPreferencePolicy: 'authored-only',
    });
    await vi.waitFor(() =>
      expect(packaged.querySelector('[data-choice-layout="list"]')).toBeTruthy()
    );
    expect(packaged.querySelector('[data-choice-number]')).toBeNull();
  });

  it('renders the same resolved width, density, continuous canvas, and docked choices', async () => {
    const value = scenario();
    window.history.replaceState(null, '', `/player?id=${value.id}`);
    const player = mountComponent(ScenarioPlayer, { liveScenario: value });
    const playerTrack = await expectProjection(player, {
      width: 'wide',
      density: 'compact',
      placement: 'docked',
    });
    expect(playerTrack.querySelector('[data-decision-choice-band="docked"]')).toBeTruthy();
    expect(player.querySelector('[data-runtime-display-trigger]')).toBeTruthy();
    expect(player.querySelector('[data-scenario-player-content] .shadow-lg')).toBeNull();
    expect(playerTrack.closest('.cyn-theme-scope')?.classList.contains('bg-canvas')).toBe(true);

    currentScenario.set(value);
    const preview = mountComponent(PreviewPane, { nodeId: 'decision' });
    const previewTrack = await expectProjection(preview, {
      width: 'wide',
      density: 'compact',
      placement: 'docked',
    });
    const previewBand = preview.querySelector<HTMLElement>('[data-decision-choice-band="docked"]');
    expect(previewBand).toBeTruthy();
    expect(preview.querySelector('[data-preview-zoom-surface]')?.contains(previewBand)).toBe(false);
    const dockedLayer = preview.querySelector<HTMLElement>('[data-preview-docked-affordances]');
    expect(dockedLayer?.contains(previewBand)).toBe(true);
    const dockedTrack = dockedLayer?.querySelector<HTMLElement>(
      '[data-presentation-mode="decision"]'
    );
    expect(dockedTrack?.dataset).toMatchObject({
      presentationWidth: 'wide',
      presentationDensity: 'compact',
      presentationPlacement: 'docked',
    });
    expect(previewTrack.closest('.cyn-theme-scope')?.classList.contains('bg-canvas')).toBe(true);
  });

  it('renders the actual Playground Decision variants and suppresses the inline duplicate', async () => {
    const playground = createPlaygroundScenario();
    const short = playground.nodes.find((node) => node.data.title.startsWith('A1:'))!;
    const long = playground.nodes.find((node) => node.data.title.startsWith('A2:'))!;
    const inherited = playground.nodes.find((node) => node.data.title.startsWith('A3:'))!;

    const shortPlayer = mountComponent(ScenarioPlayer, {
      liveScenario: { ...playground, id: `${playground.id}-short`, startNodeId: short.id },
      presentationPreferencePolicy: 'authored-only',
    });
    await expectProjection(shortPlayer, {
      width: 'narrow',
      density: 'compact',
      placement: 'docked',
    });
    expect(shortPlayer.querySelector('[data-decision-choice-band="docked"]')).toBeTruthy();
    expect(shortPlayer.querySelector('[data-scenario-player-content] .shadow-lg')).toBeNull();

    const longPlayer = mountComponent(ScenarioPlayer, {
      liveScenario: { ...playground, id: `${playground.id}-long`, startNodeId: long.id },
      presentationPreferencePolicy: 'authored-only',
    });
    await expectProjection(longPlayer, {
      width: 'wide',
      density: 'relaxed',
      placement: 'docked',
    });
    expect(longPlayer.querySelector('[data-decision-choice-band="docked"]')).toBeTruthy();

    updateSetting('participantComfort', { v: 1, enabled: false });
    currentScenario.set(playground);
    const preview = mountComponent(PreviewPane, { nodeId: inherited.id });
    await expectProjection(preview, {
      width: 'comfortable',
      density: 'relaxed',
      placement: 'after-content',
    });
    expect(preview.querySelector('[data-choice-id="o-a-inline"]')).toBeTruthy();
    const controls = [...preview.querySelectorAll('button')].map(
      (button) => button.textContent ?? ''
    );
    expect(controls.some((text) => text.includes('Review the timeline'))).toBe(false);
    expect(controls.some((text) => text.includes('Continue without opening the timeline'))).toBe(
      true
    );
  });

  it('ignores accidental browser-local defaults and comfort under authored-only policy', async () => {
    const value = scenario();
    const target = mountComponent(ScenarioPlayer, {
      liveScenario: value,
      packageMode: true,
      embedded: true,
      presentationPreferencePolicy: 'authored-only',
    });
    const track = await expectProjection(target, {
      width: 'wide',
      density: 'relaxed',
      placement: 'after-content',
    });
    expect(track.querySelector('[data-decision-choice-band="after-content"]')).toBeTruthy();
    expect(track.querySelector('[data-decision-choice-band="docked"]')).toBeNull();
    expect(target.querySelector('[data-runtime-display-trigger]')).toBeNull();
  });

  it('leaves browser-local Display ownership to embedded host chrome', async () => {
    const target = mountComponent(ScenarioPlayer, {
      liveScenario: scenario(),
      embedded: true,
      presentationPreferencePolicy: 'browser-local',
    });
    await expectProjection(target, {
      width: 'wide',
      density: 'compact',
      placement: 'docked',
    });
    expect(target.querySelector('[data-runtime-display-trigger]')).toBeNull();
  });
});
