import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import * as storage from '@/lib/storage';
import * as packaging from '@/lib/aiContextPackaging';
import * as validation from '@/lib/validateScenario';
import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import {
  createFacilitatorScenarioContextSession,
  FACILITATOR_SCENARIO_CONTEXT_FORMAT,
  FACILITATOR_SCENARIO_CONTEXT_MAX_BYTES,
  type FacilitatorScenarioContextSession,
} from './facilitatorScenarioContext';

const ID = 'synthetic-facilitator-preparation';
const KEY = `cynario_scenario_${ID}`;
const PROVENANCE_KEY = `cynario_scenario_provenance_${ID}`;
const DATE = '2026-09-04T10:00:00.000Z';

function scenario(): Scenario {
  return {
    id: ID,
    version: '3.0',
    startNodeId: 'briefing',
    meta: { title: 'Synthetic preparation', created: DATE, modified: DATE, description: '' },
    facilitation: {
      v: 1,
      supportDocuments: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          title: 'Inline support',
          content: 'SUPPORT-DOCUMENT-MARKER',
        },
      ],
    },
    nodes: [
      {
        id: 'briefing',
        type: 'decision',
        position: { x: 0, y: 0 },
        data: {
          title: 'Briefing',
          content: 'AUTHORED-MARKER',
          sceneMode: 'decision',
          perspectiveContext: 'PERSPECTIVE-MARKER',
          presenterNotes: 'NOTES-MARKER',
          aiGuidance: 'GUIDANCE-MARKER',
          outputs: [{ id: 'proceed', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'future',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: {
          title: 'Future reveal',
          content:
            'FUTURE-REVEAL-MARKER https://assets.example.test/reference data:text/plain;base64,U1lOVEhFVElD',
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [{ id: 'edge', source: 'briefing', target: 'future', sourceHandle: 'proceed' }],
  };
}
function seed(value = scenario()): void {
  localStorage.setItem(KEY, JSON.stringify(value));
}
function protect(): void {
  expect(
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: ID,
      sourceUrl: 'https://protected.example.test/source.json',
      sourceId: 'synthetic',
      revision: 'one',
      originalScenarioId: 'published-synthetic',
      importedAt: DATE,
      publisher: { status: 'unsigned' },
    })
  ).toBe(true);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function prepared(session: FacilitatorScenarioContextSession) {
  const result = await session.prepare();
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.reason);
  return result.prepared;
}
function copyOptions() {
  return {
    confirmDisclosure: vi.fn(async () => true),
    confirmProtected: vi.fn(async () => true),
    writeText: vi.fn(async (_text: string) => {}),
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('pre-session facilitator Scenario context', () => {
  it('does nothing on creation and prepares complete authored context without a run or writes', async () => {
    seed();
    localStorage.setItem('synthetic-live-sidecar', 'LIVE-SECRET-NOT-AUTHORED');
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const broadcast = vi.fn();
    vi.stubGlobal('BroadcastChannel', broadcast);
    const session = createFacilitatorScenarioContextSession(ID);
    expect(read).not.toHaveBeenCalled();
    const value = await prepared(session);
    expect(value.format).toBe(FACILITATOR_SCENARIO_CONTEXT_FORMAT);
    expect(value.purpose).toBe('pre-session');
    const authored = value.members.find((member) => member.path === 'scenario.json');
    expect(JSON.parse(authored!.text)).toEqual(
      jsonValue(storage.prepareScenarioForEmission(scenario()))
    );
    for (const marker of [
      'AUTHORED-MARKER',
      'FUTURE-REVEAL-MARKER',
      'PERSPECTIVE-MARKER',
      'NOTES-MARKER',
      'GUIDANCE-MARKER',
      'SUPPORT-DOCUMENT-MARKER',
      'https://assets.example.test/reference',
      'data:text/plain;base64,U1lOVEhFVElD',
    ]) {
      expect(value.copyText).toContain(marker);
    }
    expect(value.copyText).not.toContain('LIVE-SECRET-NOT-AUTHORED');
    expect(JSON.parse(value.copyText)).not.toHaveProperty('coordinate');
    expect(JSON.parse(value.copyText)).not.toHaveProperty('runContext');
    expect(new Set(read.mock.calls.map(([key]) => key))).toEqual(new Set([KEY, PROVENANCE_KEY]));
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(session.getFallback()).toEqual({ ok: false, reason: 'no-fallback' });
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.source)).toBe(true);
    expect(Object.isFrozen(value.members[0])).toBe(true);
    expect(Object.isFrozen(value.manifest.members[0])).toBe(true);
  });

  it('has deterministic, independently verifiable member/transfer bytes and digests', async () => {
    seed();
    const first = await prepared(createFacilitatorScenarioContextSession(ID));
    const second = await prepared(createFacilitatorScenarioContextSession(ID));
    expect(second).toEqual(first);
    const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
    const digest = (text: string) => createHash('sha256').update(text).digest('hex');
    for (const member of first.members) {
      expect(member.bytes).toBe(bytes(member.text));
      expect(member.sha256).toBe(digest(member.text));
    }
    expect(first.manifest.logicalBytes).toBe(
      first.members.reduce((sum, member) => sum + member.bytes, 0)
    );
    expect(first.manifest.combinedDigest).toBe(
      `sha256-${digest(canonicalJson(first.manifest.members))}`
    );
    expect(first.transferBytes).toBe(bytes(first.copyText));
    expect(first.transferDigest).toBe(`sha256-${digest(first.copyText)}`);
    expect(first.source.canonicalSnapshotDigest).toBe(
      `sha256-${digest(canonicalJson(jsonValue(storage.prepareScenarioForEmission(scenario()))))}`
    );
  });

  it('clones a returned snapshot before its first await rather than mixing mutable inputs', async () => {
    seed();
    const snapshot = storage.readSavedScenarioSnapshot(ID);
    if (snapshot.status !== 'ready') throw new Error('Missing synthetic source');
    vi.spyOn(storage, 'readSavedScenarioSnapshot').mockReturnValue(snapshot);
    const session = createFacilitatorScenarioContextSession(ID);
    const pending = session.prepare();
    snapshot.scenario.meta.title = 'MUTATED-AFTER-FIRST-AWAIT';
    snapshot.scenario.nodes[0].data.content = 'MUTATED-CONTENT';
    const result = await pending;
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.prepared.copyText).not.toContain('MUTATED-');
    expect(result.prepared.copyText).toContain('AUTHORED-MARKER');
  });

  it.each(['source-change', 'close', 'invalidate'] as const)(
    'cancels preparation across a hashing await on %s',
    async (action) => {
      seed();
      const barrier = deferred<void>();
      const entered = deferred<void>();
      const original = packaging.createAiPayloadFingerprint;
      vi.spyOn(packaging, 'createAiPayloadFingerprint').mockImplementationOnce(async (value) => {
        entered.resolve();
        await barrier.promise;
        return original(value);
      });
      const session = createFacilitatorScenarioContextSession(ID);
      const pending = session.prepare();
      await entered.promise;
      if (action === 'source-change')
        seed({ ...scenario(), meta: { ...scenario().meta, title: 'Changed' } });
      else session[action]();
      barrier.resolve();
      expect(await pending).toEqual({
        ok: false,
        reason:
          action === 'source-change' ? 'stale-source' : action === 'close' ? 'closed' : 'cancelled',
      });
    }
  );

  it.each(['source-change', 'close', 'invalidate', 'corrupt-provenance'] as const)(
    'rechecks authority after the packaging import await on %s before hashing',
    async (action) => {
      seed();
      const hash = vi.spyOn(packaging, 'createAiPayloadFingerprint');
      const session = createFacilitatorScenarioContextSession(ID);
      const pending = session.prepare();
      // Dynamic import always yields, including when its module is already cached.
      if (action === 'source-change') localStorage.removeItem(KEY);
      else if (action === 'corrupt-provenance') localStorage.setItem(PROVENANCE_KEY, '{');
      else session[action]();
      expect(await pending).toEqual({
        ok: false,
        reason:
          action === 'source-change'
            ? 'stale-source'
            : action === 'corrupt-provenance'
              ? 'provenance-check-failed'
              : action === 'close'
                ? 'closed'
                : 'cancelled',
      });
      expect(hash).not.toHaveBeenCalled();
      expect(session.getFallback().ok).toBe(false);
    }
  );

  it.each(['root-id', 'schema', 'modified', 'full-content', 'raw-bytes'] as const)(
    'binds %s rather than trusting content fingerprint alone',
    async (change) => {
      seed();
      const session = createFacilitatorScenarioContextSession(ID);
      const value = await prepared(session);
      const changed = scenario();
      if (change === 'root-id') changed.id = 'different-id';
      if (change === 'schema') changed.version = '99.0';
      if (change === 'modified') changed.meta.modified = '2026-09-05T10:00:00.000Z';
      if (change === 'full-content') changed.nodes[1].data.content = 'Changed future';
      if (change === 'root-id' || change === 'modified') {
        expect(await scenarioContentFingerprint(storage.prepareScenarioForEmission(changed))).toBe(
          value.source.contentFingerprint
        );
      }
      localStorage.setItem(KEY, JSON.stringify(changed) + (change === 'raw-bytes' ? '\n' : ''));
      const options = copyOptions();
      expect(await session.copy(options)).toEqual({ ok: false, reason: 'stale-source' });
      expect(options.confirmDisclosure).not.toHaveBeenCalled();
      expect(options.writeText).not.toHaveBeenCalled();
    }
  );

  it('requires exact fresh consent for each copy and exposes no fallback on refusal or thrown confirmation', async () => {
    seed();
    const session = createFacilitatorScenarioContextSession(ID);
    const value = await prepared(session);
    const options = copyOptions();
    options.confirmDisclosure.mockResolvedValueOnce(false);
    expect(await session.copy(options)).toEqual({ ok: false, reason: 'cancelled' });
    options.confirmDisclosure.mockRejectedValueOnce(new Error('Dialog failed'));
    expect(await session.copy(options)).toEqual({ ok: false, reason: 'confirmation-failed' });
    expect(options.writeText).not.toHaveBeenCalled();
    expect(session.getFallback().ok).toBe(false);
    expect(await session.copy(options)).toEqual({ ok: true, status: 'copied' });
    expect(await session.copy(options)).toEqual({ ok: true, status: 'copied' });
    expect(options.confirmDisclosure).toHaveBeenCalledTimes(4);
    expect(options.confirmDisclosure).toHaveBeenLastCalledWith(value);
    expect(options.writeText).toHaveBeenLastCalledWith(value.copyText);
  });

  it.each(['close', 'invalidate', 'source-change'] as const)(
    'cancels outstanding exact consent on %s',
    async (action) => {
      seed();
      const session = createFacilitatorScenarioContextSession(ID);
      await prepared(session);
      const consent = deferred<boolean>();
      const options = { ...copyOptions(), confirmDisclosure: () => consent.promise };
      const pending = session.copy(options);
      expect(await session.copy(copyOptions())).toEqual({ ok: false, reason: 'busy' });
      if (action === 'source-change') localStorage.removeItem(KEY);
      else session[action]();
      consent.resolve(true);
      expect(await pending).toEqual({
        ok: false,
        reason:
          action === 'close' ? 'closed' : action === 'invalidate' ? 'cancelled' : 'stale-source',
      });
      expect(options.writeText).not.toHaveBeenCalled();
      expect(session.getFallback().ok).toBe(false);
    }
  );

  it('regeneration cancels old consent and binds the next confirmation to new exact bytes', async () => {
    seed();
    const session = createFacilitatorScenarioContextSession(ID);
    const first = await prepared(session);
    const consent = deferred<boolean>();
    const options = { ...copyOptions(), confirmDisclosure: () => consent.promise };
    const pending = session.copy(options);
    seed({ ...scenario(), meta: { ...scenario().meta, title: 'New saved title' } });
    const second = await prepared(session);
    expect(second.copyText).not.toBe(first.copyText);
    consent.resolve(true);
    expect(await pending).toEqual({ ok: false, reason: 'cancelled' });
    expect(options.writeText).not.toHaveBeenCalled();
    const next = copyOptions();
    expect(await session.copy(next)).toEqual({ ok: true, status: 'copied' });
    expect(next.writeText).toHaveBeenCalledWith(second.copyText);
  });

  it('requires protected confirmation freshly and preserves classification when provenance disappears', async () => {
    seed();
    protect();
    const session = createFacilitatorScenarioContextSession(ID);
    await prepared(session);
    localStorage.removeItem(PROVENANCE_KEY);
    const options = copyOptions();
    options.confirmProtected.mockResolvedValueOnce(false);
    expect(await session.copy(options)).toEqual({ ok: false, reason: 'cancelled' });
    expect(options.writeText).not.toHaveBeenCalled();
    expect(await session.copy(options)).toEqual({ ok: true, status: 'copied' });
    expect(await session.copy(options)).toEqual({ ok: true, status: 'copied' });
    expect(options.confirmProtected).toHaveBeenCalledTimes(3);
    expect(options.confirmProtected).toHaveBeenLastCalledWith(
      expect.objectContaining({ confirmLabel: 'Copy full facilitator context' })
    );
  });

  it('requires newly protected provenance discovered after exact consent', async () => {
    seed();
    const session = createFacilitatorScenarioContextSession(ID);
    await prepared(session);
    const options = copyOptions();
    options.confirmDisclosure.mockImplementationOnce(async () => {
      protect();
      return true;
    });
    options.confirmProtected.mockResolvedValueOnce(false);
    expect(await session.copy(options)).toEqual({ ok: false, reason: 'cancelled' });
    expect(options.confirmProtected).toHaveBeenCalledOnce();
    expect(options.writeText).not.toHaveBeenCalled();
  });

  it.each(['corrupt', 'unavailable', 'source-change', 'close', 'invalidate'] as const)(
    'rechecks after protected confirmation for %s',
    async (change) => {
      seed();
      protect();
      const session = createFacilitatorScenarioContextSession(ID);
      await prepared(session);
      const options = copyOptions();
      options.confirmProtected.mockImplementationOnce(async () => {
        if (change === 'corrupt') localStorage.setItem(PROVENANCE_KEY, '{');
        if (change === 'unavailable')
          vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('Blocked');
          });
        if (change === 'source-change') localStorage.removeItem(KEY);
        if (change === 'close' || change === 'invalidate') session[change]();
        return true;
      });
      expect(await session.copy(options)).toEqual({
        ok: false,
        reason:
          change === 'close'
            ? 'closed'
            : change === 'invalidate'
              ? 'cancelled'
              : change === 'source-change'
                ? 'stale-source'
                : 'provenance-check-failed',
      });
      expect(options.writeText).not.toHaveBeenCalled();
      expect(session.getFallback().ok).toBe(false);
    }
  );

  it('offers only the authorized exact payload after clipboard denial and acknowledgement writes nothing', async () => {
    seed();
    const session = createFacilitatorScenarioContextSession(ID);
    const value = await prepared(session);
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const options = copyOptions();
    options.writeText.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
    expect(await session.copy(options)).toEqual({ ok: true, status: 'manual-copy-required' });
    expect(session.getFallback()).toEqual({
      ok: true,
      copyText: value.copyText,
      transferDigest: value.transferDigest,
    });
    expect(session.acknowledgeManualCopy()).toEqual({ ok: true });
    expect(session.getFallback()).toEqual({ ok: false, reason: 'no-fallback' });
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it.each([
    'close',
    'invalidate',
    'source-change',
    'new-protection',
    'corrupt-provenance',
  ] as const)('revokes fallback on %s', async (change) => {
    seed();
    const session = createFacilitatorScenarioContextSession(ID);
    await prepared(session);
    const options = copyOptions();
    options.writeText.mockRejectedValueOnce(new Error('Denied'));
    expect(await session.copy(options)).toEqual({ ok: true, status: 'manual-copy-required' });
    if (change === 'close' || change === 'invalidate') session[change]();
    if (change === 'source-change') localStorage.removeItem(KEY);
    if (change === 'new-protection') protect();
    if (change === 'corrupt-provenance') localStorage.setItem(PROVENANCE_KEY, '{');
    expect(session.getFallback().ok).toBe(false);
    expect(session.acknowledgeManualCopy().ok).toBe(false);
  });

  it('does not expose fallback when revocation races a pending clipboard rejection', async () => {
    seed();
    const session = createFacilitatorScenarioContextSession(ID);
    await prepared(session);
    const entered = deferred<void>();
    const clipboard = deferred<void>();
    const pending = session.copy({
      ...copyOptions(),
      writeText: () => {
        entered.resolve();
        return clipboard.promise;
      },
    });
    await entered.promise;
    session.invalidate();
    clipboard.reject(new Error('Denied'));
    expect(await pending).toEqual({ ok: false, reason: 'cancelled' });
    expect(session.getFallback().ok).toBe(false);
  });

  it.each(['missing', 'invalid', 'future', 'unavailable', 'corrupt-provenance'] as const)(
    'refuses %s sources without offering transfer',
    async (kind) => {
      if (kind !== 'missing') seed();
      if (kind === 'invalid') localStorage.setItem(KEY, '{');
      if (kind === 'future') seed({ ...scenario(), version: '99.0' });
      if (kind === 'corrupt-provenance') localStorage.setItem(PROVENANCE_KEY, '{');
      if (kind === 'unavailable') {
        const real = Storage.prototype.getItem;
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
          if (key === KEY) throw new Error('Unavailable');
          return real.call(this, key);
        });
      }
      const session = createFacilitatorScenarioContextSession(ID);
      expect(await session.prepare()).toEqual({
        ok: false,
        reason:
          kind === 'missing'
            ? 'source-missing'
            : kind === 'unavailable'
              ? 'source-unavailable'
              : kind === 'corrupt-provenance'
                ? 'provenance-check-failed'
                : 'source-invalid',
      });
      expect(await session.copy(copyOptions())).toEqual({ ok: false, reason: 'not-prepared' });
    }
  );

  it('enforces exact multibyte transfer and logical caps without truncating authored data URIs', async () => {
    // Isolate the 8 MiB package boundary from the stricter existing Scenario validity cap.
    vi.spyOn(validation, 'validateScenario').mockReturnValue({ ok: true, errors: [] });
    let raw = JSON.stringify(scenario());
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => (key === KEY ? raw : null));
    const baseScenario = scenario();
    baseScenario.meta.description = 'data:text/plain,';
    raw = JSON.stringify(baseScenario);
    const baseline = await prepared(createFacilitatorScenarioContextSession(ID));
    const scenarioBytes = baseline.members.find((member) => member.path === 'scenario.json')!.bytes;
    const digits = (value: number) => String(value).length;
    let available = FACILITATOR_SCENARIO_CONTEXT_MAX_BYTES - baseline.transferBytes;
    // The larger member/manifest decimal byte counts themselves consume transfer bytes.
    for (let i = 0; i < 3; i += 1) {
      const countOverhead =
        digits(baseline.manifest.logicalBytes + available) -
        digits(baseline.manifest.logicalBytes) +
        2 * (digits(scenarioBytes + available) - digits(scenarioBytes));
      available = FACILITATOR_SCENARIO_CONTEXT_MAX_BYTES - baseline.transferBytes - countOverhead;
    }
    const count = Math.floor(available / 2);
    baseScenario.meta.description += 'é'.repeat(count) + 'a'.repeat(available % 2);
    raw = JSON.stringify(baseScenario);
    const exact = await prepared(createFacilitatorScenarioContextSession(ID));
    expect(exact.transferBytes).toBe(FACILITATOR_SCENARIO_CONTEXT_MAX_BYTES);
    expect(exact.copyText).toContain(baseScenario.meta.description);
    expect(exact.manifest.logicalBytes).toBeLessThan(FACILITATOR_SCENARIO_CONTEXT_MAX_BYTES);
    baseScenario.meta.description += 'é';
    raw = JSON.stringify(baseScenario);
    expect(await createFacilitatorScenarioContextSession(ID).prepare()).toEqual({
      ok: false,
      reason: 'oversized',
    });
    baseScenario.meta.description =
      'data:text/plain,' +
      'é'.repeat(
        Math.floor((FACILITATOR_SCENARIO_CONTEXT_MAX_BYTES - baseline.manifest.logicalBytes) / 2) +
          1
      );
    raw = JSON.stringify(baseScenario);
    expect(await createFacilitatorScenarioContextSession(ID).prepare()).toEqual({
      ok: false,
      reason: 'oversized',
    });
  });
});
