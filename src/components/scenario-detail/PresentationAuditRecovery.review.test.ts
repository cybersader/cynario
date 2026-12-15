import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AuditCapture,
  AuditDownloadDisclosure,
  AuditPreparation,
  AuditPrepared,
  AuditResult,
  AuditSnapshot,
  AuditView,
} from '@/lib/presentation/presentationAudit';
import type { PresentationAuditSession } from '@/lib/presentation/presentationAuditDownload';
import { buildPresentationAuditReport } from '@/lib/presentation/presentationAuditReport';

/** The review page: one audience setting, one Export area, typed facilitator details. Synthetic. */
const RUN = '22222222-2222-4222-8222-222222222222';
const TIME = '2026-10-05T14:00:00.000Z';
const SNAPSHOT = Object.freeze({}) as AuditSnapshot;
const PREPARED = Object.freeze({}) as AuditPrepared;

function view(): AuditView {
  return {
    scenarioId: 'review-synthetic',
    runId: RUN,
    selectedAt: TIME,
    capturedAt: TIME,
    scenario: { status: 'matching', title: 'Synthetic review' },
    coverage: [
      { artifact: 'events', inclusion: 'validated-raw', issue: null, observedUtf8Bytes: 200 },
    ],
    occurrences: [
      {
        occurrenceId: 'one',
        occurrence: 1,
        occurrenceKey: `sha256-${'a'.repeat(64)}`,
        sceneId: 'opening',
        titleFromMatchingSavedScenario: 'Opening',
        firstSequence: 1,
        lastSequence: 1,
        firstRecordedAt: TIME,
        lastRecordedAt: TIME,
        terminalByMatchingScenario: true,
        events: [
          {
            eventId: 'one-entered',
            sequence: 1,
            type: 'scene.entered',
            recordedAt: TIME,
            displayedOptionCount: null,
            slidePosition: null,
          },
        ],
      },
    ],
    latestActivity: null,
    checkpoint: { status: 'none' },
    warnings: [],
    exportBlockReason: null,
  };
}
function disclosure(v: AuditView): AuditDownloadDisclosure {
  return {
    format: 'cynario-presentation-audit/1',
    scenarioId: v.scenarioId,
    runId: v.runId,
    capturedAt: TIME,
    filename: `cynario-audit-${RUN}.json`,
    serializedUtf8Bytes: 2000,
    bundleDigest: `sha256-${'b'.repeat(64)}`,
    coverage: v.coverage,
    warnings: v.warnings,
    includesSavedAnswersAndValues: true,
    includesMatchingScenario: true,
    includesNotesAndUnshownBranches: true,
    destination: 'local-download',
  };
}

let session: PresentationAuditSession;
let svelte: typeof import('svelte');
const mounted: ReturnType<(typeof import('svelte'))['mount']>[] = [];

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  document.body.innerHTML = '';
  history.replaceState(null, '', `/scenarios/review?id=review-synthetic&expectedrun=${RUN}`);
  const v = view();
  session = {
    getState: () => 'reviewing',
    capture: vi.fn(
      async (): Promise<AuditResult<AuditCapture>> => ({
        ok: true,
        value: { snapshot: SNAPSHOT, view: v, sourceHandling: 'ordinary' },
      })
    ),
    occurrence: vi.fn(),
    prepare: vi.fn(
      async (): Promise<AuditResult<AuditPreparation>> => ({
        ok: true,
        value: { prepared: PREPARED, disclosure: disclosure(v) },
      })
    ),
    download: vi.fn<PresentationAuditSession['download']>(async (_prepared, consent) => {
      if (!(await consent.confirmScope(disclosure(v))))
        return { ok: false, reason: 'consent-declined' };
      return { ok: true, value: { status: 'download-initiated' } };
    }),
    report: vi.fn<PresentationAuditSession['report']>(async (_prepared, request) => {
      if (
        request.audience === 'full-facilitator' &&
        !(await request.confirmScope?.({
          audience: request.audience,
          format: request.format,
          disclosure: disclosure(v),
        }))
      )
        return { ok: false, reason: 'consent-declined' };
      if (request.format !== 'printable')
        return {
          ok: true,
          value: {
            status: 'download-initiated',
            filename: `cynario-run-${RUN}.${request.format === 'run-json' ? 'json' : 'csv'}`,
          },
        };
      const report = await buildPresentationAuditReport({
        audience: request.audience,
        view: v,
        disclosure: disclosure(v),
        scenario: null,
        events: null,
        play: null,
        timer: null,
      });
      return { ok: true, value: { status: 'printable', report } };
    }),
    cancel: vi.fn(),
    dispose: vi.fn(),
  };
  vi.doMock('@/lib/presentation/presentationAuditDownload', () => ({
    createPresentationAuditSession: () => session,
    createHistoricalAuditSession: () => session,
  }));
});
afterEach(async () => {
  for (const instance of mounted.splice(0)) await svelte.unmount(instance);
  vi.doUnmock('@/lib/presentation/presentationAuditDownload');
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

async function render(): Promise<HTMLElement> {
  svelte = await import('svelte');
  const { default: Recovery } = await import('./PresentationAuditRecovery.svelte');
  const target = document.createElement('div');
  document.body.append(target);
  mounted.push(svelte.mount(Recovery as never, { target }));
  await vi.waitFor(() =>
    expect(target.querySelector('[data-run-report="observer-safe"]')).not.toBeNull()
  );
  return target;
}
const click = async (target: HTMLElement, selector: string) => {
  const element = target.querySelector<HTMLElement>(selector);
  expect(element, selector).not.toBeNull();
  element!.click();
  await svelte.tick();
};

describe('run review page', () => {
  it('opens the Observer-safe report with one Export area of four choices', async () => {
    const target = await render();
    const side = target.querySelector('.export-side [data-run-export]')!;
    expect(
      Array.from(side.querySelectorAll('[data-run-export-choice]'), (el) =>
        el.getAttribute('data-run-export-choice')
      )
    ).toEqual(['report', 'json', 'csv', 'bundle']);
    expect(side.textContent).toContain('Uses the audience setting: Observer-safe');
    expect(target.querySelector('[data-run-observer-note]')).not.toBeNull();
    expect(target.querySelector('[data-audit-confirmation]')).toBeNull();
  });

  it('exports run data and the spreadsheet under the current audience with the typed details', async () => {
    const target = await render();
    await click(target, '.export-side [data-run-export-choice="json"]');
    await vi.waitFor(() =>
      expect(session.report).toHaveBeenCalledWith(
        PREPARED,
        expect.objectContaining({ audience: 'observer-safe', format: 'run-json' })
      )
    );
    await vi.waitFor(() =>
      expect(target.querySelector('[data-run-export-status]')?.textContent).toContain(
        `cynario-run-${RUN}.json`
      )
    );
    await click(target, '.export-side [data-run-export-choice="csv"]');
    await vi.waitFor(() =>
      expect(session.report).toHaveBeenCalledWith(
        PREPARED,
        expect.objectContaining({ format: 'run-csv', details: expect.any(Object) })
      )
    );
  });

  it('asks before switching to Full facilitator and returns to Observer-safe when declined', async () => {
    const target = await render();
    await click(target, '[data-run-audience-choice="full-facilitator"]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="report"]')).not.toBeNull()
    );
    // The confirmation is a dialog over the report, and the report stays Observer-safe.
    expect(target.querySelector('.modal [data-audit-confirmation]')).not.toBeNull();
    expect(target.querySelector('[data-run-report="observer-safe"]')).not.toBeNull();
    await click(target, '[data-audit-cancel]');
    await vi.waitFor(() => expect(target.querySelector('[data-audit-confirmation]')).toBeNull());
    expect(
      target
        .querySelector('[data-run-audience-choice="observer-safe"]')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
    await click(target, '[data-run-audience-choice="full-facilitator"]');
    await vi.waitFor(() => expect(target.querySelector('[data-audit-acknowledge]')).not.toBeNull());
    await click(target, '[data-audit-acknowledge]');
    await click(target, '[data-audit-confirm]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-run-report="full-facilitator"]')).not.toBeNull()
    );
    expect(target.querySelector('.export-side')?.textContent).toContain('Full facilitator');
  });

  it('keeps the evidence bundle behind its own confirmation', async () => {
    const target = await render();
    await click(target, '.export-side [data-run-export-choice="bundle"]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="scope"]')).not.toBeNull()
    );
    expect(session.download).toHaveBeenCalledTimes(1);
    await click(target, '[data-audit-cancel]');
  });

  it('saves the facilitator name and roles on this device only, marked as typed', async () => {
    const target = await render();
    await click(target, '[data-run-details-edit]');
    const set = (selector: string, value: string) => {
      const input = target.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('[data-run-details-name]', 'Sample Facilitator');
    set('[data-run-details-count]', '3');
    set('[data-run-details-roles]', 'Front desk lead, IT on call');
    await svelte.tick();
    target.querySelector<HTMLFormElement>('[data-run-details-form]')!.requestSubmit();
    await vi.waitFor(() =>
      expect(target.querySelector('[data-run-facilitator]')?.textContent).toContain(
        'Sample Facilitator'
      )
    );
    expect(target.querySelector('[data-run-facilitator]')?.textContent).toContain(
      'Typed by the facilitator'
    );
    expect(target.querySelector('[data-run-participants]')?.textContent).toContain('IT on call');
    const { readRunDetails } = await import('@/lib/runExport/runDetails');
    expect(readRunDetails('review-synthetic', RUN)).toEqual({
      facilitator: 'Sample Facilitator',
      participantCount: 3,
      participantRoles: ['Front desk lead', 'IT on call'],
    });
  });

  it('opens the Export sheet on phones and closes it with Escape', async () => {
    const target = await render();
    await click(target, '[data-run-export-open]');
    const sheet = target.querySelector<HTMLElement>('#run-export-sheet')!;
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.querySelectorAll('[data-run-export-choice]')).toHaveLength(4);
    sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await svelte.tick();
    expect(target.querySelector('#run-export-sheet')).toBeNull();
  });
});
