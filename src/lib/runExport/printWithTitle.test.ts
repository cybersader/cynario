import { describe, expect, it, vi } from 'vitest';
import { printWithTitle, type PrintTitleTarget } from './printWithTitle';
import type { RunExportV1 } from './runExport';
import type { AuditReport } from '@/lib/presentation/presentationAuditReport';

/** A fake page: listeners by type, a title, and a print() whose behaviour each test chooses. */
function fakePage(title: string, onPrint: (fire: (type: string) => void) => void = () => {}) {
  const listeners = new Map<string, Set<() => void>>();
  const fire = (type: string) => [...(listeners.get(type) ?? [])].forEach((fn) => fn());
  const doc = { title };
  const titlesAtPrint: string[] = [];
  const win = {
    addEventListener: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
    print: vi.fn(() => {
      titlesAtPrint.push(doc.title);
      onPrint(fire);
    }),
  };
  const count = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  return {
    target: { document: doc, window: win } as unknown as PrintTitleTarget,
    doc,
    fire,
    titlesAtPrint,
    count,
  };
}

describe('printWithTitle', () => {
  it('prints under the given title and restores on afterprint inside print() (desktop)', () => {
    const page = fakePage('Run review | Cynario', (fire) => fire('afterprint'));
    printWithTitle('cynario-run-r1-participant', page.target);
    expect(page.titlesAtPrint).toEqual(['cynario-run-r1-participant']);
    expect(page.doc.title).toBe('Run review | Cynario');
    expect(page.count()).toBe(0);
  });

  it('restores on a delayed afterprint after print() returned (cancel on mobile)', () => {
    const page = fakePage('Run review | Cynario');
    printWithTitle('cynario-run-r1-participant', page.target);
    expect(page.doc.title).toBe('cynario-run-r1-participant');
    page.fire('afterprint');
    expect(page.doc.title).toBe('Run review | Cynario');
    expect(page.count()).toBe(0);
    page.fire('afterprint');
    expect(page.doc.title).toBe('Run review | Cynario');
  });

  it('restores on the next interaction when afterprint never arrives', () => {
    const page = fakePage('Run review | Cynario');
    printWithTitle('cynario-run-r1-participant', page.target);
    page.fire('pointerdown');
    expect(page.doc.title).toBe('Run review | Cynario');
    expect(page.count()).toBe(0);
  });

  it('a second print ends the first and keeps the original title for both', () => {
    const page = fakePage('Run review | Cynario');
    printWithTitle('cynario-run-r1-participant', page.target);
    printWithTitle('cynario-run-r1-full-facilitator', page.target);
    expect(page.titlesAtPrint).toEqual([
      'cynario-run-r1-participant',
      'cynario-run-r1-full-facilitator',
    ]);
    expect(page.doc.title).toBe('cynario-run-r1-full-facilitator');
    page.fire('afterprint');
    expect(page.doc.title).toBe('Run review | Cynario');
    expect(page.count()).toBe(0);
  });

  it('leaves a title another script set while the dialog was open', () => {
    const page = fakePage('Run review | Cynario');
    printWithTitle('cynario-run-r1-participant', page.target);
    page.doc.title = 'Scenario Home | Cynario';
    page.fire('afterprint');
    expect(page.doc.title).toBe('Scenario Home | Cynario');
  });

  it('restores and rethrows when print() throws', () => {
    const onEnd = vi.fn();
    const page = fakePage('Run review | Cynario', () => {
      throw new Error('blocked');
    });
    expect(() => printWithTitle('cynario-run-r1-participant', page.target, onEnd)).toThrow(
      'blocked'
    );
    expect(page.doc.title).toBe('Run review | Cynario');
    expect(page.count()).toBe(0);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe('print job lifetime (what may still print)', () => {
  it('stays open after print() returns until afterprint, then ends exactly once', () => {
    const onEnd = vi.fn();
    const page = fakePage('Run review | Cynario', (fire) => fire('beforeprint'));
    const job = printWithTitle('stem', page.target, onEnd);
    expect(job.ended()).toBe(false);
    expect(onEnd).not.toHaveBeenCalled();
    page.fire('afterprint');
    page.fire('afterprint');
    job.end();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(job.ended()).toBe(true);
  });

  it('accepts its own late beforeprint, but ends on a second print it did not start', () => {
    const onEnd = vi.fn();
    const page = fakePage('Run review | Cynario');
    const job = printWithTitle('stem', page.target, onEnd);
    page.fire('beforeprint'); // the phone renders this job's sheet after print() returned
    expect(job.ended()).toBe(false);
    page.fire('beforeprint'); // a later browser-menu Print with no afterprint in between
    expect(job.ended()).toBe(true);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(page.doc.title).toBe('Run review | Cynario');
  });

  it('a beforeprint inside print() is its own; any later one ends the job', () => {
    const page = fakePage('Run review | Cynario', (fire) => fire('beforeprint'));
    const job = printWithTitle('stem', page.target);
    page.fire('beforeprint');
    expect(job.ended()).toBe(true);
  });

  it('ends on Ctrl+P keydown, pagehide, or when the caller ends it', () => {
    for (const ending of ['keydown', 'pagehide', 'caller'] as const) {
      const onEnd = vi.fn();
      const page = fakePage('Run review | Cynario');
      const job = printWithTitle('stem', page.target, onEnd);
      if (ending === 'caller') job.end();
      else page.fire(ending);
      expect(onEnd, ending).toHaveBeenCalledTimes(1);
      expect(page.doc.title).toBe('Run review | Cynario');
      expect(page.count()).toBe(0);
    }
  });

  it('a newer job ends the older one first', () => {
    const first = vi.fn();
    const second = vi.fn();
    const page = fakePage('Run review | Cynario');
    printWithTitle('one', page.target, first);
    const job = printWithTitle('two', page.target, second);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    job.end();
    expect(page.doc.title).toBe('Run review | Cynario');
  });
});

describe('Save as PDF names match the other exports', () => {
  it('solo and presented run reports print under the JSON/CSV stem, audience included', async () => {
    const { runExportBasename, runExportFilename } = await import('./runExport');
    const data = (audience: string, kind: string) =>
      ({
        audience,
        run: {
          id: '0f8e2c1a-5b7d-4c3e-9a1f-2d4b6c7a4c92',
          kind,
          startedAt: '2026-12-03T15:00:00Z',
        },
        scenario: { title: 'Harbor Drill', contentVersion: '2' },
      }) as unknown as RunExportV1;
    const solo = data('participant', 'solo');
    expect(runExportFilename(solo, 'json')).toBe(`${runExportBasename(solo)}.json`);
    expect(runExportFilename(solo, 'csv')).toBe(`${runExportBasename(solo)}.csv`);
    expect(runExportBasename(solo)).toMatch(
      /^harbor-drill-v2-\d{4}-\d{2}-\d{2}-solo-participant-7a4c92$/
    );
    expect(runExportBasename(data('observer-safe', 'presented'))).toMatch(
      /-presented-observer-safe-7a4c92$/
    );
    expect(runExportBasename(data('full-facilitator', 'presented'))).toMatch(
      /-presented-full-facilitator-7a4c92$/
    );
  });

  it('the printed audit report uses the Markdown download stem', async () => {
    const { presentationAuditReportBasename, presentationAuditReportFilename } =
      await import('@/lib/presentation/presentationAuditReport');
    const report = {
      audience: 'observer-safe',
      evidence: { runId: 'r1' },
      summary: { scenarioTitle: { status: 'withheld' }, firstRecordedAt: null },
    } as unknown as AuditReport;
    expect(presentationAuditReportBasename(report)).toMatch(
      /^cynario-run-presented-audit-report-observer-safe-[0-9a-f]{8}$/
    );
    expect(presentationAuditReportFilename(report)).toBe(
      `${presentationAuditReportBasename(report)}.md`
    );
  });
});
