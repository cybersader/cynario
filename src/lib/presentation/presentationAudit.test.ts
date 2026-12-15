import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { Scenario } from '@/types/scenario';

const ID = 'audit-fixture';
const RUN = '20000000-0000-4000-8000-000000000001';
const AT = '2026-09-09T00:00:00.000Z';
const PREFIX = {
  selection: `cynario_presentation_current_${ID}`,
  events: `cynario_presentation_events_run_${ID}::${RUN}`,
  play: `cynario_facilitated_play_run_${ID}::${RUN}`,
  mode: `cynario_presentation_mode_state_run_${ID}::${RUN}`,
  timer: `cynario_presentation_timer_run_${ID}::${RUN}`,
  lineage: `cynario_facilitation_ai_lineage_run_${ID}::${RUN}`,
  scenario: `cynario_scenario_${ID}`,
};

async function seed(count = 6, terminalLog = false) {
  const { prepareScenarioForEmission } = await import('@/lib/storage');
  const { presentationRunBinding, presentationOccurrenceKeyForRoute } =
    await import('./presentationEventLog');
  const scenario = prepareScenarioForEmission({
    id: ID,
    version: '3.0',
    startNodeId: 'opening',
    meta: { title: 'Audit fixture', created: AT, modified: AT },
    nodes: [
      {
        id: 'opening',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Opening',
          content: 'Opening text',
          sceneMode: 'decision',
          aiGuidance: 'SYNTHETIC_PRIVATE_NOTE',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish' }],
        },
      },
      {
        id: 'terminal',
        type: 'node',
        position: { x: 1, y: 0 },
        data: { title: 'Ending', content: 'Ending text', sceneMode: 'decision', outputs: [] },
      },
      {
        id: 'unshown',
        type: 'node',
        position: { x: 2, y: 0 },
        data: { title: 'Unshown', content: 'SYNTHETIC_UNSHOWN_BRANCH', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'opening', sourceHandle: 'finish', target: 'terminal' }],
  } as Scenario);
  const binding = await presentationRunBinding(scenario);
  const openingRoute = {
    playCreatedAt: AT,
    playSeed: 1,
    startNodeId: 'opening',
    route: [{ nodeId: 'opening', choice: null }],
  };
  const terminalRoute = {
    ...openingRoute,
    route: [
      { nodeId: 'opening', choice: 'finish' },
      { nodeId: 'terminal', choice: null },
    ],
  };
  const openingKey = await presentationOccurrenceKeyForRoute(openingRoute);
  const terminalKey = await presentationOccurrenceKeyForRoute(terminalRoute);
  const events = [];
  for (let occurrence = 1; occurrence <= count / 2; occurrence += 1) {
    const sceneId = occurrence === 2 ? 'terminal' : 'opening';
    const base = {
      occurrence,
      occurrenceId: `${RUN}:occurrence:${occurrence}`,
      occurrenceKey: occurrence === 2 ? terminalKey : openingKey,
      occurredAt: AT,
    };
    const seq = (occurrence - 1) * 2 + 1;
    events.push({
      ...base,
      seq,
      eventId: `${RUN}:${seq}`,
      type: 'scene.entered',
      data: { sceneId, sceneMode: 'decision' },
    });
    events.push({
      ...base,
      seq: seq + 1,
      eventId: `${RUN}:${seq + 1}`,
      type: 'decision.shown',
      data: {
        sceneId,
        sceneMode: 'decision',
        outputs:
          sceneId === 'terminal'
            ? []
            : [
                {
                  outputId: 'finish',
                  control: 'choice',
                  enabled: true,
                  surface: 'standard-affordances',
                  placement: 'after-content',
                },
              ],
      },
    });
  }
  const log = {
    v: 1,
    scenarioId: ID,
    undoModel: 'linear',
    seed: 1,
    startNodeId: 'opening',
    steps: terminalLog
      ? [
          {
            nodeId: 'opening',
            choice: 'finish',
            payload: { v: 1, input: 'SYNTHETIC_SAVED_ANSWER', records: {} },
          },
          { nodeId: 'terminal' },
        ]
      : [{ nodeId: 'opening' }],
    created: AT,
    modified: AT,
    scenarioModified: AT,
  };
  const raw = {
    selection: JSON.stringify({
      format: 'cynario-presentation-current/1',
      v: 1,
      binding,
      runId: RUN,
      selectedAt: AT,
    }),
    events: JSON.stringify({
      format: 'cynario-presentation-events/3',
      v: 3,
      binding,
      run: { id: RUN, revision: count / 2, createdAt: AT, updatedAt: AT },
      events,
      incomplete: null,
    }),
    play: JSON.stringify({
      format: 'cynario-facilitated-play/1',
      v: 1,
      binding,
      runId: RUN,
      revision: terminalLog ? 2 : 1,
      updatedAt: AT,
      playLog: log,
    }),
    mode: JSON.stringify({
      format: 'cynario-presentation-mode-state/1',
      v: 1,
      binding,
      runId: RUN,
      revision: 0,
      updatedAt: AT,
      state: null,
    }),
    timer: JSON.stringify({
      format: 'cynario-presentation-timer/1',
      v: 1,
      scenarioId: ID,
      runId: RUN,
      revision: 0,
      accumulatedMs: 0,
      runningSince: null,
      updatedAt: AT,
    }),
    lineage: JSON.stringify({
      format: 'cynario-facilitation-ai-lineage/1',
      v: 1,
      binding,
      runId: RUN,
      revision: 0,
      packId: '30000000-0000-4000-8000-000000000001',
      baseDigest: `sha256-${'a'.repeat(64)}`,
      lastUpdateSequence: 0,
      lastUpdateDigest: null,
      lastExportedEventSequence: 0,
      status: 'prepared',
      prepared: {
        kind: 'base',
        digest: `sha256-${'a'.repeat(64)}`,
        updateSequence: 0,
        parentDigest: null,
        eventCursor: count,
        preparedAt: AT,
      },
      lastTransferredAt: null,
      updatedAt: AT,
    }),
    scenario: JSON.stringify(scenario),
  };
  for (const [kind, value] of Object.entries(raw))
    localStorage.setItem(PREFIX[kind as keyof typeof PREFIX], value);
  return { raw, scenario, binding };
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

function unwrap<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('synthetic-operation-refused');
  return result.value;
}

async function capture() {
  const { createPresentationAuditSession } = await import('./presentationAuditDownload');
  const session = createPresentationAuditSession({ scenarioId: ID });
  const result = unwrap(await session.capture());
  return { session, ...result };
}

function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('synthetic-read-failed'));
    reader.readAsText(blob);
  });
}

describe('presentation audit existing-record capture', () => {
  it('imports and reviews six existing events without any storage mutations or ordinary initialization', async () => {
    const { raw } = await seed(6);
    vi.resetModules();
    vi.doMock('@/stores/scenarioStore', () => {
      throw new Error('ordinary-store-imported');
    });
    vi.doMock('@/components/ScenarioPlayer.svelte', () => {
      throw new Error('player-imported');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('unexpected-write');
    });
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('unexpected-remove');
    });
    const clear = vi.spyOn(Storage.prototype, 'clear').mockImplementation(() => {
      throw new Error('unexpected-clear');
    });
    try {
      const { session, view, snapshot } = await capture();
      expect(view.occurrences).toHaveLength(3);
      const terminal = unwrap(session.occurrence(snapshot, `${RUN}:occurrence:2`));
      expect(terminal.events.map((e) => e.eventId)).toEqual([`${RUN}:3`, `${RUN}:4`]);
      expect(terminal.terminalByMatchingScenario).toBe(true);
      expect(view.latestActivity?.sceneId).toBe('opening');
      expect(view.checkpoint).toMatchObject({
        status: 'validated',
        sceneId: 'opening',
        modeValidated: true,
      });
      expect(view.coverage.every((c) => c.inclusion === 'validated-raw')).toBe(true);
      expect(Object.isFrozen(view.occurrences[1].events[0])).toBe(true);
      expect(Object.keys(snapshot)).toEqual([]);
      expect(localStorage.getItem(PREFIX.events)).toBe(raw.events);
      expect(set).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      session.dispose();
    } finally {
      vi.doUnmock('@/stores/scenarioStore');
      vi.doUnmock('@/components/ScenarioPlayer.svelte');
    }
  });

  it('keeps four-event terminal evidence separate from the older checkpoint', async () => {
    await seed(4);
    const { view } = await capture();
    expect(view.latestActivity?.sceneId).toBe('terminal');
    expect(view.checkpoint).toMatchObject({ status: 'validated', sceneId: 'opening' });
    expect(view.warnings).toContain('route-disagreement');
  });

  it.each([1, 2, 3])('preserves supported v%i incomplete history', async (version) => {
    await seed();
    const event = JSON.parse(localStorage.getItem(PREFIX.events)!);
    event.format = `cynario-presentation-events/${version}`;
    event.v = version;
    event.incomplete = { reason: 'event-cap', at: AT, markerPersisted: true };
    localStorage.setItem(PREFIX.events, JSON.stringify(event));
    const { view, session, snapshot } = await capture();
    expect(view.occurrences).toHaveLength(3);
    expect(view.warnings).toContain('history-incomplete');
    expect((await session.prepare(snapshot)).ok).toBe(true);
  });

  it('round-trips all eligible raw records, saved values, authored notes and lineage digests', async () => {
    const { raw } = await seed(4, true);
    let downloaded: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      downloaded = blob as Blob;
      return 'blob:synthetic-audit';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { session, snapshot } = await capture();
    const prepared = unwrap(await session.prepare(snapshot));
    expect(Object.keys(prepared.prepared)).toEqual([]);
    expect(prepared.disclosure.includesSavedAnswersAndValues).toBe(true);
    const before = Object.fromEntries(
      Object.values(PREFIX).map((key) => [key, localStorage.getItem(key)])
    );
    expect(await session.download(prepared.prepared, { confirmScope: () => true })).toEqual({
      ok: true,
      value: { status: 'download-initiated' },
    });
    expect(click).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledTimes(1);
    const text = await blobText(downloaded!);
    const bundle = JSON.parse(text);
    expect(bundle.format).toBe('cynario-presentation-audit/1');
    for (const item of bundle.artifacts) {
      expect(item.raw).toBe(raw[item.artifact as keyof typeof raw]);
      expect(item.sourceDigest).toBe(
        `sha256-${createHash('sha256').update(item.raw).digest('hex')}`
      );
    }
    expect(text).toContain('SYNTHETIC_SAVED_ANSWER');
    expect(text).toContain('SYNTHETIC_PRIVATE_NOTE');
    expect(text).toContain('SYNTHETIC_UNSHOWN_BRANCH');
    expect(createHash('sha256').update(text).digest('hex')).toBe(
      prepared.disclosure.bundleDigest.slice(7)
    );
    expect(
      Object.fromEntries(Object.values(PREFIX).map((key) => [key, localStorage.getItem(key)]))
    ).toEqual(before);
  });

  it('attributes supported invalid contents as opaque but omits unknown identity semantics', async () => {
    await seed();
    const event = JSON.parse(localStorage.getItem(PREFIX.events)!);
    event.events[0].seq = 99;
    localStorage.setItem(PREFIX.events, JSON.stringify(event));
    localStorage.setItem(
      PREFIX.mode,
      JSON.stringify({ format: 'cynario-presentation-mode-state/99', v: 99 })
    );
    localStorage.setItem(PREFIX.timer, '{not-json');
    const { view } = await capture();
    expect(view.coverage.find((c) => c.artifact === 'events')).toMatchObject({
      inclusion: 'opaque-raw',
      issue: 'invalid-content',
    });
    expect(view.coverage.find((c) => c.artifact === 'mode')).toMatchObject({
      inclusion: 'omitted',
      issue: 'unsupported-version',
    });
    expect(view.coverage.find((c) => c.artifact === 'timer')).toMatchObject({
      inclusion: 'omitted',
      issue: 'unparseable',
    });
    expect(view.occurrences).toEqual([]);
    expect(view.checkpoint.status).toBe('validated');
  });

  it('does not attribute another run or unknown credential-bearing fields', async () => {
    await seed();
    const lineage = JSON.parse(localStorage.getItem(PREFIX.lineage)!);
    lineage.runId = '20000000-0000-4000-8000-000000000002';
    localStorage.setItem(PREFIX.lineage, JSON.stringify(lineage));
    const event = JSON.parse(localStorage.getItem(PREFIX.events)!);
    event.apiKey = 'SYNTHETIC_FORBIDDEN_FIELD';
    localStorage.setItem(PREFIX.events, JSON.stringify(event));
    const { view } = await capture();
    expect(view.coverage.find((c) => c.artifact === 'lineage')).toMatchObject({
      inclusion: 'omitted',
      issue: 'binding-mismatch',
    });
    expect(view.coverage.find((c) => c.artifact === 'events')).toMatchObject({
      inclusion: 'omitted',
      issue: 'identity-unverified',
    });
  });

  it.each(['missing', 'changed', 'corrupt', 'legacy-only'])(
    'keeps evidence when Scenario is %s without migration',
    async (mode) => {
      const { scenario, raw } = await seed();
      if (mode === 'changed')
        localStorage.setItem(
          PREFIX.scenario,
          JSON.stringify({
            ...scenario,
            meta: { ...scenario.meta, title: 'Changed content, same timestamp' },
          })
        );
      else if (mode === 'corrupt') localStorage.setItem(PREFIX.scenario, '{not-json');
      else {
        localStorage.removeItem(PREFIX.scenario);
        if (mode === 'legacy-only') localStorage.setItem('cynario_scenarios', `[${raw.scenario}]`);
      }
      const before = localStorage.getItem('cynario_scenarios');
      const write = vi.spyOn(Storage.prototype, 'setItem');
      const remove = vi.spyOn(Storage.prototype, 'removeItem');
      const { view, session, snapshot } = await capture();
      expect(view.occurrences).toHaveLength(3);
      expect(view.checkpoint.status).toBe('unvalidated');
      expect(view.coverage.find((c) => c.artifact === 'scenario')?.inclusion).toBe('omitted');
      expect(unwrap(await session.prepare(snapshot)).disclosure.includesMatchingScenario).toBe(
        false
      );
      expect(localStorage.getItem('cynario_scenarios')).toBe(before);
      expect(write).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    }
  );

  it('blocks export of oversized or unreadable sources while retaining other review evidence', async () => {
    await seed();
    localStorage.setItem(PREFIX.lineage, ' '.repeat(16 * 1024 + 1));
    const first = await capture();
    expect(first.view.occurrences).toHaveLength(3);
    expect(first.view.exportBlockReason).toBe('oversized');
    expect(await first.session.prepare(first.snapshot)).toEqual({ ok: false, reason: 'oversized' });
    await seed();
    const get = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (key === PREFIX.timer) throw new Error('unreadable');
      return get.call(this, key);
    });
    const second = await capture();
    expect(second.view.occurrences).toHaveLength(3);
    expect(await second.session.prepare(second.snapshot)).toEqual({
      ok: false,
      reason: 'source-unverifiable',
    });
  });

  it('accepts the exact lineage limit and records cursor disagreement without updating it', async () => {
    await seed();
    const lineage = JSON.parse(localStorage.getItem(PREFIX.lineage)!);
    lineage.prepared.eventCursor = 9;
    const raw = JSON.stringify(lineage);
    const padded = raw + ' '.repeat(16 * 1024 - new TextEncoder().encode(raw).byteLength);
    localStorage.setItem(PREFIX.lineage, padded);
    const { view, session, snapshot } = await capture();
    expect(view.coverage.find((c) => c.artifact === 'lineage')?.inclusion).toBe('validated-raw');
    expect(view.warnings).toContain('lineage-cursor-disagreement');
    expect((await session.prepare(snapshot)).ok).toBe(true);
    expect(localStorage.getItem(PREFIX.lineage)).toBe(padded);
  });

  it('refuses JSON-escaped aggregate output beyond 16 MiB before Blob allocation', async () => {
    const { raw } = await seed();
    const expanded =
      raw.scenario +
      '\n'.repeat(8 * 1024 * 1024 - new TextEncoder().encode(raw.scenario).byteLength);
    const nativeGet = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      return key === PREFIX.scenario ? expanded : nativeGet.call(this, key);
    });
    const blob = vi.spyOn(URL, 'createObjectURL');
    const { session, snapshot, view } = await capture();
    expect(view.coverage.find((c) => c.artifact === 'scenario')?.inclusion).toBe('validated-raw');
    expect(await session.prepare(snapshot)).toEqual({ ok: false, reason: 'oversized' });
    expect(blob).not.toHaveBeenCalled();
  });

  it('counts escaped UTF-8 exactly, including controls and unpaired surrogates', async () => {
    const { auditJsonByteLength } = await import('./presentationAudit');
    const value = {
      escaped: '\n\t\\"',
      unicode: 'é😀',
      lone: String.fromCharCode(0xd800),
      controls: String.fromCharCode(0, 1, 8, 12),
      nested: [true, null, -0, 1e30],
    };
    expect(auditJsonByteLength(value)).toBe(
      new TextEncoder().encode(JSON.stringify(value)).byteLength
    );
    expect(() => auditJsonByteLength(value, 3)).toThrow();
  });
});

describe('isolated canonical audit selection', () => {
  it.each(['exercise-alpha', 'a/b::c', 'évidence'])(
    'preserves legitimate non-UUID Scenario %s',
    async (id) => {
      const { parsePresentationAuditRoute } = await import('./presentationAuditSelection');
      expect(
        parsePresentationAuditRoute(`?id=${encodeURIComponent(id)}&expectedrun=${RUN}`)
      ).toEqual({ ok: true, value: { scenarioId: id, expectedRunId: RUN } });
    }
  );
  it.each([
    '',
    '?id=',
    '?id=a&id=b',
    '?id=a&expectedrun=',
    '?id=a&unexpected=x',
    '?id=%',
    '?id=%ff',
    '?id=%00',
    '?id=%20a',
    '?id=index',
    '?id=provenance_other',
    '?id=a&expectedrun=not-a-run',
  ])('rejects route %s', async (query) => {
    const { parsePresentationAuditRoute } = await import('./presentationAuditSelection');
    expect(parsePresentationAuditRoute(query)).toEqual({ ok: false, reason: 'invalid-selection' });
  });
  it('closes object-access errors without coercion or invoking getters', async () => {
    const { validatePresentationAuditSelection } = await import('./presentationAuditSelection');
    const getter = vi.fn(() => 'a');
    expect(
      validatePresentationAuditSelection(Object.defineProperty({}, 'scenarioId', { get: getter }))
    ).toEqual({ ok: false, reason: 'invalid-selection' });
    expect(getter).not.toHaveBeenCalled();
    expect(
      validatePresentationAuditSelection(
        new Proxy(
          {},
          {
            ownKeys() {
              throw new Error('private-value');
            },
          }
        )
      )
    ).toEqual({ ok: false, reason: 'invalid-selection' });
    expect(validatePresentationAuditSelection({ scenarioId: 12 })).toEqual({
      ok: false,
      reason: 'invalid-selection',
    });
    expect(
      validatePresentationAuditSelection({ scenarioId: 'a', expectedRunId: undefined })
    ).toEqual({ ok: false, reason: 'invalid-selection' });
  });
});
