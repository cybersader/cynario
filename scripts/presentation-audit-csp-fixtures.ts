import type { FixtureJsdomModule } from './presentation-audit-jsdom-types';
import type { Scenario } from '../src/types/scenario';

export const RECOVERY_FIXTURE_ID = 'audit-entry-synthetic';
export const RECOVERY_FIXTURE_RUN = '11111111-1111-4111-8111-111111111111';
export const RECOVERY_CORRUPT_BODY = '{synthetic-corrupt-body';
export const RECOVERY_NOTES = 'SYNTHETIC-NOTES-ONLY-IN-BUNDLE';
export const VISUAL_PDF_NOTE = 'Ask who is keeping the intake register.';
export const RECOVERY_FORMAT = 'cynario-presentation-audit/1';
export const RECOVERY_MAX_BYTES = 16 * 1024 * 1024;
export const RECOVERY_FIXTURE_PIPE_MAX_BYTES = 2 * 1024 * 1024;
export const RECOVERY_VARIANTS = [
  'matching-four',
  'matching-six',
  'missing-six',
  'corrupt-six',
  'legacy-six',
] as const;
export type RecoveryVariant = (typeof RECOVERY_VARIANTS)[number];
export type RecoveryArtifact =
  | 'selection'
  | 'events'
  | 'play'
  | 'mode'
  | 'timer'
  | 'lineage'
  | 'scenario';
export interface RecoveryFixture {
  variant: RecoveryVariant;
  scenarioId: string;
  runId: string;
  binding: unknown;
  eventCount: 4 | 6;
  occurrenceCount: 2 | 3;
  entries: Array<[string, string]>;
  artifactKeys: Record<RecoveryArtifact, string>;
}

const CREATED = '2026-09-09T10:00:00.000Z';

function syntheticScenario(): Scenario {
  return {
    id: RECOVERY_FIXTURE_ID,
    version: '3.0',
    startNodeId: 'opening',
    meta: { title: 'Synthetic existing-run recovery', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'opening',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Opening',
          content: 'Synthetic opening',
          sceneMode: 'decision',
          outputs: [{ id: 'out-1', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'ending',
        type: 'node',
        position: { x: 100, y: 0 },
        data: {
          title: 'Earlier ending',
          content: 'Synthetic ending',
          presenterNotes: RECOVERY_NOTES,
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'edge', source: 'opening', target: 'ending', sourceHandle: 'out-1' }],
  };
}

/** Controller-only fixture creation. Never imported into the built recovery page. */
async function generateFixtures(visual: boolean): Promise<RecoveryFixture[]> {
  const { JSDOM }: FixtureJsdomModule = await import('jsdom');
  const { webcrypto } = await import('node:crypto');
  // A separate child process owns these globals; the parent harness/browser never receives them.
  const dom = new JSDOM('', { url: 'https://cynario.test/scenarios/recovery' });
  for (const name of [
    'window',
    'document',
    'localStorage',
    'sessionStorage',
    'navigator',
    'Storage',
    'CustomEvent',
    'Event',
    'DOMException',
  ] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(dom.window, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: () => Promise.reject(new Error('RECOVERY_FIXTURE_NETWORK_FORBIDDEN')),
  });
  try {
    // The same canonical public writers used by the entry test run BEFORE page-entry guards.
    const storage = await import('../src/lib/storage');
    const runtime = await import('../src/lib/runtime/playLog');
    const presenter = await import('../src/lib/presentation/presenterSession');
    const events = await import('../src/lib/presentation/presentationEventLog');
    const projection = await import('../src/lib/presentation/decisionProjection');
    const mode = await import('../src/lib/presentation/presenterModeState');
    const lineage = await import('../src/lib/presentation/facilitationLineage');
    const fixtures: RecoveryFixture[] = [];
    for (const variant of RECOVERY_VARIANTS) {
      if (visual && variant !== 'matching-four') continue;
      localStorage.clear();
      sessionStorage.clear();
      const input = syntheticScenario();
      if (visual) {
        const { setSystemTime } = await import('bun:test');
        setSystemTime(new Date(CREATED)); // The fixture process exits before Chromium opens this record.
        input.meta.title = 'West wing intake drill';
        input.settings = { markup: { v: 1, engine: 'markdoc' } };
        input.nodes[0].data.title = 'Reception outage';
        input.nodes[1].data.presenterNotes = VISUAL_PDF_NOTE;
        input.nodes[0].data.content = 'Reception is offline. Please route intake to the west desk.';
        input.nodes[0].data.outputs![0].label = 'Route intake west';
        input.nodes[1].data.title = 'West wing handoff';
        input.nodes[1].data.sceneMode = 'slides';
        // Oversized natural dimensions, without viewBox: both colored corners must survive on paper.
        input.nodes[1].data.content = [
          'Follow the marked route to the paper intake desk.',
          '<svg width="2400" height="1440" role="img" aria-label="West wing floor plan">\n' +
            '<rect width="2400" height="1440" fill="#ebf4f5"/>\n' +
            '<rect width="160" height="160" fill="#bc32a0"/>\n' +
            '<rect x="2240" y="1280" width="160" height="160" fill="#16ac72"/>\n' +
            '<rect x="180" y="250" width="850" height="370" rx="24" fill="#fff"/>\n' +
            '<rect x="1370" y="820" width="850" height="370" rx="24" fill="#fff"/>\n' +
            '<path d="M610 620 V760 H1795 V795" fill="none" stroke="#456372" stroke-width="28"/>\n' +
            '<path d="M1735 745 L1795 820 L1855 745" fill="#456372"/>\n' +
            '<text x="280" y="475" font-size="100" fill="#1b3541">RECEPTION</text>\n' +
            '<text x="1470" y="1045" font-size="100" fill="#1b3541">WEST DESK</text>\n</svg>',
          '---',
          'UNSHOWN-SLIDE-493',
        ].join('\n\n');
      }
      const scenario = storage.saveScenario(input).scenario;
      const created = await presenter.createFacilitatedPresentationRun(scenario, {
        runId: RECOVERY_FIXTURE_RUN,
        timestamp: CREATED,
      });
      if (created.status !== 'created') throw new Error('RECOVERY_FIXTURE_CREATE');
      const start = runtime.startSession(scenario, { seed: 42 });
      const savedOpening = JSON.parse(JSON.stringify(start.log)) as typeof start.log;
      const playKey = presenter.facilitatedPlayStorageKey(scenario.id, RECOVERY_FIXTURE_RUN);
      localStorage.setItem(
        playKey,
        presenter.serializeFacilitatedPlay({
          ...created.facilitatedPlay,
          revision: 1,
          playLog: savedOpening,
        })
      );
      const opened = await events.openPresentationRecorder(scenario, RECOVERY_FIXTURE_RUN);
      if (opened.status !== 'ok') throw new Error('RECOVERY_FIXTURE_RECORDER');
      const recorder = opened.recorder;
      async function commit(log: typeof start.log, nodeIndex: number): Promise<void> {
        const node = scenario.nodes[nodeIndex];
        const route = events.presentationRouteIdentityFromPlayLog(log);
        if (route === null) throw new Error('RECOVERY_FIXTURE_ROUTE');
        const result = await recorder.commit({
          route,
          scene: events.sceneEnteredData(node),
          decision: projection.projectDecisionShown(
            node,
            (node.data.outputs ?? []).map((output) => ({
              outputId: output.id,
              control: 'choice' as const,
              visible: true,
              enabled: true,
              surface: 'scene-content' as const,
              placement: 'inline' as const,
            }))
          ),
          slide:
            node.data.sceneMode === 'slides'
              ? { sceneId: node.id, sceneMode: 'slides', position: { horizontal: 0, vertical: 0 } }
              : null,
          occurredAt: CREATED,
        });
        if (result.status !== 'appended') throw new Error('RECOVERY_FIXTURE_COMMIT');
      }
      await commit(savedOpening, 0);
      const ending = runtime.recordChoice(
        scenario,
        start,
        scenario.nodes[0].data.outputs![0],
        'SYNTHETIC-ANSWER'
      );
      await commit(ending.log, 1);
      const reopened = variant !== 'matching-four';
      if (reopened) {
        recorder.forceNextOccurrence();
        await commit(savedOpening, 0);
      }
      if (recorder.snapshot().events.length !== (reopened ? 6 : 4)) {
        throw new Error('RECOVERY_FIXTURE_EVENTS');
      }
      const scenarioKey = storage.savedScenarioStorageKey(scenario.id);
      if (!scenarioKey) throw new Error('RECOVERY_FIXTURE_SCENARIO_KEY');
      if (variant === 'legacy-six') {
        localStorage.removeItem(scenarioKey);
        localStorage.setItem(
          'cynario_scenarios',
          JSON.stringify([
            scenario,
            {
              ...scenario,
              id: 'unrelated-synthetic',
              meta: { ...scenario.meta, title: 'UNRELATED-LEGACY-CANARY' },
            },
          ])
        );
      } else if (variant === 'missing-six') localStorage.removeItem(scenarioKey);
      else if (variant === 'corrupt-six') localStorage.setItem(scenarioKey, RECOVERY_CORRUPT_BODY);
      localStorage.setItem('cynario_playlog_unrelated-synthetic', 'UNRELATED-PLAYER-CANARY');
      const entries: Array<[string, string]> = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)!;
        entries.push([key, localStorage.getItem(key)!]);
      }
      entries.sort(([a], [b]) => a.localeCompare(b));
      fixtures.push({
        variant,
        scenarioId: scenario.id,
        runId: RECOVERY_FIXTURE_RUN,
        binding: await events.presentationRunBinding(scenario),
        eventCount: reopened ? 6 : 4,
        occurrenceCount: reopened ? 3 : 2,
        entries,
        artifactKeys: {
          selection: presenter.presentationCurrentRunStorageKey(scenario.id),
          events: events.presentationRunStorageKey(scenario.id, RECOVERY_FIXTURE_RUN),
          play: playKey,
          mode: mode.presentationModeStateStorageKey(scenario.id, RECOVERY_FIXTURE_RUN),
          timer: presenter.presentationTimerStorageKey(scenario.id, RECOVERY_FIXTURE_RUN),
          lineage: lineage.facilitationAiLineageStorageKey(scenario.id, RECOVERY_FIXTURE_RUN),
          scenario: scenarioKey,
        },
      });
    }
    return fixtures;
  } finally {
    dom.window.close();
  }
}

// This is a bounded private pipe protocol, not a source of public diagnostic output.
if (import.meta.main) {
  const visual = process.argv[2] === '--visual-pdf-fixture';
  if (process.argv.length !== 3 || (!visual && process.argv[2] !== '--synthetic-fixtures'))
    process.exit(2);
  // Module/fixture diagnostics cannot enter the parent process's public stdout/stderr.
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) console[name] = () => {};
  void generateFixtures(visual)
    .then((fixtures) => {
      const text = JSON.stringify(fixtures);
      if (Buffer.byteLength(text, 'utf8') > RECOVERY_FIXTURE_PIPE_MAX_BYTES) process.exit(2);
      process.stdout.write(text, () => process.exit(0));
    })
    .catch(() => process.exit(2));
}
