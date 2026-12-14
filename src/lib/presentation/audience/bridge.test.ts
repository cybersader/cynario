// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import type { Scenario } from '@/types/scenario';
import type { PresentationRunBinding } from '../presentationEventLog';
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage')>()),
  readSavedScenarioSnapshot: vi.fn(),
  checkSavedScenarioSnapshotToken: vi.fn(),
}));
vi.mock('@/lib/protectedTransferPolicy', () => ({ inspectProtectedTransferPolicy: vi.fn() }));
vi.mock('../presentationEventLog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../presentationEventLog')>()),
  presentationRunBinding: vi.fn(),
}));
vi.mock('../presentationCurrent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../presentationCurrent')>()),
  readPresentationRunSelection: vi.fn(),
}));
import { readSavedScenarioSnapshot, checkSavedScenarioSnapshotToken } from '@/lib/storage';
import { inspectProtectedTransferPolicy } from '@/lib/protectedTransferPolicy';
import { presentationRunBinding } from '../presentationEventLog';
import { readPresentationRunSelection } from '../presentationCurrent';
import {
  acceptAudienceLocalMessage,
  captureAudienceSourceGuard,
  makeAudienceLocalMessage,
  requestAudienceCurrentView,
} from './bridge';
import type { AudienceHostContext } from './types';
const id = '11111111-1111-4111-8111-111111111111',
  runId = '22222222-2222-4222-8222-222222222222';
let scenario: Scenario, context: AudienceHostContext;
const binding = {
  scenarioId: id,
  schemaVersion: '3.0',
  scenarioModified: '2026-09-08T00:00:00.000Z',
  contentFingerprint: `sha256-${'a'.repeat(64)}`,
} as PresentationRunBinding;
const token = {} as never;
const pointer = { scenarioId: id, runId, pointerToken: 'exact-pointer-bytes', binding };
beforeEach(() => {
  vi.clearAllMocks();
  scenario = {
    id,
    version: '3.0',
    meta: {
      title: 'Synthetic',
      created: binding.scenarioModified,
      modified: binding.scenarioModified,
    },
    nodes: [],
    edges: [],
  } as Scenario;
  context = {
    scenario,
    runId,
    nonce: 'local-session-nonce',
    participantWindow: { closed: false, postMessage: vi.fn() } as unknown as Window,
  };
  vi.mocked(inspectProtectedTransferPolicy).mockReturnValue({ ok: true, protectedSource: false });
  vi.mocked(readSavedScenarioSnapshot).mockImplementation(() => ({
    status: 'ready',
    scenario: structuredClone(scenario),
    token,
  }));
  vi.mocked(checkSavedScenarioSnapshotToken).mockReturnValue(true);
  vi.mocked(readPresentationRunSelection).mockReturnValue({ status: 'ok', selection: pointer });
  vi.mocked(presentationRunBinding).mockResolvedValue(binding);
});
describe('audience fresh source and local bridge', () => {
  it('requires a fresh saved body and exact current-run binding before opening', async () => {
    const captured = await captureAudienceSourceGuard(() => context);
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;
    expect(captured.guard.check()).toBe(true);
    vi.mocked(checkSavedScenarioSnapshotToken).mockReturnValue(false);
    expect(captured.guard.check()).toBe(false);
    vi.mocked(checkSavedScenarioSnapshotToken).mockReturnValue(true);
    expect(captured.guard.check()).toBe(false);
  });
  it('denies protected and uncertain provenance without an override', async () => {
    vi.mocked(inspectProtectedTransferPolicy).mockReturnValue({ ok: true, protectedSource: true });
    expect(await captureAudienceSourceGuard(() => context)).toEqual({
      ok: false,
      reason: 'protected-source',
    });
    expect(readSavedScenarioSnapshot).not.toHaveBeenCalled();
    vi.mocked(inspectProtectedTransferPolicy).mockReturnValue({
      ok: false,
      reason: 'provenance-check-failed',
    });
    expect(await captureAudienceSourceGuard(() => context)).toEqual({
      ok: false,
      reason: 'source-unavailable',
    });
  });
  it('does not infer public-source eligibility from authored content', async () => {
    vi.mocked(readSavedScenarioSnapshot).mockReturnValue({ status: 'missing' });
    expect(await captureAudienceSourceGuard(() => context)).toEqual({
      ok: false,
      reason: 'source-unavailable',
    });
    vi.mocked(readSavedScenarioSnapshot).mockReturnValue({ status: 'corrupt' });
    expect(await captureAudienceSourceGuard(() => context)).toEqual({
      ok: false,
      reason: 'source-unavailable',
    });
  });
  it('rechecks source bytes and provenance after asynchronous fingerprint work', async () => {
    let release!: (value: PresentationRunBinding) => void;
    vi.mocked(presentationRunBinding).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const pending = captureAudienceSourceGuard(() => context);
    vi.mocked(inspectProtectedTransferPolicy).mockReturnValue({ ok: true, protectedSource: true });
    release(binding);
    expect(await pending).toEqual({ ok: false, reason: 'protected-source' });
  });
  it('rejects in-place source mutation even when id and modified timestamp do not change', async () => {
    const captured = await captureAudienceSourceGuard(() => context);
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;
    scenario.meta.title = 'Changed without touching modified';
    expect(captured.guard.check()).toBe(false);
  });
  it('binds local messages to origin/window/run/nonce/generation and never accepts old projection objects', async () => {
    const captured = await captureAudienceSourceGuard(() => context);
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;
    const data = makeAudienceLocalMessage(
      { scenarioId: id, runId, sessionNonce: context.nonce, binding },
      {
        event: 'confirmed',
        generation: 2,
        view: { version: 1, kind: 'unavailable', reason: 'pending' },
      }
    );
    const event = (
      value: unknown = data,
      source = context.participantWindow,
      origin = window.location.origin
    ) => new MessageEvent('message', { data: value, source, origin });
    expect(acceptAudienceLocalMessage(event(), captured.guard, 1)?.event).toBe('confirmed');
    expect(acceptAudienceLocalMessage(event(), captured.guard, 3)).toBeNull();
    expect(
      acceptAudienceLocalMessage(event({ ...data, nonce: 'wrong' }), captured.guard, 1)
    ).toBeNull();
    expect(acceptAudienceLocalMessage(event(data, null), captured.guard, 1)).toBeNull();
    expect(
      acceptAudienceLocalMessage(
        event(data, context.participantWindow, 'https://other.invalid'),
        captured.guard,
        1
      )
    ).toBeNull();
    expect(
      acceptAudienceLocalMessage(
        event({ ...data, projection: { notes: 'FORBIDDEN' } }),
        captured.guard,
        1
      )
    ).toBeNull();
    requestAudienceCurrentView(captured.guard);
    expect(context.participantWindow!.postMessage).toHaveBeenCalledWith(
      { format: 'cynario-audience-request/1', scenarioId: id, runId, nonce: context.nonce },
      window.location.origin
    );
  });
});

import ScenarioPlayer from '@/components/ScenarioPlayer.svelte';
import FacilitatedParticipant from '@/components/presenter/FacilitatedParticipant.svelte';
import { updateSetting } from '@/stores/settingsStore';
import { renderMarkup, type MarkupParserId } from '@/lib/markup/parser';
import * as markupModule from '@/lib/markup/parser';
import * as surfaceModule from './surface';
import { renderContent, FILTERS } from '@/lib/templating/render';
import { renderMarkdownSafe } from '@/lib/sanitize';
import {
  PRESENTATION_EVENT_LOG_FORMAT,
  PRESENTATION_EVENT_LOG_VERSION,
  type PresentationEventLogV3,
  type PresentationRecorder,
} from '../presentationEventLog';
import {
  FACILITATED_PLAY_FORMAT,
  FACILITATED_PLAY_VERSION,
  PRESENTATION_CURRENT_FORMAT,
  PRESENTATION_CURRENT_VERSION,
  PRESENTATION_TIMER_FORMAT,
  PRESENTATION_TIMER_VERSION,
  type FacilitatedRunPersistence,
  type UsablePresentationRunResult,
} from '../presenterSession';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  PRESENTATION_MODE_STATE_VERSION,
  type PresentationModeStateController,
} from '../presenterModeState';
import { PRESENTER_LAUNCH_TICKET_FORMAT } from '../presenterLaunch';
import type {
  ParticipantBrowserController,
  ParticipantBrowserControllerOptions,
  ParticipantProtocolState,
} from '../participantSessionController';
import type {
  PlayerConfirmedProjection,
  PresenterCommand,
  PresenterCommandResult,
} from '../presenterProtocol';
import type { PlayLog } from '@/lib/runtime/playLog';
import {
  AUDIENCE_LOCAL_FORMAT,
  AUDIENCE_LOCAL_REQUEST,
  type AudienceLocalViewEvent,
} from './bridge';

// Recover exact source props from Astro's diagnostic signature or native Svelte's signature.
type ImportedProps<Args extends readonly unknown[]> = Args extends [unknown, infer Props]
  ? Props
  : Args extends [infer Props]
    ? Props
    : never;
type PlayerProps = ImportedProps<Parameters<typeof ScenarioPlayer>>;
type ParticipantProps = ImportedProps<Parameters<typeof FacilitatedParticipant>>;
interface PlayerApi {
  getAudienceCurrentView(): AudienceLocalViewEvent | null;
  executePresenterCommand(command: PresenterCommand): Promise<PresenterCommandResult>;
}
// Only the diagnostic call shape changes; mounts still execute the imported components.
const PlayerComponent = ScenarioPlayer as unknown as Component<PlayerProps, PlayerApi>;
const ParticipantComponent = FacilitatedParticipant as unknown as Component<ParticipantProps>;
const mounts: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
  sessionStorage.clear();
  updateSetting('markupParser', 'legacy');
  updateSetting('participantComfort', { v: 1, enabled: false });
});
afterEach(async () => {
  for (const entry of mounts.splice(0)) {
    await unmount(entry.component);
    entry.target.remove();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  updateSetting('markupParser', 'legacy');
  updateSetting('participantComfort', { v: 1, enabled: false });
  window.history.replaceState(null, '', '/');
});
const evalContext = { vars: { active: true, answer: 'Visible binding' } };
describe('actual native render observation without local rendering changes', () => {
  it.each([
    '',
    'Safe **body**',
    '<svg><text>UNSUPPORTED</text></svg><p>Surviving body</p>',
    '{% if active %}Visible {{ answer }}{% else %}INACTIVE_CANARY{% endif %}',
  ])('keeps absent/present/throwing observer output identical for %s', (content) => {
    const original = renderMarkup('legacy', content, evalContext);
    const observed = vi.fn();
    expect(renderMarkup('legacy', content, evalContext, undefined, observed)).toBe(original);
    expect(observed).toHaveBeenCalledTimes(1);
    expect(
      renderMarkup('legacy', content, evalContext, undefined, () => {
        throw new Error('observer fixture');
      })
    ).toBe(original);
    expect(renderMarkdownSafe(content, () => '<p>SUBSTITUTED</p>')).toBe(
      renderMarkdownSafe(content)
    );
  });
  it('observes actual raw stripped markup before DOMPurify and only the active conditional branch', () => {
    const observations: { raw: string; supported: boolean }[] = [];
    const html = renderContent(
      '{% if active %}<input value="VISIBLE_INPUT"><p>Visible {{ answer }}</p>{% else %}INACTIVE_CANARY{% endif %}',
      evalContext,
      (raw, supported) => {
        observations.push({ raw, supported });
      }
    );
    expect(observations).toHaveLength(1);
    expect(observations[0].supported).toBe(true);
    expect(observations[0].raw).toContain('<input');
    expect(observations[0].raw).not.toContain('INACTIVE_CANARY');
    expect(html).not.toContain('<input');
    expect(html).toContain('Visible binding');
  });
  it.each([
    '{% unknown %}Body',
    '{% if active %}Body',
    '{% if active %}Body{% endunless %}',
    '{% else %}Body',
    '{% IF active %}Body{% endif %}',
    '{% if active %}A{% else %}B{% elsif active %}C{% endif %}',
    '{{ answer | unknown }}',
    '{{ missing }}',
    'Body {%',
    '{% if active.extra() %}Body{% endif %}',
  ])('keeps unsupported preprocessing sticky without changing local output for %s', (content) => {
    const observer = vi.fn();
    expect(renderContent(content, evalContext, observer)).toBe(renderContent(content, evalContext));
    expect(observer).toHaveBeenCalledTimes(1);
    expect(observer.mock.calls[0][1]).toBe(false);
  });
  it('does not recertify a caught filter failure or accept observer return substitution', () => {
    const original = FILTERS.get('upper')!;
    FILTERS.set('upper', () => {
      throw new Error('filter fixture');
    });
    try {
      const observer = vi.fn<(raw: string, supported: boolean) => string>(
        () => '<p>SUBSTITUTED</p>'
      );
      expect(renderContent('{{ answer | upper }}', evalContext, observer)).toContain(
        'Visible binding'
      );
      expect(observer.mock.calls[0][1]).toBe(false);
    } finally {
      FILTERS.set('upper', original);
    }
  });
  it.each(['markdoc', 'remark', 'unknown'])(
    'never certifies %s dispatch via the generic legacy fallback',
    (engine) => {
      const observer = vi.fn();
      renderMarkup(engine as MarkupParserId, 'Safe body', evalContext, undefined, observer);
      expect(observer).not.toHaveBeenCalled();
    }
  );
});

function currentScenario(
  content = 'Visible current body',
  mode: 'decision' | 'slides' = 'decision'
): Scenario {
  return {
    id,
    version: binding.schemaVersion,
    startNodeId: 'current',
    meta: {
      title: 'LOCAL_SCENARIO_METADATA',
      created: binding.scenarioModified,
      modified: binding.scenarioModified,
    },
    settings: { undoModel: 'linear', allowReplay: true },
    variables: [
      { id: 'active', label: 'Active', type: 'boolean', initial: true },
      { id: 'answer', label: 'Answer', type: 'string', initial: 'Visible binding' },
    ],
    nodes: [
      {
        id: 'current',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Visible current title',
          content,
          sceneMode: mode,
          presenterNotes: 'PRESENTER_NOTES_CANARY',
          outputs: [{ id: 'go', type: 'button', label: 'Visible choice' }],
        },
      },
      {
        id: 'future',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: {
          title: 'Future title',
          content: 'FUTURE_SCENE_CANARY',
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'advance', source: 'current', target: 'future', sourceHandle: 'go' }],
  };
}
function runFixture() {
  const log: PresentationEventLogV3 = {
    format: PRESENTATION_EVENT_LOG_FORMAT,
    v: PRESENTATION_EVENT_LOG_VERSION,
    binding,
    run: {
      id: runId,
      revision: 0,
      createdAt: binding.scenarioModified,
      updatedAt: binding.scenarioModified,
    },
    events: [],
    incomplete: null,
  };
  const modeState: Extract<UsablePresentationRunResult, { status: 'usable' }>['modeState'] = {
    format: PRESENTATION_MODE_STATE_FORMAT,
    v: PRESENTATION_MODE_STATE_VERSION,
    binding,
    runId,
    revision: 0,
    updatedAt: binding.scenarioModified,
    state: null,
  };
  const usable: Extract<UsablePresentationRunResult, { status: 'usable' }> = {
    status: 'usable',
    binding,
    pointer: {
      format: PRESENTATION_CURRENT_FORMAT,
      v: PRESENTATION_CURRENT_VERSION,
      binding,
      runId,
      selectedAt: binding.scenarioModified,
    },
    eventLog: log,
    facilitatedPlay: {
      format: FACILITATED_PLAY_FORMAT,
      v: FACILITATED_PLAY_VERSION,
      binding,
      runId,
      revision: 0,
      updatedAt: binding.scenarioModified,
      playLog: null,
    },
    timer: {
      format: PRESENTATION_TIMER_FORMAT,
      v: PRESENTATION_TIMER_VERSION,
      scenarioId: id,
      runId,
      revision: 0,
      accumulatedMs: 0,
      runningSince: null,
      updatedAt: binding.scenarioModified,
    },
    modeState,
    completed: false,
  };
  let playLog: PlayLog | null = null,
    revision = 0;
  const persistence: FacilitatedRunPersistence = {
    read: () => (playLog ? { status: 'ok', log: playLog } : { status: 'none' }),
    save: (value) => {
      playLog = value;
      revision++;
      return true;
    },
    clear: () => {
      playLog = null;
      revision++;
    },
    snapshot: () => ({ status: 'durable', revision, reason: null }),
  };
  const commit = vi.fn<PresentationRecorder['commit']>(async () => ({ status: 'deduped', log }));
  const commitSlide = vi.fn<PresentationRecorder['commitSlide']>(async () => ({
    status: 'deduped',
    log,
  }));
  const recorder: PresentationRecorder = {
    binding,
    runId,
    forceNextOccurrence: vi.fn(),
    restart: vi.fn(),
    snapshot: () => log,
    commit,
    commitSlide,
  };
  const mode: PresentationModeStateController = {
    snapshot: () => ({ status: 'durable', value: structuredClone(modeState), reason: null }),
    set: vi.fn(() => true),
    clear: vi.fn(() => true),
  };
  return { usable, persistence, recorder, mode, commit, commitSlide, log };
}
function playerFixture(value = currentScenario(), fixture = runFixture()) {
  window.history.replaceState(null, '', '/player?id=' + id);
  const target = document.createElement('div');
  document.body.append(target);
  const events: AudienceLocalViewEvent[] = [];
  const projections: PlayerConfirmedProjection[] = [];
  const component = mount(PlayerComponent, {
    target,
    props: {
      liveScenario: value,
      interactionMode: 'presenter-controlled',
      runPersistence: fixture.persistence,
      presentationRecorder: fixture.recorder,
      facilitatedModeState: fixture.mode,
      onConfirmedProjection: (projection: PlayerConfirmedProjection) => {
        projections.push(projection);
      },
      onAudienceView: (event: AudienceLocalViewEvent) => {
        events.push(event);
      },
    },
  });
  mounts.push({ component, target });
  flushSync();
  const confirmations = () =>
    events.filter(
      (event): event is Extract<AudienceLocalViewEvent, { event: 'confirmed' }> =>
        event.event === 'confirmed'
    );
  return { component, target, events, projections, confirmations, fixture };
}
async function waitForConfirmation(player: ReturnType<typeof playerFixture>) {
  await vi.waitFor(() => {
    flushSync();
    expect(player.confirmations().length).toBeGreaterThan(0);
  });
  return player.confirmations().at(-1)!;
}
describe('real ScenarioPlayer audience production and durable settlement', () => {
  it('shares default effective legacy, actual active conditional content and full current labels', async () => {
    const value = currentScenario(
      '{% if active %}VISIBLE_ACTIVE {{ answer }}{% else %}INACTIVE_CANARY{% endif %}'
    );
    value.nodes[0].data.title = 'T'.repeat(3_000);
    value.nodes[0].data.outputs![0].label = 'L'.repeat(5_000);
    const player = playerFixture(value);
    const { view } = await waitForConfirmation(player);
    expect(view.kind).toBe('decision');
    if (view.kind !== 'decision') return;
    expect(view.sceneTitle).toHaveLength(3_000);
    expect(view.choices[0].label).toHaveLength(5_000);
    expect(view.bodyHtml).toContain('VISIBLE_ACTIVE Visible binding');
    expect(JSON.stringify(view)).not.toMatch(
      /INACTIVE_CANARY|PRESENTER_NOTES_CANARY|FUTURE_SCENE_CANARY|LOCAL_SCENARIO_METADATA/
    );
    expect(player.target.textContent).toContain('VISIBLE_ACTIVE Visible binding');
    expect(player.component.getAudienceCurrentView()).toEqual(player.confirmations().at(-1));
  });
  it.each([
    '<svg><text>REMOVED_ESSENTIAL</text></svg><p>Surviving body</p>',
    '<input value="REMOVED_ESSENTIAL"><p>Surviving body</p>',
    '![REMOVED_ESSENTIAL](https://example.invalid/image.png)\n\nSurviving body',
    '<video src="https://example.invalid/movie.mp4"></video><p>Surviving body</p>',
    '{% unknown %}Surviving body',
    '{% if active %}Surviving body',
    '{% IF active %}Surviving body{% endif %}',
  ])(
    'refuses the whole real settled Decision when essential content or preprocessing is unsupported: %s',
    async (content) => {
      const player = playerFixture(currentScenario(content));
      expect((await waitForConfirmation(player)).view).toEqual({
        version: 1,
        kind: 'unavailable',
        reason: 'unsupported',
      });
      expect(player.projections.length).toBeGreaterThan(0);
    }
  );
  it.each(['markdoc', 'remark', 'unknown'])(
    'refuses explicit %s despite fallback or sanitized output',
    async (engine) => {
      const value = currentScenario();
      value.settings = {
        ...value.settings,
        markup: { v: 1, engine } as NonNullable<Scenario['settings']>['markup'],
      };
      const player = playerFixture(value);
      expect((await waitForConfirmation(player)).view).toEqual({
        version: 1,
        kind: 'unavailable',
        reason: 'unsupported',
      });
    }
  );
  it('does not confirm while durable recorder settlement is pending, then confirms exactly current content', async () => {
    const fixture = runFixture();
    let release!: () => void;
    fixture.commit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 'deduped', log: fixture.log });
        })
    );
    const player = playerFixture(currentScenario('Delayed current'), fixture);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(player.confirmations()).toHaveLength(0);
    expect(player.component.getAudienceCurrentView()).toBeNull();
    release();
    expect((await waitForConfirmation(player)).view.kind).toBe('decision');
  });
  it('never publishes authored content from the existing failed-settlement fallback', async () => {
    const fixture = runFixture();
    fixture.commit.mockRejectedValue(new Error('fixture persistence failure'));
    const player = playerFixture(currentScenario('FAILED_SETTLEMENT_CANARY'), fixture);
    await vi.waitFor(() => {
      flushSync();
      expect(player.projections.length).toBeGreaterThan(0);
    });
    expect(player.confirmations()).toHaveLength(0);
    expect(player.component.getAudienceCurrentView()).toBeNull();
  });
  it('cannot use superseded delayed evidence to authorize another settled Scene', async () => {
    const fixture = runFixture();
    let release!: () => void;
    fixture.commit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 'deduped', log: fixture.log });
        })
    );
    const player = playerFixture(currentScenario('SUPERSEDED_CANARY'), fixture);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const moved = player.component.executePresenterCommand({ kind: 'choose', outputId: 'go' });
    flushSync();
    expect((await moved).status).toBe('confirmed');
    await waitForConfirmation(player);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(JSON.stringify(player.confirmations())).not.toContain('SUPERSEDED_CANARY');
    expect(JSON.stringify(player.confirmations())).toContain('FUTURE_SCENE_CANARY');
  });
  it.each([
    ['text', '<v-click>STEP_ONE</v-click> <v-click>FUTURE_STEP_CANARY</v-click>'],
    [
      'diagram',
      '<svg viewBox="0 0 100 40"><g data-build><g><text>STEP_ONE</text></g><g><text>FUTURE_STEP_CANARY</text></g></g></svg>',
    ],
  ])('sends confirmed %s steps only after iframe and recorder settlement', async (_, steps) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(960);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(640);
    const deck = [
      '# FIRST_ONLY',
      '',
      '{% if active %}SLIDE_ACTIVE_ONLY{% else %}SLIDE_INACTIVE_CANARY{% endif %}',
      '',
      steps,
      '',
      '<!-- notes: SLIDE_NOTES_CANARY -->',
      '',
      '--',
      '',
      '# VERTICAL_ONLY',
      '',
      '---',
      '',
      '# NEXT_HORIZONTAL_CANARY',
    ].join('\n');
    const player = playerFixture(currentScenario(deck, 'slides'));
    await vi.waitFor(() => {
      flushSync();
      expect(player.target.querySelector('iframe')).not.toBeNull();
    });
    expect(player.confirmations()).toHaveLength(0);
    expect(player.target.querySelector('iframe')!.srcdoc).not.toContain('SLIDE_NOTES_CANARY');
    expect(player.target.querySelector('iframe')!.srcdoc).not.toContain('class="notes"');
    player.target.querySelector('iframe')!.dispatchEvent(new Event('load'));
    const first = (await waitForConfirmation(player)).view;
    expect(first.kind).toBe('slides');
    if (first.kind !== 'slides') return;
    expect(first.bodyHtml).toContain('FIRST_ONLY');
    expect(first.bodyHtml).toContain('SLIDE_ACTIVE_ONLY');
    expect(JSON.stringify(first)).not.toMatch(
      /SLIDE_NOTES_CANARY|SLIDE_INACTIVE_CANARY|VERTICAL_ONLY|NEXT_HORIZONTAL_CANARY|PRESENTER_NOTES_CANARY/
    );
    expect(first.logicalWidthPx).toBe(960);
    expect(first.logicalHeightPx).toBe(640);
    expect(JSON.stringify(first)).not.toMatch(/STEP_ONE|FUTURE_STEP_CANARY/);
    const step = player.component.executePresenterCommand({
      kind: 'slides.navigate',
      sceneId: 'current',
      target: { horizontal: 0, vertical: 0, step: 1 },
    });
    flushSync();
    await vi.waitFor(() => expect(player.component.getAudienceCurrentView()).toBeNull());
    player.target.querySelector('iframe')!.dispatchEvent(new Event('load'));
    expect((await step).status).toBe('confirmed');
    await vi.waitFor(() =>
      expect(JSON.stringify(player.confirmations().at(-1)!.view)).toContain('STEP_ONE')
    );
    expect(JSON.stringify(player.confirmations().at(-1)!.view)).not.toMatch(
      /FUTURE_STEP_CANARY|SLIDE_NOTES_CANARY|NEXT_HORIZONTAL_CANARY/
    );
    const count = player.confirmations().length;
    const navigation = player.component.executePresenterCommand({
      kind: 'slides.navigate',
      sceneId: 'current',
      target: { horizontal: 0, vertical: 1 },
    });
    flushSync();
    await vi.waitFor(() => {
      flushSync();
      expect(player.component.getAudienceCurrentView()).toBeNull();
    });
    expect(player.confirmations()).toHaveLength(count);
    player.target.querySelector('iframe')!.dispatchEvent(new Event('load'));
    expect((await navigation).status).toBe('confirmed');
    await vi.waitFor(() => expect(player.confirmations().length).toBeGreaterThan(count));
    const second = player.confirmations().at(-1)!.view;
    expect(second.kind).toBe('slides');
    if (second.kind !== 'slides') return;
    expect(second.bodyHtml).toContain('VERTICAL_ONLY');
    expect(JSON.stringify(second)).not.toMatch(
      /FIRST_ONLY|SLIDE_ACTIVE_ONLY|SLIDE_INACTIVE_CANARY|SLIDE_NOTES_CANARY|NEXT_HORIZONTAL_CANARY|PRESENTER_NOTES_CANARY/
    );
  });
});

describe('real FacilitatedParticipant audience forwarding and current-view requests', () => {
  it('requires claim and exact opener/origin/scenario/run/nonce before forwarding the real Player cache', async () => {
    const fixture = runFixture();
    const postMessage = vi.fn<(value: unknown, origin: string) => void>();
    const opener = { closed: false, postMessage };
    let controllerOptions!: ParticipantBrowserControllerOptions;
    let projection: PlayerConfirmedProjection | null = null;
    let state: ParticipantProtocolState = {
      connection: 'ready',
      presenterInstanceId: null,
      lastHandledCommandId: 0,
      lastConfirmedCommandId: 0,
      facilitatedRevision: 0,
      modeStateRevision: 0,
      runFailed: false,
      commandInFlight: false,
      lastHeartbeatSequence: 0,
    };
    const controller: ParticipantBrowserController = {
      start: () => {
        controllerOptions.onStateChange?.(state);
        return true;
      },
      stop: vi.fn(),
      getState: () => state,
      getProjection: () => projection,
      observeConfirmedProjection: (value) => {
        projection = value;
        return true;
      },
    };
    const nonce = '33333333-3333-4333-8333-333333333333';
    const services: NonNullable<ParticipantProps['services']> = {
      parseLaunch: () => ({ version: 1, ticketId: '44444444-4444-4444-8444-444444444444' }),
      consumeLaunch: () => ({
        status: 'ok',
        ticket: {
          format: PRESENTER_LAUNCH_TICKET_FORMAT,
          v: 1,
          scenarioId: id,
          runId,
          binding,
          sessionNonce: nonce,
          expectedOrigin: window.location.origin,
          createdAt: binding.scenarioModified,
          expiresAt: '2026-09-09T00:00:00.000Z',
        },
      }),
      bindReload: () => true,
      loadScenario: () => currentScenario('FORWARDED_CURRENT_ONLY'),
      bindingForScenario: async () => binding,
      resolveRun: async () => fixture.usable,
      openPersistence: () => ({ status: 'ok', persistence: fixture.persistence }),
      openModeState: () => ({ status: 'ok', controller: fixture.mode }),
      openRecorder: async () => ({ status: 'ok', recorder: fixture.recorder }),
      createController: (options: ParticipantBrowserControllerOptions) => {
        controllerOptions = options;
        return controller;
      },
      createInstanceId: () => '55555555-5555-4555-8555-555555555555',
    };
    const lifecycle = {
      visibilityState: 'visible',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(ParticipantComponent, {
      target,
      props: {
        services,
        environment: {
          search: '?launch=1&ticket=fixture',
          origin: window.location.origin,
          opener,
          messageTarget: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
          lifecycleTarget: lifecycle,
          visibilityTarget: lifecycle,
          history: { replaceState: vi.fn() },
          localStorage,
          sessionStorage,
        },
      },
    });
    mounts.push({ component, target });
    flushSync();
    await vi.waitFor(() => expect(controllerOptions).toBeTruthy());
    expect(postMessage).not.toHaveBeenCalled();
    expect(fixture.commit).not.toHaveBeenCalled();
    state = {
      ...state,
      connection: 'claimed',
      presenterInstanceId: '66666666-6666-4666-8666-666666666666',
    };
    controllerOptions.onStateChange?.(state);
    controllerOptions.onClaimed?.();
    flushSync();
    const confirmed = () =>
      postMessage.mock.calls
        .map(([value]) => value as Record<string, unknown>)
        .filter((value) => value.format === AUDIENCE_LOCAL_FORMAT && value.event === 'confirmed');
    await vi.waitFor(() => {
      flushSync();
      expect(confirmed().length).toBeGreaterThan(0);
    });
    expect(JSON.stringify(confirmed())).toContain('FORWARDED_CURRENT_ONLY');
    expect(JSON.stringify(confirmed())).not.toMatch(/PRESENTER_NOTES_CANARY|FUTURE_SCENE_CANARY/);
    const request = { format: AUDIENCE_LOCAL_REQUEST, scenarioId: id, runId, nonce };
    const dispatch = (
      data: unknown = request,
      source: Window | null = opener as unknown as Window,
      origin = window.location.origin
    ) => window.dispatchEvent(new MessageEvent('message', { data, source, origin }));
    const count = postMessage.mock.calls.length;
    dispatch(request, null);
    dispatch(request, opener as unknown as Window, 'https://other.invalid');
    dispatch({ ...request, scenarioId: 'wrong' });
    dispatch({ ...request, runId: 'wrong' });
    dispatch({ ...request, nonce: 'wrong' });
    dispatch({ ...request, extra: true });
    expect(postMessage).toHaveBeenCalledTimes(count);
    const previous = confirmed().at(-1);
    dispatch();
    expect(postMessage).toHaveBeenCalledTimes(count + 1);
    expect(confirmed().at(-1)).toEqual(previous);
    state = { ...state, connection: 'closed' };
    controllerOptions.onStateChange?.(state);
    flushSync();
    const stoppedCount = postMessage.mock.calls.length;
    dispatch();
    expect(postMessage).toHaveBeenCalledTimes(stoppedCount);
  });
});

describe('audience observation failure isolation and empty results', () => {
  it.each(['throwing', 'asynchronous', 'missing'] as const)(
    'denies %s observation without changing actual local Player output',
    async (failure) => {
      if (failure === 'throwing') {
        vi.spyOn(surfaceModule, 'validateAudienceHtml').mockImplementationOnce(() => {
          throw new Error('fixture observation failure');
        });
      } else {
        const original = markupModule.renderMarkup;
        vi.spyOn(markupModule, 'renderMarkup').mockImplementation(
          (engine, content, context, choices, observer) =>
            original(
              engine,
              content,
              context,
              choices,
              failure === 'missing'
                ? undefined
                : (raw, supported) => {
                    queueMicrotask(() => {
                      observer?.(raw, supported);
                    });
                  }
            )
        );
      }
      const player = playerFixture(currentScenario('Visible local output unchanged'));
      expect((await waitForConfirmation(player)).view).toEqual({
        version: 1,
        kind: 'unavailable',
        reason: 'unsupported',
      });
      expect(player.target.textContent).toContain('Visible local output unchanged');
      await Promise.resolve();
      expect(player.confirmations().at(-1)!.view.kind).toBe('unavailable');
    }
  );
  it('observes empty materialization and admits only the actual empty current body', async () => {
    const player = playerFixture(
      currentScenario('{% if active %}{% else %}INACTIVE_EMPTY_CANARY{% endif %}')
    );
    const { view } = await waitForConfirmation(player);
    expect(view.kind).toBe('decision');
    if (view.kind === 'decision') expect(view.bodyHtml).toBe('');
    expect(JSON.stringify(view)).not.toContain('INACTIVE_EMPTY_CANARY');
  });
  it.each(['Body %}', 'Body }}', '{% if missing %}Unknown{% endif %}'])(
    'denies unsupported preprocessing on the exact native path for %s',
    (content) => {
      const observer = vi.fn();
      expect(renderContent(content, evalContext, observer)).toBe(
        renderContent(content, evalContext)
      );
      expect(observer.mock.calls[0][1]).toBe(false);
    }
  );
});

describe('start-of-input incomplete interpolation observation', () => {
  it.each([
    ['{{ answerXX', false],
    ['{{ answer }}', true],
    ['Body {{ answerXX', false],
  ] as const)(
    'keeps native output identical while admitting only genuinely closed interpolation: %s',
    (content, supported) => {
      const context = { vars: { answer: 'SYNTHETIC_VISIBLE' } };
      const unobserved = renderContent(content, context);
      const observer = vi.fn<(raw: string, supported: boolean) => void>();
      const observed = renderContent(content, context, observer);
      expect(observed).toBe(unobserved);
      expect(observer).toHaveBeenCalledTimes(1);
      expect(observer.mock.calls[0][1]).toBe(supported);
      expect(surfaceModule.validateAudienceHtml(observer.mock.calls[0][0], true)).not.toBeNull();
      if (content.startsWith('{{')) expect(observed).toBe('<p>SYNTHETIC_VISIBLE</p>\n');
      else expect(observed).toContain('Body {{ answerXX');
    }
  );
  it.each([
    ['{{ answerXX', false],
    ['{{ answer }}', true],
    ['Body {{ answerXX', false],
  ] as const)(
    'uses actual settled Player evidence without changing legacy compatibility output: %s',
    async (content, supported) => {
      const value = currentScenario(content);
      const answer = value.variables!.find((variable) => variable.id === 'answer')!;
      answer.initial = 'SYNTHETIC_VISIBLE';
      const player = playerFixture(value);
      const { view } = await waitForConfirmation(player);
      expect(player.projections.length).toBeGreaterThan(0);
      expect(player.target.textContent).toContain(
        content.startsWith('{{') ? 'SYNTHETIC_VISIBLE' : 'Body {{ answerXX'
      );
      if (supported) {
        expect(view.kind).toBe('decision');
        if (view.kind === 'decision') expect(view.bodyHtml).toBe('<p>SYNTHETIC_VISIBLE</p>\n');
      } else {
        expect(view).toEqual({ version: 1, kind: 'unavailable', reason: 'unsupported' });
      }
    }
  );
});
