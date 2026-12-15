import { beforeEach, describe, expect, it } from 'vitest';
import { saveScenario, createScenario } from '@/lib/storage';
import {
  createHistoricalAuditSession,
  createPresentationAuditSession,
} from './presentationAuditDownload';
import { createFacilitatedPresentationRun, facilitatedPlayStorageKey } from './presenterSession';
import {
  listPresentationRuns,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
} from './presentationEventLog';
import { parsePresentationAuditRoute } from './presentationAuditSelection';
import type { AuditResult } from './presentationAudit';
const A = '10101010-2222-4444-8888-000000000001',
  B = '10101010-2222-4444-8888-000000000002';
function ok<T>(r: AuditResult<T>): T {
  if (!r.ok) throw Error(r.reason);
  return r.value;
}
beforeEach(() => localStorage.clear());
async function runs() {
  const scenario = saveScenario(createScenario('Local history fixture')).scenario;
  const id = scenario.id;
  for (const runId of [A, B])
    expect((await createFacilitatedPresentationRun(scenario, { runId })).status).toBe('created');
  return { id, session: createHistoricalAuditSession({ scenarioId: id, expectedRunId: A }) };
}
describe('read-only historical evidence', () => {
  it('does not repurpose a stale current entry; only explicit selection opens the previous run', async () => {
    const { id, session } = await runs();
    expect(
      await createPresentationAuditSession({ scenarioId: id, expectedRunId: A }).capture()
    ).toEqual({ ok: false, reason: 'selection-changed' });
    const before = { ...localStorage };
    const { view, snapshot } = ok(await session.capture());
    expect(view.runId).toBe(A);
    expect(view.selectedAt).toBeNull();
    expect(view.coverage.find((c) => c.artifact === 'selection')).toMatchObject({
      inclusion: 'omitted',
    });
    expect(ok(await session.prepare(snapshot)).disclosure.runId).toBe(A);
    expect({ ...localStorage }).toEqual(before);
  });
  it('reports an empty log as zero visits and does not infer a checkpoint', async () => {
    const { id, session } = await runs();
    localStorage.removeItem(facilitatedPlayStorageKey(id, A));
    const { view, snapshot } = ok(await session.capture());
    expect(view.occurrences).toHaveLength(0);
    expect(view.checkpoint).toEqual({ status: 'unavailable', reason: 'missing' });
    const { prepared } = ok(await session.prepare(snapshot));
    const result = ok(
      await session.report(prepared, { audience: 'observer-safe', format: 'printable' })
    );
    if (result.status !== 'printable') throw Error('expected report');
    expect(result.report.summary.recordedChoices).toBe(0);
    expect(result.report.summary.sceneVisits).toBe(0);
  });
  it('omits another run’s checkpoint filed at the requested key', async () => {
    const { id, session } = await runs();
    localStorage.setItem(
      facilitatedPlayStorageKey(id, A),
      localStorage.getItem(facilitatedPlayStorageKey(id, B))!
    );
    const { view } = ok(await session.capture());
    expect(view.coverage.find((c) => c.artifact === 'play')).toMatchObject({
      inclusion: 'omitted',
      issue: 'binding-mismatch',
    });
  });
  it.each(['missing log', 'swapped log', 'missing index', 'wrong index scenario'])(
    'refuses a stale or mismatched history entry: %s',
    async (kind) => {
      const { id, session } = await runs();
      const event = presentationRunStorageKey(id, A),
        index = presentationRunIndexStorageKey(id);
      if (kind === 'missing log') localStorage.removeItem(event);
      else if (kind === 'swapped log')
        localStorage.setItem(event, localStorage.getItem(presentationRunStorageKey(id, B))!);
      else if (kind === 'missing index') localStorage.removeItem(index);
      else
        localStorage.setItem(
          index,
          JSON.stringify({ ...JSON.parse(localStorage.getItem(index)!), scenarioId: 'other' })
        );
      expect(await session.capture()).toEqual({ ok: false, reason: 'selection-unidentifiable' });
      if (kind === 'missing log')
        expect(listPresentationRuns(id)).toMatchObject({
          status: 'ok',
          runs: [
            { status: 'none', runId: A },
            { status: 'ok', summary: { runId: B } },
          ],
        });
    }
  );
  it('rechecks index and evidence while consent is pending', async () => {
    const { id, session } = await runs();
    const { snapshot } = ok(await session.capture());
    const { prepared } = ok(await session.prepare(snapshot));
    expect(
      await session.report(prepared, {
        audience: 'full-facilitator',
        format: 'printable',
        confirmScope: () => {
          localStorage.removeItem(presentationRunIndexStorageKey(id));
          return true;
        },
      })
    ).toEqual({ ok: false, reason: 'selection-changed' });
  });
  it('recaptures the same history after an unrelated index update, but rejects changed evidence', async () => {
    const { id, session } = await runs();
    const { snapshot } = ok(await session.capture());
    const prepared = ok(await session.prepare(snapshot));
    const index = presentationRunIndexStorageKey(id);
    const listing = JSON.parse(localStorage.getItem(index)!);
    listing.runIds.push('10101010-2222-4444-8888-000000000003');
    localStorage.setItem(index, JSON.stringify(listing));
    expect(
      await session.report(prepared.prepared, { audience: 'observer-safe', format: 'printable' })
    ).toEqual({ ok: false, reason: 'selection-changed' });
    const fresh = ok(await session.capture());
    expect(fresh.view.runId).toBe(A);
    expect(ok(await session.prepare(fresh.snapshot)).disclosure.runId).toBe(A);
    const event = presentationRunStorageKey(id, A);
    localStorage.setItem(event, localStorage.getItem(event)! + ' ');
    expect((await session.capture()).ok).toBe(false);
  });
  it('reports unverifiable provenance independently of another blocked artifact', async () => {
    const { id, session } = await runs();
    localStorage.setItem(facilitatedPlayStorageKey(id, A), ' '.repeat(1024 * 1024 + 1));
    localStorage.setItem(`cynario_scenario_provenance_${id}`, 'unreadable');
    const capture = ok(await session.capture());
    expect(capture.view.coverage.find((c) => c.artifact === 'play')?.issue).toBe('oversized');
    expect(capture.sourceHandling).toBe('unverified');
    expect((await session.prepare(capture.snapshot)).ok).toBe(false);
  });
  it('requires an explicit exact ID and refuses ambiguous addresses', async () => {
    const { id } = await runs();
    expect(await createHistoricalAuditSession({ scenarioId: id }).capture()).toEqual({
      ok: false,
      reason: 'invalid-selection',
    });
    expect(parsePresentationAuditRoute(`?id=${id}&expectedrun=${B}&run=${A}`, 'run').ok).toBe(
      false
    );
    expect(parsePresentationAuditRoute(`?id=${id}&run=${A}`, 'run')).toMatchObject({
      ok: true,
      value: { scenarioId: id, expectedRunId: A },
    });
  });
});
