import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type { AuditReport } from './presentationAuditReport';

/** Synthetic fixtures only: built with the same canonical writers the Presenter uses. */
const ID = 'audit-report-synthetic';
const RUN = '30000000-0000-4000-8000-000000000001';
/** Raw evidence: matching Scenario title, first activity date (UTC), never an audience. */
const BUNDLE = 'synthetic-report-run-2026-09-09-presented-raw-evidence-000001.json';
const AT = '2026-09-09T10:00:00.000Z';
const HOSTILE_TITLE = '# heading [x](javascript:alert(1)) <img src=//evil>';
const HOSTILE_LABEL = '[x](javascript:alert(1))';
const SECRETS = {
  notes: 'SECRET-PRESENTER-NOTES',
  perspective: 'SECRET-PERSPECTIVE',
  guidance: 'SECRET-AI-GUIDANCE',
  support: 'SECRET-SUPPORT-DOC',
  unshownOption: 'SECRET-UNSHOWN-OPTION',
  unshownScene: 'SECRET-UNSHOWN-BRANCH',
  answer: 'SECRET-SAVED-ANSWER',
};

function scenarioFixture(): Scenario {
  return {
    id: ID,
    version: '3.0',
    startNodeId: 'opening',
    meta: { title: 'Synthetic report run', created: AT, modified: AT },
    facilitation: {
      v: 1,
      supportDocuments: [
        { id: '4d3b2a1c-0f9e-4d8c-8b7a-6f5e4d3c2b1a', title: 'Runbook', content: SECRETS.support },
      ],
    },
    nodes: [
      {
        id: 'opening',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Opening',
          content: 'The alert fires at 09:00.',
          perspectiveContext: SECRETS.perspective,
          presenterNotes: SECRETS.notes,
          aiGuidance: SECRETS.guidance,
          sceneMode: 'decision',
          outputs: [
            { id: 'out-left', type: 'button', label: HOSTILE_LABEL },
            { id: 'out-right', type: 'button', label: SECRETS.unshownOption },
          ],
        },
      },
      {
        id: 'left',
        type: 'node',
        position: { x: 100, y: 0 },
        data: {
          title: HOSTILE_TITLE,
          content: 'Contained. <img src=//evil>',
          sceneMode: 'decision',
          outputs: [],
        },
      },
      {
        id: 'right',
        type: 'node',
        position: { x: 100, y: 100 },
        data: {
          title: 'Unshown branch',
          content: SECRETS.unshownScene,
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [
      { id: 'e-left', source: 'opening', target: 'left', sourceHandle: 'out-left' },
      { id: 'e-right', source: 'opening', target: 'right', sourceHandle: 'out-right' },
    ],
  } as Scenario;
}

/** opening → (chosen left) → left ending → forced revisit of opening. */
async function seedRun(options: { revisit?: boolean; timer?: boolean } = {}) {
  const storage = await import('@/lib/storage');
  const runtime = await import('@/lib/runtime/playLog');
  const presenter = await import('./presenterSession');
  const events = await import('./presentationEventLog');
  const projection = await import('./decisionProjection');
  const scenario = storage.saveScenario(scenarioFixture()).scenario;
  const created = await presenter.createFacilitatedPresentationRun(scenario, {
    runId: RUN,
    timestamp: AT,
  });
  if (created.status !== 'created') throw new Error('fixture-create');
  const start = runtime.startSession(scenario, { seed: 42 });
  const opening = JSON.parse(JSON.stringify(start.log)) as typeof start.log;
  const chosen = runtime.recordChoice(
    scenario,
    start,
    scenario.nodes[0].data.outputs![0],
    SECRETS.answer
  );
  localStorage.setItem(
    presenter.facilitatedPlayStorageKey(scenario.id, RUN),
    presenter.serializeFacilitatedPlay({
      ...created.facilitatedPlay,
      revision: 1,
      playLog: chosen.log,
    })
  );
  if (options.timer)
    localStorage.setItem(
      presenter.presentationTimerStorageKey(scenario.id, RUN),
      presenter.serializePresentationTimer({
        format: presenter.PRESENTATION_TIMER_FORMAT,
        v: presenter.PRESENTATION_TIMER_VERSION,
        scenarioId: scenario.id,
        runId: RUN,
        revision: 1,
        accumulatedMs: 125_000,
        runningSince: null,
        updatedAt: AT,
      })
    );
  const opened = await events.openPresentationRecorder(scenario, RUN);
  if (opened.status !== 'ok') throw new Error('fixture-recorder');
  const recorder = opened.recorder;
  async function commit(log: typeof start.log, nodeIndex: number) {
    const node = scenario.nodes[nodeIndex];
    const route = events.presentationRouteIdentityFromPlayLog(log)!;
    const result = await recorder.commit({
      route,
      scene: events.sceneEnteredData(node),
      decision: projection.projectDecisionShown(
        node,
        (node.data.outputs ?? []).map((output) => ({
          outputId: output.id,
          control: 'choice' as const,
          // The right-hand option is authored but never displayed.
          visible: output.id !== 'out-right',
          enabled: true,
          surface: 'scene-content' as const,
          placement: 'inline' as const,
        }))
      ),
      occurredAt: AT,
    });
    if (result.status !== 'appended') throw new Error('fixture-commit');
  }
  await commit(opening, 0);
  await commit(chosen.log, 1);
  if (options.revisit) {
    recorder.forceNextOccurrence();
    await commit(opening, 0);
  }
  return scenario;
}

async function protect() {
  const { saveScenarioProvenance } = await import('@/lib/scenarioProvenance');
  expect(
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: ID,
      sourceUrl: 'https://protected.example/source.json',
      sourceId: 'source',
      revision: 'revision',
      originalScenarioId: 'original',
      importedAt: AT,
      publisher: { status: 'unsigned' },
    })
  ).toBe(true);
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.value;
}

async function openSession() {
  const { createPresentationAuditSession } = await import('./presentationAuditDownload');
  const session = createPresentationAuditSession({ scenarioId: ID });
  const capture = unwrap(await session.capture());
  const preparation = unwrap(await session.prepare(capture.snapshot));
  return { session, capture, preparation };
}

async function printable(audience: 'observer-safe' | 'full-facilitator'): Promise<AuditReport> {
  const { session, preparation } = await openSession();
  const result = unwrap(
    await session.report(preparation.prepared, {
      audience,
      format: 'printable',
      confirmScope: () => true,
      confirmProtected: () => true,
    })
  );
  if (result.status !== 'printable') throw new Error('expected printable');
  return result.report;
}

let blobs: Blob[];
let downloads: string[];
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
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
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network forbidden'));
});
afterEach(() => {
  vi.restoreAllMocks();
});

function reportText(report: AuditReport): string {
  return JSON.stringify(report);
}

describe('presentation audit report model', () => {
  it('observer-safe includes shown Scenes and choices but excludes notes, support, unshown branches and destinations', async () => {
    await seedRun({ timer: true });
    const report = await printable('observer-safe');
    const text = reportText(report);
    for (const secret of Object.values(SECRETS)) expect(text).not.toContain(secret);
    expect(report.facilitator).toBeNull();
    expect(report.visits.map((visit) => visit.sceneId)).toEqual(['opening', 'left']);
    const [opening, left] = report.visits;
    expect(opening.facilitator).toBeNull();
    expect(opening.content).toEqual({
      status: 'recorded-authored',
      text: 'The alert fires at 09:00.',
    });
    expect(opening.options?.map((option) => option.outputId)).toEqual(['out-left']);
    expect(opening.choice).toMatchObject({ status: 'recorded', outputId: 'out-left' });
    expect(left.choice).toEqual({ status: 'none' });
    // No engine is declared, so every engine's render must agree; the image is outside what the
    // audience display admits as plain text: withheld, never quoted.
    expect(left.content).toEqual({ status: 'withheld', reason: 'not-audience-displayable' });
    expect(report.summary).toMatchObject({
      sceneVisits: 2,
      distinctScenes: 2,
      revisits: 0,
      recordedChoices: 1,
      eventCount: 4,
      ending: { status: 'reached', visit: 2 },
      timer: { accumulatedMs: 125_000, runningAtSave: false },
    });
    expect(report.limits.map((limit) => limit.id)).toContain('observer-exclusions');
    expect(report.withheldCount).toBeGreaterThan(0);
  });

  it('full facilitator includes notes, support documents, unshown branches, destinations and answers', async () => {
    await seedRun();
    const report = await printable('full-facilitator');
    const text = reportText(report);
    for (const secret of Object.values(SECRETS)) expect(text).toContain(secret);
    const opening = report.visits[0].facilitator!;
    expect(opening.presenterNotes).toBe(SECRETS.notes);
    expect(opening.authoredOptions).toEqual([
      expect.objectContaining({
        outputId: 'out-left',
        displayed: true,
        chosen: true,
        destinations: [{ sceneId: 'left', title: HOSTILE_TITLE }],
      }),
      expect.objectContaining({
        outputId: 'out-right',
        displayed: false,
        chosen: false,
        destinations: [{ sceneId: 'right', title: 'Unshown branch' }],
      }),
    ]);
    expect(report.facilitator?.unvisitedScenes.map((scene) => scene.sceneId)).toEqual(['right']);
    expect(report.facilitator?.supportDocuments).toEqual([
      { title: 'Runbook', content: SECRETS.support },
    ]);
    expect(report.visits[1].content.status).toBe('authored');
  });

  it('quotes the exact SHA-256 of the JSON bundle bytes that download produces', async () => {
    await seedRun();
    const { session, preparation } = await openSession();
    const result = unwrap(
      await session.report(preparation.prepared, {
        audience: 'observer-safe',
        format: 'printable',
      })
    );
    if (result.status !== 'printable') throw new Error('expected printable');
    expect(session.getState()).toBe('prepared');
    // The report does not consume the preparation: the bundle downloads afterwards unchanged.
    unwrap(await session.download(preparation.prepared, { confirmScope: () => true }));
    expect(downloads).toEqual([BUNDLE]);
    const bytes = new Uint8Array(await blobs[0].arrayBuffer());
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    expect(result.report.evidence.bundleDigest).toBe(`sha256-${hex}`);
    expect(result.report.evidence.bundleDigest).toBe(preparation.disclosure.bundleDigest);
    expect(result.report.evidence.bundleFilename).toBe(BUNDLE);
    expect(result.report.evidence.bundleFormat).toBe('cynario-presentation-audit/1');
    expect(result.report.evidence.runId).toBe(RUN);
    expect(result.report.evidence.capturedAt).toBe(preparation.disclosure.capturedAt);
  });

  it('always has a limits section carrying bundle warnings and missing artifacts', async () => {
    await seedRun();
    const report = await printable('observer-safe');
    const ids = report.limits.map((limit) => limit.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'not-tamper-proof',
        'readable-summary',
        'spoken-discussion',
        'completeness-unproven',
        'historical-rendering-unavailable',
        'coverage-lineage',
      ])
    );
    expect(report.limits.find((limit) => limit.id === 'coverage-lineage')?.text).toMatch(
      /omitted from bundle: missing/
    );
    // A new run starts with a zero timer checkpoint.
    expect(report.summary.timer).toMatchObject({ accumulatedMs: 0 });
    const { renderPresentationAuditReportMarkdown } = await import('./presentationAuditReport');
    const markdown = renderPresentationAuditReportMarkdown(report);
    expect(markdown).toContain('## What this record cannot establish');
    expect(markdown).toContain('Not tamper-proof.');
    expect(markdown).toContain(report.evidence.bundleDigest);
  });

  it('withholds everything scene-specific when the saved Scenario is missing', async () => {
    await seedRun();
    localStorage.removeItem(`cynario_scenario_${ID}`);
    const report = await printable('full-facilitator');
    expect(report.evidence.scenarioStatus).toBe('missing');
    expect(report.visits).toHaveLength(2);
    for (const visit of report.visits) {
      expect(visit.title).toEqual({ status: 'withheld', reason: 'scenario-not-matching' });
      expect(visit.choice.status).toBe('not-established');
    }
    expect(report.summary.ending.status).toBe('not-established');
    expect(report.facilitator).toBeNull();
    expect(report.limits.map((limit) => limit.id)).toEqual(
      expect.arrayContaining(['scenario-unavailable', 'coverage-scenario'])
    );
  });

  it('orders revisits by recorded sequence and leaves an unfollowed revisit choice unestablished', async () => {
    await seedRun({ revisit: true });
    const report = await printable('observer-safe');
    expect(report.visits.map((visit) => [visit.visit, visit.sceneId, visit.sceneVisit])).toEqual([
      [1, 'opening', 1],
      [2, 'left', 1],
      [3, 'opening', 2],
    ]);
    expect(report.visits[0].choice.status).toBe('recorded');
    expect(report.visits[2].choice.status).toBe('not-established');
    // The ending was reached at visit 2 but the record continues past it.
    expect(report.summary.ending).toMatchObject({ status: 'reached-then-left', visit: 2 });
    expect(report.summary).toMatchObject({
      sceneVisits: 3,
      distinctScenes: 2,
      revisits: 1,
      recordedChoices: 1,
      choicesNotEstablished: 1,
      eventCount: 6,
    });
    const { renderPresentationAuditReportMarkdown } = await import('./presentationAuditReport');
    expect(renderPresentationAuditReportMarkdown(report)).toContain(
      'revisit (visit 2 to this Scene)'
    );
  });
});

describe('presentation audit report Markdown safety', () => {
  it('escapes hostile authored text: no links, images, raw HTML or injected headings', async () => {
    await seedRun();
    const { renderPresentationAuditReportMarkdown } = await import('./presentationAuditReport');
    for (const audience of ['observer-safe', 'full-facilitator'] as const) {
      const markdown = renderPresentationAuditReportMarkdown(await printable(audience));
      expect(markdown).not.toContain('](javascript:');
      expect(markdown).not.toContain('[x](');
      // Outside fenced literal blocks nothing may form a tag or image.
      const outsideFences = markdown.replace(/^(`{3,})text\n[\s\S]*?\n\1$/gm, '');
      // Every '<', '[' and '!' outside fences is backslash-escaped, so none can open a tag,
      // link or image.
      expect(outsideFences).not.toMatch(/(^|[^\\])[<[]/m);
      expect(outsideFences).not.toMatch(/(^|[^\\])!\\?\[/m);
      const headings = outsideFences.split('\n').filter((line) => /^#{1,6} /.test(line));
      expect(
        headings.every((line) => !line.includes('# heading') || line.includes('\\# heading'))
      ).toBe(true);
      expect(outsideFences).toContain('\\[x\\]\\(javascript\\:alert\\(1\\)\\)');
      expect(outsideFences).toContain('\\<img src\\=\\/\\/evil\\>');
      expect(outsideFences.split('\n').some((line) => line.startsWith('# heading'))).toBe(false);
    }
  });

  it('fences multi-line authored blocks with a fence longer than any backtick run', async () => {
    const { markdownLiteralBlock, escapeMarkdownInline } =
      await import('./presentationAuditReport');
    const block = markdownLiteralBlock('a ```` b\n# not a heading\n‮text');
    expect(block.startsWith('`````text\n')).toBe(true);
    expect(block.endsWith('\n`````')).toBe(true);
    expect(block).not.toContain('‮');
    expect(escapeMarkdownInline('line\none\u0007')).toBe('line one');
    expect(escapeMarkdownInline('<b>')).toBe('\\<b\\>');
  });

  it('downloads Markdown under a run-derived filename without consuming the preparation', async () => {
    await seedRun();
    const { session, preparation } = await openSession();
    const result = unwrap(
      await session.report(preparation.prepared, {
        audience: 'observer-safe',
        format: 'markdown',
      })
    );
    expect(result).toEqual({
      status: 'download-initiated',
      filename: 'synthetic-report-run-2026-09-09-presented-audit-report-observer-safe-000001.md',
    });
    expect(downloads).toEqual([
      'synthetic-report-run-2026-09-09-presented-audit-report-observer-safe-000001.md',
    ]);
    expect(blobs[0].type).toBe('text/markdown;charset=utf-8');
    const text = await blobs[0].text();
    expect(text).toContain(preparation.disclosure.bundleDigest);
    for (const secret of Object.values(SECRETS)) expect(text).not.toContain(secret);
    expect(session.getState()).toBe('prepared');
  });
});

describe('presentation audit report consent', () => {
  it('full facilitator requires explicit scope confirmation', async () => {
    await seedRun();
    const { session, preparation } = await openSession();
    expect(
      await session.report(preparation.prepared, {
        audience: 'full-facilitator',
        format: 'markdown',
      })
    ).toEqual({ ok: false, reason: 'confirmation-failed' });
    const confirmScope = vi.fn(() => false);
    expect(
      await session.report(preparation.prepared, {
        audience: 'full-facilitator',
        format: 'markdown',
        confirmScope,
      })
    ).toEqual({ ok: false, reason: 'consent-declined' });
    expect(confirmScope).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'full-facilitator',
        format: 'markdown',
        disclosure: expect.objectContaining({ bundleDigest: preparation.disclosure.bundleDigest }),
      })
    );
    expect(downloads).toEqual([]);
    expect(session.getState()).toBe('prepared');
  });

  it('protected sources require the protected-transfer confirmation for either audience', async () => {
    await seedRun();
    await protect();
    const { session, preparation } = await openSession();
    expect(
      await session.report(preparation.prepared, { audience: 'observer-safe', format: 'printable' })
    ).toEqual({ ok: false, reason: 'confirmation-failed' });
    const titles: string[] = [];
    for (const audience of ['observer-safe', 'full-facilitator'] as const) {
      unwrap(
        await session.report(preparation.prepared, {
          audience,
          format: 'printable',
          confirmScope: () => true,
          confirmProtected: (disclosure) => {
            titles.push(disclosure.title);
            return true;
          },
        })
      );
    }
    expect(titles).toEqual([
      'Create an observer-safe report from protected content?',
      'Create a full facilitator report from protected content?',
    ]);
  });

  it('never writes storage', async () => {
    await seedRun();
    const before = JSON.stringify(Object.entries({ ...localStorage }).sort());
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    await printable('full-facilitator');
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(JSON.stringify(Object.entries({ ...localStorage }).sort())).toBe(before);
  });
});

/**
 * Reconstruction from saved state: a declared-legacy synthetic Scenario walked with the canonical
 * PlayLog writers, recorded with the canonical Presenter recorder.
 */
const RECON_ID = 'audit-report-reconstruction';
const RECON_SECRETS = {
  falseBranch: 'SECRET-FALSE-BRANCH',
  falseMid: 'SECRET-FALSE-MID',
  script: 'SECRET-SCRIPT',
  attribute: 'SECRET-ATTRIBUTE',
  unshownOption: 'SECRET-RECON-UNSHOWN-OPTION',
  unshownScene: 'SECRET-RECON-UNSHOWN-SCENE',
  futureSlide: 'SECRET-FUTURE-SLIDE',
  notes: 'SECRET-RECON-NOTES',
};

function reconstructionFixture(): Scenario {
  const scene = (id: string, data: Record<string, unknown>) => ({
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { sceneMode: 'decision', outputs: [], ...data },
  });
  return {
    id: RECON_ID,
    version: '3.0',
    startNodeId: 'opening',
    meta: { title: 'Reconstruction run', created: AT, modified: AT },
    settings: { markup: { v: 1, engine: 'legacy' } },
    variables: [
      { id: 'team', label: 'Team', type: 'string', initial: 'Blue' },
      { id: 'alert', label: 'Alert', type: 'boolean', initial: false },
    ],
    nodes: [
      scene('opening', {
        title: 'Welcome {{ team }}',
        content: [
          'Welcome, {{ team }} team.',
          '',
          `{% if alert %}${RECON_SECRETS.falseBranch}{% else %}No alert yet.{% endif %}`,
          '',
          'When ready, [Go ahead](choice:out-go).',
        ].join('\n'),
        presenterNotes: RECON_SECRETS.notes,
        outputs: [
          { id: 'out-go', type: 'button', label: 'Go ahead' },
          { id: 'out-other', type: 'button', label: RECON_SECRETS.unshownOption },
        ],
      }),
      scene('brief', {
        title: 'Briefing',
        sceneMode: 'slides',
        content: [
          '# Briefing for {{ team }}',
          'First slide',
          '---',
          '{% if alert %}Alert is active{% else %}' + RECON_SECRETS.falseBranch + '{% endif %}',
          '---',
          RECON_SECRETS.futureSlide,
        ].join('\n'),
        outputs: [{ id: 'out-next', type: 'button', label: 'Next' }],
      }),
      scene('mid', {
        title: 'Response',
        content: [
          `{% if alert %}Alert raised for {{ team }}.{% else %}${RECON_SECRETS.falseMid}{% endif %}`,
          '',
          '<div><p>Plain <em>words</em></p><ul><li>one</li><li><strong>two</strong></li></ul></div>',
        ].join('\n'),
        outputs: [{ id: 'out-on', type: 'button', label: 'Continue' }],
      }),
      scene('hostile', {
        title: 'Hostile',
        content: [
          `<p onmouseover="${RECON_SECRETS.attribute}" style="color:red">Plain <em>words</em></p>`,
          `<script>${RECON_SECRETS.script}</script><img src=x onerror="alert(1)">`,
          '[Unsafe link](javascript:alert(1))',
        ].join('\n'),
        outputs: [{ id: 'out-end', type: 'button', label: 'Finish' }],
      }),
      scene('end', { title: 'Closed', content: 'Closing note for {{ nobody }}.' }),
      scene('unshown', { title: 'Other', content: RECON_SECRETS.unshownScene }),
    ],
    edges: [
      {
        id: 'e-go',
        source: 'opening',
        target: 'brief',
        sourceHandle: 'out-go',
        data: {
          logic: { rules: [{ id: 'r-alert', do: [{ type: 'set', var: 'alert', value: true }] }] },
        },
      },
      { id: 'e-other', source: 'opening', target: 'unshown', sourceHandle: 'out-other' },
      // A handle-less edge from a multi-output node belongs to no specific option.
      { id: 'e-loose', source: 'opening', target: 'unshown' },
      // A handle-less edge from a single-output node is that option's route.
      { id: 'e-next', source: 'brief', target: 'mid' },
      { id: 'e-on', source: 'mid', target: 'hostile', sourceHandle: 'out-on' },
      { id: 'e-end', source: 'hostile', target: 'end', sourceHandle: 'out-end' },
    ],
  } as unknown as Scenario;
}

type Step = { choose: string; input?: unknown } | { undo: true };
/** Walk `steps` from the start, committing one recorded visit per entered Scene. */
async function seedWalk(fixture: Scenario, runId: string, steps: Step[]) {
  const storage = await import('@/lib/storage');
  const runtime = await import('@/lib/runtime/playLog');
  const presenter = await import('./presenterSession');
  const events = await import('./presentationEventLog');
  const projection = await import('./decisionProjection');
  const { getNodeOutputs } = await import('@/types/scenario');
  const { parseDeck } = await import('@/lib/slides/parseDeck');
  const scenario = storage.saveScenario(fixture).scenario;
  const created = await presenter.createFacilitatedPresentationRun(scenario, {
    runId,
    timestamp: AT,
  });
  if (created.status !== 'created') throw new Error('fixture-create');
  const opened = await events.openPresentationRecorder(scenario, runId);
  if (opened.status !== 'ok') throw new Error('fixture-recorder');
  const recorder = opened.recorder;
  let session = runtime.startSession(scenario, { seed: 7 });
  const visit = async (force = false) => {
    const log = JSON.parse(JSON.stringify(session.log)) as typeof session.log;
    const node = scenario.nodes.find((candidate) => candidate.id === session.nodeId)!;
    const route = events.presentationRouteIdentityFromPlayLog(log)!;
    const slides = node.data.sceneMode === 'slides';
    if (force) recorder.forceNextOccurrence();
    const result = await recorder.commit({
      route,
      scene: events.sceneEnteredData(node),
      decision: projection.projectDecisionShown(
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
      slide: slides
        ? { sceneId: node.id, sceneMode: 'slides', position: { horizontal: 0, vertical: 0 } }
        : null,
      occurredAt: AT,
    });
    if (result.status !== 'appended') throw new Error('fixture-commit');
    // Only the first two slides are shown; the rest of the deck never reaches the audience.
    if (slides && parseDeck(node.data.content ?? '').slides.length > 1) {
      const shown = await recorder.commitSlide({
        route,
        slide: { sceneId: node.id, sceneMode: 'slides', position: { horizontal: 1, vertical: 0 } },
        occurredAt: AT,
      });
      if (shown.status !== 'appended') throw new Error('fixture-slide');
    }
  };
  await visit();
  for (const step of steps) {
    if ('undo' in step) {
      session = runtime.undo(scenario, session);
      await visit(true);
      continue;
    }
    const node = scenario.nodes.find((candidate) => candidate.id === session.nodeId)!;
    const output = getNodeOutputs(node).find((candidate) => candidate.id === step.choose)!;
    session = runtime.recordChoice(scenario, session, output, step.input);
    await visit();
  }
  localStorage.setItem(
    presenter.facilitatedPlayStorageKey(scenario.id, runId),
    presenter.serializeFacilitatedPlay({
      ...created.facilitatedPlay,
      revision: 1,
      playLog: session.log,
    })
  );
  return scenario;
}

async function reportFor(scenarioId: string, audience: 'observer-safe' | 'full-facilitator') {
  const { createPresentationAuditSession } = await import('./presentationAuditDownload');
  const session = createPresentationAuditSession({ scenarioId });
  const capture = unwrap(await session.capture());
  const preparation = unwrap(await session.prepare(capture.snapshot));
  const result = unwrap(
    await session.report(preparation.prepared, {
      audience,
      format: 'printable',
      confirmScope: () => true,
      confirmProtected: () => true,
    })
  );
  if (result.status !== 'printable') throw new Error('expected printable');
  const { renderPresentationAuditReportMarkdown } = await import('./presentationAuditReport');
  return { report: result.report, markdown: renderPresentationAuditReportMarkdown(result.report) };
}

const FULL_WALK: Step[] = [
  { choose: 'out-go' },
  { choose: 'out-next' },
  { choose: 'out-on' },
  { choose: 'out-end' },
];

describe('presentation audit report reconstruction from saved state', () => {
  it('uses a labeled static reference for unsupported slide formatting only for a matching full facilitator report', async () => {
    const scenario = reconstructionFixture();
    const deck = scenario.nodes.find((n) => n.id === 'brief')!;
    deck.data.content =
      '# Warmup\n---\n<div style="border: 7px solid red">Proof of the slide body</div>\n<!-- notes: Note for slide two -->\n---\nUnseen page';
    await seedWalk(scenario, RUN, FULL_WALK);
    const full = (await reportFor(RECON_ID, 'full-facilitator')).report.visits[1].slides;
    expect(full[1].visualHtml).toContain('Proof of the slide body');
    // Labelled once outside the slide, never inside the drawn slide.
    expect(full[1].visualReference).toBe(true);
    expect(full[0].visualReference).toBeUndefined();
    expect(full[1].visualHtml).not.toContain('Authored reference');
    expect(full[1].visualHtml).not.toContain('style=');
    expect(full[1].handoutNote).toBe('Note for slide two');
    expect(full[0].handoutNote).toBeUndefined();
    const safe = (await reportFor(RECON_ID, 'observer-safe')).report.visits[1].slides;
    expect(safe[1].visualHtml).toBeNull();
    expect(safe[1].visualReference).toBeUndefined();
    expect(safe[1].handoutNote).toBeUndefined();
  });

  it('Full facilitator titles, notes and slide notes read with the state at each visit', async () => {
    const scenario = reconstructionFixture();
    const opening = scenario.nodes.find((n) => n.id === 'opening')!;
    opening.data.presenterNotes =
      '{% if alert %}ALERT NOTE{% else %}CALM NOTE {{ team }}{% endif %}';
    const deck = scenario.nodes.find((n) => n.id === 'brief')!;
    deck.data.content =
      '# Warmup\n---\n# Status\n{% if alert %}Alert is active{% else %}Quiet{% endif %}\n<!-- notes: {% if alert %}Tell them now{% else %}WRONG NOTE{% endif %} -->';
    await seedWalk(scenario, RUN, FULL_WALK);
    const { report } = await reportFor(RECON_ID, 'full-facilitator');
    const [first, brief] = report.visits;
    expect(first.title).toEqual({ status: 'reconstructed', text: 'Welcome Blue' });
    const notes = first.facilitator?.html.presenterNotes ?? '';
    expect(notes).toContain('CALM NOTE Blue');
    expect(notes).not.toContain('ALERT NOTE');
    expect(brief.slides[1].handoutNote).toBe('Tell them now');
    expect(brief.slides[1].label).toBe('Status');
    const map = report.facilitator?.narrativeMap;
    expect(map?.topology.scenes.find((s) => s.id === 'opening')?.title).toBe('Welcome Blue');
  });

  it('draws the conditional band a bound briefing slide showed, from the state at that visit', async () => {
    const scenario = reconstructionFixture();
    const deck = scenario.nodes.find((n) => n.id === 'brief')!;
    // Synthetic briefing-v1 deck whose body band is chosen by conditionals; `alert` plays rw_bad.
    deck.data.content = [
      '---',
      'theme: briefing-v1',
      '---',
      '# Warmup',
      '---',
      '<svg width="100%" viewBox="0 0 1000 44" role="img" aria-label="STORY UPDATE"><rect width="1000" height="44" rx="12" fill="#1d2b3a"/><text x="24" y="27" font-size="13" fill="#ffd54a">STORY UPDATE</text></svg>',
      '',
      'Saturday: counsel reads the messages',
      '====================================',
      '',
      '{% if rw_good %}',
      '<div class="briefing-scene"><p>GOOD BAND TEXT</p></div>',
      '{% endif %}{% if rw_mixed %}',
      '<div class="briefing-scene"><p>MIXED BAND TEXT</p></div>',
      '{% endif %}{% if alert %}',
      '<div class="briefing-scene"><p>BAD BAND TEXT</p></div><blockquote><p>BAD QUOTE</p></blockquote>',
      '{% endif %}{% if rw_unset %}',
      '<p class="briefing-caption">Facilitator: this slide depends on an earlier choice.</p>',
      '{% endif %}',
      '<aside class="notes"><ul><li>note</li></ul></aside>',
    ].join('\n');
    await seedWalk(scenario, RUN, FULL_WALK);
    const html = (await reportFor(RECON_ID, 'full-facilitator')).report.visits[1].slides[1]
      .visualHtml;
    expect(html).toContain('Saturday: counsel reads the messages');
    expect(html).toContain('BAD BAND TEXT');
    expect(html).toContain('BAD QUOTE');
    expect(html).not.toContain('GOOD BAND TEXT');
    expect(html).not.toContain('MIXED BAND TEXT');
    expect(html).not.toContain('Facilitator: this slide depends');
  });

  it('resolves conditionals and variables from the state at each visit, never the false branch', async () => {
    await seedWalk(reconstructionFixture(), RUN, FULL_WALK);
    const { report, markdown } = await reportFor(RECON_ID, 'observer-safe');
    const text = reportText(report) + markdown;
    for (const secret of Object.values(RECON_SECRETS)) expect(text).not.toContain(secret);
    const [opening, brief, mid] = report.visits;
    expect(opening.title).toEqual({ status: 'reconstructed', text: 'Welcome Blue' });
    // Before the edge effect ran, `alert` was false: the else branch was presented.
    expect(opening.content).toEqual({
      status: 'reconstructed',
      // The choice marker becomes its label text.
      text: 'Welcome, Blue team.\nNo alert yet.\nWhen ready, Go ahead.',
    });
    // After it ran, the true branch is presented and the else branch is absent.
    expect(mid.content.status).toBe('reconstructed');
    expect(mid.content).toMatchObject({ text: expect.stringContaining('Alert raised for Blue.') });
    expect(brief.slides.map((slide) => slide.content)).toEqual([
      { status: 'reconstructed', text: 'Briefing for Blue\nFirst slide' },
      { status: 'reconstructed', text: 'Alert is active' },
    ]);
  });

  it('reduces HTML to plain text, and withholds hostile HTML the audience display refuses', async () => {
    await seedWalk(reconstructionFixture(), RUN, FULL_WALK);
    const { report, markdown } = await reportFor(RECON_ID, 'observer-safe');
    const [, , mid, hostile] = report.visits;
    expect(mid.content).toEqual({
      status: 'reconstructed',
      text: 'Alert raised for Blue.\nPlain words\n- one\n- two',
    });
    // Script, event handlers, styles, images and javascript: links: the Presenter's audience
    // admission refuses this body, so the report withholds it rather than quoting any of it.
    expect(hostile.content).toEqual({ status: 'withheld', reason: 'not-audience-displayable' });
    const withoutDisplayHtml = report.visits.map(({ contentHtml: _html, slides, ...visit }) => ({
      ...visit,
      slides: slides.map(({ visualHtml: _slideHtml, ...slide }) => slide),
    }));
    expect(report.visits[1].slides[0].visualHtml).toContain('<h1>Briefing for Blue</h1>');
    for (const slide of report.visits.flatMap((v) => v.slides)) {
      expect(slide.visualHtml ?? '').not.toMatch(
        /javascript|onmouseover|onerror|style=|<a\b|<img/i
      );
    }
    for (const output of [JSON.stringify(withoutDisplayHtml), markdown]) {
      expect(output).not.toMatch(/<[a-z/!]/i);
      expect(output).not.toMatch(/javascript|onmouseover|onerror|style=|alert\(1\)/i);
    }
    // The readable report's formatted HTML is only what the audience allowlist admitted: plain
    // structure, no attributes, no links, and nothing at all for the refused body.
    expect(hostile.contentHtml).toBeNull();
    expect(mid.contentHtml).toContain('<li><strong>two</strong></li>');
    for (const visit of report.visits) {
      expect(visit.contentHtml ?? '').not.toMatch(
        /javascript|onmouseover|onerror|style=|<a\b|<img/i
      );
      expect(visit.contentHtml ?? '').not.toMatch(/<[a-z0-9]+\s+[a-z-]+=/i);
    }
  });

  it('withholds with a reason when reconstruction fails', async () => {
    await seedWalk(reconstructionFixture(), RUN, FULL_WALK);
    const { report, markdown } = await reportFor(RECON_ID, 'observer-safe');
    const end = report.visits[4];
    expect(end.content).toEqual({ status: 'withheld', reason: 'reconstruction-failed' });
    expect(markdown).not.toContain('{{ nobody }}');
    expect(markdown).toContain('Withheld');
  });

  it('labels reconstructed text as its own evidence level in the model and Markdown', async () => {
    await seedWalk(reconstructionFixture(), RUN, FULL_WALK);
    const { report, markdown } = await reportFor(RECON_ID, 'observer-safe');
    expect(report.visits[0].content.status).toBe('reconstructed');
    expect(markdown).toContain('reconstructed from saved state');
    expect(markdown).toContain('**Reconstructed from saved state**');
    const limit = report.limits.find((item) => item.id === 'reconstructed-from-saved-state');
    expect(limit?.text).toMatch(/saved run state/);
    expect(limit?.text).toMatch(/not a captured screenshot/i);
    expect(markdown).toContain('**Scenario name (metadata):** Reconstruction run');
    const { auditReportBasisText } = await import('./presentationAuditReport');
    expect(auditReportBasisText('reconstructed')).toMatch(/reconstructed from saved state/i);
  });

  it('points slides visits at their slides, drops the choice line and does not count it withheld', async () => {
    await seedWalk(reconstructionFixture(), RUN, FULL_WALK);
    const { report, markdown } = await reportFor(RECON_ID, 'observer-safe');
    const brief = report.visits[1];
    expect(brief.content).toEqual({ status: 'see-slides' });
    const section = markdown.split('### Visit 2:')[1].split('### Visit 3:')[0];
    expect(section).toContain('_Slides mode: see slides below._');
    expect(section).not.toContain('**Choice:**');
    // Only the hostile body and the unrenderable ending body are withheld.
    expect(report.withheldCount).toBe(2);
  });

  it('marks an undone choice and an ending that was left instead of stating them as final', async () => {
    await seedWalk(reconstructionFixture(), RUN, [...FULL_WALK, { undo: true }]);
    const { report, markdown } = await reportFor(RECON_ID, 'observer-safe');
    expect(report.visits.map((visit) => visit.sceneId)).toEqual([
      'opening',
      'brief',
      'mid',
      'hostile',
      'end',
      'hostile',
    ]);
    expect(report.visits[0].choice).toMatchObject({ status: 'recorded', standing: true });
    expect(report.visits[3].choice).toMatchObject({
      status: 'recorded',
      outputId: 'out-end',
      standing: false,
    });
    expect(report.summary).toMatchObject({ recordedChoices: 3, undoneChoices: 1 });
    expect(report.summary.ending).toMatchObject({ status: 'reached-then-left', visit: 5 });
    expect(markdown).toContain('Taken, later undone / not on the final saved route');
    expect(markdown).toContain('Reached at visit 5, then left');
    expect(markdown).not.toMatch(/Ending Scene: Reached at visit 5 \(/);
    expect(report.limits.map((limit) => limit.id)).toEqual(
      expect.arrayContaining(['undo', 'choices-undone', 'ending-left'])
    );
  });

  it('full facilitator attaches a handle-less edge only to a single-output Scene', async () => {
    await seedWalk(reconstructionFixture(), RUN, FULL_WALK);
    const { report } = await reportFor(RECON_ID, 'full-facilitator');
    const opening = report.visits[0].facilitator!.authoredOptions;
    expect(opening.map((option) => [option.outputId, option.destinations])).toEqual([
      ['out-go', [{ sceneId: 'brief', title: 'Briefing' }]],
      ['out-other', [{ sceneId: 'unshown', title: 'Other' }]],
    ]);
    const brief = report.visits[1].facilitator!.authoredOptions;
    expect(brief).toEqual([
      expect.objectContaining({
        outputId: 'out-next',
        destinations: [{ sceneId: 'mid', title: 'Response' }],
      }),
    ]);
  });
});

const HIDDEN = {
  comment: 'SECRET-COMMENT-IDIOM',
  refUrl: 'SECRET-REF-URL',
  refTitle: 'SECRET-REF-TITLE',
  linkUrl: 'SECRET-LINK-URL',
  linkTitle: 'SECRET-LINK-TITLE',
  htmlComment: 'SECRET-HTML-COMMENT',
  alt: 'SECRET-IMAGE-ALT',
  footnote: 'SECRET-FOOTNOTE',
  slideRef: 'SECRET-SLIDE-REF',
};
function smallFixture(
  id: string,
  engine: string | null,
  nodes: { id: string; data: Record<string, unknown> }[],
  edges: { id: string; source: string; target: string; sourceHandle?: string }[],
  variables: unknown[] = []
): Scenario {
  return {
    id,
    version: '3.0',
    startNodeId: nodes[0].id,
    meta: { title: 'Small run', created: AT, modified: AT },
    ...(engine ? { settings: { markup: { v: 1, engine } } } : {}),
    variables,
    nodes: nodes.map((node) => ({
      id: node.id,
      type: 'node',
      position: { x: 0, y: 0 },
      data: { sceneMode: 'decision', outputs: [], ...node.data },
    })),
    edges,
  } as unknown as Scenario;
}
const GO = [{ id: 'o', type: 'button', label: 'Go' }];
const A_TO_B = [{ id: 'e', source: 'a', target: 'b', sourceHandle: 'o' }];

describe('presentation audit report never quotes source participants did not see', () => {
  const legacyBody = [
    'Visible intro.',
    '',
    `[//]: # (${HIDDEN.comment})`,
    '',
    `See [the doc](https://intranet.example/${HIDDEN.linkUrl} "${HIDDEN.linkTitle}") and [ref][r].`,
    '',
    `[r]: https://x.example/${HIDDEN.refUrl} "${HIDDEN.refTitle}"`,
    '',
    'Esc \\*star\\* &amp; &copy;',
    '',
    'Setext heading',
    '==============',
    '',
    '## ATX heading',
  ].join('\n');

  it('reports the rendered text, not static source with hidden comments, link targets or definitions', async () => {
    await seedWalk(
      smallFixture(
        'hidden-legacy',
        'legacy',
        [
          { id: 'a', data: { title: 'A', content: legacyBody, outputs: GO } },
          { id: 'b', data: { title: 'B', content: 'Plain words only.' } },
        ],
        A_TO_B
      ),
      RUN,
      [{ choose: 'o' }]
    );
    const { report, markdown } = await reportFor('hidden-legacy', 'observer-safe');
    for (const secret of Object.values(HIDDEN))
      expect(reportText(report) + markdown).not.toContain(secret);
    expect(report.visits[0].content).toEqual({
      status: 'reconstructed',
      text: 'Visible intro.\nSee the doc and ref.\nEsc *star* & ©\nSetext heading\nATX heading',
    });
    // Text that renders exactly as authored is still quoted verbatim.
    expect(report.visits[1].content).toEqual({
      status: 'recorded-authored',
      text: 'Plain words only.',
    });
  });

  it('withholds static source it cannot establish when no engine is declared (A1)', async () => {
    const body = [
      'Visible intro.',
      '',
      `[//]: # (${HIDDEN.comment} facilitator answer is B)`,
      '',
      `[ref]: https://x.example/${HIDDEN.refUrl} "${HIDDEN.refTitle}"`,
      '',
      `See [the doc](https://intranet.example/${HIDDEN.linkUrl} "${HIDDEN.linkTitle}").`,
      '',
      `Note[^1]`,
      '',
      `[^1]: ${HIDDEN.footnote}`,
      '',
      `![${HIDDEN.alt}](https://x.example/i.png)`,
      '',
      `<!-- ${HIDDEN.htmlComment} -->`,
    ].join('\n');
    await seedWalk(
      smallFixture(
        'hidden-undeclared',
        null,
        [
          { id: 'a', data: { title: 'A', content: body, outputs: GO } },
          { id: 'b', data: { title: 'B', content: `Intro.\n\n[//]: # (${HIDDEN.comment})` } },
        ],
        A_TO_B
      ),
      RUN,
      [{ choose: 'o' }]
    );
    const { report, markdown } = await reportFor('hidden-undeclared', 'observer-safe');
    for (const secret of Object.values(HIDDEN))
      expect(reportText(report) + markdown).not.toContain(secret);
    expect(report.visits[0].content).toMatchObject({ status: 'withheld' });
    // Every engine renders the comment idiom to nothing, so the shown text is established.
    expect(report.visits[1].content).toEqual({ status: 'reconstructed', text: 'Intro.' });
  });

  it('reports a static slide as rendered, without its hidden reference definition', async () => {
    await seedWalk(
      smallFixture(
        'hidden-slide',
        'legacy',
        [
          {
            id: 'a',
            data: {
              title: 'A',
              sceneMode: 'slides',
              content: `Slide one\n\n[//]: # (${HIDDEN.slideRef})\n---\nSlide two`,
              outputs: GO,
            },
          },
          { id: 'b', data: { title: 'B', content: 'End' } },
        ],
        A_TO_B
      ),
      RUN,
      [{ choose: 'o' }]
    );
    const { report, markdown } = await reportFor('hidden-slide', 'observer-safe');
    expect(reportText(report) + markdown).not.toContain(HIDDEN.slideRef);
    expect(report.visits[0].slides.map((slide) => slide.content)).toEqual([
      { status: 'reconstructed', text: 'Slide one' },
      { status: 'recorded-authored', text: 'Slide two' },
    ]);
  });
});

describe('presentation audit report state attribution across undo', () => {
  const capture = () =>
    smallFixture(
      'undo-capture',
      'legacy',
      [
        {
          id: 'a',
          data: {
            title: 'A',
            content: 'Type an answer.',
            outputs: GO,
            logic: { onExit: [{ type: 'capture', var: 'answer', from: 'eventValue' }] },
          },
        },
        {
          id: 'b',
          data: {
            title: 'B',
            content: 'You said {{ answer }}.',
            outputs: [{ id: 'o2', type: 'button', label: 'Next' }],
          },
        },
        { id: 'c', data: { title: 'C', content: 'End' } },
      ],
      [...A_TO_B, { id: 'e2', source: 'b', target: 'c', sourceHandle: 'o2' }],
      [{ id: 'answer', type: 'string', initial: '' }]
    );

  it('withholds an earlier visit whose saved state was rewritten after undo (B1)', async () => {
    await seedWalk(capture(), RUN, [
      { choose: 'o', input: 'FIRST' },
      { undo: true },
      { choose: 'o', input: 'SECOND' },
    ]);
    const { report } = await reportFor('undo-capture', 'observer-safe');
    expect(report.visits.map((visit) => [visit.sceneId, visit.sceneVisit])).toEqual([
      ['a', 1],
      ['b', 1],
      ['a', 2],
      ['b', 2],
    ]);
    // The first visit to b showed FIRST; the saved PlayLog only holds SECOND.
    expect(report.visits[1].content).toEqual({ status: 'withheld', reason: 'state-not-recorded' });
    expect(report.visits[3].content).toEqual({ status: 'reconstructed', text: 'You said SECOND.' });
    const full = await reportFor('undo-capture', 'full-facilitator');
    expect(full.report.visits[0].facilitator?.answers).toBeNull();
    expect(full.report.visits[2].facilitator?.answers).toEqual([
      expect.objectContaining({
        id: 'answer',
        kind: 'typed',
        value: { ok: true, value: 'SECOND' },
      }),
    ]);
    expect(full.report.visits[2].facilitator?.variableChanges).toEqual([
      expect.objectContaining({ id: 'answer', before: { ok: true, value: '' } }),
    ]);
  });

  it('keeps each pass of a loop with its own state (B2)', async () => {
    await seedWalk(
      smallFixture(
        'loop',
        'legacy',
        [
          {
            id: 'a',
            data: {
              title: 'A',
              content: 'Count {{ n }}',
              outputs: [{ id: 'o', type: 'button', label: 'Loop' }],
              logic: { onEnter: [{ type: 'inc', var: 'n' }] },
            },
          },
        ],
        [{ id: 'e', source: 'a', target: 'a', sourceHandle: 'o' }],
        [{ id: 'n', type: 'number', initial: 0 }]
      ),
      RUN,
      [{ choose: 'o' }, { choose: 'o' }]
    );
    const { report } = await reportFor('loop', 'observer-safe');
    expect(report.visits.map((visit) => visit.content)).toEqual([
      { status: 'reconstructed', text: 'Count 1' },
      { status: 'reconstructed', text: 'Count 2' },
      { status: 'reconstructed', text: 'Count 3' },
    ]);
  });
});

describe('presentation audit report for Markdoc Scenarios', () => {
  const markdoc = () =>
    smallFixture(
      'markdoc-run',
      'markdoc',
      [
        {
          id: 'a',
          data: {
            title: 'Welcome {% $team %}',
            content: [
              'Hello {% $team %} team.',
              '',
              '{% if $alert %}SECRET-MARKDOC-FALSE{% else /%}No alert yet.{% /if %}',
              '',
              'When ready, [Go ahead](choice:o).',
            ].join('\n'),
            outputs: GO,
          },
        },
        {
          id: 'b',
          data: {
            title: 'Brief',
            sceneMode: 'slides',
            content: '# Brief for {% $team %}\n---\nSecond slide',
            outputs: [{ id: 'o2', type: 'button', label: 'Next' }],
          },
        },
        {
          id: 'c',
          data: { title: 'End', content: 'Closing {% if $alert %}SECRET-MARKDOC-UNCLOSED' },
        },
      ],
      [...A_TO_B, { id: 'e2', source: 'b', target: 'c', sourceHandle: 'o2' }],
      [
        { id: 'team', type: 'string', initial: 'Blue' },
        { id: 'alert', type: 'boolean', initial: false },
      ]
    );

  it('reconstructs titles, bodies and slides through the Markdoc render the participant window uses', async () => {
    await seedWalk(markdoc(), RUN, [{ choose: 'o' }, { choose: 'o2' }]);
    const { report, markdown } = await reportFor('markdoc-run', 'observer-safe');
    expect(reportText(report) + markdown).not.toContain('SECRET-MARKDOC');
    const [a, b] = report.visits;
    expect(a.title).toEqual({ status: 'reconstructed', text: 'Welcome Blue' });
    expect(a.content).toEqual({
      status: 'reconstructed',
      text: 'Hello Blue team.\nNo alert yet.\nWhen ready, Go ahead.',
    });
    expect(b.slides.map((slide) => slide.content)).toEqual([
      { status: 'reconstructed', text: 'Brief for Blue' },
      { status: 'reconstructed', text: 'Second slide' },
    ]);
  });

  it('withholds a Markdoc body whose render refused or failed', async () => {
    await seedWalk(markdoc(), RUN, [{ choose: 'o' }, { choose: 'o2' }]);
    const { report } = await reportFor('markdoc-run', 'observer-safe');
    expect(report.visits[2].content).toEqual({
      status: 'withheld',
      reason: 'reconstruction-failed',
    });
  });

  it('withholds a Markdoc body whose tag was printed literally instead of evaluated', async () => {
    const scenario = markdoc();
    scenario.nodes[2].data.content = 'Closing {% if $alert and $team %}LITERAL-GATE{% /if %}';
    await seedWalk(scenario, RUN, [{ choose: 'o' }, { choose: 'o2' }]);
    const { report, markdown } = await reportFor('markdoc-run', 'observer-safe');
    expect(reportText(report) + markdown).not.toContain('LITERAL-GATE');
    expect(report.visits[2].content).toEqual({
      status: 'withheld',
      reason: 'reconstruction-failed',
    });
  });
});

describe('presentation audit report on the public tabletop fixture', () => {
  it('reconstructs most observer content: withheld items drop from 74 before to at most 5', async () => {
    const publicFixture = (await import('@/lib/publicTabletopScenario.json'))
      .default as unknown as {
      scenario?: Scenario;
    } & Scenario;
    const fixture = JSON.parse(JSON.stringify(publicFixture.scenario ?? publicFixture)) as Scenario;
    const { getNodeOutputs } = await import('@/types/scenario');
    const runtime = await import('@/lib/runtime/playLog');
    // Plan the first routable option at each Scene, then walk it through the recorder.
    const steps: Step[] = [];
    let session = runtime.startSession(fixture, { seed: 7 });
    for (let guard = 0; guard < 60; guard++) {
      const node = fixture.nodes.find((candidate) => candidate.id === session.nodeId)!;
      const output = getNodeOutputs(node).find((candidate) =>
        runtime.probeTarget(fixture, session, candidate)
      );
      if (!output) break;
      steps.push({ choose: output.id });
      session = runtime.recordChoice(fixture, session, output);
    }
    await seedWalk(fixture, RUN, steps);
    const { report, markdown } = await reportFor(fixture.id, 'observer-safe');
    expect(report.visits.length).toBeGreaterThan(20);
    expect(report.summary.ending.status).toBe('reached');
    // The previous static-only rule withheld 74 items on this walk (0 after reconstruction).
    expect(report.withheldCount).toBeLessThanOrEqual(5);
    expect(markdown).not.toMatch(/\{\{|\{%|<[a-z/!]|javascript:|\(choice:/i);
  });
});
