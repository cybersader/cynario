import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type { AuditSnapshot, AuditPrepared } from './presentationAudit';

const ID = 'audit-download';
const RUN = '20000000-0000-4000-8000-000000000001';
const NEXT = '20000000-0000-4000-8000-000000000002';
const AT = '2026-09-09T00:00:00.000Z';
const pointerKey = `cynario_presentation_current_${ID}`;
const scenarioKey = `cynario_scenario_${ID}`;
const provenanceKey = `cynario_scenario_provenance_${ID}`;
const lineageKey = `cynario_facilitation_ai_lineage_run_${ID}::${RUN}`;

function unwrap<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('synthetic-operation-refused');
  return result.value;
}
async function seed() {
  const { prepareScenarioForEmission } = await import('@/lib/storage');
  const { presentationRunBinding } = await import('./presentationEventLog');
  const scenario = prepareScenarioForEmission({
    id: ID,
    version: '3.0',
    startNodeId: 'start',
    meta: { title: 'Download fixture', created: AT, modified: AT },
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: 'Synthetic content', outputs: [] },
      },
    ],
    edges: [],
  } as Scenario);
  const binding = await presentationRunBinding(scenario);
  localStorage.setItem(scenarioKey, JSON.stringify(scenario));
  localStorage.setItem(
    pointerKey,
    JSON.stringify({
      format: 'cynario-presentation-current/1',
      v: 1,
      binding,
      runId: RUN,
      selectedAt: AT,
    })
  );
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
async function open() {
  const { createPresentationAuditSession } = await import('./presentationAuditDownload');
  const session = createPresentationAuditSession({ scenarioId: ID });
  const capture = unwrap(await session.capture());
  const prepared = unwrap(await session.prepare(capture.snapshot));
  return { session, ...capture, ...prepared };
}
function defer<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
  await seed();
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic-audit');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

describe('nonallocating raw source admission', () => {
  async function rejectWithoutEncodingSource(
    key: string,
    raw: string,
    expectedBytes: number,
    artifact: 'events' | 'play' | 'mode' | 'timer' | 'lineage' | 'scenario' | null
  ) {
    const nativeGet = Storage.prototype.getItem;
    const before = nativeGet.call(localStorage, key);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      requested: string
    ) {
      return requested === key ? raw : nativeGet.call(this, requested);
    });
    const nativeEncode = TextEncoder.prototype.encode;
    let oversizedEncodeCalls = 0;
    vi.spyOn(TextEncoder.prototype, 'encode').mockImplementation(function (
      this: TextEncoder,
      input?: string
    ) {
      if (input === raw) {
        oversizedEncodeCalls += 1;
        throw new Error('oversized-source-encode');
      }
      return nativeEncode.call(this, input);
    });
    const hash = await import('@/lib/crypto/incrementalSha256');
    const nativeHash = hash.createIncrementalSha256;
    let oversizedHashCalls = 0;
    vi.spyOn(hash, 'createIncrementalSha256').mockImplementation(async () => {
      const hasher = await nativeHash();
      return {
        ...hasher,
        update(chunk: Uint8Array) {
          if (chunk.byteLength >= expectedBytes) {
            oversizedHashCalls += 1;
            throw new Error('oversized-source-hash');
          }
          return hasher.update(chunk);
        },
      };
    });
    const { createPresentationAuditSession } = await import('./presentationAuditDownload');
    const session = createPresentationAuditSession({ scenarioId: ID });
    const captured = unwrap(await session.capture());
    const reason = artifact === null ? 'provenance-check-failed' : 'oversized';
    expect(captured.view.exportBlockReason).toBe(reason);
    if (artifact !== null) {
      expect(captured.view.coverage.find((entry) => entry.artifact === artifact)).toMatchObject({
        inclusion: 'omitted',
        issue: 'oversized',
        observedUtf8Bytes: expectedBytes,
      });
    }
    expect(await session.prepare(captured.snapshot)).toEqual({ ok: false, reason });
    expect(oversizedEncodeCalls).toBe(0);
    expect(oversizedHashCalls).toBe(0);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(nativeGet.call(localStorage, key)).toBe(before);
    session.dispose();
  }

  it.each([
    ['events', `cynario_presentation_events_run_${ID}::${RUN}`, 512 * 1024],
    ['play', `cynario_facilitated_play_run_${ID}::${RUN}`, 1024 * 1024],
    ['mode', `cynario_presentation_mode_state_run_${ID}::${RUN}`, 8 * 1024],
    ['timer', `cynario_presentation_timer_run_${ID}::${RUN}`, 8 * 1024],
    ['lineage', lineageKey, 16 * 1024],
    ['scenario', scenarioKey, 8 * 1024 * 1024],
  ] as const)(
    'refuses oversized %s before encoding or hashing its full source',
    async (artifact, key, limit) => {
      const raw = '😀'.repeat(limit / 4) + 'x';
      await rejectWithoutEncodingSource(key, raw, limit + 1, artifact);
    }
  );

  it('refuses oversized provenance before allocating an encoded copy or hashing it', async () => {
    const raw = 'é'.repeat(8 * 1024) + 'x';
    await rejectWithoutEncodingSource(provenanceKey, raw, 16 * 1024 + 1, null);
  });

  it('counts a lone surrogate as three bytes at the over-limit boundary', async () => {
    const raw = 'é'.repeat(8191) + String.fromCharCode(0xd800);
    await rejectWithoutEncodingSource(lineageKey, raw, 16 * 1024 + 1, 'lineage');
  });

  it.each([
    ['empty', ''],
    ['ASCII', 'plain ASCII'],
    ['two-byte BMP', 'é'],
    ['three-byte BMP', '€'],
    ['astral pair', '😀'],
    ['lone high surrogate', String.fromCharCode(0xd800)],
    ['lone low surrogate', String.fromCharCode(0xdc00)],
    ['high followed by a pair', String.fromCharCode(0xd800, 0xd800, 0xdc00)],
    ['mixed units', 'Aé€😀' + String.fromCharCode(0xdc00, 0xd800) + 'z'],
    ['ASCII controls', String.fromCharCode(0, 1, 8, 9, 10, 13, 127)],
  ])(
    'matches TextEncoder measurement for %s without encoding the source to measure it',
    async (_name, raw) => {
      const nativeEncode = TextEncoder.prototype.encode;
      const expected = nativeEncode.call(new TextEncoder(), raw).byteLength;
      localStorage.setItem(lineageKey, raw);
      let sourceEncodeCalls = 0;
      vi.spyOn(TextEncoder.prototype, 'encode').mockImplementation(function (
        this: TextEncoder,
        input?: string
      ) {
        if (input === raw) sourceEncodeCalls += 1;
        return nativeEncode.call(this, input);
      });
      const { createPresentationAuditSession } = await import('./presentationAuditDownload');
      const session = createPresentationAuditSession({ scenarioId: ID });
      const captured = unwrap(await session.capture());
      expect(captured.view.coverage.find((entry) => entry.artifact === 'lineage')).toMatchObject({
        inclusion: 'omitted',
        issue: 'unparseable',
        observedUtf8Bytes: expected,
      });
      expect(sourceEncodeCalls).toBe(0);
      expect(captured.view.exportBlockReason).toBeNull();
      expect(localStorage.getItem(lineageKey)).toBe(raw);
      session.dispose();
    }
  );

  it.each([16 * 1024 - 1, 16 * 1024])(
    'preserves permitted lineage at %i UTF-8 bytes',
    async (bytes) => {
      const binding = JSON.parse(localStorage.getItem(pointerKey)!).binding;
      const body = JSON.stringify({
        format: 'cynario-facilitation-ai-lineage/1',
        v: 1,
        binding,
        runId: RUN,
        revision: 1,
        packId: '30000000-0000-4000-8000-000000000001',
        baseDigest: `sha256-${'a'.repeat(64)}`,
        lastUpdateSequence: 0,
        lastUpdateDigest: null,
        lastExportedEventSequence: 0,
        status: 'transferred',
        prepared: null,
        lastTransferredAt: AT,
        updatedAt: AT,
      });
      const raw = body + ' '.repeat(bytes - new TextEncoder().encode(body).byteLength);
      localStorage.setItem(lineageKey, raw);
      const { session, view, snapshot } = await open();
      expect(view.coverage.find((entry) => entry.artifact === 'lineage')).toMatchObject({
        inclusion: 'validated-raw',
        issue: null,
        observedUtf8Bytes: bytes,
      });
      expect((await session.prepare(snapshot)).ok).toBe(true);
      expect(localStorage.getItem(lineageKey)).toBe(raw);
      session.dispose();
    }
  );
});

describe('one-use audit download authority', () => {
  it('constructs without reading storage and returns closed invalid input', async () => {
    const { createPresentationAuditSession } = await import('./presentationAuditDownload');
    const get = vi.spyOn(Storage.prototype, 'getItem');
    const session = createPresentationAuditSession({ scenarioId: '' });
    expect(get).not.toHaveBeenCalled();
    expect(await session.capture()).toEqual({ ok: false, reason: 'invalid-selection' });
    expect(get).not.toHaveBeenCalled();
  });

  it('rejects forged, copied and cross-session handles without a sink', async () => {
    const one = await open();
    const two = await open();
    expect(await one.session.prepare(Object.freeze({}) as AuditSnapshot)).toEqual({
      ok: false,
      reason: 'invalid-handle',
    });
    expect(await two.session.prepare(one.snapshot)).toEqual({
      ok: false,
      reason: 'invalid-handle',
    });
    expect(
      await one.session.download(Object.freeze({}) as AuditPrepared, { confirmScope: () => true })
    ).toEqual({ ok: false, reason: 'invalid-handle' });
    expect(await two.session.download(one.prepared, { confirmScope: () => true })).toEqual({
      ok: false,
      reason: 'invalid-handle',
    });
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('consumes declined and successful preparations and requires fresh scope consent', async () => {
    const { session, snapshot, prepared } = await open();
    expect(await session.download(prepared, { confirmScope: () => false })).toEqual({
      ok: false,
      reason: 'consent-declined',
    });
    expect(await session.download(prepared, { confirmScope: () => true })).toEqual({
      ok: false,
      reason: 'invalid-handle',
    });
    const again = unwrap(await session.prepare(snapshot));
    const confirmation = vi.fn(() => true);
    expect(await session.download(again.prepared, { confirmScope: confirmation })).toEqual({
      ok: true,
      value: { status: 'download-initiated' },
    });
    expect(confirmation).toHaveBeenCalledTimes(1);
    expect(await session.download(again.prepared, { confirmScope: () => true })).toEqual({
      ok: false,
      reason: 'invalid-handle',
    });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  });

  it('rejects thrown scope consent as a closed confirmation failure', async () => {
    const { session, prepared } = await open();
    expect(
      await session.download(prepared, {
        confirmScope: () => {
          throw new Error('SYNTHETIC_SECRET');
        },
      })
    ).toEqual({ ok: false, reason: 'confirmation-failed' });
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'dispose'] as const)(
    '%s invalidates a pending scope confirmation without reviving preparation',
    async (action) => {
      const { session, prepared } = await open();
      const pendingConsent = defer<boolean>();
      const pending = session.download(prepared, { confirmScope: () => pendingConsent.promise });
      expect(session.getState()).toBe('authorizing');
      session[action]();
      pendingConsent.resolve(true);
      expect(await pending).toEqual({
        ok: false,
        reason: action === 'dispose' ? 'disposed' : 'cancelled',
      });
      expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
      expect(await session.download(prepared, { confirmScope: () => true })).toEqual({
        ok: false,
        reason: action === 'dispose' ? 'disposed' : 'invalid-handle',
      });
    }
  );

  it('keeps all later calls terminal after disposal', async () => {
    const { session, snapshot, prepared } = await open();
    session.dispose();
    session.cancel();
    session.dispose();
    expect(session.getState()).toBe('disposed');
    expect(await session.capture()).toEqual({ ok: false, reason: 'disposed' });
    expect(await session.prepare(snapshot)).toEqual({ ok: false, reason: 'disposed' });
    expect(session.occurrence(snapshot, 'missing')).toEqual({ ok: false, reason: 'disposed' });
    expect(await session.download(prepared, { confirmScope: () => true })).toEqual({
      ok: false,
      reason: 'disposed',
    });
  });

  it('blocks concurrent work and makes previous snapshots invalid after recapture', async () => {
    const { session, snapshot } = await open();
    const latest = unwrap(await session.capture());
    expect(await session.prepare(snapshot)).toEqual({ ok: false, reason: 'invalid-handle' });
    const preparation = unwrap(await session.prepare(latest.snapshot));
    const consent = defer<boolean>();
    const pending = session.download(preparation.prepared, { confirmScope: () => consent.promise });
    expect(await session.capture()).toEqual({ ok: false, reason: 'busy' });
    consent.resolve(false);
    await pending;
  });

  it('pins pointer bytes across capture attempts rather than following another run', async () => {
    const { session, snapshot } = await open();
    const pointer = JSON.parse(localStorage.getItem(pointerKey)!);
    pointer.runId = NEXT;
    localStorage.setItem(pointerKey, JSON.stringify(pointer));
    expect(await session.capture()).toEqual({ ok: false, reason: 'selection-changed' });
    session.cancel();
    expect(await session.prepare(snapshot)).toEqual({ ok: false, reason: 'invalid-handle' });
    expect(await session.capture()).toEqual({ ok: false, reason: 'selection-changed' });
  });

  it.each(['selection', 'scenario', 'lineage', 'provenance'])(
    'rejects %s changes during scope consent, including absence-to-presence',
    async (kind) => {
      const { session, prepared } = await open();
      const result = await session.download(prepared, {
        confirmScope: () => {
          const key =
            kind === 'selection'
              ? pointerKey
              : kind === 'scenario'
                ? scenarioKey
                : kind === 'lineage'
                  ? lineageKey
                  : provenanceKey;
          localStorage.setItem(key, (localStorage.getItem(key) ?? '') + ' ');
          return true;
        },
      });
      expect(result).toEqual({
        ok: false,
        reason: kind === 'selection' ? 'selection-changed' : 'source-changed',
      });
      expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    }
  );

  it('checks source immediately before the sink and releases the object URL on rejection', async () => {
    const { session, prepared } = await open();
    vi.mocked(URL.createObjectURL).mockImplementation(() => {
      localStorage.setItem(lineageKey, 'appeared');
      return 'blob:synthetic-audit';
    });
    expect(await session.download(prepared, { confirmScope: () => true })).toEqual({
      ok: false,
      reason: 'source-changed',
    });
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(document.querySelector('a')).toBeNull();
  });

  it('requires dedicated protected consent freshly and refuses its absence or decline', async () => {
    await protect();
    const first = await open();
    expect(await first.session.download(first.prepared, { confirmScope: () => true })).toEqual({
      ok: false,
      reason: 'confirmation-failed',
    });
    const second = unwrap(await first.session.prepare(first.snapshot));
    const confirm = vi.fn<import('@/lib/protectedTransferPolicy').ConfirmProtectedTransfer>(
      () => false
    );
    expect(
      await first.session.download(second.prepared, {
        confirmScope: () => true,
        confirmProtected: confirm,
      })
    ).toEqual({ ok: false, reason: 'consent-declined' });
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: 'Download this protected-source audit bundle?',
    });
    const third = unwrap(await first.session.prepare(first.snapshot));
    expect(
      await first.session.download(third.prepared, {
        confirmScope: () => true,
        confirmProtected: () => true,
      })
    ).toEqual({ ok: true, value: { status: 'download-initiated' } });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  });

  it('closes provenance corruption and unavailable provenance without exporting other records', async () => {
    localStorage.setItem(provenanceKey, '{not-json');
    const { createPresentationAuditSession } = await import('./presentationAuditDownload');
    const session = createPresentationAuditSession({ scenarioId: ID });
    const capture = unwrap(await session.capture());
    expect(capture.view.exportBlockReason).toBe('provenance-check-failed');
    expect(await session.prepare(capture.snapshot)).toEqual({
      ok: false,
      reason: 'provenance-check-failed',
    });
    expect(localStorage.getItem(provenanceKey)).toBe('{not-json');
  });

  it('does not downgrade prior protected classification when provenance disappears', async () => {
    await protect();
    const { session } = await open();
    localStorage.removeItem(provenanceKey);
    const capture = unwrap(await session.capture());
    const prepared = unwrap(await session.prepare(capture.snapshot));
    expect(await session.download(prepared.prepared, { confirmScope: () => true })).toEqual({
      ok: false,
      reason: 'confirmation-failed',
    });
  });

  it('rechecks provenance mutation during protected consent', async () => {
    await protect();
    const { session, prepared } = await open();
    expect(
      await session.download(prepared, {
        confirmScope: () => true,
        confirmProtected: () => {
          const source = JSON.parse(localStorage.getItem(provenanceKey)!);
          source.revision = 'changed';
          localStorage.setItem(provenanceKey, JSON.stringify(source));
          return true;
        },
      })
    ).toEqual({ ok: false, reason: 'source-changed' });
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('rejects source mutation while hashing a preparation', async () => {
    const { session, snapshot } = await open();
    const hash = await import('@/lib/crypto/incrementalSha256');
    const native = hash.createIncrementalSha256;
    vi.spyOn(hash, 'createIncrementalSha256').mockImplementationOnce(async () => {
      localStorage.setItem(lineageKey, 'appeared');
      return native();
    });
    expect(await session.prepare(snapshot)).toEqual({ ok: false, reason: 'source-changed' });
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('does not install an old capture after cancel and a newer capture completes', async () => {
    const { createPresentationAuditSession } = await import('./presentationAuditDownload');
    const hash = await import('@/lib/crypto/incrementalSha256');
    const native = hash.createIncrementalSha256;
    const pause = defer<void>();
    vi.spyOn(hash, 'createIncrementalSha256').mockImplementationOnce(async () => {
      await pause.promise;
      return native();
    });
    const session = createPresentationAuditSession({ scenarioId: ID });
    const old = session.capture();
    session.cancel();
    const current = unwrap(await session.capture());
    pause.resolve();
    expect(await old).toEqual({ ok: false, reason: 'cancelled' });
    expect(session.getState()).toBe('reviewing');
    expect((await session.prepare(current.snapshot)).ok).toBe(true);
  });

  it('does not write or remove storage when every storage write would fail', async () => {
    const { session, prepared } = await open();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('write-blocked');
    });
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('remove-blocked');
    });
    const clear = vi.spyOn(Storage.prototype, 'clear').mockImplementation(() => {
      throw new Error('clear-blocked');
    });
    expect(await session.download(prepared, { confirmScope: () => true })).toEqual({
      ok: true,
      value: { status: 'download-initiated' },
    });
    session.dispose();
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});
