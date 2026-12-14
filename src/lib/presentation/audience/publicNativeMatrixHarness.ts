// Test-only native matrix registration; never imported by application code.
import { webcrypto } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, afterEach, afterAll, describe, it, expect, vi } from 'vitest';
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { getNodeOutputs, type Scenario } from '@/types/scenario';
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

import ScenarioPlayer from '@/components/ScenarioPlayer.svelte';
import { updateSetting } from '@/stores/settingsStore';
import type { PlayLog } from '@/lib/runtime/playLog';
import type { AudienceLocalViewEvent } from './bridge';
import type {
  PlayerConfirmedProjection,
  PresenterCommand,
  PresenterCommandResult,
} from '../presenterProtocol';
import type { FacilitatedRunPersistence, UsablePresentationRunResult } from '../presenterSession';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  PRESENTATION_MODE_STATE_VERSION,
  type PresentationModeStateController,
} from '../presenterModeState';
import publicCandidate from '@/lib/publicTabletopScenario.json';
import { parseDeck } from '@/lib/slides/parseDeck';
import {
  PUBLIC_MATRIX_ROUTES,
  PUBLIC_MATRIX_GROUPS,
  PUBLIC_MATRIX_TARGETS,
  PUBLIC_MATRIX_TOPOLOGY,
  PUBLIC_MATRIX_DEFINITION_FINGERPRINT,
  assertPublicMatrixManifest,
  matrixFingerprint,
  matrixRequire,
  publicMatrixGroupTitle,
  publicMatrixCaseTitle,
  type PublicMatrixGroupId,
} from './publicNativeMatrixCases';
// Recover exact source props from Astro's diagnostic signature or native Svelte's signature.
type ImportedProps<Args extends readonly unknown[]> = Args extends [unknown, infer Props]
  ? Props
  : Args extends [infer Props]
    ? Props
    : never;
type PlayerProps = ImportedProps<Parameters<typeof ScenarioPlayer>>;
interface PlayerApi {
  getAudienceCurrentView(): AudienceLocalViewEvent | null;
  executePresenterCommand(command: PresenterCommand): Promise<PresenterCommandResult>;
}
// Only the diagnostic call shape changes; mounts still execute the imported components.
const PlayerComponent = ScenarioPlayer as unknown as Component<PlayerProps, PlayerApi>;

/** Compare the actual committed DOM, not a parallel Markdown renderer or audience getter. */
function nativeTreeFingerprint(root: ParentNode): string {
  let nodes = 0;
  function walk(node: Node, depth: number): unknown {
    if (++nodes > 4096 || depth > 32)
      throw new Error('Public native DOM exceeds the reviewed structural bound');
    if (node.nodeType === Node.COMMENT_NODE) return null; // Trusted Svelte boundary markers only; outgoing HTML permits no comments.
    if (node.nodeType === Node.TEXT_NODE) return ['text', node.textContent];
    if (!(node instanceof Element)) throw new Error('Unexpected native node kind');
    const tag = node.tagName.toLowerCase();
    const attributes =
      tag === 'a'
        ? []
        : [...node.attributes]
            .map((attribute) => [
              attribute.name,
              attribute.name === 'class'
                ? attribute.value.split(/\s+/).filter(Boolean).sort().join(' ')
                : attribute.value,
            ])
            .sort(([left], [right]) => left.localeCompare(right));
    return [
      tag === 'a' ? 'span' : tag,
      attributes,
      [...node.childNodes].map((child) => walk(child, depth + 1)).filter((child) => child !== null),
    ];
  }
  return matrixFingerprint(
    [...root.childNodes].map((node) => walk(node, 1)).filter((node) => node !== null)
  );
}
function matrixBody(html: string): HTMLTemplateElement {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template;
}

interface PublicMatrixResult {
  group: string;
  route: string;
  globalIndex: number;
  startedAt: number;
  completedAt: number;
  sourceFingerprint: string;
  definitionFingerprint: string;
  suiteFingerprint: string;
  surfaceCount: number;
  surfaceFingerprint: string;
  family: (typeof PUBLIC_MATRIX_ROUTES)[number]['family'];
  checkpoints: number;
  slides: number;
  decisions: number;
  vertical: number;
  invalidations: number;
  commands: number;
  elapsedMs: number;
}

let registered = false;
export function registerPublicNativeMatrixGroup(
  groupId: PublicMatrixGroupId,
  entryUrl: string
): void {
  matrixRequire(!registered, 'file-isolation-required');
  registered = true;
  assertPublicMatrixManifest();
  const group = PUBLIC_MATRIX_GROUPS.find((candidate) => candidate.id === groupId);
  matrixRequire(group, 'unknown-group');
  const directory = dirname(fileURLToPath(import.meta.url));
  const root = resolve(directory, '../../../..');
  matrixRequire(
    fileURLToPath(entryUrl) === resolve(directory, group.fileName),
    'entry-group-identity'
  );
  const sourceFilesFingerprint = () =>
    matrixFingerprint(
      PUBLIC_MATRIX_TARGETS.map((path) => [
        path,
        matrixFingerprint(readFileSync(resolve(root, path), 'utf8')),
      ])
    );
  const publicMatrixRoutes = PUBLIC_MATRIX_ROUTES;
  const publicMatrixScenario = publicCandidate as unknown as Scenario;
  const publicMatrixSourceFingerprint = matrixFingerprint(publicMatrixScenario);
  const publicMatrixResults: PublicMatrixResult[] = [];
  const publicMatrixObserved = new Set<string>();
  let suiteFingerprint = '';
  let groupStartedAt = 0;
  let cleanupFailed = false;
  const publicMatrixSurfaceKeys = new Set<string>();
  const publicMatrixDecks = new Map(
    publicMatrixScenario.nodes
      .filter((node) => node.data.sceneMode === 'slides')
      .map((node) => [node.id, parseDeck(node.data.content)])
  );
  for (const node of publicMatrixScenario.nodes) {
    const deck = publicMatrixDecks.get(node.id);
    if (!deck) publicMatrixSurfaceKeys.add(node.id + ':decision');
    else
      deck.slides.forEach((horizontal, h) =>
        horizontal.stack.forEach((_vertical, v) =>
          publicMatrixSurfaceKeys.add(node.id + ':' + h + ':' + v)
        )
      );
  }

  const topology = () => {
    const decks = [...publicMatrixDecks.values()];
    return {
      slideScenes: decks.length,
      decisionScenes: publicMatrixScenario.nodes.length - decks.length,
      horizontal: decks.reduce((sum, deck) => sum + deck.slides.length, 0),
      slideSurfaces: decks.reduce(
        (sum, deck) =>
          sum + deck.slides.reduce((count, horizontal) => count + horizontal.stack.length, 0),
        0
      ),
    };
  };
  function publicNextScene(sceneId: string, outputId: string): string {
    const edges = publicMatrixScenario.edges.filter(
      (edge) => edge.source === sceneId && edge.sourceHandle === outputId
    );
    expect(edges.length, 'Public selected output must have one native target').toBe(1);
    return edges[0].target;
  }
  async function publicNativeRecorder(index: number) {
    const native =
      await vi.importActual<typeof import('../presentationEventLog')>('../presentationEventLog');
    const exactBinding = await native.presentationRunBinding(publicMatrixScenario);
    vi.mocked(presentationRunBinding).mockResolvedValue(exactBinding);
    const exactRunId = '77777777-7777-4777-8777-' + String(index + 1).padStart(12, '0');
    const created = await native.createPresentationRun(publicMatrixScenario, {
      runId: exactRunId,
      timestamp: publicMatrixScenario.meta.modified,
    });
    if (created.status !== 'created')
      throw new Error('Public native run creation failed: ' + created.status);
    const opened = await native.openPresentationRecorder(publicMatrixScenario, exactRunId);
    if (opened.status !== 'ok')
      throw new Error('Public native recorder opening failed: ' + opened.status);
    let playLog: PlayLog | null = null,
      revision = 0;
    const persistence: FacilitatedRunPersistence = {
      read: () => (playLog ? { status: 'ok', log: playLog } : { status: 'none' }),
      save: (next) => {
        playLog = next;
        revision++;
        return true;
      },
      clear: () => {
        playLog = null;
        revision++;
      },
      snapshot: () => ({ status: 'durable', revision, reason: null }),
    };
    let modeEnvelope: Extract<UsablePresentationRunResult, { status: 'usable' }>['modeState'] = {
      format: PRESENTATION_MODE_STATE_FORMAT,
      v: PRESENTATION_MODE_STATE_VERSION,
      binding: exactBinding,
      runId: exactRunId,
      revision: 0,
      updatedAt: publicMatrixScenario.meta.modified,
      state: null,
    };
    const mode: PresentationModeStateController = {
      snapshot: () => ({ status: 'durable', value: structuredClone(modeEnvelope), reason: null }),
      set: (next) => {
        if (JSON.stringify(next) !== JSON.stringify(modeEnvelope.state))
          modeEnvelope = {
            ...modeEnvelope,
            state: structuredClone(next),
            revision: modeEnvelope.revision + 1,
          };
        return true;
      },
      clear: () => {
        if (modeEnvelope.state !== null)
          modeEnvelope = { ...modeEnvelope, state: null, revision: modeEnvelope.revision + 1 };
        return true;
      },
    };
    return { recorder: opened.recorder, persistence, mode, exactRunId, exactBinding };
  }

  function publicMatrixLog(text: string): void {
    process.stdout.write(text + '\n');
  }
  const id = '11111111-1111-4111-8111-111111111111',
    runId = '22222222-2222-4222-8222-222222222222';
  let scenario: Scenario;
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

  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    localStorage.clear();
    sessionStorage.clear();
    updateSetting('markupParser', 'legacy');
    updateSetting('participantComfort', { v: 1, enabled: false });
  });
  afterEach(() => {
    try {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      localStorage.clear();
      sessionStorage.clear();
      updateSetting('markupParser', 'legacy');
      updateSetting('participantComfort', { v: 1, enabled: false });
      window.history.replaceState(null, '', '/');
    } catch (error) {
      cleanupFailed = true;
      throw error;
    }
  });
  describe(publicMatrixGroupTitle(group.id), () => {
    beforeAll(() => {
      groupStartedAt = Date.now();
      assertPublicMatrixManifest();
      const actualFiles = readdirSync(directory)
        .filter((name) => /^publicNativeMatrix\.group\d+\.test\.ts$/.test(name))
        .sort();
      expect(actualFiles, 'public-native-default-discovery').toEqual(
        PUBLIC_MATRIX_GROUPS.map((candidate) => candidate.fileName).sort()
      );
      expect(topology(), 'The public Scenario must retain its mandatory topology').toEqual(
        PUBLIC_MATRIX_TOPOLOGY
      );
      expect(
        publicMatrixSurfaceKeys.size,
        'The public Scenario must retain all 71 structural surfaces'
      ).toBe(71);
      suiteFingerprint = sourceFilesFingerprint();
    });
    afterAll(() => {
      const ids = publicMatrixResults.map((result) => result.route).sort();
      expect(cleanupFailed, 'public-native-group-cleanup').toBe(false);
      expect(ids, 'No route may be silently omitted').toEqual(
        group.routes.map((route) => route.name).sort()
      );
      expect(new Set(ids).size, 'public-native-unique-successful-routes').toBe(group.routes.length);
      expect(publicMatrixResults.length, 'public-native-group-success-count').toBe(
        group.routes.length
      );
      const witness = publicMatrixResults.find((result) => result.route === group.witness);
      matrixRequire(witness, 'group-witness-missing');
      const unionFingerprint = matrixFingerprint([...publicMatrixSurfaceKeys].sort());
      expect(witness.surfaceCount, 'public-native-witness-count').toBe(71);
      expect(witness.surfaceFingerprint, 'public-native-witness-union').toBe(unionFingerprint);
      expect([...publicMatrixObserved].sort()).toEqual([...publicMatrixSurfaceKeys].sort());
      expect(topology(), 'The public Scenario must retain its mandatory topology').toEqual(
        PUBLIC_MATRIX_TOPOLOGY
      );
      expect(
        publicMatrixSurfaceKeys.size,
        'The public Scenario must retain all 71 structural surfaces'
      ).toBe(71);
      expect(
        matrixFingerprint(publicMatrixScenario),
        'Public source input must remain unchanged'
      ).toBe(publicMatrixSourceFingerprint);
      expect(sourceFilesFingerprint(), 'public-native-suite-source-freeze').toBe(suiteFingerprint);
      const totals = publicMatrixResults.reduce(
        (sum, result) => ({
          checkpoints: sum.checkpoints + result.checkpoints,
          slides: sum.slides + result.slides,
          decisions: sum.decisions + result.decisions,
          vertical: sum.vertical + result.vertical,
          invalidations: sum.invalidations + result.invalidations,
          commands: sum.commands + result.commands,
        }),
        { checkpoints: 0, slides: 0, decisions: 0, vertical: 0, invalidations: 0, commands: 0 }
      );
      publicMatrixLog(
        'PUBLIC_NATIVE_GROUP ' +
          JSON.stringify({
            group: group.id,
            routes: ids,
            successful: publicMatrixResults.length,
            ...totals,
            shape: topology(),
            sourceStructuralCheckpoints: publicMatrixSurfaceKeys.size,
            uniqueNativeCheckpoints: publicMatrixObserved.size,
            unionFingerprint,
            witness: {
              route: witness.route,
              surfaceCount: witness.surfaceCount,
              surfaceFingerprint: witness.surfaceFingerprint,
            },
            sourceFingerprint: publicMatrixSourceFingerprint,
            definitionFingerprint: PUBLIC_MATRIX_DEFINITION_FINGERPRINT,
            suiteFingerprint,
            startedAt: groupStartedAt,
            completedAt: Date.now(),
          })
      );
    });
    group.routes.forEach((route) => {
      const index = route.globalIndex;
      it(
        publicMatrixCaseTitle(route),
        async () => {
          expect(publicMatrixRoutes.length).toBe(119);
          expect(
            publicMatrixRoutes.filter((candidate) => candidate.family === 'setup').length
          ).toBe(54);
          expect(
            publicMatrixRoutes.filter((candidate) => candidate.family === 'posture').length
          ).toBe(45);
          expect(
            publicMatrixRoutes.filter((candidate) => candidate.family === 'history').length
          ).toBe(20);
          const started = performance.now();
          const result: PublicMatrixResult = {
            group: group.id,
            route: route.name,
            globalIndex: index,
            startedAt: Date.now(),
            completedAt: 0,
            sourceFingerprint: publicMatrixSourceFingerprint,
            definitionFingerprint: PUBLIC_MATRIX_DEFINITION_FINGERPRINT,
            suiteFingerprint,
            surfaceCount: 0,
            surfaceFingerprint: '',
            family: route.family,
            checkpoints: 0,
            slides: 0,
            decisions: 0,
            vertical: 0,
            invalidations: 0,
            commands: 0,
            elapsedMs: 0,
          };
          const selected = new Set<string>(),
            visitedScenes = new Set<string>(),
            visitedSurfaces = new Set<string>();
          const requested = new Set(route.outputs);
          const geometryDescriptors = ['clientWidth', 'clientHeight'].map(
            (property) =>
              [property, Object.getOwnPropertyDescriptor(HTMLElement.prototype, property)] as const
          );
          const target = document.createElement('div');
          let component: PlayerApi | undefined;
          let geometryRestorationFailure: string | null = null;
          try {
            Object.defineProperties(HTMLElement.prototype, {
              clientWidth: {
                configurable: true,
                enumerable: geometryDescriptors[0][1]?.enumerable ?? true,
                get: () => 960,
              },
              clientHeight: {
                configurable: true,
                enumerable: geometryDescriptors[1][1]?.enumerable ?? true,
                get: () => 640,
              },
            });
            const networkAttempt = vi.fn(() => {
              throw new Error('Network access is forbidden in the public native matrix');
            });
            vi.stubGlobal('fetch', networkAttempt);
            vi.stubGlobal(
              'WebSocket',
              class {
                constructor() {
                  networkAttempt();
                }
              }
            );
            const fixture = await publicNativeRecorder(index);
            document.body.append(target);
            window.history.replaceState(null, '', '/player?id=' + publicMatrixScenario.id);
            const state: {
              sceneId: string | null;
              projection: PlayerConfirmedProjection | null;
              audience: Extract<AudienceLocalViewEvent, { event: 'confirmed' }> | null;
              rejection: string | null;
            } = { sceneId: null, projection: null, audience: null, rejection: null };
            component = mount(PlayerComponent, {
              target,
              props: {
                liveScenario: publicMatrixScenario,
                interactionMode: 'presenter-controlled',
                runPersistence: fixture.persistence,
                presentationRecorder: fixture.recorder,
                facilitatedModeState: fixture.mode,
                onNodeChange: (sceneId: string) => {
                  state.sceneId = sceneId;
                },
                onConfirmedProjection: (projection: PlayerConfirmedProjection) => {
                  state.projection = projection;
                },
                onAudienceView: (event: AudienceLocalViewEvent) => {
                  if (event.event === 'invalidated') {
                    result.invalidations++;
                    state.audience = null;
                  } else state.audience = event;
                },
              },
            });
            const player = component;
            flushSync();
            async function settled(expectedSceneId: string) {
              const deadline = performance.now() + 2500;
              let dispatchedLoad = false;
              while (performance.now() < deadline) {
                await tick();
                flushSync();
                if (state.rejection)
                  throw new Error(
                    'Native command rejected at ' + expectedSceneId + ': ' + state.rejection
                  );
                if (
                  state.audience &&
                  state.projection?.sceneId === expectedSceneId &&
                  state.sceneId === expectedSceneId
                )
                  return { event: state.audience, projection: state.projection };
                const frame = target.querySelector<HTMLIFrameElement>('iframe');
                if (!dispatchedLoad && state.sceneId === expectedSceneId && frame) {
                  expect(
                    state.audience === null,
                    'Slides must be pending before native iframe load settlement'
                  ).toBe(true);
                  frame.dispatchEvent(new Event('load'));
                  dispatchedLoad = true;
                }
                await new Promise<void>((resolve) => setTimeout(resolve, 0));
              }
              throw new Error(
                'Native settlement deadline at ' + expectedSceneId + ', load=' + dispatchedLoad
              );
            }
            async function command(value: PresenterCommand, expectedSceneId: string) {
              if (++result.commands > 128)
                throw new Error('Public route exceeded fixed command bound');
              const previousInvalidations = result.invalidations;
              const pending = player.executePresenterCommand(value).then((outcome) => {
                if (outcome.status === 'rejected') state.rejection = outcome.reason;
                return outcome;
              });
              flushSync();
              expect(
                result.invalidations > previousInvalidations,
                'A native command must invalidate audience evidence'
              ).toBe(true);
              expect(
                state.audience === null && player.getAudienceCurrentView() === null,
                'Pending command must clear usable audience evidence'
              ).toBe(true);
              const confirmed = await settled(expectedSceneId);
              const outcome = await pending;
              expect(outcome.status).toBe('confirmed');
              return confirmed;
            }
            try {
              let confirmed = await settled(publicMatrixScenario.startNodeId!);
              for (let checkpoint = 0; checkpoint < 129; checkpoint++) {
                const { projection, event } = confirmed;
                const node = publicMatrixScenario.nodes.find(
                  (candidate) => candidate.id === projection.sceneId
                );
                if (!node) throw new Error('Native projection selected an unknown public Scene');
                visitedScenes.add(node.id);
                expect(visitedScenes.size <= 64, 'Fixed public Scene bound').toBe(true);
                const view = event.view;
                expect(view.kind, route.name + '/' + node.id + ' must be shareable').toBe(
                  node.data.sceneMode
                );
                if (view.kind === 'unavailable') throw new Error('Unavailable public surface');
                expect(projection.persistence.status).toBe('durable');
                expect(projection.presentationEvents.incomplete).toBe(false);
                expect(projection.presentationEvents.count).toBe(
                  fixture.recorder.snapshot().events.length
                );
                const main = target.querySelector<HTMLElement>('[data-scenario-player-content]');
                if (!main) throw new Error('Native Player content root missing');
                const nativeTitle = main
                  .querySelector(':scope > div:first-child > h2')
                  ?.textContent?.trim();
                expect(matrixFingerprint(view.sceneTitle), 'Full native title equality').toBe(
                  matrixFingerprint(nativeTitle)
                );
                let nativeBody: Element;
                let key: string;
                let adapter: Extract<
                  NonNullable<PlayerConfirmedProjection['modeAdapter']>,
                  { mode: 'slides' }
                > | null = null;
                const noteTexts: string[] = [];
                if (view.kind === 'slides') {
                  result.slides++;
                  const candidate = projection.modeAdapter;
                  if (!candidate || candidate.mode !== 'slides' || candidate.status !== 'available')
                    throw new Error('Native Slides adapter unavailable');
                  adapter = candidate;
                  key =
                    node.id + ':' + adapter.position.horizontal + ':' + adapter.position.vertical;
                  if (adapter.position.vertical > 0) result.vertical++;
                  const frame = main.querySelector<HTMLIFrameElement>('iframe');
                  if (!frame) throw new Error('Native selected iframe missing');
                  const bodyStart = frame.srcdoc.indexOf('<body>'),
                    bodyEnd = frame.srcdoc.lastIndexOf('<script>');
                  if (bodyStart < 0 || bodyEnd <= bodyStart + '<body>'.length)
                    throw new Error('Native iframe document structure changed');
                  // Parse the same controlled native body, without allocating a new HTML document.
                  const rendered = matrixBody(
                    frame.srcdoc.slice(bodyStart + '<body>'.length, bodyEnd)
                  );
                  const bodies = rendered.content.querySelectorAll('[data-slide-content]');
                  expect(bodies.length, 'Native iframe must contain only one current surface').toBe(
                    1
                  );
                  nativeBody = bodies[0];
                  for (const note of nativeBody.querySelectorAll('aside.notes')) {
                    noteTexts.push(note.textContent ?? '');
                    note.remove();
                  }
                  expect(view.logicalWidthPx).toBe(frame.clientWidth);
                  expect(view.logicalHeightPx).toBe(frame.clientHeight);
                  const authored = publicMatrixDecks.get(node.id)!;
                  expect(adapter.total).toBe(
                    authored.slides.reduce((sum, horizontal) => sum + horizontal.stack.length, 0)
                  );
                  expect(view.theme).toBe(authored.head.theme ?? 'black');
                  expect(Object.keys(view).sort().join(',')).toBe(
                    'bodyHtml,kind,logicalHeightPx,logicalWidthPx,sceneTitle,theme,version'
                  );
                } else {
                  result.decisions++;
                  key = node.id + ':decision';
                  const contentHost = main.children[1];
                  expect(
                    contentHost.children.length,
                    'Actual native Markdown content wrapper'
                  ).toBe(1);
                  nativeBody = contentHost.children[0];
                  const buttons = [
                    ...main.querySelectorAll<HTMLButtonElement>(
                      '[data-decision-choice-band] button'
                    ),
                  ];
                  const nativeLabels = buttons.map(
                    (button) => button.querySelector(':scope > span')?.textContent ?? ''
                  );
                  expect(
                    matrixFingerprint(view.choices.map((choice) => choice.label)),
                    'Full displayed native label equality'
                  ).toBe(matrixFingerprint(nativeLabels));
                  expect(
                    matrixFingerprint(view.choices),
                    'Native gate availability must not be confused with presenter-control locking'
                  ).toBe(
                    matrixFingerprint(
                      projection.choices.map((choice) => ({
                        label: choice.label,
                        availability: choice.enabled ? 'available' : 'unavailable',
                      }))
                    )
                  );
                  expect(Object.keys(view).sort().join(',')).toBe(
                    'bodyHtml,choices,kind,sceneTitle,version'
                  );
                }
                expect(
                  publicMatrixSurfaceKeys.has(key),
                  'Observed H/V must exist in authored native topology'
                ).toBe(true);
                expect(
                  visitedSurfaces.has(key),
                  'No surface may be checked twice instead of navigating'
                ).toBe(false);
                visitedSurfaces.add(key);
                publicMatrixObserved.add(key);
                result.checkpoints++;
                const outgoing = matrixBody(view.bodyHtml);
                expect(
                  nativeTreeFingerprint(outgoing.content),
                  'Actual native current-content structural equality at ' + node.id
                ).toBe(nativeTreeFingerprint(nativeBody));
                expect(
                  outgoing.content.querySelector(
                    'aside.notes,script,iframe,a,[data-slide-content],[data-slide-scroll],[inert]'
                  ) === null,
                  'No notes/runtime/interactive wrapper can enter the DTO'
                ).toBe(true);
                const nativeText = nativeBody.textContent ?? '',
                  outgoingText = outgoing.content.textContent ?? '';
                expect(
                  outgoingText.includes('{%') || outgoingText.includes('{{'),
                  'No unresolved conditional or source-binding tokens'
                ).toBe(false);
                for (const note of [node.data.presenterNotes ?? '', ...noteTexts])
                  if (note.length >= 20 && !nativeText.includes(note))
                    expect(outgoingText.includes(note), 'Excluded native note content').toBe(false);
                const deck = publicMatrixDecks.get(node.id);
                if (deck && adapter?.status === 'available') {
                  const position = adapter.position;
                  deck.slides.forEach((horizontal, h) =>
                    horizontal.stack.forEach((surface, v) => {
                      if (h === position.horizontal && v === position.vertical) return;
                      const heading = /^#{1,6} (.+)$/m.exec(surface.content)?.[1];
                      if (heading && !/[<{]/.test(heading) && !nativeText.includes(heading))
                        expect(
                          outgoingText.includes(heading),
                          'No other H/V heading enters current content'
                        ).toBe(false);
                    })
                  );
                }
                const serialized = JSON.stringify(view);
                for (const localId of [
                  publicMatrixScenario.id,
                  fixture.exactRunId,
                  fixture.exactBinding.contentFingerprint,
                  ...publicMatrixScenario.nodes
                    .map((candidate) => candidate.id)
                    .filter((candidate) => /^[0-9a-f]{8}-/i.test(candidate)),
                ])
                  expect(
                    serialized.includes(localId),
                    'No local identity/provenance enters current view'
                  ).toBe(false);
                expect(networkAttempt).not.toHaveBeenCalled();
                const outputs = getNodeOutputs(node);
                if (outputs.length === 0) {
                  expect(projection.completion.complete).toBe(true);
                  expect(node.id).toBe('ending');
                  expect(
                    [...requested].every((output) => selected.has(output)),
                    'Every planned branch must actually execute'
                  ).toBe(true);
                  break;
                }
                if (view.kind === 'slides') {
                  if (!adapter || adapter.status !== 'available')
                    throw new Error('Slides adapter changed during native check');
                  if (adapter.next)
                    confirmed = await command(
                      { kind: 'slides.navigate', sceneId: node.id, target: { ...adapter.next } },
                      node.id
                    );
                  else {
                    if (!adapter.exit?.enabled) throw new Error('Native Slides exit unavailable');
                    selected.add(adapter.exit.outputId);
                    confirmed = await command(
                      { kind: 'slides.exit', sceneId: node.id, outputId: adapter.exit.outputId },
                      publicNextScene(node.id, adapter.exit.outputId)
                    );
                  }
                } else {
                  const planned = outputs.filter((output) => requested.has(output.id));
                  expect(planned.length <= 1).toBe(true);
                  const choice = planned.length
                    ? projection.choices.find(
                        (choice) => choice.outputId === planned[0].id && choice.enabled
                      )
                    : projection.choices.find((choice) => choice.enabled);
                  if (!choice) throw new Error('Requested native choice unavailable at ' + node.id);
                  selected.add(choice.outputId);
                  confirmed = await command(
                    { kind: 'choose', outputId: choice.outputId },
                    publicNextScene(node.id, choice.outputId)
                  );
                }
              }
              expect(
                state.projection?.completion.complete,
                'Route must reach native completion within fixed bounds'
              ).toBe(true);
              result.elapsedMs = Math.round(performance.now() - started);
            } catch (error) {
              publicMatrixLog(
                'PUBLIC_NATIVE_FAILURE ' +
                  JSON.stringify({
                    route: route.name,
                    scene: state.sceneId,
                    checkpoints: result.checkpoints,
                    commands: result.commands,
                  })
              );
              throw error;
            }
          } finally {
            try {
              if (component) {
                await unmount(component);
                expect(
                  target.querySelector('iframe') === null,
                  'Native unmount must remove the selected iframe from the mount target'
                ).toBe(true);
                expect(
                  component.getAudienceCurrentView() === null,
                  'Native unmount must invalidate the cached audience authority'
                ).toBe(true);
              }
            } finally {
              try {
                target.remove();
                localStorage.clear();
                sessionStorage.clear();
              } finally {
                for (const [property, descriptor] of geometryDescriptors) {
                  try {
                    if (descriptor)
                      Object.defineProperty(HTMLElement.prototype, property, descriptor);
                    else if (!Reflect.deleteProperty(HTMLElement.prototype, property))
                      geometryRestorationFailure ??=
                        'Could not restore inherited native geometry: ' + property;
                  } catch {
                    geometryRestorationFailure ??=
                      'Could not restore inherited native geometry: ' + property;
                  }
                }
                expect(
                  matrixFingerprint(publicMatrixScenario),
                  'Public Scenario mutation is forbidden'
                ).toBe(publicMatrixSourceFingerprint);
              }
            }
          }
          // A pending exception keeps propagating; restoration must not replace it.
          if (geometryRestorationFailure !== null) throw new Error(geometryRestorationFailure);
          result.elapsedMs = Math.round(performance.now() - started);
          result.surfaceCount = visitedSurfaces.size;
          result.surfaceFingerprint = matrixFingerprint([...visitedSurfaces].sort());
          if (route.name === group.witness) {
            expect([...visitedSurfaces].sort(), 'public-native-actual-witness-union').toEqual(
              [...publicMatrixSurfaceKeys].sort()
            );
            expect(result.surfaceCount, 'public-native-actual-witness-count').toBe(71);
          }
          result.completedAt = Date.now();
          publicMatrixResults.push(result);
          publicMatrixLog('PUBLIC_NATIVE_ROUTE ' + JSON.stringify(result));
        },
        12000
      );
    });
  });
}
