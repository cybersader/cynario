import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import * as packaging from '@/lib/aiContextPackaging';
import {
  createPresenterSectionCopySession,
  createFacilitatorScenarioContextSession,
  type FacilitatorScenarioContextPackage,
  type FacilitatorScenarioContextCopyOptions,
  type FacilitatorScenarioContextCopyResult,
  type FacilitatorScenarioContextSession,
  type PresenterSectionCopyPackage,
  type PresenterSectionCopyContext,
  type PresenterSectionCopySession,
} from './facilitatorScenarioContext';
import {
  createPresentationRun,
  openPresentationRecorder,
  presentationRunStorageKey,
  readPresentationRun,
  serializePresentationRun,
} from './presentationEventLog';
import {
  presentationCurrentRunStorageKey,
  serializePresentationCurrentRun,
} from './presentationCurrent';

const ID = 'synthetic-presenter-section';
const KEY = 'cynario_scenario_' + ID;
const RUN = '11111111-1111-4111-8111-111111111111';
const DATE = '2026-09-09T00:00:00.000Z';
const POINTER = presentationCurrentRunStorageKey(ID);
const EVENTS = presentationRunStorageKey(ID, RUN);
function scenario(): Scenario {
  return {
    id: ID,
    version: '3.0',
    startNodeId: 'start',
    meta: { title: 'Synthetic section copy', created: DATE, modified: DATE },
    facilitation: {
      v: 1,
      supportDocuments: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          title: 'All reference',
          content: 'REFERENCE é "quoted" \nFuture reference text',
        },
        { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', title: 'Empty reference', content: '' },
      ],
    },
    nodes: [
      {
        id: 'start',
        type: 'info',
        position: { x: 0, y: 0 },
        data: {
          title: 'Current authored title',
          content: 'BODY-EXCLUDED',
          sceneMode: 'custom',
          perspectiveContext: 'Current perspective',
          aiGuidance: 'Current guidance',
          presenterNotes: 'NOTES-EXCLUDED',
          outputs: [{ id: 'next', type: 'button', label: 'Next' }],
        },
      },
      {
        id: 'future',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: {
          title: 'Future Scene',
          content: 'FUTURE-BODY-EXCLUDED',
          aiGuidance: 'FUTURE-GUIDANCE-EXCLUDED',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'e', source: 'start', target: 'future', sourceHandle: 'next' }],
  };
}
function seed() {
  localStorage.setItem(KEY, JSON.stringify(scenario()));
}
function context(): PresenterSectionCopyContext {
  return { runId: null, sceneId: null, historyIncomplete: false };
}
function options() {
  return {
    confirmDisclosure: vi.fn(async (_prepared: unknown) => true),
    confirmProtected: vi.fn(async (_disclosure: unknown) => true),
    writeText: vi.fn(async (_text: string) => {}),
  };
}
async function prepare(session: PresenterSectionCopySession) {
  const result = await session.prepare();
  if (!result.ok) throw new Error(result.reason);
  return result.prepared;
}
async function run(count = 0) {
  const created = await createPresentationRun(scenario(), { runId: RUN, timestamp: DATE });
  if (created.status !== 'created') throw new Error(created.status);
  localStorage.setItem(
    POINTER,
    serializePresentationCurrentRun({
      format: 'cynario-presentation-current/1',
      v: 1,
      binding: created.log.binding,
      runId: RUN,
      selectedAt: DATE,
    })
  );
  const opened = await openPresentationRecorder(scenario(), RUN);
  if (opened.status !== 'ok') throw new Error(opened.status);
  for (let index = 0; index < count; index++) {
    const committed = await opened.recorder.commit({
      route: {
        playCreatedAt: DATE,
        playSeed: 1,
        startNodeId: 'start',
        route: [{ nodeId: 'start', choice: null }],
      },
      scene: { sceneId: 'start', sceneMode: 'custom' },
      occurredAt: DATE,
      forceNextOccurrence: true,
    });
    if (committed.status !== 'appended') throw new Error(committed.status);
  }
  return opened.recorder;
}
function protect() {
  saveScenarioProvenance({
    format: 'scenario-provenance/1',
    classification: 'protected-source',
    scenarioId: ID,
    sourceUrl: 'https://protected.example.test/synthetic',
    sourceId: 'synthetic',
    revision: 'one',
    originalScenarioId: 'original',
    importedAt: DATE,
    publisher: { status: 'unsigned' },
  });
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
beforeEach(() => {
  localStorage.clear();
  seed();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Presenter section copy exact-byte sessions', () => {
  it('copies all references including empty documents, but no full Scenario or unconfirmed guidance', async () => {
    const ctx = context();
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const broadcast = vi.fn();
    vi.stubGlobal('BroadcastChannel', broadcast);
    const session = createPresenterSectionCopySession(ID, 'world-reference', () => ctx);
    const prepared = await prepare(session);
    expect(prepared.counts).toEqual({ documents: 2, events: 0, sceneGuidance: false });
    const payload = JSON.parse(prepared.members[0].text);
    expect(payload.documents).toEqual(
      (scenario().facilitation?.supportDocuments ?? []).map(({ title, content }) => ({
        title,
        content,
      }))
    );
    expect(payload.currentSceneGuidance).toBeNull();
    for (const excluded of [
      'BODY-EXCLUDED',
      'NOTES-EXCLUDED',
      'FUTURE-GUIDANCE-EXCLUDED',
      'Current guidance',
    ])
      expect(prepared.copyText).not.toContain(excluded);
    expect(prepared.members.map((member) => member.path)).toEqual(['section.json']);
    expect(prepared.transferBytes).toBe(new TextEncoder().encode(prepared.copyText).byteLength);
    const transfer = options();
    expect(await session.copy(transfer)).toEqual({ ok: true, status: 'copied' });
    expect(transfer.writeText).toHaveBeenCalledWith(prepared.copyText);
    expect(write).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('includes only current confirmed Scene guidance, never other Scene notes', async () => {
    await run();
    const ctx = { runId: RUN, sceneId: 'start', historyIncomplete: false };
    const prepared = await prepare(
      createPresenterSectionCopySession(ID, 'world-reference', () => ctx)
    );
    expect(prepared.counts.sceneGuidance).toBe(true);
    expect(JSON.parse(prepared.members[0].text).currentSceneGuidance).toEqual({
      sceneId: 'start',
      titleFromCurrentAuthoredScenario: 'Current authored title',
      perspective: 'Current perspective',
      guidance: 'Current guidance',
    });
    expect(prepared.copyText).not.toContain('NOTES-EXCLUDED');
    expect(prepared.copyText).not.toContain('FUTURE-GUIDANCE-EXCLUDED');
  });

  it('copies every durable event beyond the latest ten, preserving order and title provenance', async () => {
    await run(12);
    const ctx = { runId: RUN, sceneId: 'start', historyIncomplete: false };
    const prepared = await prepare(
      createPresenterSectionCopySession(ID, 'confirmed-events', () => ctx)
    );
    const payload = JSON.parse(prepared.members[0].text);
    expect(prepared.counts.events).toBe(12);
    expect(payload.events.map((event: { sequence: number }) => event.sequence)).toEqual(
      Array.from({ length: 12 }, (_, index) => index + 1)
    );
    expect(payload.events[0].titleFromCurrentAuthoredScenario).toBe('Current authored title');
    expect(payload.boundary).toContain('not a complete session transcript');
    expect(payload.boundary).toContain('No incomplete marker does not prove complete history');
    expect(prepared.copyText).not.toContain('REFERENCE é');
    expect(prepared.copyText).not.toContain('BODY-EXCLUDED');
  });

  it.each(['durable', 'presenter'] as const)(
    'preserves a valid %s incomplete-history warning',
    async (source) => {
      await run(1);
      const ctx = { runId: RUN, sceneId: 'start', historyIncomplete: source === 'presenter' };
      if (source === 'durable') {
        const read = readPresentationRun(ID, RUN);
        if (read.status !== 'ok') throw new Error(read.status);
        read.log.incomplete = { reason: 'event-cap', at: DATE, markerPersisted: true };
        localStorage.setItem(EVENTS, serializePresentationRun(read.log));
      }
      const prepared = await prepare(
        createPresenterSectionCopySession(ID, 'confirmed-events', () => ctx)
      );
      expect(prepared.historyIncomplete).toBe(true);
      expect(prepared.counts.events).toBe(1);
    }
  );

  it.each(['missing', 'corrupt', 'future', 'binding', 'unreadable'] as const)(
    'refuses %s event history rather than inventing an empty transcript',
    async (failure) => {
      await run();
      if (failure === 'missing') localStorage.removeItem(EVENTS);
      if (failure === 'corrupt') localStorage.setItem(EVENTS, '{');
      if (failure === 'future') localStorage.setItem(EVENTS, JSON.stringify({ format: 'future' }));
      if (failure === 'binding') {
        const raw = JSON.parse(localStorage.getItem(EVENTS)!);
        raw.binding.scenarioModified = '2026-09-10T00:00:00.000Z';
        localStorage.setItem(EVENTS, JSON.stringify(raw));
      }
      if (failure === 'unreadable') {
        const get = Storage.prototype.getItem;
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
          if (key === EVENTS) throw new Error('unavailable');
          return get.call(this, key);
        });
      }
      const session = createPresenterSectionCopySession(ID, 'confirmed-events', () => ({
        runId: RUN,
        sceneId: 'start',
        historyIncomplete: false,
      }));
      expect((await session.prepare()).ok).toBe(false);
      expect(session.getFallback().ok).toBe(false);
    }
  );

  it.each(['source', 'pointer', 'events', 'scene', 'warning', 'provenance', 'cancel'] as const)(
    'revokes exact bytes on %s drift across confirmation',
    async (change) => {
      await run(1);
      const ctx = { runId: RUN, sceneId: 'start', historyIncomplete: false };
      const session = createPresenterSectionCopySession(ID, 'world-reference', () => ctx);
      await prepare(session);
      const transfer = options();
      transfer.confirmDisclosure.mockImplementation(async () => {
        if (change === 'source') localStorage.setItem(KEY, localStorage.getItem(KEY)! + '\n');
        if (change === 'pointer')
          localStorage.setItem(POINTER, localStorage.getItem(POINTER)! + '\n');
        if (change === 'events') {
          const raw = JSON.parse(localStorage.getItem(EVENTS)!);
          raw.run.revision += 1;
          localStorage.setItem(EVENTS, JSON.stringify(raw));
        }
        if (change === 'scene') ctx.sceneId = 'future';
        if (change === 'warning') ctx.historyIncomplete = true;
        if (change === 'provenance') localStorage.setItem('cynario_scenario_provenance_' + ID, '{');
        if (change === 'cancel') session.invalidate();
        return true;
      });
      expect((await session.copy(transfer)).ok).toBe(false);
      expect(transfer.writeText).not.toHaveBeenCalled();
      expect(session.getFallback().ok).toBe(false);
    }
  );

  it.each(['world-reference', 'confirmed-events'] as const)(
    'requires fresh truthful protected disclosure for %s',
    async (kind) => {
      await run();
      protect();
      const session = createPresenterSectionCopySession(ID, kind, () => ({
        runId: RUN,
        sceneId: 'start',
        historyIncomplete: false,
      }));
      await prepare(session);
      const transfer = options();
      transfer.confirmProtected.mockResolvedValueOnce(false);
      expect((await session.copy(transfer)).ok).toBe(false);
      expect(transfer.writeText).not.toHaveBeenCalled();
      expect(transfer.confirmProtected.mock.calls[0][0]).toMatchObject({
        confirmLabel: kind === 'world-reference' ? 'Copy World Reference' : 'Copy Confirmed Events',
      });
      expect((await session.copy(transfer)).ok).toBe(true);
      expect(transfer.confirmProtected).toHaveBeenCalledTimes(2);
    }
  );

  it('keeps exact fallback bytes and revokes selection/ack authority on warning drift', async () => {
    await run();
    const ctx = { runId: RUN, sceneId: 'start', historyIncomplete: false };
    const session = createPresenterSectionCopySession(ID, 'confirmed-events', () => ctx);
    const prepared = await prepare(session);
    const transfer = options();
    transfer.writeText.mockRejectedValue(new Error('clipboard denied'));
    expect(await session.copy(transfer)).toEqual({ ok: true, status: 'manual-copy-required' });
    expect(session.getFallback()).toEqual({
      ok: true,
      copyText: prepared.copyText,
      transferDigest: prepared.transferDigest,
    });
    ctx.historyIncomplete = true;
    expect(session.getFallback().ok).toBe(false);
    expect(session.acknowledgeManualCopy().ok).toBe(false);
  });

  it('refuses an oversized final transfer without truncation or a clipboard sink', async () => {
    const real = packaging.prettyCanonicalJson;
    vi.spyOn(packaging, 'prettyCanonicalJson').mockImplementation((value) => {
      if (typeof value === 'object' && value !== null && 'manifest' in value)
        return 'x'.repeat(8 * 1024 * 1024 + 1);
      return real(value);
    });
    const session = createPresenterSectionCopySession(ID, 'world-reference', context);
    expect(await session.prepare()).toEqual({ ok: false, reason: 'oversized' });
    const transfer = options();
    expect((await session.copy(transfer)).ok).toBe(false);
    expect(transfer.writeText).not.toHaveBeenCalled();
  });

  it('does not report success when the source changes while clipboard fulfillment is pending', async () => {
    const session = createPresenterSectionCopySession(ID, 'world-reference', context);
    await prepare(session);
    const entered = deferred();
    const barrier = deferred();
    const transfer = options();
    transfer.writeText.mockImplementation(async () => {
      entered.resolve();
      await barrier.promise;
    });
    const pending = session.copy(transfer);
    await entered.promise;
    localStorage.removeItem(KEY);
    barrier.resolve();
    expect((await pending).ok).toBe(false);
    expect(transfer.writeText).toHaveBeenCalledTimes(1);
    expect(session.getFallback().ok).toBe(false);
  });
});

describe('Presenter section copy callback compatibility', () => {
  it('keeps the public pre-session options narrow and accepts explicitly typed legacy callers', async () => {
    expectTypeOf<
      Parameters<FacilitatorScenarioContextSession['copy']>[0]
    >().toEqualTypeOf<FacilitatorScenarioContextCopyOptions>();
    expectTypeOf<
      Parameters<FacilitatorScenarioContextCopyOptions['confirmDisclosure']>[0]
    >().toEqualTypeOf<FacilitatorScenarioContextPackage>();
    expectTypeOf<
      Parameters<Parameters<PresenterSectionCopySession['copy']>[0]['confirmDisclosure']>[0]
    >().toEqualTypeOf<PresenterSectionCopyPackage>();
    const legacy = createFacilitatorScenarioContextSession(ID);
    const result = await legacy.prepare();
    if (!result.ok) throw new Error(result.reason);
    const legacyOptions: FacilitatorScenarioContextCopyOptions = {
      confirmDisclosure: (value: FacilitatorScenarioContextPackage) =>
        value === result.prepared && value.purpose === 'pre-session',
      writeText: vi.fn(async (_text: string) => {}),
    };
    const copied: FacilitatorScenarioContextCopyResult = await legacy.copy(legacyOptions);
    expect(copied).toEqual({ ok: true, status: 'copied' });
    expect(legacyOptions.writeText).toHaveBeenCalledWith(result.prepared.copyText);
    const section = createPresenterSectionCopySession(ID, 'world-reference', context);
    const sectionPackage = await prepare(section);
    const confirmDisclosure = vi.fn(
      (value: PresenterSectionCopyPackage) =>
        value === sectionPackage && value.purpose === 'world-reference'
    );
    expect(await section.copy({ confirmDisclosure, writeText: vi.fn(async () => {}) })).toEqual({
      ok: true,
      status: 'copied',
    });
    expect(confirmDisclosure).toHaveBeenCalledWith(sectionPackage);
  });
});
