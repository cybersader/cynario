import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type { AuditReport, AuditReportAudience } from '@/lib/presentation/presentationAuditReport';
import type { RunExportV1, RunReport, RunTypedDetails } from './runExport';

/**
 * Synthetic fixture only. One presented run that records every kind of field the PlayLog, the
 * presentation event log, the timer and the Scenario can hold, so each can be traced to the readable
 * report, the run data (JSON) and the spreadsheet (CSV).
 */
const ID = 'run-export-synthetic';
const RUN = '40000000-0000-4000-8000-000000000004';
const START = Date.parse('2026-10-05T14:00:00.000Z');
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
const NOW = '2026-10-05T15:00:00.000Z';
const SECRETS = {
  notes: 'SECRET-FACILITATOR-NOTE',
  perspective: 'SECRET-PERSPECTIVE-CONTEXT',
  guidance: 'SECRET-AI-GUIDANCE',
  slideNote: 'SECRET-SPEAKER-NOTE',
  support: 'SECRET-SUPPORT-DOCUMENT',
  unshownOption: 'SECRET-UNSHOWN-OPTION',
  unshownScene: 'SECRET-UNSHOWN-SCENE',
  typed: 'SECRET-TYPED-ANSWER',
  description: 'SECRET-SCENARIO-DESCRIPTION',
  author: 'SECRET-SCENARIO-AUTHOR',
  variableDescription: 'SECRET-VARIABLE-DESCRIPTION',
};
const DETAILS: RunTypedDetails = {
  facilitator: 'Sample Facilitator',
  participantCount: 3,
  participantRoles: ['Front desk lead', 'IT on call', 'Clinic manager'],
};

/** The author-set Scenario version on the fixture; one test clears it to check the fallback. */
let fixtureVersion: string | undefined = '1.2';

function fixture(): Scenario {
  return {
    id: ID,
    version: '3.0',
    startNodeId: 'alert',
    meta: {
      title: 'Synthetic clinic outage drill',
      description: SECRETS.description,
      author: SECRETS.author,
      ...(fixtureVersion === undefined ? {} : { contentVersion: fixtureVersion }),
      tags: ['synthetic', 'tabletop'],
      created: '2026-09-01T09:00:00.000Z',
      modified: '2026-09-28T16:30:00.000Z',
    },
    settings: { markup: { v: 1, engine: 'markdoc' } },
    variables: [
      {
        id: 'containment',
        label: 'Containment',
        type: 'number',
        initial: 0,
        description: SECRETS.variableDescription,
      },
      { id: 'owner', label: 'Call owner', type: 'string', initial: '' },
      { id: 'restore_roll', label: 'Restore roll', type: 'number', initial: 0 },
      { id: 'paid', label: 'Ransom paid', type: 'boolean', initial: false },
    ],
    outcomeRules: [
      {
        id: 'ready',
        when: { '>=': [{ var: 'containment' }, 3] },
        ending: 'Contained with paper fallback',
        scoreBand: 'Ready',
        feedback: 'The team isolated early.',
      },
      { id: 'else', ending: 'Extended outage', scoreBand: 'Needs practice' },
    ],
    facilitation: {
      v: 1,
      supportDocuments: [
        {
          id: '0a6f1c52-3b7e-4c1d-9e55-1d2f3a4b5c6d',
          title: 'Downtime procedure',
          content: `**Owner:** clinic manager\n\n1. ${SECRETS.support}\n2. Paper intake`,
        },
      ],
    },
    nodes: [
      {
        id: 'alert',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Overnight alert',
          content: 'The imaging server is **locked**.\n\n- 6 patients booked\n\nWhat first?',
          sceneMode: 'decision',
          presenterNotes: `**Ask:** ${SECRETS.notes}`,
          perspectiveContext: SECRETS.perspective,
          aiGuidance: SECRETS.guidance,
          outputs: [
            { id: 'isolate', type: 'button', label: 'Isolate the server now' },
            { id: 'hidden', type: 'button', label: SECRETS.unshownOption },
          ],
        },
      },
      {
        id: 'scope',
        type: 'info',
        position: { x: 1, y: 0 },
        data: {
          title: 'Scope the damage',
          content: `# What we know\n\nServer locked\n\n---\n\n# Unknowns part one\n\n--\n\n# Unknowns part two\n\n<!-- notes: ${SECRETS.slideNote} -->\n\n---\n\n# Who needs to hear`,
          sceneMode: 'slides',
          outputs: [{ id: 'next', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'owner',
        type: 'decision',
        position: { x: 2, y: 0 },
        data: {
          title: 'Who owns the call',
          content: 'Type who owns the call.',
          sceneMode: 'decision',
          logic: {
            onExit: [
              { type: 'capture', var: 'owner', from: 'eventValue' },
              { type: 'roll', var: 'restore_roll', min: 1, max: 6, id: 'restore-roll' },
            ],
          },
          outputs: [{ id: 'typed', type: 'text', label: 'Answer', input: { var: 'owner' } }],
        },
      },
      {
        id: 'reopen',
        type: 'outcome',
        position: { x: 3, y: 0 },
        data: {
          title: 'Clinic reopens on paper',
          content: 'Imaging restarts at **11:40**.',
          sceneMode: 'decision',
          outputs: [],
          outcome: { type: 'success', score: 80 },
        },
      },
      {
        id: 'stalled',
        type: 'outcome',
        position: { x: 3, y: 1 },
        data: {
          title: 'Negotiation stalls',
          content: SECRETS.unshownScene,
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [
      {
        id: 'e1',
        source: 'alert',
        sourceHandle: 'isolate',
        target: 'scope',
        data: { logic: { onChoice: [{ type: 'inc', var: 'containment', value: 3 }] } },
      },
      { id: 'e1b', source: 'alert', sourceHandle: 'hidden', target: 'stalled' },
      { id: 'e2', source: 'scope', sourceHandle: 'next', target: 'owner' },
      { id: 'e3', source: 'owner', sourceHandle: 'typed', target: 'reopen' },
    ],
  } as unknown as Scenario;
}

async function seed(): Promise<void> {
  const storage = await import('@/lib/storage');
  const runtime = await import('@/lib/runtime/playLog');
  const presenter = await import('@/lib/presentation/presenterSession');
  const events = await import('@/lib/presentation/presentationEventLog');
  const projection = await import('@/lib/presentation/decisionProjection');
  const { getNodeOutputs } = await import('@/types/scenario');
  const scenario = storage.saveScenario(fixture()).scenario;
  const created = await presenter.createFacilitatedPresentationRun(scenario, {
    runId: RUN,
    timestamp: at(0),
  });
  if (created.status !== 'created') throw new Error('fixture-create');
  const opened = await events.openPresentationRecorder(scenario, RUN);
  if (opened.status !== 'ok') throw new Error('fixture-recorder');
  const recorder = opened.recorder;
  let session = runtime.startSession(scenario, { seed: 11 });
  const visit = async (
    minute: number,
    slides: { h: number; v: number; step?: number; at: number }[] = []
  ) => {
    const log = JSON.parse(JSON.stringify(session.log)) as typeof session.log;
    const node = scenario.nodes.find((candidate) => candidate.id === session.nodeId)!;
    const route = events.presentationRouteIdentityFromPlayLog(log)!;
    const isSlides = node.data.sceneMode === 'slides';
    const result = await recorder.commit({
      route,
      scene: events.sceneEnteredData(node),
      decision: isSlides
        ? null
        : projection.projectDecisionShown(
            node,
            getNodeOutputs(node).map((output) => ({
              outputId: output.id,
              control: 'choice' as const,
              visible: !output.label?.startsWith('SECRET'),
              enabled: true,
              surface: 'scene-content' as const,
              placement: 'inline' as const,
            }))
          ),
      slide: isSlides
        ? { sceneId: node.id, sceneMode: 'slides', position: { horizontal: 0, vertical: 0 } }
        : null,
      occurredAt: at(minute),
    });
    if (result.status !== 'appended') throw new Error(`fixture-commit-${result.status}`);
    for (const slide of slides) {
      const shown = await recorder.commitSlide({
        route,
        slide: {
          sceneId: node.id,
          sceneMode: 'slides',
          position: {
            horizontal: slide.h,
            vertical: slide.v,
            ...(slide.step ? { step: slide.step } : {}),
          },
        },
        occurredAt: at(slide.at),
      });
      if (shown.status !== 'appended') throw new Error('fixture-slide');
    }
  };
  const choose = (outputId: string, input?: unknown) => {
    const node = scenario.nodes.find((candidate) => candidate.id === session.nodeId)!;
    const output = getNodeOutputs(node).find((candidate) => candidate.id === outputId)!;
    session = runtime.recordChoice(scenario, session, output, input);
  };
  await visit(0);
  choose('isolate');
  await visit(14, [
    { h: 1, v: 0, at: 18 },
    { h: 1, v: 1, at: 20 },
    { h: 2, v: 0, at: 22 },
  ]);
  choose('next');
  await visit(25);
  choose('typed', SECRETS.typed);
  await visit(41);
  localStorage.setItem(
    presenter.facilitatedPlayStorageKey(scenario.id, RUN),
    presenter.serializeFacilitatedPlay({
      ...created.facilitatedPlay,
      revision: 1,
      updatedAt: at(47),
      playLog: session.log,
    })
  );
  localStorage.setItem(
    presenter.presentationTimerStorageKey(scenario.id, RUN),
    presenter.serializePresentationTimer({
      format: presenter.PRESENTATION_TIMER_FORMAT,
      v: presenter.PRESENTATION_TIMER_VERSION,
      scenarioId: scenario.id,
      runId: RUN,
      revision: 1,
      accumulatedMs: 45 * 60_000,
      runningSince: null,
      updatedAt: at(47),
    })
  );
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.value;
}

let blobs: Blob[];
let downloads: string[];
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  localStorage.clear();
  blobs = [];
  downloads = [];
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:synthetic-${blobs.length}`;
    }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    downloads.push(this.download);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function session() {
  const { createPresentationAuditSession } =
    await import('@/lib/presentation/presentationAuditDownload');
  const created = createPresentationAuditSession({ scenarioId: ID });
  const capture = unwrap(await created.capture());
  const preparation = unwrap(await created.prepare(capture.snapshot));
  return { session: created, preparation };
}

interface Formats {
  report: AuditReport;
  model: RunReport;
  json: RunExportV1;
  jsonText: string;
  csv: string;
  reportText: string;
}

async function formats(audience: AuditReportAudience): Promise<Formats> {
  const { session: audit, preparation } = await session();
  const request = {
    audience,
    confirmScope: () => true,
    confirmProtected: () => true,
    details: DETAILS,
  };
  const printable = unwrap(
    await audit.report(preparation.prepared, { ...request, format: 'printable' })
  );
  if (printable.status !== 'printable') throw new Error('expected printable');
  for (const format of ['run-json', 'run-csv'] as const) {
    const result = unwrap(await audit.report(preparation.prepared, { ...request, format }));
    expect(result.status).toBe('download-initiated');
  }
  const jsonText = await blobs.at(-2)!.text();
  const csv = await blobs.at(-1)!.text();
  const { runReportFromAudit } = await import('./runExport');
  const model = runReportFromAudit({ report: printable.report, details: DETAILS, exportedAt: NOW });
  const reportText = await renderReport(model, audience);
  return { report: printable.report, model, json: JSON.parse(jsonText), jsonText, csv, reportText };
}

async function renderReport(
  model: RunReport,
  audience: AuditReportAudience,
  appendixMode: 'off' | 'titles' | 'content' = 'off',
  mapEnabled = false
): Promise<string> {
  const svelte = await import('svelte');
  const { default: Report } = await import('@/components/scenario-detail/RunReport.svelte');
  const target = document.createElement('div');
  document.body.append(target);
  const props = {
    report: model,
    audience,
    onaudience: () => {},
    details: DETAILS,
    forPrint: true,
    appendixMode,
    mapEnabled,
  };
  const instance = svelte.mount(Report as unknown as Component<typeof props>, { target, props });
  await svelte.tick();
  const text = target.textContent ?? '';
  expect(target.querySelector('img, iframe, script, object, a[href]')).toBeNull();
  await svelte.unmount(instance);
  return text.replace(/\s+/g, ' ');
}

function csvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < csv.length; i += 1) {
    const char = csv[i];
    if (quoted) {
      if (char === '"' && csv[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\r') continue;
    else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  return rows;
}

/**
 * Every recorded field, where it lands in each format. `null` means "not part of this format by
 * design" and carries the reason, so a new recorded field cannot be added without a decision.
 */
type Target = string | { readonly absent: string };
interface FieldMap {
  readonly json: (data: RunExportV1) => unknown;
  readonly csv: Target;
  readonly report: Target;
  readonly fullOnly?: boolean;
}
const FIELDS: Readonly<Record<string, FieldMap>> = {
  // PlayLog
  'playLog.steps[].nodeId': {
    json: (d) => d.steps.map((s) => s.scene.id),
    csv: 'owner',
    report: 'Who owns the call',
  },
  'playLog.steps[].choice': {
    json: (d) => d.steps[0].choice,
    csv: 'Isolate the server now',
    report: 'Choice made Isolate the server now',
  },
  'playLog.steps[].payload.input': {
    json: (d) => d.steps[2].answers?.find((a) => a.id === 'owner')?.value,
    csv: SECRETS.typed,
    report: `Call owner ${SECRETS.typed}`,
    fullOnly: true,
  },
  'playLog.steps[].payload.records (capture)': {
    json: (d) => d.steps[2].answers?.find((a) => a.id === 'owner')?.kind,
    csv: 'Call owner',
    report: 'Typed',
    fullOnly: true,
  },
  'playLog.steps[].payload.records (roll)': {
    json: (d) => d.steps[2].answers?.find((a) => a.id === 'restore-roll')?.label,
    csv: 'restore-roll',
    report: 'Dice roll',
    fullOnly: true,
  },
  'playLog.steps[].payload.v': {
    json: (d) => d.format,
    csv: { absent: 'payload format version is internal; the export carries its own format id' },
    report: { absent: 'internal version stamp' },
  },
  'playLog.seed': {
    json: (d) => d.run.id,
    csv: { absent: 'the seed is replay machinery; rolled values are exported instead' },
    report: { absent: 'replay machinery' },
  },
  'playLog.created/modified': {
    json: (d) => d.run.endedAt,
    csv: { absent: 'per-step times are in entered_at' },
    report: 'to',
  },
  // Presentation events
  'events.scene.entered (time, mode)': {
    json: (d) => [d.steps[1].enteredAt, d.steps[1].scene.mode],
    csv: 'slides',
    report: 'Slides',
  },
  'events.decision.shown outputs': {
    json: (d) => d.steps[0].options?.map((o) => o.label),
    csv: { absent: 'options shown are listed per step in the JSON and the report' },
    report: 'Options shown',
  },
  'events.slide.shown position (horizontal, vertical)': {
    json: (d) => d.steps[1].slides.map((s) => s.number),
    csv: 'Slide 2.1 of 3',
    report: 'Slide 2.2 of 3',
  },
  'events.occurrence (revisits)': {
    json: (d) => d.steps.map((s) => s.scene.visit),
    csv: { absent: 'one row per step already orders revisits' },
    report: { absent: 'only shown on a revisit' },
  },
  // Derived run state
  'outcome label': {
    json: (d) => d.outcome.label,
    csv: 'Contained with paper fallback',
    report: 'Contained with paper fallback',
  },
  'outcome status': {
    json: (d) => d.outcome.status,
    csv: 'Successful outcome',
    report: 'Successful outcome',
  },
  'outcome score': { json: (d) => d.outcome.score, csv: 'score 80', report: 'Score 80' },
  'outcome scoreBand': { json: (d) => d.outcome.scoreBand, csv: 'Ready', report: 'Result Ready' },
  'outcome feedback': {
    json: (d) => d.outcome.feedback,
    csv: { absent: 'feedback text is in the JSON and the report' },
    report: 'The team isolated early.',
  },
  'final variables': {
    json: (d) => d.variables?.find((v) => v.id === 'containment')?.final,
    csv: 'final_variable',
    report: 'Final variables',
    fullOnly: true,
  },
  'variables changed per step': {
    json: (d) => d.steps[0].variablesChanged?.[0]?.after,
    csv: 'variable',
    report: 'Containment 0 → 3',
    fullOnly: true,
  },
  // Timer
  'timer.accumulatedMs': {
    json: (d) => d.run.timerSeconds,
    csv: { absent: 'run-level total' },
    report: 'Timer ran 45 min',
  },
  // Scenario
  'meta.title': {
    json: (d) => d.scenario.title,
    csv: 'scenario,title,Scenario title,Synthetic clinic outage drill',
    report: 'Synthetic clinic outage drill',
  },
  'meta.contentVersion': {
    json: (d) => d.scenario.contentVersion,
    csv: 'scenario,contentVersion,Scenario version,1.2',
    report: 'Version 1.2',
  },
  'meta.modified': {
    json: (d) => d.scenario.modified,
    csv: { absent: 'one Scenario per file' },
    report: { absent: 'shown as "Edited <date>" only when no version is set' },
  },
  version: {
    json: (d) => d.scenario.version,
    csv: { absent: 'one Scenario per file' },
    report: 'File format 3.0',
  },
  'binding.contentFingerprint': {
    json: (d) => d.scenario.fingerprint,
    csv: { absent: 'one Scenario per file' },
    report: 'sha256-',
  },
  'meta.description': {
    json: (d) => d.scenario.description,
    csv: { absent: 'one Scenario per file' },
    report: { absent: 'authored metadata, JSON only' },
    fullOnly: true,
  },
  'node.presenterNotes': {
    json: (d) => d.steps[0].facilitator?.presenterNotes,
    csv: { absent: 'notes are prose; JSON and report' },
    report: SECRETS.notes,
    fullOnly: true,
  },
  'node.perspectiveContext': {
    json: (d) => d.steps[0].facilitator?.perspectiveContext,
    csv: { absent: 'prose' },
    report: SECRETS.perspective,
    fullOnly: true,
  },
  'node.aiGuidance': {
    json: (d) => d.steps[0].facilitator?.aiGuidance,
    csv: { absent: 'prose' },
    report: SECRETS.guidance,
    fullOnly: true,
  },
  'slide speaker notes': {
    json: (d) => d.steps[1].facilitator?.slideNotes,
    csv: { absent: 'prose' },
    report: SECRETS.slideNote,
    fullOnly: true,
  },
  'facilitation.supportDocuments': {
    json: (d) => d.supportDocuments?.[0]?.content,
    csv: { absent: 'prose' },
    report: SECRETS.support,
    fullOnly: true,
  },
  'scenes not presented': {
    json: (d) => d.scenesNotPresented?.map((s) => s.id),
    csv: { absent: 'not part of the run' },
    report: { absent: 'unvisited content requires explicit appendix opt-in' },
    fullOnly: true,
  },
  // Facilitator-typed details
  'details.facilitator': {
    json: (d) => d.run.facilitator,
    csv: { absent: 'run-level' },
    report: 'Sample Facilitator',
  },
  'details.participants': {
    json: (d) => d.run.participants,
    csv: { absent: 'run-level' },
    report: 'IT on call',
  },
  // Evidence
  'bundle digest': {
    json: (d) => d.integrity.evidenceSha256,
    csv: { absent: 'run-level' },
    report: 'Evidence bundle SHA-256',
  },
};

describe('run export field mapping (presented run)', () => {
  it('maps every recorded field into the report, the JSON and the CSV, or names why not', async () => {
    await seed();
    const full = await formats('full-facilitator');
    for (const [field, map] of Object.entries(FIELDS)) {
      const value = map.json(full.json);
      expect(value, `${field} in JSON`).not.toBeUndefined();
      expect(value, `${field} in JSON`).not.toBeNull();
      if (typeof map.csv === 'string') expect(full.csv, `${field} in CSV`).toContain(map.csv);
      else expect(map.csv.absent.length, field).toBeGreaterThan(3);
      if (typeof map.report === 'string')
        expect(full.reportText, `${field} in report`).toContain(map.report);
      else expect(map.report.absent.length, field).toBeGreaterThan(3);
    }
  });

  it('records every PlayLog, payload and event key in the field map', async () => {
    await seed();
    const { inspectSerializedPresentationRun, presentationRunStorageKey } =
      await import('@/lib/presentation/presentationEventLog');
    const { facilitatedPlayStorageKey } = await import('@/lib/presentation/presenterSession');
    const play = JSON.parse(localStorage.getItem(facilitatedPlayStorageKey(ID, RUN))!);
    const log = play.playLog;
    const keys = new Set<string>(Object.keys(log));
    for (const step of log.steps) {
      for (const key of Object.keys(step)) keys.add(`steps[].${key}`);
      for (const key of Object.keys(step.payload ?? {})) keys.add(`steps[].payload.${key}`);
      for (const record of Object.values(step.payload?.records ?? {}) as { kind: string }[])
        keys.add(`record:${record.kind}`);
    }
    const events = inspectSerializedPresentationRun(
      localStorage.getItem(presentationRunStorageKey(ID, RUN))!
    );
    if (events.status !== 'ok') throw new Error('events');
    for (const event of events.log.events) keys.add(`event:${event.type}`);
    // Each source key is either mapped above or deliberately not exported.
    const covered: Record<string, string> = {
      v: 'playLog.steps[].payload.v',
      scenarioId: 'scenario.id',
      undoModel: 'internal replay setting',
      seed: 'playLog.seed',
      startNodeId: 'steps[0].scene.id',
      steps: 'playLog.steps[].nodeId',
      created: 'playLog.created/modified',
      modified: 'playLog.created/modified',
      scenarioModified: 'meta.modified',
      'steps[].nodeId': 'playLog.steps[].nodeId',
      'steps[].choice': 'playLog.steps[].choice',
      'steps[].payload': 'playLog.steps[].payload.input',
      'steps[].payload.v': 'playLog.steps[].payload.v',
      'steps[].payload.records': 'playLog.steps[].payload.records (capture)',
      'steps[].payload.input': 'playLog.steps[].payload.input',
      'record:capture': 'playLog.steps[].payload.records (capture)',
      'record:roll': 'playLog.steps[].payload.records (roll)',
      'event:scene.entered': 'events.scene.entered (time, mode)',
      'event:decision.shown': 'events.decision.shown outputs',
      'event:slide.shown': 'events.slide.shown position (horizontal, vertical)',
    };
    for (const key of keys) expect(covered[key], `unmapped recorded key ${key}`).toBeDefined();
  });

  it('uses one numbering, ISO times and real values', async () => {
    await seed();
    const { json, csv } = await formats('full-facilitator');
    expect(json.format).toBe('cynario-run-export/1');
    expect(json.steps.map((step) => step.number)).toEqual([1, 2, 3, 4]);
    expect(json.steps[1].slides.map((slide) => [slide.number, slide.title])).toEqual([
      ['1', 'What we know'],
      ['2.1', 'Unknowns part one'],
      ['2.2', 'Unknowns part two'],
      ['3', 'Who needs to hear'],
    ]);
    expect(json.steps[1].slides[0].of).toBe(3);
    expect(json.steps.map((step) => step.durationSeconds)).toEqual([840, 660, 960, 360]);
    expect(json.run).toMatchObject({
      startedAt: at(0),
      endedAt: at(47),
      durationSeconds: 2820,
      timerSeconds: 2700,
      facilitator: 'Sample Facilitator',
      participants: { count: 3, roles: DETAILS.participantRoles },
      typedByFacilitator: ['facilitator', 'participants'],
    });
    const roll = json.steps[2].answers!.find((answer) => answer.id === 'restore-roll')!;
    expect(roll).toMatchObject({ kind: 'roll', variable: 'restore_roll', label: 'Restore roll' });
    expect(typeof roll.value).toBe('number');
    expect(json.variables!.find((v) => v.id === 'paid')).toMatchObject({
      initial: false,
      final: false,
      changed: false,
      type: 'boolean',
    });
    // No JSON packed inside a string anywhere.
    const walk = (value: unknown): void => {
      if (typeof value === 'string') expect(/^\s*[[{]"/.test(value), value).toBe(false);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(json);
    const rows = csvRows(csv);
    expect(rows[0]).toEqual([
      'step',
      'scene_id',
      'scene',
      'mode',
      'entered_at',
      'duration_seconds',
      'row_type',
      'item_id',
      'label',
      'value',
      'previous_value',
    ]);
    expect(rows.filter((row) => row[6] === 'slide').map((row) => row[8])).toEqual([
      'Slide 1 of 3',
      'Slide 2.1 of 3',
      'Slide 2.2 of 3',
      'Slide 3 of 3',
    ]);
    expect(rows.find((row) => row[6] === 'answer' && row[7] === 'owner')?.[9]).toBe(SECRETS.typed);
  });

  it('names the reason next to every missing value', async () => {
    await seed();
    const { json } = await formats('observer-safe');
    expect(json.variables).toBeNull();
    expect(json.missing).toMatchObject({ variables: 'facilitator-only' });
    for (const step of json.steps) {
      expect(step.answers).toBeNull();
      expect(step.missing).toMatchObject({ answers: 'facilitator-only' });
    }
  });

  it('neutralises spreadsheet formulas in authored and typed text', async () => {
    const { runExportCsv } = await import('./runExport');
    await seed();
    const { json } = await formats('full-facilitator');
    const hostile = {
      ...json,
      steps: [
        {
          ...json.steps[2],
          answers: [
            {
              id: 'x',
              label: '=HYPERLINK("x")',
              variable: null,
              kind: 'typed' as const,
              value: '+1+1',
            },
          ],
        },
      ],
    };
    const csv = runExportCsv(hostile);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'+1+1"`);
  });
});

describe('Scenario version in the run report', () => {
  it('shows "Version 1.2" to observers and in the run data', async () => {
    await seed();
    const observer = await formats('observer-safe');
    expect(observer.json.scenario.contentVersion).toBe('1.2');
    expect(observer.reportText).toContain('Version 1.2');
    expect(observer.reportText).not.toContain('Edited');
    expect(csvRows(observer.csv)[1]).toEqual([
      '',
      '',
      '',
      '',
      '',
      '',
      'scenario',
      'contentVersion',
      'Scenario version',
      '1.2',
      '',
    ]);
  });

  it('falls back to the edit date when the Scenario has no version', async () => {
    fixtureVersion = undefined;
    try {
      await seed();
      const { shortDateText } = await import('./runReportFormat');
      const result = await formats('observer-safe');
      expect(result.json.integrity.scenarioMatch).toBe('matching');
      expect(result.json.scenario.contentVersion).toBeNull();
      expect(result.json.scenario.missing).toMatchObject({ contentVersion: 'not-set' });
      expect(result.reportText).toContain(`Edited ${shortDateText(result.json.scenario.modified)}`);
      expect(result.reportText).not.toContain('Version 1.2');
      expect(csvRows(result.csv)[1][9]).toBe('');
    } finally {
      fixtureVersion = '1.2';
    }
  });
});

describe('spreadsheet carries what its file name says', () => {
  it('has the title, run id, kind, start and audience in metadata rows under the same columns', async () => {
    await seed();
    for (const audience of ['observer-safe', 'full-facilitator'] as const) {
      const { json, csv } = await formats(audience);
      const rows = csvRows(csv);
      expect(rows[0]).toHaveLength(11);
      const meta = rows
        .filter((row) => row[6] === 'scenario' || row[6] === 'run')
        .map((row) => [row[6], row[7], row[9]]);
      expect(meta).toEqual([
        ['scenario', 'contentVersion', '1.2'],
        ['scenario', 'title', 'Synthetic clinic outage drill'],
        ['run', 'id', json.run.id],
        ['run', 'kind', 'presented'],
        ['run', 'startedAt', json.run.startedAt],
        ['run', 'audience', audience],
      ]);
      for (const row of rows.slice(1, 7)) expect(row.slice(0, 6).join('')).toBe('');
      // Typed details stay out of the metadata rows, as they stay out of the file name.
      expect(meta.flat().join(' ')).not.toContain('Sample Facilitator');
    }
  });
});

describe('observer-safe redaction golden (report, JSON and CSV)', () => {
  it('leaves out every facilitator-only value in all three formats', async () => {
    await seed();
    const observer = await formats('observer-safe');
    for (const [name, secret] of Object.entries(SECRETS)) {
      expect(observer.jsonText, `${name} in JSON`).not.toContain(secret);
      expect(observer.csv, `${name} in CSV`).not.toContain(secret);
      expect(observer.reportText, `${name} in report`).not.toContain(secret);
    }
    const full = await formats('full-facilitator');
    for (const secret of [SECRETS.typed, SECRETS.notes, SECRETS.support, SECRETS.unshownScene])
      expect(full.jsonText).toContain(secret);
  });

  it('prints skipped scene content only when explicitly selected for Full facilitator', async () => {
    await seed();
    const full = await formats('full-facilitator');
    expect(full.reportText).not.toContain(SECRETS.unshownScene);
    const titles = await renderReport(full.model, 'full-facilitator', 'titles');
    expect(titles).toContain('Appendix: unvisited scenes');
    expect(titles).not.toContain(SECRETS.unshownScene);
    expect(await renderReport(full.model, 'full-facilitator', 'content')).toContain(
      SECRETS.unshownScene
    );
    expect(await renderReport(full.model, 'full-facilitator', 'off', true)).toContain(
      'Narrative Map'
    );
    // Presented-run audits have no Participant audience; Observer-safe is the other one.
    for (const audience of ['observer-safe'] as const) {
      const other = await formats(audience);
      const text = await renderReport(other.model, audience, 'content', true);
      expect(text, audience).not.toContain('Appendix: unvisited scenes');
      expect(text, audience).not.toContain('Narrative Map');
      expect(text, audience).not.toContain(SECRETS.unshownScene);
      expect(other.model.display.narrativeMap ?? null, audience).toBeNull();
      expect(other.model.display.unvisitedPages, audience).toBeUndefined();
    }
  });

  it('matches the approved observer-safe output', async () => {
    await seed();
    const { model, csv, reportText } = await formats('observer-safe');
    const { runExportJson } = await import('./runExport');
    const { clockText, runDateText, shortDateText } = await import('./runReportFormat');
    // Dates in the report follow the reader's locale and time zone; replace them with tokens.
    let normalized = reportText;
    for (const minute of [47, 41, 25, 22, 20, 18, 14, 0])
      normalized = normalized.replaceAll(clockText(at(minute)), `<${minute}m>`);
    normalized = normalized
      .replaceAll(runDateText(at(0)), '<run date>')
      .replaceAll(shortDateText(NOW), '<edited>');
    await expect(runExportJson(model.data)).toMatchFileSnapshot(
      './__golden__/observer-safe.run-export.json'
    );
    await expect(csv).toMatchFileSnapshot('./__golden__/observer-safe.run-export.csv');
    await expect(normalized.trim() + '\n').toMatchFileSnapshot(
      './__golden__/observer-safe.report.txt'
    );
  });
});
