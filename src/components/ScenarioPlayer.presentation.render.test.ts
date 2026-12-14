import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { updateSetting } from '@/stores/settingsStore';
import {
  createPresentationRun,
  listPresentationRuns,
  openPresentationRecorder,
  presentationRunStorageKey,
  readPresentationRun,
  type PresentationEventLog,
  type PresentationRecorder,
} from '@/lib/presentation/presentationEventLog';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const CREATED = '2026-08-28T10:00:00.000Z';
const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function scenario(): Scenario {
  return {
    id: 'presentation-render-scenario',
    version: '3',
    startNodeId: 'decision',
    meta: {
      title: 'SENSITIVE SCENARIO TITLE',
      created: CREATED,
      modified: CREATED,
    },
    settings: { allowReplay: true, undoModel: 'linear' },
    variables: [{ id: 'privateAnswer', label: 'Private answer', type: 'string', initial: '' }],
    nodes: [
      {
        id: 'decision',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'SENSITIVE DECISION TITLE',
          content: 'SENSITIVE PROSE [Continue inline](choice:go)',
          sceneMode: 'decision',
          presenterNotes: 'SENSITIVE PRESENTER NOTES',
          outputs: [
            { id: 'go', type: 'button', label: 'SENSITIVE INLINE LABEL', order: 0 },
            {
              id: 'answer',
              type: 'text',
              label: 'SENSITIVE INPUT LABEL',
              order: 1,
              input: { var: 'privateAnswer' },
            },
          ],
        },
      },
      {
        id: 'quiz-terminal',
        type: 'node',
        position: { x: 100, y: 0 },
        data: {
          title: 'SENSITIVE QUIZ TITLE',
          content: 'SENSITIVE QUIZ PROSE',
          sceneMode: 'quiz',
          outputs: [{ id: 'finish', type: 'button', label: 'SENSITIVE FINISH LABEL' }],
        },
      },
      {
        id: 'terminal',
        type: 'outcome',
        position: { x: 200, y: 0 },
        data: {
          title: 'SENSITIVE TERMINAL TITLE',
          content: 'SENSITIVE TERMINAL PROSE',
          outputs: [],
        },
      },
    ],
    edges: [
      { id: 'edge-go', source: 'decision', target: 'quiz-terminal', sourceHandle: 'go' },
      { id: 'edge-answer', source: 'decision', target: 'quiz-terminal', sourceHandle: 'answer' },
      { id: 'edge-finish', source: 'quiz-terminal', target: 'terminal', sourceHandle: 'finish' },
    ],
  };
}

async function recorderFor(value: Scenario): Promise<PresentationRecorder> {
  const created = await createPresentationRun(value, { runId: RUN_ID, timestamp: CREATED });
  if (created.status !== 'created') throw new Error(created.status);
  const opened = await openPresentationRecorder(value, RUN_ID);
  if (opened.status !== 'ok') throw new Error(opened.status);
  return opened.recorder;
}

function mountPlayer(
  value: Scenario,
  presentationRecorder?: PresentationRecorder,
  overrides: Record<string, unknown> = {}
): HTMLElement {
  window.history.replaceState(null, '', `/player?id=${value.id}`);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioPlayer as never, {
    target,
    props: {
      liveScenario: value,
      ...(presentationRecorder ? { presentationRecorder } : {}),
      ...overrides,
    },
  });
  flushSync();
  mounted.push({ component, target });
  return target;
}

function removeLastMount(): void {
  const last = mounted.pop();
  if (!last) return;
  unmount(last.component);
  last.target.remove();
}

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const match = [...root.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.includes(text)
  );
  expect(match).toBeTruthy();
  return match!;
}

async function waitForLog(eventCount: number): Promise<PresentationEventLog> {
  let log: PresentationEventLog | null = null;
  await vi.waitFor(() => {
    const read = readPresentationRun('presentation-render-scenario', RUN_ID);
    expect(read.status).toBe('ok');
    if (read.status === 'ok') log = read.log;
    expect(log?.events).toHaveLength(eventCount);
  });
  return log!;
}

afterEach(() => {
  while (mounted.length) removeLastMount();
  localStorage.clear();
  sessionStorage.clear();
  updateSetting('markupParser', 'legacy');
  updateSetting('participantComfort', { v: 1, enabled: false });
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('ScenarioPlayer presentation-event boundary', () => {
  it('keeps every ordinary Player inert when no recorder is injected', async () => {
    updateSetting('markupParser', 'markdoc');
    mountPlayer(scenario());
    await Promise.resolve();
    await Promise.resolve();

    expect(listPresentationRuns('presentation-render-scenario')).toEqual({
      status: 'none',
      runs: [],
    });
    expect(
      [...Array(localStorage.length)].some((_, index) =>
        localStorage.key(index)?.startsWith('cynario_presentation_events_')
      )
    ).toBe(false);
  });

  it('fits Slides by default and opts into local Readable without hiding titles or changing the deck', () => {
    const value = scenario();
    value.nodes[0].data.sceneMode = 'slides';
    value.nodes[0].data.content = '# One\n\n---\n\n# Two';
    const original = JSON.stringify(value);
    const target = mountPlayer(value);
    const frame = target.querySelector<HTMLIFrameElement>('iframe[data-runtime-slide-layout]')!;
    const srcdoc = frame.srcdoc;
    expect(frame.dataset.runtimeSlideLayout).toBe('fit');
    expect(target.querySelector('[data-room-slide]')).toBeTruthy();
    expect(target.querySelector('.cy-presentation-track')?.className).toContain('!pt-4 !pb-2');
    updateSetting('viewCascade', { v: 1, all: { slideSize: 'readable' } });
    flushSync();
    expect(frame.dataset.runtimeSlideLayout).toBe('readable');
    expect(target.querySelector('.cy-presentation-track')?.className).not.toContain('!pt-4 !pb-2');
    expect(target.querySelector('h2')?.textContent).toContain(value.nodes[0].data.title);
    expect(target.querySelector('[data-slides-navigation]')).toBeTruthy();
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.srcdoc).toBe(srcdoc);
    expect(JSON.stringify(value)).toBe(original);
    updateSetting('viewCascade', { v: 1 });
    flushSync();
    expect(frame.dataset.runtimeSlideLayout).toBe('fit');
    expect(target.querySelector('.cy-presentation-track')?.className).toContain('!pt-4 !pb-2');
  });

  it('keeps Slides on the full stage when the reading layout is Standard', () => {
    updateSetting('participantComfort', { v: 1, enabled: true, room: 'reading' });
    const value = scenario();
    value.nodes[0].data.sceneMode = 'slides';
    value.nodes[0].data.content = '# One';
    const target = mountPlayer(value);
    expect(target.querySelector('[data-room-slide]')).toBeTruthy();
    expect(target.querySelector('.cy-presentation-track')?.classList).toContain('room-stage');
  });

  it.each([{ presentationPreferencePolicy: 'authored-only' }, { packageMode: true }])(
    'ignores browser Readable in authored-only/package hosts: %j',
    (overrides) => {
      updateSetting('participantComfort', {
        v: 1,
        enabled: true,
        slides: { layout: 'readable' },
      });
      const value = scenario();
      value.nodes[0].data.sceneMode = 'slides';
      value.nodes[0].data.content = '# One';
      const target = mountPlayer(value, undefined, overrides);
      expect(target.querySelector('iframe')?.getAttribute('data-runtime-slide-layout')).toBe('fit');
      expect(target.querySelector('.cy-presentation-track')?.className).toContain('!pt-4 !pb-2');
    }
  );

  it('defaults to Wide routing choices and toggles Standard without advancing', () => {
    const value = scenario();
    value.nodes[0].data.content = 'How much time do we have?';
    value.nodes[0].data.outputs = [value.nodes[0].data.outputs![0]];
    value.edges = value.edges.filter((edge) => edge.sourceHandle !== 'answer');
    const target = mountPlayer(value);
    const choice = target.querySelector('[data-standard-choice]');
    expect(choice).toBeTruthy();
    expect(target.querySelector('[data-room-decision] [data-standard-choice]')).toBe(choice);
    updateSetting('participantComfort', { v: 1, enabled: true, room: 'reading' });
    flushSync();
    expect(target.querySelector('[data-room-decision]')).toBeNull();
    expect(target.querySelector('[data-standard-choice]')).toBe(choice);
    updateSetting('participantComfort', { v: 1, enabled: false });
    flushSync();
    expect(target.querySelector('[data-room-decision] [data-standard-choice]')).toBe(choice);
  });

  it.each([
    { packageMode: true },
    { presentationPreferencePolicy: 'authored-only' },
    { embedded: true },
    { showNavigation: false },
    { interactionMode: 'presenter-controlled' },
  ])('keeps room layout out of restricted and embedded hosts: %j', (overrides) => {
    const value = scenario();
    value.nodes[0].data.sceneMode = 'slides';
    value.nodes[0].data.content = '# A slide';
    const target = mountPlayer(value, undefined, overrides);
    expect(target.querySelector('iframe')).toBeTruthy();
    expect(target.querySelector('[data-room-slide]')).toBeNull();
    updateSetting('participantComfort', { v: 1, enabled: true, room: 'blended' });
    flushSync();
    expect(target.querySelector('[data-room-slide]')).toBeNull();
  });

  it('does not compact Decision chrome under the default Slides Fit', () => {
    updateSetting('participantComfort', { v: 1, enabled: true, slides: { layout: 'fit' } });
    const target = mountPlayer(scenario());
    expect(target.querySelector('.cy-presentation-track')?.className).not.toContain('!pt-4 !pb-2');
    expect(target.querySelector('h2')?.parentElement?.className).toBe('pb-3 sm:pb-4');
    expect(target.querySelector('[data-slides-runtime-root]')).toBeNull();
  });

  it('keeps track bottom padding when docked presentation has no standard choice band', () => {
    const value = scenario();
    value.settings = {
      ...(value.settings ?? {}),
      presentation: { decision: { v: 1, placement: 'docked' } },
    };
    const target = mountPlayer(value);

    expect(target.querySelector('[data-decision-choice-band="docked"]')).toBeNull();
    expect(target.querySelector('.cy-presentation-track')?.className).not.toContain('!pb-0');
  });

  it('records docked placement only when the standard Decision choice band actually mounts', async () => {
    updateSetting('markupParser', 'markdoc');
    const value = scenario();
    value.settings = {
      ...(value.settings ?? {}),
      presentation: { decision: { v: 1, placement: 'docked' } },
    };
    value.nodes[0].data.content = 'Choose below.';
    value.nodes[0].data.outputs = [value.nodes[0].data.outputs![0]];
    value.edges = value.edges.filter((edge) => edge.sourceHandle !== 'answer');
    const recorder = await recorderFor(value);
    const target = mountPlayer(value, recorder);

    expect(target.querySelector('[data-decision-choice-band="docked"]')).toBeTruthy();
    const log = await waitForLog(2);
    expect(log.events[1]).toMatchObject({
      type: 'decision.shown',
      data: {
        outputs: [
          {
            outputId: 'go',
            control: 'choice',
            surface: 'standard-affordances',
            placement: 'docked',
          },
        ],
      },
    });
  });

  it('records committed Decision truth, Back re-presentation, remount dedupe, and Restart', async () => {
    updateSetting('markupParser', 'markdoc');
    const value = scenario();
    const recorder = await recorderFor(value);
    const forceNext = vi.spyOn(recorder, 'forceNextOccurrence');
    let target = mountPlayer(value, recorder);

    const initial = await waitForLog(2);
    expect(initial.events.map((event) => event.type)).toEqual(['scene.entered', 'decision.shown']);
    expect(initial.events[0]).toMatchObject({
      occurrence: 1,
      data: { sceneId: 'decision', sceneMode: 'decision' },
    });
    expect(initial.events[1]).toMatchObject({
      occurrence: 1,
      data: {
        sceneId: 'decision',
        sceneMode: 'decision',
        outputs: [
          {
            outputId: 'go',
            control: 'choice',
            enabled: true,
            surface: 'scene-content',
            placement: 'inline',
          },
          {
            outputId: 'answer',
            control: 'input',
            enabled: true,
            surface: 'standard-affordances',
            placement: 'after-content',
          },
        ],
      },
    });

    target.querySelector<HTMLAnchorElement>('[data-choice-id="go"]')!.click();
    flushSync();
    const quiz = await waitForLog(3);
    expect(quiz.events.at(-1)).toMatchObject({
      type: 'scene.entered',
      occurrence: 2,
      data: { sceneId: 'quiz-terminal', sceneMode: 'quiz' },
    });
    expect(quiz.events.filter((event) => event.type === 'decision.shown')).toHaveLength(1);

    target.querySelector<HTMLButtonElement>('[data-player-back]')!.click();
    flushSync();
    const backed = await waitForLog(5);
    expect(backed.events.slice(-2).map((event) => event.type)).toEqual([
      'scene.entered',
      'decision.shown',
    ]);
    expect(backed.events[3].occurrenceKey).toBe(backed.events[0].occurrenceKey);

    target.querySelector<HTMLAnchorElement>('[data-choice-id="go"]')!.click();
    flushSync();
    const replayed = await waitForLog(6);
    expect(replayed.events.at(-1)?.occurrenceKey).toBe(replayed.events[2].occurrenceKey);

    removeLastMount();
    target = mountPlayer(value, recorder);
    await Promise.resolve();
    await Promise.resolve();
    expect((await waitForLog(6)).events).toHaveLength(6);

    button(target, 'SENSITIVE FINISH LABEL').click();
    flushSync();
    await waitForLog(7);
    button(target, 'Play again').click();
    flushSync();
    const restarted = await waitForLog(9);
    expect(forceNext).toHaveBeenCalledTimes(1);
    expect(restarted.events.slice(-2).map((event) => event.type)).toEqual([
      'scene.entered',
      'decision.shown',
    ]);

    const raw = localStorage.getItem(
      presentationRunStorageKey('presentation-render-scenario', RUN_ID)
    )!;
    for (const forbidden of [
      'SENSITIVE',
      'privateAnswer',
      'presenterNotes',
      'payload',
      '"label"',
      '"content"',
      '"route"',
    ]) {
      expect(raw).not.toContain(forbidden);
    }
  });
});
