import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SLIDES_RUNTIME_ASSETS } from '@/lib/slides/revealAssets.generated';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { updateSetting } from '@/stores/settingsStore';
import {
  createPresentationRun,
  openPresentationRecorder,
  presentationRouteIdentityFromPlayLog,
  readPresentationRun,
  sceneEnteredData,
  type PresentationRecorder,
  type PresentationRunBinding,
} from '@/lib/presentation/presentationEventLog';
import {
  createFacilitatedPresentationRun,
  openFacilitatedRunPersistence,
  type FacilitatedPersistenceState,
} from '@/lib/presentation/presenterSession';
import * as playLogRuntime from '@/lib/runtime/playLog';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  PRESENTATION_MODE_STATE_VERSION,
  type PresentationModeStateController,
  type PresentationModeStateV1,
  type PresentationSlidesModeState,
} from '@/lib/presentation/presenterModeState';
import {
  isPlayerConfirmedProjection,
  type PlayerConfirmedProjection,
  type PresenterCommand,
  type PresenterCommandResult,
} from '@/lib/presentation/presenterProtocol';
import { startSession, type PlayLog } from '@/lib/runtime/playLog';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';

/** During an ordinary switch the next slide loads behind the visible one; read the newest. */
function newestSlideFrame(root: ParentNode, title: string): HTMLIFrameElement | null {
  return [...root.querySelectorAll<HTMLIFrameElement>(`iframe[title="${title}"]`)].at(-1) ?? null;
}

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const CREATED = '2026-08-28T12:00:00.000Z';
const mounted: Array<{
  component: ReturnType<typeof mount>;
  target: HTMLElement;
}> = [];

type PlayerApi = {
  executePresenterCommand(command: PresenterCommand): Promise<PresenterCommandResult>;
};

function scenario(): Scenario {
  return {
    id: 'presenter-player-fixture',
    version: '3',
    startNodeId: 'decision',
    meta: {
      title: 'Facilitated response exercise',
      created: CREATED,
      modified: CREATED,
    },
    settings: { allowReplay: true, undoModel: 'linear', markup: { v: 1, engine: 'markdoc' } },
    facilitation: {
      v: 1,
      supportDocuments: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          title: 'Facilitator reference',
          content: 'support-document-private-token',
        },
      ],
    },
    variables: [
      {
        id: 'internalState',
        label: 'Internal state',
        type: 'string',
        initial: 'runtime-variable-private-token',
      },
    ],
    nodes: [
      {
        id: 'decision',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Choose a response',
          content: 'Room-visible status. [Use the inline route](choice:inline).',
          sceneMode: 'decision',
          presenterNotes: 'presenter-notes-private-token',
          perspectiveContext: 'perspective-private-token',
          aiGuidance: 'guidance-private-token',
          outputs: [
            { id: 'inline', type: 'button', label: 'Use the inline route', order: 0 },
            { id: 'button', type: 'button', label: 'Use the button route', order: 1 },
            { id: 'locked', type: 'button', label: 'Use the locked route', order: 2 },
            { id: 'loose', type: 'button', label: 'Use the loose route', order: 3 },
          ],
        },
      },
      {
        id: 'middle',
        type: 'info',
        position: { x: 100, y: 0 },
        data: {
          title: 'Review the update',
          content: 'A room-visible update is ready.',
          outputs: [],
        },
      },
      {
        id: 'terminal',
        type: 'outcome',
        position: { x: 200, y: 0 },
        data: {
          title: 'Exercise complete',
          content: 'The facilitated run is complete.',
          outputs: [],
        },
      },
    ],
    edges: [
      { id: 'edge-inline', source: 'decision', target: 'middle', sourceHandle: 'inline' },
      { id: 'edge-button', source: 'decision', target: 'middle', sourceHandle: 'button' },
      {
        id: 'edge-locked',
        source: 'decision',
        target: 'middle',
        sourceHandle: 'locked',
        data: {
          logic: {
            visibility: {
              condition: { var: 'missingCondition' },
              gate: 'disable',
              reason: 'Requires facilitator context',
            },
          },
        },
      },
      { id: 'edge-continue', source: 'middle', target: 'terminal' },
    ],
  };
}

function unconnectedScenario(): Scenario {
  const value = scenario();
  return {
    ...value,
    id: 'presenter-unconnected-fixture',
    startNodeId: 'decision',
    nodes: [
      {
        ...value.nodes[0]!,
        data: {
          ...value.nodes[0]!.data,
          content: 'Choose the unwired response.',
          outputs: [{ id: 'loose', type: 'button', label: 'Use the loose route' }],
        },
      },
      value.nodes[2]!,
    ],
    edges: [],
  };
}

function inputScenario(): Scenario {
  const value = scenario();
  return {
    ...value,
    id: 'presenter-input-fixture',
    startNodeId: 'input',
    nodes: [
      {
        id: 'input',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Collect a response',
          content: 'Enter a response: [Response](input:answer)',
          sceneMode: 'decision',
          outputs: [
            {
              id: 'answer',
              type: 'text',
              label: 'Response',
              input: { var: 'internalState', required: true },
            },
          ],
        },
      },
      value.nodes[2]!,
    ],
    edges: [{ id: 'edge-answer', source: 'input', target: 'terminal', sourceHandle: 'answer' }],
  };
}

function slidesScenario(): Scenario {
  return {
    id: 'presenter-slides-fixture',
    version: '3',
    startNodeId: 'slides',
    meta: {
      title: 'Facilitated Slides exercise',
      created: CREATED,
      modified: CREATED,
    },
    settings: { allowReplay: true, undoModel: 'linear', markup: { v: 1, engine: 'legacy' } },
    variables: [
      {
        id: 'status',
        label: 'Status',
        type: 'string',
        initial: 'RUNTIME READY',
      },
    ],
    nodes: [
      {
        id: 'slides',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Brief the room',
          content:
            '# First\n\n**Current fact:** {{ status }}\n\n![Resolved status diagram](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=)\n\n<!-- notes: **Emphasize** the current state. -->\n\n--\n\n## Second\n\n---\n\n# Final',
          sceneMode: 'slides',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish briefing' }],
        },
      },
      {
        id: 'terminal',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: {
          title: 'Briefing complete',
          content: 'The room is ready.',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'edge-finish', source: 'slides', target: 'terminal', sourceHandle: 'finish' }],
  };
}

function consecutiveSlidesScenario(): Scenario {
  const value = slidesScenario();
  return {
    ...value,
    id: 'ordinary-consecutive-slides-fixture',
    nodes: [
      {
        ...value.nodes[0]!,
        id: 'slides-one',
        data: {
          ...value.nodes[0]!.data,
          title: 'First deck',
          content:
            '# First deck opening\n\n--\n\n## First deck vertical\n\n---\n\n# First deck final',
          outputs: [{ id: 'continue', type: 'button', label: 'Open second deck' }],
        },
      },
      {
        id: 'slides-two',
        type: 'info',
        position: { x: 100, y: 0 },
        data: {
          title: 'Second deck',
          content:
            '# Second deck opening\n\n--\n\n## Second deck vertical\n\n---\n\n# Second deck final',
          sceneMode: 'slides',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish decks' }],
        },
      },
      value.nodes[1]!,
    ],
    startNodeId: 'slides-one',
    edges: [
      {
        id: 'edge-second-deck',
        source: 'slides-one',
        sourceHandle: 'continue',
        target: 'slides-two',
      },
      {
        id: 'edge-finish-decks',
        source: 'slides-two',
        sourceHandle: 'finish',
        target: 'terminal',
      },
    ],
  };
}

function emptyOrdinarySlidesRecoveryScenario(): Scenario {
  const value = slidesScenario();
  const terminal = value.nodes[1]!;
  return {
    ...value,
    id: 'ordinary-empty-slides-recovery-fixture',
    startNodeId: 'empty-start',
    nodes: [
      {
        id: 'empty-start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Empty start deck',
          content: '',
          sceneMode: 'slides',
          outputs: [
            { id: 'open', type: 'button', label: 'Open separator deck' },
            { id: 'blocked', type: 'button', label: 'Blocked start exit' },
            { id: 'hidden', type: 'button', label: 'Hidden start exit' },
          ],
        },
      },
      {
        id: 'separator-deck',
        type: 'info',
        position: { x: 100, y: 0 },
        data: {
          title: 'Separator-only deck',
          content: '---\n\n--\n\n---',
          sceneMode: 'slides',
          outputs: [],
        },
      },
      {
        id: 'input-deck',
        type: 'info',
        position: { x: 200, y: 0 },
        data: {
          title: 'Empty input deck',
          content: '',
          sceneMode: 'slides',
          outputs: [
            {
              id: 'answer',
              type: 'text',
              label: 'Recovery response',
              input: { var: 'status', required: true },
            },
            {
              id: 'blocked-answer',
              type: 'text',
              label: 'Blocked recovery response',
              input: { var: 'status' },
            },
            {
              id: 'hidden-answer',
              type: 'text',
              label: 'Hidden recovery response',
              input: { var: 'status' },
            },
            { id: 'fallback', type: 'button', label: 'Fallback button' },
          ],
        },
      },
      { ...terminal, position: { x: 300, y: 0 } },
    ],
    edges: [
      {
        id: 'edge-open-separator',
        source: 'empty-start',
        sourceHandle: 'open',
        target: 'separator-deck',
      },
      {
        id: 'edge-blocked-start',
        source: 'empty-start',
        sourceHandle: 'blocked',
        target: 'terminal',
        data: {
          logic: {
            visibility: {
              condition: { var: 'missingCondition' },
              gate: 'disable',
              reason: 'Blocked for recovery test',
            },
          },
        },
      },
      {
        id: 'edge-hidden-start',
        source: 'empty-start',
        sourceHandle: 'hidden',
        target: 'terminal',
        data: {
          logic: {
            visibility: { condition: { var: 'missingCondition' }, gate: 'show' },
          },
        },
      },
      { id: 'edge-continue-input', source: 'separator-deck', target: 'input-deck' },
      {
        id: 'edge-answer-terminal',
        source: 'input-deck',
        sourceHandle: 'answer',
        target: 'terminal',
      },
      {
        id: 'edge-blocked-answer',
        source: 'input-deck',
        sourceHandle: 'blocked-answer',
        target: 'terminal',
        data: {
          logic: {
            visibility: {
              condition: { var: 'missingCondition' },
              gate: 'disable',
              reason: 'Blocked input',
            },
          },
        },
      },
      {
        id: 'edge-hidden-answer',
        source: 'input-deck',
        sourceHandle: 'hidden-answer',
        target: 'terminal',
        data: {
          logic: {
            visibility: { condition: { var: 'missingCondition' }, gate: 'show' },
          },
        },
      },
      {
        id: 'edge-fallback-terminal',
        source: 'input-deck',
        sourceHandle: 'fallback',
        target: 'terminal',
      },
    ],
  };
}

function fragmentSlidesScenario(): Scenario {
  const value = slidesScenario();
  return {
    ...value,
    id: 'presenter-slides-fragment-fixture',
    nodes: [
      {
        ...value.nodes[0]!,
        data: {
          ...value.nodes[0]!.data,
          content:
            '# Fragment briefing\n\nVisible now\n\n<span class="fragment" data-fragment-index="2">Previously hidden later fact</span>',
        },
      },
      value.nodes[1]!,
    ],
  };
}

function adversarialSlidesScenario(): Scenario {
  const value = slidesScenario();
  return {
    ...value,
    id: 'presenter-slides-topology-adversarial-fixture',
    variables: [
      {
        id: 'separatorValue',
        label: 'Separator value',
        type: 'string',
        initial: 'Resolved first\n\n---\n\nInjected horizontal\n\n--\n\nInjected vertical',
      },
      {
        id: 'middleValue',
        label: 'Middle value',
        type: 'string',
        initial: 'resolved middle',
      },
      {
        id: 'lastValue',
        label: 'Last value',
        type: 'string',
        initial: 'resolved last',
      },
      {
        id: 'noteValue',
        label: 'Note value',
        type: 'string',
        initial: 'resolved note',
      },
    ],
    nodes: [
      {
        ...value.nodes[0]!,
        data: {
          ...value.nodes[0]!.data,
          content: `# First

{{ separatorValue }}

<!-- notes: First {{ noteValue }} -->

--

## Middle {{ middleValue }}

---

# Last {{ lastValue }}`,
        },
      },
      value.nodes[1]!,
    ],
  };
}

function markdocBreakoutSlidesScenario(): Scenario {
  const value = slidesScenario();
  return {
    ...value,
    id: 'presenter-slides-markdoc-breakout-fixture',
    settings: { ...value.settings, markup: { v: 1, engine: 'markdoc' } },
    variables: [
      {
        id: 'payload',
        label: 'Payload',
        type: 'string',
        initial: '</section><section id=phantom><h1>Injected</h1>',
      },
    ],
    nodes: [
      {
        ...value.nodes[0]!,
        data: {
          ...value.nodes[0]!.data,
          content: '# First\n\n{% $payload %}\n\n---\n\n# Last',
        },
      },
      value.nodes[1]!,
    ],
  };
}

function multipleExitSlidesScenario(): Scenario {
  const value = slidesScenario();
  return {
    ...value,
    id: 'presenter-slides-multiple-exit-fixture',
    nodes: [
      {
        ...value.nodes[0]!,
        data: {
          ...value.nodes[0]!.data,
          outputs: [
            { id: 'finish', type: 'button', label: 'Finish briefing' },
            { id: 'alternate', type: 'button', label: 'Use alternate exit' },
          ],
        },
      },
      value.nodes[1]!,
      {
        id: 'alternate-terminal',
        type: 'outcome',
        position: { x: 100, y: 200 },
        data: { title: 'Alternate briefing', content: 'The alternate path.', outputs: [] },
      },
    ],
    edges: [
      ...value.edges,
      {
        id: 'edge-alternate',
        source: 'slides',
        target: 'alternate-terminal',
        sourceHandle: 'alternate',
      },
    ],
  };
}

function decisionSlidesScenario(): Scenario {
  const value = slidesScenario();
  return {
    ...value,
    id: 'presenter-decision-slides-fixture',
    startNodeId: 'decision',
    nodes: [
      {
        id: 'decision',
        type: 'start',
        position: { x: -100, y: 0 },
        data: {
          title: 'Open the briefing',
          content: 'The facilitator can open the deck.',
          sceneMode: 'decision',
          outputs: [{ id: 'open', type: 'button', label: 'Open briefing' }],
        },
      },
      { ...value.nodes[0]!, type: 'info' },
      value.nodes[1]!,
    ],
    edges: [
      { id: 'edge-open', source: 'decision', target: 'slides', sourceHandle: 'open' },
      ...value.edges,
    ],
  };
}

function modeStateController(
  value: Scenario,
  initialState: PresentationSlidesModeState | null = null,
  order: string[] = []
) {
  const binding: PresentationRunBinding = {
    scenarioId: value.id,
    schemaVersion: value.version,
    scenarioModified: value.meta.modified,
    contentFingerprint: `sha256-${'a'.repeat(64)}`,
  };
  let envelope: PresentationModeStateV1 = {
    format: PRESENTATION_MODE_STATE_FORMAT,
    v: PRESENTATION_MODE_STATE_VERSION,
    binding,
    runId: RUN_ID,
    revision: 0,
    updatedAt: CREATED,
    state: initialState ? structuredClone(initialState) : null,
  };
  let failed = false;
  let failNext = false;
  const write = (state: PresentationSlidesModeState | null, label: string): boolean => {
    order.push(label);
    if (failed || failNext) {
      failed = true;
      failNext = false;
      return false;
    }
    const same = JSON.stringify(envelope.state) === JSON.stringify(state);
    if (!same) {
      envelope = {
        ...envelope,
        revision: envelope.revision + 1,
        updatedAt: new Date(envelope.revision + 1).toISOString(),
        state: state ? structuredClone(state) : null,
      };
    }
    return true;
  };
  const controller: PresentationModeStateController = {
    snapshot: () =>
      failed
        ? { status: 'failed', value: structuredClone(envelope), reason: 'write-failed' }
        : { status: 'durable', value: structuredClone(envelope), reason: null },
    set: (state) => write(state, 'mode:set'),
    clear: () => write(null, 'mode:clear'),
  };
  return {
    controller,
    failNextWrite() {
      failNext = true;
    },
  };
}

function persistence(initialLog: PlayLog | null = null) {
  let revision = 0;
  let failed: FacilitatedPersistenceState['reason'] = null;
  let failNextSave: FacilitatedPersistenceState['reason'] = null;
  let storedLog = initialLog ? (JSON.parse(JSON.stringify(initialLog)) as PlayLog) : null;
  const saves: PlayLog[] = [];
  return {
    adapter: {
      read: () =>
        storedLog
          ? { status: 'ok' as const, log: JSON.parse(JSON.stringify(storedLog)) as PlayLog }
          : { status: 'none' as const },
      save(log: PlayLog) {
        if (failed) return false;
        if (failNextSave) {
          failed = failNextSave;
          failNextSave = null;
          return false;
        }
        revision += 1;
        storedLog = JSON.parse(JSON.stringify(log)) as PlayLog;
        saves.push(JSON.parse(JSON.stringify(log)) as PlayLog);
        return true;
      },
      clear() {
        revision += 1;
        storedLog = null;
      },
      snapshot(): FacilitatedPersistenceState {
        return failed
          ? { status: 'failed', revision, reason: failed }
          : { status: 'durable', revision, reason: null };
      },
    },
    saves,
    fail(reason: NonNullable<FacilitatedPersistenceState['reason']>) {
      failNextSave = reason;
    },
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
  props: Record<string, unknown> = {}
): { target: HTMLElement; api: PlayerApi } {
  window.history.replaceState(null, '', `/player?id=${value.id}`);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioPlayer as never, {
    target,
    props: { liveScenario: value, ...props },
  });
  flushSync();
  mounted.push({ component, target });
  return { target, api: component as unknown as PlayerApi };
}

function maybeButton(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.includes(text)
  );
}

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const match = maybeButton(root, text);
  expect(match).toBeTruthy();
  return match!;
}

async function waitForProjection(
  projections: PlayerConfirmedProjection[],
  count: number
): Promise<PlayerConfirmedProjection> {
  await vi.waitFor(() => expect(projections).toHaveLength(count));
  return projections[count - 1]!;
}

function deferred(): { promise: Promise<void>; release(): void } {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function settleSlidesFrame(
  target: HTMLElement,
  previous?: HTMLIFrameElement
): Promise<HTMLIFrameElement> {
  let iframe: HTMLIFrameElement | null = null;
  await vi.waitFor(() => {
    iframe = target.querySelector<HTMLIFrameElement>('iframe[title="Slide deck"]');
    expect(iframe).toBeTruthy();
    if (previous) expect(iframe).not.toBe(previous);
  });
  iframe!.dispatchEvent(new Event('load'));
  await tick();
  await Promise.resolve();
  return iframe!;
}

afterEach(() => {
  while (mounted.length) {
    const current = mounted.pop()!;
    unmount(current.component);
    current.target.remove();
  }
  localStorage.clear();
  sessionStorage.clear();
  updateSetting('markupParser', 'legacy');
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('ScenarioPlayer presenter-controlled seam', () => {
  it('locks standard choices, inline choices, input controls, Back, and Play again', async () => {
    const value = scenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    await waitForProjection(projections, 1);

    expect(target.querySelector('[data-choice-id="inline"]')).toBeNull();
    expect(target.querySelector('.cy-choice-disabled')?.textContent).toContain(
      'Use the inline route'
    );
    expect(button(target, 'Use the button route').disabled).toBe(true);
    expect(button(target, 'Use the loose route').disabled).toBe(true);

    const first = await api.executePresenterCommand({ kind: 'choose', outputId: 'inline' });
    expect(first.status).toBe('confirmed');
    // Read-only participants never get Back; the Presenter owns their movement.
    expect(target.querySelector('[data-player-back]')).toBeNull();

    const continued = await api.executePresenterCommand({ kind: 'continue' });
    expect(continued.status).toBe('confirmed');
    expect(button(target, 'Play again').disabled).toBe(true);

    const input = inputScenario();
    const inputRecorder = await recorderFor(input);
    const inputRun = persistence();
    const mountedInput = mountPlayer(input, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: inputRecorder,
      runPersistence: inputRun.adapter,
    });
    const field = mountedInput.target.querySelector<HTMLInputElement>('input[type="text"]');
    expect(field?.disabled).toBe(true);
    expect(button(mountedInput.target, 'Submit').disabled).toBe(true);
  });

  it('uses the existing gate, probe, record, persist, continue, and undo paths without alerts', async () => {
    const value = scenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const projections: PlayerConfirmedProjection[] = [];
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    await waitForProjection(projections, 1);

    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'missing' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'choice-unavailable',
    });
    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'locked' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'choice-disabled',
    });
    const unconnected = unconnectedScenario();
    const unconnectedRecorder = await recorderFor(unconnected);
    const unconnectedRun = persistence();
    const unconnectedPlayer = mountPlayer(unconnected, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: unconnectedRecorder,
      runPersistence: unconnectedRun.adapter,
    });
    await expect(
      unconnectedPlayer.api.executePresenterCommand({ kind: 'choose', outputId: 'loose' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'not-connected',
    });
    expect(alert).not.toHaveBeenCalled();
    expect(target.querySelector('h2')?.textContent).toContain('Choose a response');

    const chosen = await api.executePresenterCommand({ kind: 'choose', outputId: 'button' });
    expect(chosen.status).toBe('confirmed');
    expect(target.querySelector('h2')?.textContent).toContain('Review the update');
    expect(run.saves).toHaveLength(2);

    const backed = await api.executePresenterCommand({ kind: 'back' });
    expect(backed.status).toBe('confirmed');
    expect(target.querySelector('h2')?.textContent).toContain('Choose a response');
    expect(run.saves).toHaveLength(3);

    await api.executePresenterCommand({ kind: 'choose', outputId: 'inline' });
    const continued = await api.executePresenterCommand({ kind: 'continue' });
    expect(continued.status).toBe('confirmed');
    expect(target.querySelector('h2')?.textContent).toContain('Exercise complete');
    await expect(api.executePresenterCommand({ kind: 'continue' })).resolves.toEqual({
      status: 'rejected',
      reason: 'completed',
    });
    await expect(api.executePresenterCommand({ kind: 'back' })).resolves.toEqual({
      status: 'rejected',
      reason: 'back-unavailable',
    });
  });

  it('rejects a Decision choice that the current input-first surface does not display', async () => {
    const value = scenario();
    value.id = 'presenter-input-first-fixture';
    value.nodes[0]!.data.outputs?.push({
      id: 'answer',
      type: 'text',
      label: 'Required response',
      input: { var: 'internalState', required: true },
    });
    value.edges.push({
      id: 'edge-answer',
      source: 'decision',
      target: 'middle',
      sourceHandle: 'answer',
    });
    const recorder = await recorderFor(value);
    const run = persistence();
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initial = await waitForProjection(projections, 1);

    expect(target.querySelector('input[type="text"]')).not.toBeNull();
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('button')].some((candidate) =>
        candidate.textContent?.includes('Use the button route')
      )
    ).toBe(false);
    expect(initial.choices.map((choice) => choice.outputId)).toEqual(['inline']);
    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'button' })
    ).resolves.toEqual({ status: 'rejected', reason: 'choice-unavailable' });
  });

  it('confirms only after DOM tick, recorder settlement, and facilitated persistence snapshot', async () => {
    const value = scenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initial = await waitForProjection(projections, 1);
    expect(initial.facilitatedRevision).toBe(1);

    const originalCommit = recorder.commit.bind(recorder);
    const gate = deferred();
    vi.spyOn(recorder, 'commit').mockImplementationOnce(async (input) => {
      await gate.promise;
      return originalCommit(input);
    });

    let settled = false;
    const pending = api
      .executePresenterCommand({ kind: 'choose', outputId: 'button' })
      .then((result) => {
        settled = true;
        return result;
      });
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Review the update');
    expect(run.adapter.snapshot().revision).toBe(2);
    expect(projections).toHaveLength(1);
    expect(settled).toBe(false);

    gate.release();
    const result = await pending;
    expect(result.status).toBe('confirmed');
    if (result.status !== 'confirmed') return;
    expect(result.projection.facilitatedRevision).toBe(2);
    expect(result.projection.confirmedCommandId).toBe(1);
    expect(result.projection.sceneId).toBe('middle');
    expect(result.projection.presentationEvents.count).toBe(3);
    expect(Object.isFrozen(result.projection)).toBe(true);
    expect(Object.isFrozen(result.projection.presentationEvents)).toBe(true);
  });

  it('rejects the same failed-save choice without publishing or mutating the prior session', async () => {
    const value = scenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const started = vi.spyOn(playLogRuntime, 'startSession');
    const projections: PlayerConfirmedProjection[] = [];
    const onCheckpoint = vi.fn();
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      runPersistence: run.adapter,
      learningHost: { onCheckpoint },
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initial = await waitForProjection(projections, 1);
    const live = started.mock.results[0]!.value;
    const original = JSON.stringify(live);
    const saved = run.adapter.read();
    const events = JSON.stringify(recorder.snapshot());
    const commit = vi.spyOn(recorder, 'commit');
    onCheckpoint.mockClear();
    run.fail('write-failed');

    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'button' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'persistence-failed',
    });
    flushSync();
    await tick();
    expect(target.querySelector('h2')?.textContent).toContain('Choose a response');
    expect(JSON.stringify(live)).toBe(original);
    expect(run.adapter.read()).toEqual(saved);
    expect(JSON.stringify(recorder.snapshot())).toBe(events);
    expect(commit).not.toHaveBeenCalled();
    expect(onCheckpoint).not.toHaveBeenCalled();
    expect(projections).toEqual([initial]);
    await expect(api.executePresenterCommand({ kind: 'back' })).resolves.toEqual({
      status: 'rejected',
      reason: 'persistence-failed',
    });
  });

  it.each(['continue', 'back', 'slides.exit'] as const)(
    'rejects a failed %s save before changing the displayed Scene or evidence',
    async (kind) => {
      const value = kind === 'slides.exit' ? slidesScenario() : scenario();
      if (kind === 'slides.exit') value.nodes[0]!.data.content = '# Only surface';
      const recorder = await recorderFor(value);
      const run = persistence();
      const mode = modeStateController(value);
      const projections: PlayerConfirmedProjection[] = [];
      const onCheckpoint = vi.fn();
      const { target, api } = mountPlayer(value, {
        interactionMode: 'presenter-controlled',
        presentationRecorder: recorder,
        runPersistence: run.adapter,
        facilitatedModeState: mode.controller,
        learningHost: { onCheckpoint },
        onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
          projections.push(projection),
      });
      if (kind === 'slides.exit') await settleSlidesFrame(target);
      await waitForProjection(projections, 1);
      if (kind !== 'slides.exit') {
        expect(
          (await api.executePresenterCommand({ kind: 'choose', outputId: 'button' })).status
        ).toBe('confirmed');
      }
      const before = {
        heading: target.querySelector('h2')?.textContent,
        log: run.adapter.read(),
        events: JSON.stringify(recorder.snapshot()),
        mode: mode.controller.snapshot(),
        projections: [...projections],
        iframe: target.querySelector('iframe'),
      };
      const commit = vi.spyOn(recorder, 'commit');
      const modeSet = vi.spyOn(mode.controller, 'set');
      const modeClear = vi.spyOn(mode.controller, 'clear');
      onCheckpoint.mockClear();
      run.fail('write-failed');
      const command: PresenterCommand =
        kind === 'slides.exit' ? { kind, sceneId: 'slides', outputId: 'finish' } : { kind };
      await expect(api.executePresenterCommand(command)).resolves.toEqual({
        status: 'rejected',
        reason: 'persistence-failed',
      });
      flushSync();
      await tick();
      expect(target.querySelector('h2')?.textContent).toBe(before.heading);
      expect(target.textContent).not.toContain('Exercise complete');
      expect(target.textContent).not.toContain('Briefing complete');
      expect(target.querySelector('iframe')).toBe(before.iframe);
      expect(run.adapter.read()).toEqual(before.log);
      expect(JSON.stringify(recorder.snapshot())).toBe(before.events);
      expect(mode.controller.snapshot()).toEqual(before.mode);
      expect(projections).toEqual(before.projections);
      expect(commit).not.toHaveBeenCalled();
      expect(modeSet).not.toHaveBeenCalled();
      expect(modeClear).not.toHaveBeenCalled();
      expect(onCheckpoint).not.toHaveBeenCalled();
      expect(target.querySelector('[aria-live="polite"]')?.textContent ?? '').not.toContain(
        'complete'
      );
    }
  );

  it('withholds a terminal transition when all native storage writes fail', async () => {
    const value = scenario();
    value.edges.find((edge) => edge.id === 'edge-button')!.target = 'terminal';
    const created = await createFacilitatedPresentationRun(value, {
      runId: RUN_ID,
      timestamp: CREATED,
    });
    if (created.status !== 'created') throw new Error(created.status);
    const opened = openFacilitatedRunPersistence(value, created.binding, RUN_ID);
    const events = await openPresentationRecorder(value, RUN_ID, { requireCurrentOwnership: true });
    if (opened.status !== 'ok' || events.status !== 'ok') throw new Error('synthetic setup');
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      runPersistence: opened.persistence,
      presentationRecorder: events.recorder,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initial = await waitForProjection(projections, 1);
    const bytes = Object.fromEntries(
      Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])
    );
    const commit = vi.spyOn(events.recorder, 'commit');
    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Synthetic storage failure', 'QuotaExceededError');
    });
    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'button' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'persistence-failed',
    });
    flushSync();
    expect(writes).toHaveBeenCalled();
    expect(target.querySelector('h2')?.textContent).toContain('Choose a response');
    expect(target.textContent).not.toContain('Exercise complete');
    expect(
      Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))
    ).toEqual(bytes);
    expect(projections).toEqual([initial]);
    expect(commit).not.toHaveBeenCalled();
    expect(opened.persistence.snapshot().status).toBe('failed');
  });

  it('isolates nested session evidence and the disposable probe while preserving native rolls', async () => {
    const value = scenario();
    value.variables!.push({ id: 'bag', label: 'Bag', type: 'list', initial: [] });
    value.variables!.push({ id: 'die', label: 'Die', type: 'number', initial: 0 });
    value.edges.find((edge) => edge.id === 'edge-continue')!.target = 'decision';
    for (const id of ['edge-inline', 'edge-button']) {
      value.edges.find((edge) => edge.id === id)!.data = {
        logic: {
          onChoice: [
            { type: 'capture', var: 'bag', from: 'eventValue' },
            { type: 'roll', var: 'die', id: 'die' },
          ],
        },
      };
    }
    let seeded = playLogRuntime.recordChoice(
      value,
      startSession(value, { seed: 42 }),
      value.nodes[0]!.data.outputs![0]!,
      ['kept']
    );
    seeded = playLogRuntime.recordChoice(value, seeded, { id: 'continue' });
    expect(seeded.log.steps[0]!.payload!.records.die.kind).toBe('roll');
    const expected = playLogRuntime.recordChoice(
      value,
      playLogRuntime.resumeSession(value, structuredClone(seeded.log)),
      value.nodes[0]!.data.outputs![1]!
    );
    const recorder = await recorderFor(value);
    const run = persistence(seeded.log);
    const resumed = vi.spyOn(playLogRuntime, 'resumeSession');
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      runPersistence: run.adapter,
      presentationRecorder: recorder,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    await waitForProjection(projections, 1);
    const live = resumed.mock.results[0]!.value;
    const before = JSON.stringify(live);
    const originalProbe = playLogRuntime.probeTarget;
    const probe = vi
      .spyOn(playLogRuntime, 'probeTarget')
      .mockImplementation((s, candidate, output, payload) => {
        expect(candidate.log).not.toBe(live.log);
        (candidate.log.steps[0]!.payload!.input as string[]).push('probe-only');
        (candidate.state.vars.bag as string[]).push('probe-only');
        return originalProbe(s, candidate, output, payload);
      });
    const originalSave = run.adapter.save;
    vi.spyOn(run.adapter, 'save').mockImplementation((log) => {
      expect(target.querySelector('h2')?.textContent).toContain('Choose a response');
      expect(projections).toHaveLength(1);
      expect(JSON.stringify(live)).toBe(before);
      expect(log.steps[0]!.payload!.input).not.toBe(live.log.steps[0]!.payload!.input);
      expect(log.steps[0]!.payload!.records.bag.value).not.toBe(
        live.log.steps[0]!.payload!.records.bag.value
      );
      return originalSave(log);
    });
    const result = await api.executePresenterCommand({ kind: 'choose', outputId: 'button' });
    expect(result.status).toBe('confirmed');
    expect(probe).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(live)).toBe(before);
    expect(run.saves.at(-1)!.steps).toEqual(expected.log.steps);
    expect(playLogRuntime.resumeSession(value, run.saves.at(-1)!).state).toEqual(expected.state);
    expect(JSON.stringify(run.saves)).not.toContain('probe-only');
  });

  it('rejects cloning failure without a shared-reference fallback or a candidate save', async () => {
    const value = scenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      runPersistence: run.adapter,
      presentationRecorder: recorder,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initial = await waitForProjection(projections, 1);
    const save = vi.spyOn(run.adapter, 'save');
    const events = JSON.stringify(recorder.snapshot());
    const nativeClone = globalThis.structuredClone;
    let targetedThrows = 0;
    vi.spyOn(globalThis, 'structuredClone').mockImplementation((value, options) => {
      if (
        value !== null &&
        typeof value === 'object' &&
        Object.hasOwn(value, 'session') &&
        Object.hasOwn(value, 'payload')
      ) {
        targetedThrows += 1;
        throw new Error('Synthetic clone failure');
      }
      return nativeClone(value, options);
    });
    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'button' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'protocol-error',
    });
    expect(targetedThrows).toBe(1);
    flushSync();
    expect(save).not.toHaveBeenCalled();
    expect(target.querySelector('h2')?.textContent).toContain('Choose a response');
    expect(projections).toEqual([initial]);
    expect(JSON.stringify(recorder.snapshot())).toBe(events);
  });

  it('retains ordinary Player in-memory advancement when its save fails', () => {
    const run = persistence();
    const { target } = mountPlayer(scenario(), { runPersistence: run.adapter });
    const before = run.adapter.read();
    run.fail('write-failed');
    button(target, 'Use the button route').click();
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Review the update');
    expect(run.adapter.read()).toEqual(before);
  });

  it('keeps the prior Presenter projection authoritative when recorder settlement throws', async () => {
    const value = scenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initial = await waitForProjection(projections, 1);
    vi.spyOn(recorder, 'commit').mockRejectedValueOnce(new Error('synthetic recorder failure'));

    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'button' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'persistence-failed',
    });
    expect(target.querySelector('h2')?.textContent).toContain('Review the update');
    expect(projections).toEqual([initial]);
    await expect(api.executePresenterCommand({ kind: 'back' })).resolves.toEqual({
      status: 'rejected',
      reason: 'persistence-failed',
    });
  });

  it('settles Slides only after iframe load, persists Mode before events, and exits only on the final surface', async () => {
    const value = slidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const order: string[] = [];
    const mode = modeStateController(value, null, order);
    const originalCommit = recorder.commit.bind(recorder);
    const originalCommitSlide = recorder.commitSlide.bind(recorder);
    vi.spyOn(recorder, 'commit').mockImplementation(async (input) => {
      order.push(input.slide ? 'event:entry-slide' : 'event:scene');
      return originalCommit(input);
    });
    vi.spyOn(recorder, 'commitSlide').mockImplementation(async (input) => {
      order.push('event:slide');
      return originalCommitSlide(input);
    });
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });

    let initialFrame: HTMLIFrameElement | null = null;
    await vi.waitFor(() => {
      initialFrame = target.querySelector<HTMLIFrameElement>('iframe[title="Slide deck"]');
      expect(initialFrame).toBeTruthy();
    });
    expect(projections).toHaveLength(0);
    initialFrame!.dispatchEvent(new Event('load'));
    const initial = await waitForProjection(projections, 1);
    expect(order.slice(0, 2)).toEqual(['mode:set', 'event:entry-slide']);
    expect(initial.modeStateRevision).toBe(1);
    expect(initial.modeAdapter).toMatchObject({
      mode: 'slides',
      status: 'available',
      position: { horizontal: 0, vertical: 0 },
      ordinal: 1,
      total: 3,
      exit: null,
    });
    if (initial.modeAdapter?.status !== 'available') throw new Error('Slides adapter unavailable');
    expect(initial.modeAdapter.currentPreviewHtml).toContain(
      '<strong>Current fact:</strong> RUNTIME READY'
    );
    expect(initial.modeAdapter.currentPreviewHtml).toContain('[Image omitted]');
    expect(initial.modeAdapter.currentPreviewHtml).not.toContain('<img');
    expect(initial.modeAdapter.currentPreviewHtml).not.toContain('data:image');
    expect(initial.modeAdapter.currentPreviewHtml).not.toContain('{{ status }}');
    expect(initial.modeAdapter.currentPreviewHtml).not.toContain('Second');
    expect(initial.modeAdapter.nextPreviewHtml).toContain('Second');
    expect(initial.modeAdapter.nextPreviewHtml).not.toContain('Final');
    expect(initial.modeAdapter.currentSpeakerNoteHtml).toContain(
      '<strong>Emphasize</strong> the current state.'
    );
    await expect(
      api.executePresenterCommand({ kind: 'slides.exit', sceneId: 'slides', outputId: 'finish' })
    ).resolves.toEqual({ status: 'rejected', reason: 'slides-exit-unavailable' });

    async function navigate(
      from: HTMLIFrameElement,
      targetPosition: { horizontal: number; vertical: number },
      projectionCount: number
    ): Promise<{ frame: HTMLIFrameElement; projection: PlayerConfirmedProjection }> {
      let resolved = false;
      const pending = api
        .executePresenterCommand({
          kind: 'slides.navigate',
          sceneId: 'slides',
          target: targetPosition,
        })
        .then((result) => {
          resolved = true;
          return result;
        });
      flushSync();
      let nextFrame: HTMLIFrameElement | null = null;
      await vi.waitFor(() => {
        nextFrame = target.querySelector<HTMLIFrameElement>('iframe[title="Slide deck"]');
        expect(nextFrame).toBeTruthy();
        expect(nextFrame).not.toBe(from);
      });
      expect(resolved).toBe(false);
      expect(projections).toHaveLength(projectionCount - 1);
      nextFrame!.dispatchEvent(new Event('load'));
      const result = await pending;
      expect(result.status).toBe('confirmed');
      if (result.status !== 'confirmed') throw new Error(result.reason);
      return { frame: nextFrame!, projection: result.projection };
    }

    const second = await navigate(initialFrame!, { horizontal: 0, vertical: 1 }, 2);
    expect(second.projection.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 0, vertical: 1 },
      ordinal: 2,
    });
    if (second.projection.modeAdapter?.status !== 'available') {
      throw new Error('Slides adapter unavailable');
    }
    expect(second.projection.modeAdapter.currentPreviewHtml).toContain('Second');
    expect(second.projection.modeAdapter.nextPreviewHtml).toContain('Final');
    expect(second.projection.modeAdapter.currentSpeakerNoteHtml).toBeNull();
    expect(second.projection.canBack).toBe(false);
    expect(second.projection.affordances.some((affordance) => affordance.kind === 'back')).toBe(
      false
    );
    await expect(api.executePresenterCommand({ kind: 'back' })).resolves.toEqual({
      status: 'rejected',
      reason: 'back-unavailable',
    });

    const firstAgain = await navigate(second.frame, { horizontal: 0, vertical: 0 }, 3);
    const secondAgain = await navigate(firstAgain.frame, { horizontal: 0, vertical: 1 }, 4);
    const final = await navigate(secondAgain.frame, { horizontal: 1, vertical: 0 }, 5);
    expect(final.projection.modeStateRevision).toBe(5);
    expect(final.projection.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 1, vertical: 0 },
      ordinal: 3,
      total: 3,
      exit: { outputId: 'finish', label: 'Finish briefing', enabled: true },
    });

    const exited = await api.executePresenterCommand({
      kind: 'slides.exit',
      sceneId: 'slides',
      outputId: 'finish',
    });
    expect(exited.status).toBe('confirmed');
    if (exited.status !== 'confirmed') return;
    expect(exited.projection.sceneId).toBe('terminal');
    expect(exited.projection.modeStateRevision).toBe(6);
    expect(exited.projection.modeAdapter).toBeNull();
    expect(order).toEqual([
      'mode:set',
      'event:entry-slide',
      'mode:set',
      'event:slide',
      'mode:set',
      'event:slide',
      'mode:set',
      'event:slide',
      'mode:set',
      'event:slide',
      'mode:clear',
      'event:scene',
    ]);

    const read = readPresentationRun(value.id, RUN_ID);
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') return;
    expect(read.log.events.map((event) => event.type)).toEqual([
      'scene.entered',
      'slide.shown',
      'slide.shown',
      'slide.shown',
      'slide.shown',
      'slide.shown',
      'scene.entered',
    ]);
  });

  it('settles one direct authored Slides jump without inventing skipped intermediate facts', async () => {
    const value = slidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });

    const initialFrame = await settleSlidesFrame(target);
    const initial = await waitForProjection(projections, 1);
    expect(initial.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 0, vertical: 0 },
      previous: null,
      next: { horizontal: 0, vertical: 1 },
    });

    let settled = false;
    const pending = api
      .executePresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: { horizontal: 1, vertical: 0 },
      })
      .then((result) => {
        settled = true;
        return result;
      });
    flushSync();

    let targetFrame: HTMLIFrameElement | null = null;
    await vi.waitFor(() => {
      targetFrame = target.querySelector<HTMLIFrameElement>('iframe[title="Slide deck"]');
      expect(targetFrame).toBeTruthy();
      expect(targetFrame).not.toBe(initialFrame);
    });
    expect(targetFrame!.srcdoc).toContain('Final');
    expect(settled).toBe(false);
    expect(projections).toEqual([initial]);
    expect(mode.controller.snapshot().value).toMatchObject({
      revision: 1,
      state: { position: { horizontal: 0, vertical: 0 } },
    });
    expect(recorder.snapshot().events).toHaveLength(2);

    targetFrame!.dispatchEvent(new Event('load'));
    const result = await pending;
    expect(result.status).toBe('confirmed');
    if (result.status !== 'confirmed') return;
    expect(result.projection.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 1, vertical: 0 },
      ordinal: 3,
      previous: { horizontal: 0, vertical: 1 },
      next: null,
    });
    expect(projections).toEqual([initial, result.projection]);

    const read = readPresentationRun(value.id, RUN_ID);
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') return;
    expect(read.log.events.map((event) => event.type)).toEqual([
      'scene.entered',
      'slide.shown',
      'slide.shown',
    ]);
    expect(
      read.log.events.flatMap((event) =>
        event.type === 'slide.shown' ? [event.data.position] : []
      )
    ).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 1, vertical: 0 },
    ]);
  });

  it('gates ordinary exits until final and resets consecutive, re-entered, and restarted decks', () => {
    const { target } = mountPlayer(consecutiveSlidesScenario());
    let stage = target.querySelector<HTMLElement>('[data-slides-stage]')!;

    expect(maybeButton(target, 'Open second deck')).toBeUndefined();
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    flushSync();
    expect(newestSlideFrame(target, 'Slide 2 of 3')?.srcdoc).toContain('First deck vertical');
    expect(maybeButton(target, 'Open second deck')).toBeUndefined();

    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    expect(newestSlideFrame(target, 'Slide 3 of 3')?.srcdoc).toContain('First deck final');
    button(target, 'Open second deck').click();
    flushSync();

    let replacement = newestSlideFrame(target, 'Slide 1 of 3');
    expect(replacement?.srcdoc).toContain('Second deck opening');
    expect(replacement?.srcdoc).not.toContain('First deck final');
    expect(maybeButton(target, 'Finish decks')).toBeUndefined();

    target.querySelector<HTMLButtonElement>('[data-player-back]')!.click();
    flushSync();
    replacement = newestSlideFrame(target, 'Slide 1 of 3');
    expect(replacement?.srcdoc).toContain('First deck opening');
    expect(replacement?.srcdoc).not.toContain('First deck vertical');

    stage = target.querySelector<HTMLElement>('[data-slides-stage]')!;
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    button(target, 'Open second deck').click();
    flushSync();
    replacement = newestSlideFrame(target, 'Slide 1 of 3');
    expect(replacement?.srcdoc).toContain('Second deck opening');

    stage = target.querySelector<HTMLElement>('[data-slides-stage]')!;
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    button(target, 'Finish decks').click();
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Briefing complete');

    button(target, 'Play again').click();
    flushSync();
    replacement = newestSlideFrame(target, 'Slide 1 of 3');
    expect(replacement?.srcdoc).toContain('First deck opening');
    expect(replacement?.srcdoc).not.toContain('First deck vertical');
  });

  it('recovers standard buttons, Continue, and inputs for zero-surface ordinary decks without bypassing gates', () => {
    const { target } = mountPlayer(emptyOrdinarySlidesRecoveryScenario());

    expect(target.querySelector('iframe[title^="Slide "]')).toBeNull();
    expect(target.querySelector('[data-slides-navigation]')).toBeNull();
    expect(button(target, 'Open separator deck').disabled).toBe(false);
    expect(button(target, 'Blocked start exit').disabled).toBe(true);
    expect(maybeButton(target, 'Hidden start exit')).toBeUndefined();

    button(target, 'Open separator deck').click();
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Separator-only deck');
    expect(target.querySelector('iframe[title^="Slide "]')).toBeNull();
    expect(button(target, 'Continue').disabled).toBe(false);

    button(target, 'Continue').click();
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Empty input deck');
    const answer = target.querySelector<HTMLInputElement>('#input-answer');
    const blocked = target.querySelector<HTMLInputElement>('#input-blocked-answer');
    expect(answer).toBeTruthy();
    expect(blocked).toBeTruthy();
    expect(target.querySelector('#input-hidden-answer')).toBeNull();
    expect(maybeButton(target, 'Fallback button')).toBeUndefined();
    expect(
      answer?.closest('form')?.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled
    ).toBe(false);
    expect(
      blocked?.closest('form')?.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled
    ).toBe(true);

    answer!.value = 'Recovered';
    answer!.dispatchEvent(new Event('input', { bubbles: true }));
    answer!.closest('form')!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Briefing complete');
  });

  it('withholds future fragments from both the participant surface and confirmed Current preview', async () => {
    const value = fragmentSlidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const { target } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });

    const iframe = await settleSlidesFrame(target);
    const projection = await waitForProjection(projections, 1);
    const participantDocument = new DOMParser().parseFromString(iframe.srcdoc, 'text/html');
    expect(participantDocument.querySelector('.slides')?.textContent).not.toContain(
      'Previously hidden later fact'
    );
    expect(participantDocument.querySelector('.fragment, [data-fragment-index]')).toBeNull();
    expect(projection.modeAdapter?.status).toBe('available');
    if (projection.modeAdapter?.status !== 'available') return;
    const previewDocument = new DOMParser().parseFromString(
      projection.modeAdapter.currentPreviewHtml,
      'text/html'
    );
    expect(previewDocument.body.textContent).not.toContain('Previously hidden later fact');
    expect(projection.modeAdapter.nextPreviewHtml).toContain('Previously hidden later fact');
    expect(previewDocument.querySelector('.fragment, [data-fragment-index]')).toBeNull();
  });

  it('preserves package-local Slides font URLs while facilitated surfaces stay request-free', async () => {
    const packaged = mountPlayer(slidesScenario(), { packageMode: true });
    const packageFrame =
      packaged.target.querySelector<HTMLIFrameElement>('iframe[title^="Slide "]');
    const packageDoc = new DOMParser().parseFromString(packageFrame!.srcdoc, 'text/html');
    expect(packageDoc.querySelector('style, script:not([src])')).toBeNull();
    expect(
      packageDoc.querySelector(`link[href="/runtime/${SLIDES_RUNTIME_ASSETS.fonts}"]`)
    ).not.toBeNull();
    const fontCss = readFileSync(
      resolve(process.cwd(), 'public/runtime', SLIDES_RUNTIME_ASSETS.fonts),
      'utf8'
    );
    expect(fontCss).toContain("url('data:font/woff2;base64,");
    expect(packageFrame?.srcdoc).not.toMatch(/url\(['"](?:\.\/|\/)fonts\//);
    expect(packageFrame?.srcdoc).toContain('data-cynario-surface-policy="ordinary"');

    const value = slidesScenario();
    const recorder = await recorderFor(value);
    const controlled = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: modeStateController(value).controller,
      runPersistence: persistence().adapter,
    });
    const controlledFrame = await settleSlidesFrame(controlled.target);
    expect(controlledFrame.srcdoc).toContain('data-cynario-surface-policy="facilitated"');
    expect(controlledFrame.srcdoc).toContain('--r-main-font: system-ui, sans-serif');
    expect(controlledFrame.srcdoc).not.toMatch(/\/fonts\//);
  });

  it('keeps adversarial runtime separators inside authored Slides topology for facilitated and ordinary play', async () => {
    const value = adversarialSlidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });

    const initialFrame = await settleSlidesFrame(target);
    const initial = await waitForProjection(projections, 1);
    expect(initial.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 0, vertical: 0 },
      ordinal: 1,
      total: 3,
      previous: null,
      next: { horizontal: 0, vertical: 1 },
    });
    if (initial.modeAdapter?.status !== 'available') throw new Error('Slides adapter unavailable');
    expect(initial.modeAdapter.currentPreviewHtml).toContain('Resolved first');
    expect(initial.modeAdapter.currentPreviewHtml).toContain('Injected horizontal');
    expect(initial.modeAdapter.currentPreviewHtml).toContain('Injected vertical');
    expect(initial.modeAdapter.nextPreviewHtml).toContain('Middle resolved middle');
    expect(initial.modeAdapter.currentSpeakerNoteHtml).toContain('First resolved note');
    expect(initialFrame.srcdoc).toContain('Injected horizontal');

    const initialMode = mode.controller.snapshot().value;
    const initialEvents = structuredClone(recorder.snapshot().events);
    await expect(
      api.executePresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: { horizontal: 2, vertical: 0 },
      })
    ).resolves.toEqual({ status: 'rejected', reason: 'slides-position-invalid' });
    expect(projections).toEqual([initial]);
    expect(mode.controller.snapshot().value).toEqual(initialMode);
    expect(recorder.snapshot().events).toEqual(initialEvents);

    let confirmed = false;
    const pending = api
      .executePresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: { horizontal: 1, vertical: 0 },
      })
      .then((result) => {
        confirmed = true;
        return result;
      });
    flushSync();

    let lastFrame: HTMLIFrameElement | null = null;
    await vi.waitFor(() => {
      lastFrame = target.querySelector<HTMLIFrameElement>('iframe[title="Slide deck"]');
      expect(lastFrame).toBeTruthy();
      expect(lastFrame).not.toBe(initialFrame);
    });
    expect(lastFrame!.srcdoc).toContain('Last resolved last');
    expect(lastFrame!.srcdoc).not.toContain('Injected horizontal');
    expect(confirmed).toBe(false);
    expect(projections).toEqual([initial]);
    expect(mode.controller.snapshot().value).toEqual(initialMode);
    expect(recorder.snapshot().events).toEqual(initialEvents);

    lastFrame!.dispatchEvent(new Event('load'));
    const result = await pending;
    expect(result.status).toBe('confirmed');
    if (result.status !== 'confirmed') return;
    expect(result.projection.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 1, vertical: 0 },
      ordinal: 3,
      total: 3,
      previous: { horizontal: 0, vertical: 1 },
      next: null,
    });
    if (result.projection.modeAdapter?.status !== 'available') {
      throw new Error('Slides adapter unavailable');
    }
    expect(result.projection.modeAdapter.currentPreviewHtml).toContain('Last resolved last');
    expect(result.projection.modeAdapter.currentSpeakerNoteHtml).toBeNull();
    expect(mode.controller.snapshot().value).toMatchObject({
      revision: 2,
      state: { position: { horizontal: 1, vertical: 0 } },
    });
    expect(
      recorder
        .snapshot()
        .events.flatMap((event) => (event.type === 'slide.shown' ? [event.data.position] : []))
    ).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 1, vertical: 0 },
    ]);

    const ordinary = mountPlayer(value);
    const ordinaryFrame =
      ordinary.target.querySelector<HTMLIFrameElement>('iframe[title^="Slide "]');
    expect(ordinaryFrame).toBeTruthy();
    expect(ordinaryFrame!.hasAttribute('inert')).toBe(false);
    expect(ordinaryFrame!.tabIndex).toBe(0);
    expect(ordinaryFrame!.getAttribute('sandbox')).toBe('allow-scripts');
    const ordinaryDocument = new DOMParser().parseFromString(ordinaryFrame!.srcdoc, 'text/html');
    expect(ordinaryDocument.querySelector('script')?.getAttribute('src')).toBe(
      `/runtime/${SLIDES_RUNTIME_ASSETS.controlled}`
    );
    expect(
      readFileSync(
        resolve(process.cwd(), 'public/runtime', SLIDES_RUNTIME_ASSETS.controlled),
        'utf8'
      )
    ).toMatch(/controls:\s*false/);
    expect(ordinaryFrame!.srcdoc).toContain('Injected horizontal');
    expect(ordinaryFrame!.srcdoc).not.toContain('Last resolved last');
    expect(ordinaryFrame!.srcdoc.match(/<section>/g)).toHaveLength(1);
    const ordinaryStage = ordinary.target.querySelector<HTMLElement>('[data-slides-stage]')!;
    ordinaryStage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    flushSync();
    expect(newestSlideFrame(ordinary.target, 'Slide 2 of 3')?.srcdoc).toContain(
      'Middle resolved middle'
    );
    ordinaryStage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    expect(newestSlideFrame(ordinary.target, 'Slide 3 of 3')?.srcdoc).toContain(
      'Last resolved last'
    );
  });

  it('uses one breakout-safe Markdoc Slides deck for controlled and ordinary Player rendering', async () => {
    const value = markdocBreakoutSlidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const controlled = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const controlledFrame = await settleSlidesFrame(controlled.target);
    const projection = await waitForProjection(projections, 1);
    const ordinary = mountPlayer(value);
    const ordinaryFrame =
      ordinary.target.querySelector<HTMLIFrameElement>('iframe[title^="Slide "]');
    expect(ordinaryFrame).toBeTruthy();

    const controlledDocument = new DOMParser().parseFromString(controlledFrame.srcdoc, 'text/html');
    const ordinaryDocument = new DOMParser().parseFromString(ordinaryFrame!.srcdoc, 'text/html');
    expect(controlledDocument.querySelectorAll('.slides > section')).toHaveLength(1);
    expect(controlledDocument.querySelectorAll('.slides section')).toHaveLength(1);
    expect(ordinaryDocument.querySelectorAll('.slides > section')).toHaveLength(1);
    expect(ordinaryDocument.querySelectorAll('.slides section')).toHaveLength(1);
    expect(controlledDocument.querySelector('#phantom')).toBeNull();
    expect(ordinaryDocument.querySelector('#phantom')).toBeNull();
    expect(controlledDocument.querySelector('.slides > section')?.textContent).toContain(
      '</section><section id=phantom><h1>Injected</h1>'
    );
    expect(ordinaryDocument.querySelector('.slides > section')?.textContent).toContain(
      '</section><section id=phantom><h1>Injected</h1>'
    );
    ordinary.target
      .querySelector<HTMLElement>('[data-slides-stage]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    const ordinaryLast = new DOMParser().parseFromString(
      newestSlideFrame(ordinary.target, 'Slide 2 of 2')!.srcdoc,
      'text/html'
    );
    expect(ordinaryLast.querySelectorAll('.slides > section')).toHaveLength(1);
    expect(ordinaryLast.querySelector('#phantom')).toBeNull();
    expect(ordinaryLast.querySelector('.slides > section')?.textContent).toContain('Last');
    expect(projection.modeAdapter).toMatchObject({ status: 'available', ordinal: 1, total: 2 });
  });

  it('restores an exact stored Slides position and dedupes the reload event', async () => {
    const value = slidesScenario();
    const recorder = await recorderFor(value);
    const resumed = startSession(value, { seed: 7 });
    const route = presentationRouteIdentityFromPlayLog(resumed.log);
    expect(route).not.toBeNull();
    await recorder.commit({
      route: route!,
      scene: sceneEnteredData(value.nodes[0]!),
      slide: {
        sceneId: 'slides',
        sceneMode: 'slides',
        position: { horizontal: 0, vertical: 0 },
      },
      occurredAt: CREATED,
    });
    await recorder.commitSlide({
      route: route!,
      slide: {
        sceneId: 'slides',
        sceneMode: 'slides',
        position: { horizontal: 0, vertical: 1 },
      },
      occurredAt: '2026-08-28T12:00:01.000Z',
    });
    const before = recorder.snapshot();
    expect(before.events).toHaveLength(3);
    const mode = modeStateController(value, {
      mode: 'slides',
      sceneId: 'slides',
      position: { horizontal: 0, vertical: 1 },
    });
    const run = persistence(resumed.log);
    const projections: PlayerConfirmedProjection[] = [];
    const { target } = mountPlayer(value, {
      initialLog: resumed.log,
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });

    const iframe = await settleSlidesFrame(target);
    expect(iframe.srcdoc).toContain('Second');
    const projection = await waitForProjection(projections, 1);
    expect(projection.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 0, vertical: 1 },
      ordinal: 2,
    });
    expect(recorder.snapshot().events).toEqual(before.events);
  });

  it('keeps previous-slide navigation distinct from gameplay Back and re-enters at H0/V0', async () => {
    const value = decisionSlidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    await waitForProjection(projections, 1);

    const enter = api.executePresenterCommand({ kind: 'choose', outputId: 'open' });
    flushSync();
    const firstFrame = await settleSlidesFrame(target);
    const entered = await enter;
    expect(entered.status).toBe('confirmed');
    if (entered.status !== 'confirmed') return;
    expect(entered.projection.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 0, vertical: 0 },
    });
    expect(entered.projection.canBack).toBe(true);
    expect(entered.projection.affordances.some((affordance) => affordance.kind === 'back')).toBe(
      true
    );

    const next = api.executePresenterCommand({
      kind: 'slides.navigate',
      sceneId: 'slides',
      target: { horizontal: 0, vertical: 1 },
    });
    flushSync();
    const secondFrame = await settleSlidesFrame(target, firstFrame);
    const nextResult = await next;
    expect(nextResult.status).toBe('confirmed');
    if (nextResult.status !== 'confirmed') return;
    expect(nextResult.projection.canBack).toBe(false);
    expect(nextResult.projection.affordances.some((affordance) => affordance.kind === 'back')).toBe(
      false
    );
    await expect(api.executePresenterCommand({ kind: 'back' })).resolves.toEqual({
      status: 'rejected',
      reason: 'back-unavailable',
    });

    const previous = api.executePresenterCommand({
      kind: 'slides.navigate',
      sceneId: 'slides',
      target: { horizontal: 0, vertical: 0 },
    });
    flushSync();
    await settleSlidesFrame(target, secondFrame);
    expect((await previous).status).toBe('confirmed');

    const backed = await api.executePresenterCommand({ kind: 'back' });
    expect(backed.status).toBe('confirmed');
    if (backed.status !== 'confirmed') return;
    expect(backed.projection.sceneId).toBe('decision');
    expect(backed.projection.modeAdapter).toBeNull();

    const reenter = api.executePresenterCommand({ kind: 'choose', outputId: 'open' });
    flushSync();
    const reenteredFrame = await settleSlidesFrame(target);
    expect(reenteredFrame.srcdoc).toContain('First');
    const reentered = await reenter;
    expect(reentered.status).toBe('confirmed');
    if (reentered.status !== 'confirmed') return;
    expect(reentered.projection.modeAdapter).toMatchObject({
      status: 'available',
      position: { horizontal: 0, vertical: 0 },
      ordinal: 1,
    });

    const entries = recorder
      .snapshot()
      .events.filter((event) => event.type === 'scene.entered' && event.data.sceneId === 'slides');
    expect(entries).toHaveLength(2);
    expect(entries[0]?.occurrence).not.toBe(entries[1]?.occurrence);
  });

  it('keeps the prior projection authoritative when Slides Mode persistence fails after rendering', async () => {
    const value = slidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initialFrame = await settleSlidesFrame(target);
    const initial = await waitForProjection(projections, 1);
    mode.failNextWrite();

    const pending = api.executePresenterCommand({
      kind: 'slides.navigate',
      sceneId: 'slides',
      target: { horizontal: 0, vertical: 1 },
    });
    flushSync();
    const renderedSecond = await settleSlidesFrame(target, initialFrame);
    expect(renderedSecond.srcdoc).toContain('Second');
    await expect(pending).resolves.toEqual({
      status: 'rejected',
      reason: 'persistence-failed',
    });
    expect(projections).toEqual([initial]);
    const read = readPresentationRun(value.id, RUN_ID);
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.log.events).toHaveLength(2);
    await expect(
      api.executePresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: { horizontal: 0, vertical: 0 },
      })
    ).resolves.toEqual({ status: 'rejected', reason: 'persistence-failed' });
  });

  it('keeps the prior projection authoritative when a Slides event fails after Mode persistence', async () => {
    const value = slidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const initialFrame = await settleSlidesFrame(target);
    const initial = await waitForProjection(projections, 1);
    vi.spyOn(recorder, 'commitSlide').mockResolvedValueOnce({ status: 'unavailable' });

    const pending = api.executePresenterCommand({
      kind: 'slides.navigate',
      sceneId: 'slides',
      target: { horizontal: 0, vertical: 1 },
    });
    flushSync();
    const renderedSecond = await settleSlidesFrame(target, initialFrame);
    expect(renderedSecond.srcdoc).toContain('Second');
    await expect(pending).resolves.toEqual({
      status: 'rejected',
      reason: 'persistence-failed',
    });
    expect(mode.controller.snapshot().value).toMatchObject({
      revision: 2,
      state: { position: { horizontal: 0, vertical: 1 } },
    });
    expect(recorder.snapshot().events).toHaveLength(2);
    expect(projections).toEqual([initial]);
    await expect(
      api.executePresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: { horizontal: 0, vertical: 0 },
      })
    ).resolves.toEqual({ status: 'rejected', reason: 'persistence-failed' });
  });

  it('offers two or more Slides buttons as choices after the final slide', async () => {
    const value = multipleExitSlidesScenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const mode = modeStateController(value);
    const projections: PlayerConfirmedProjection[] = [];
    const { target, api } = mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      facilitatedModeState: mode.controller,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });

    let frame = await settleSlidesFrame(target);
    const projection = await waitForProjection(projections, 1);
    expect(projection.modeAdapter).toMatchObject({ status: 'available', exit: null });
    expect(projection.choices).toEqual([]);
    expect(projection.affordances.some((affordance) => affordance.kind === 'choice')).toBe(false);
    await expect(
      api.executePresenterCommand({ kind: 'slides.exit', sceneId: 'slides', outputId: 'alternate' })
    ).resolves.toEqual({ status: 'rejected', reason: 'slides-exit-unavailable' });
    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'alternate' })
    ).resolves.toEqual({ status: 'rejected', reason: 'choice-unavailable' });

    let final: PlayerConfirmedProjection | null = null;
    for (const position of [
      { horizontal: 0, vertical: 1 },
      { horizontal: 1, vertical: 0 },
    ]) {
      const pending = api.executePresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: position,
      });
      flushSync();
      frame = await settleSlidesFrame(target, frame);
      const result = await pending;
      expect(result.status).toBe('confirmed');
      if (result.status !== 'confirmed') throw new Error(result.reason);
      final = result.projection;
    }
    expect(final!.modeAdapter).toMatchObject({ status: 'available', next: null, exit: null });
    expect(final!.choices).toEqual([
      { outputId: 'finish', label: 'Finish briefing', enabled: true },
      { outputId: 'alternate', label: 'Use alternate exit', enabled: true },
    ]);
    expect(isPlayerConfirmedProjection(JSON.parse(JSON.stringify(final)))).toBe(true);

    const exited = await api.executePresenterCommand({
      kind: 'slides.exit',
      sceneId: 'slides',
      outputId: 'alternate',
    });
    expect(exited.status).toBe('confirmed');
    if (exited.status !== 'confirmed') return;
    expect(exited.projection.sceneId).toBe('alternate-terminal');
    expect(exited.projection.modeAdapter).toBeNull();
    expect(exited.projection.choices).toEqual([]);
  });

  it('projects only the bounded participant-facing surface', async () => {
    const value = scenario();
    const recorder = await recorderFor(value);
    const run = persistence();
    const projections: PlayerConfirmedProjection[] = [];
    mountPlayer(value, {
      interactionMode: 'presenter-controlled',
      presentationRecorder: recorder,
      runPersistence: run.adapter,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) =>
        projections.push(projection),
    });
    const projection = await waitForProjection(projections, 1);
    const serialized = JSON.stringify(projection);

    expect(projection.renderedBodyHtml).toContain('Room-visible status');
    expect(projection.choices.map((choice) => choice.outputId)).toEqual([
      'inline',
      'button',
      'locked',
      'loose',
    ]);
    expect(projection.choices.find((choice) => choice.outputId === 'locked')?.enabled).toBe(false);
    for (const forbidden of [
      'runtime-variable-private-token',
      'presenter-notes-private-token',
      'perspective-private-token',
      'guidance-private-token',
      'support-document-private-token',
      'playLog',
      'vars',
      'captures',
      'payload',
      'rolls',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('leaves ordinary Player controls live and keeps the Mode sidecar inert', async () => {
    const value = scenario();
    const order: string[] = [];
    const mode = modeStateController(value, null, order);
    const { target, api } = mountPlayer(value, { facilitatedModeState: mode.controller });
    expect(button(target, 'Use the button route').disabled).toBe(false);
    expect(target.querySelector('[data-choice-id="inline"]')).not.toBeNull();

    await expect(
      api.executePresenterCommand({ kind: 'choose', outputId: 'button' })
    ).resolves.toEqual({
      status: 'rejected',
      reason: 'unsupported',
    });
    button(target, 'Use the button route').click();
    flushSync();
    expect(target.querySelector('h2')?.textContent).toContain('Review the update');
    expect(order).toEqual([]);
    expect(mode.controller.snapshot().value).toMatchObject({ revision: 0, state: null });
  });
});
