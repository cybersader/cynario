import { describe, expect, it } from 'vitest';
import {
  exportDate,
  exportSlug,
  MAX_RUN_EXPORT_STEM,
  runExportStem,
  shortRunId,
} from './exportName';
import { runExportBasename, runExportFilename, type RunExportV1 } from './runExport';
import { portableResultFilename, resultsCsvFilename } from '@/lib/resultEvidence';
import type { PortableResultEvidence } from '@/lib/resultEvidence';

const UUID = '0f8e2c1a-5b7d-4c3e-9a1f-2d4b6c7a4c92';
const SAFE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe('runExportStem', () => {
  it('builds the approved layout: title, version, date, kind, audience, short id', () => {
    expect(
      runExportStem({
        title: 'Harbor Drill',
        contentVersion: '2',
        startedAt: '2026-12-03T15:04:05.000Z',
        kind: 'solo',
        label: 'participant',
        runId: UUID,
      })
    ).toBe('harbor-drill-v2-2026-12-03-solo-participant-7a4c92');
  });

  it('keeps full facilitator and raw evidence explicit and distinct', () => {
    const base = { title: 'Harbor Drill', startedAt: '2026-12-03T15:00:00Z', runId: UUID };
    const names = ['observer-safe', 'full-facilitator', 'raw-evidence', 'participant'].map(
      (label) => runExportStem({ ...base, kind: 'presented', label })
    );
    expect(names[1]).toContain('-full-facilitator-');
    expect(names[2]).toContain('-raw-evidence-');
    expect(new Set(names).size).toBe(4);
  });

  it('drops missing or unusable parts instead of guessing them', () => {
    expect(runExportStem({ label: 'observer-safe', kind: 'presented', runId: UUID })).toBe(
      'cynario-run-presented-observer-safe-7a4c92'
    );
    expect(
      runExportStem({
        title: null,
        contentVersion: '1.2', // a version without a title says nothing on its own
        startedAt: 'not a date',
        kind: null,
        label: 'participant',
        runId: UUID,
      })
    ).toBe('cynario-run-participant-7a4c92');
  });

  it('folds accents, removes path-unsafe characters and never leaves an empty title', () => {
    const name = runExportStem({
      title: '../Café: Ransomware <Drill> / "Q4" \\ COM1? 🚢',
      contentVersion: 'Spring 2027',
      startedAt: '2026-12-03T00:00:00Z',
      kind: 'presented',
      label: 'observer-safe',
      runId: UUID,
    });
    expect(name).toBe(
      'cafe-ransomware-drill-q4-com1-spring-2027-2026-12-03-presented-observer-safe-7a4c92'
    );
    expect(name).toMatch(SAFE);
    // A title with no Latin letters or digits falls back rather than producing "-…".
    expect(
      runExportStem({ title: '演習 🚢', kind: 'solo', label: 'participant', runId: UUID })
    ).toBe('cynario-run-solo-participant-7a4c92');
  });

  it('bounds the length by shortening the title, never the parts that tell files apart', () => {
    const name = runExportStem({
      title: 'A very long scenario title '.repeat(20),
      contentVersion: 'release candidate number 12345',
      startedAt: '2026-12-03T00:00:00Z',
      kind: 'presented',
      label: 'full-facilitator',
      runId: UUID,
    });
    expect(name.length).toBeLessThanOrEqual(MAX_RUN_EXPORT_STEM);
    expect(name).toMatch(/-2026-12-03-presented-full-facilitator-7a4c92$/);
    expect(name).toMatch(SAFE);
  });

  it('short id comes from the random end of a UUID, or a hash, never a shared prefix', () => {
    expect(shortRunId(UUID)).toBe('7a4c92');
    // Two ids sharing a long common prefix still get different short ids.
    const a = shortRunId('run-2026-12-03-session-0001');
    const b = shortRunId('run-2026-12-03-session-0002');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(a.startsWith('run')).toBe(false);
    expect(shortRunId('30000000-0000-4000-8000-000000000001')).toBe('000001');
  });

  it('dates are the UTC date of the recorded time', () => {
    expect(exportDate('2026-12-03T23:30:00-05:00')).toBe('2026-12-04');
    expect(exportDate('')).toBe('');
    expect(exportDate(null)).toBe('');
    expect(exportSlug('Ünïcödé \u2014 Title', 48)).toBe('unicode-title');
  });
});

describe('run data, spreadsheet and Save as PDF share one stem', () => {
  const data = (over: Partial<Record<'title' | 'contentVersion' | 'startedAt', string | null>>) =>
    ({
      audience: 'participant',
      run: {
        id: UUID,
        kind: 'solo',
        startedAt: 'startedAt' in over ? over.startedAt : '2026-12-03T15:00:00Z',
        facilitator: 'Pat Example',
        participants: { count: 2, roles: ['Alex Private'] },
      },
      scenario: {
        title: 'title' in over ? over.title : 'Harbor Drill',
        contentVersion: 'contentVersion' in over ? over.contentVersion : '2',
      },
      steps: [{ answers: [{ value: 'secret free text answer' }] }],
    }) as unknown as RunExportV1;

  it('uses only the export’s own Scenario title and version, never typed names or answers', () => {
    const name = runExportBasename(data({}));
    expect(name).toBe('harbor-drill-v2-2026-12-03-solo-participant-7a4c92');
    expect(name).not.toMatch(/pat|alex|secret/);
    expect(runExportFilename(data({}), 'json')).toBe(`${name}.json`);
    expect(runExportFilename(data({}), 'csv')).toBe(`${name}.csv`);
  });

  it('a withheld title or version (null in the export) is left out of the name', () => {
    expect(runExportBasename(data({ contentVersion: null }))).toBe(
      'harbor-drill-2026-12-03-solo-participant-7a4c92'
    );
    expect(runExportBasename(data({ title: null, startedAt: null }))).toBe(
      'cynario-run-solo-participant-7a4c92'
    );
  });
});

describe('result files and the combined results spreadsheet', () => {
  const result = (title: string, label?: string) =>
    ({
      body: {
        resultId: 'sha256-3f9a1c2b7d4e0011223344556677889900aabbccddeeff00112233445566',
        scenarioRef: { title, version: '3.0', contentFingerprint: 'sha256-x' },
        run: { completedAt: '2026-12-03T10:00:00Z' },
        ...(label ? { participantClaim: { label, basis: 'self-asserted' } } : {}),
      },
    }) as unknown as PortableResultEvidence;

  it('names a signed result after its Scenario and date, never the participant label', () => {
    expect(portableResultFilename(result('Harbor Drill', 'Alex Private'))).toBe(
      'harbor-drill-2026-12-03-result-3f9a1c2b7d4e.cynario-result'
    );
    expect(portableResultFilename(result('演習'))).toBe(
      'scenario-2026-12-03-result-3f9a1c2b7d4e.cynario-result'
    );
  });

  it('names the combined CSV after its one Scenario, or generically when they differ', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const other = result('Harbor Drill');
    other.body.scenarioRef.contentFingerprint = 'sha256-y';
    expect(resultsCsvFilename([{ result: result('Harbor Drill') }, { result: other }], now)).toBe(
      'cynario-session-results-2026-12-03.csv'
    );
    expect(resultsCsvFilename([{ result: result('Harbor Drill') }], now)).toBe(
      'harbor-drill-session-results-2026-12-03.csv'
    );
    expect(
      resultsCsvFilename([{ result: result('Harbor Drill') }, { result: result('Other') }], now)
    ).toBe('cynario-session-results-2026-12-03.csv');
  });
});
