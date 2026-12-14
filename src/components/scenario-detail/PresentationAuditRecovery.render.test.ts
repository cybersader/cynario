import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type {
  AuditCapture,
  AuditDownloadDisclosure,
  AuditError,
  AuditOccurrence,
  AuditPreparation,
  AuditPrepared,
  AuditResult,
  AuditSnapshot,
  AuditView,
} from '@/lib/presentation/presentationAudit';
import type { PresentationAuditSession } from '@/lib/presentation/presentationAuditDownload';
import {
  buildPresentationAuditReport,
  renderPresentationAuditReportMarkdown,
} from '@/lib/presentation/presentationAuditReport';

const RUN = '11111111-1111-4111-8111-111111111111';
const TIME = '2026-09-09T10:00:00.000Z';
const SNAPSHOT = Object.freeze({}) as AuditSnapshot;
const PREPARED = Object.freeze({}) as AuditPrepared;

function occurrence(id: string, sceneId: string, occurrenceNumber: number): AuditOccurrence {
  return {
    occurrenceId: id,
    occurrence: occurrenceNumber,
    occurrenceKey: `sha256-${'a'.repeat(64)}`,
    sceneId,
    titleFromMatchingSavedScenario: sceneId === 'ending' ? 'Earlier ending' : 'Later Opening',
    firstSequence: occurrenceNumber * 2 - 1,
    lastSequence: occurrenceNumber * 2,
    firstRecordedAt: TIME,
    lastRecordedAt: TIME,
    terminalByMatchingScenario: sceneId === 'ending',
    events: [
      {
        eventId: `${id}-entered`,
        sequence: occurrenceNumber * 2 - 1,
        type: 'scene.entered',
        recordedAt: TIME,
        displayedOptionCount: null,
        slidePosition: null,
      },
      {
        eventId: `${id}-shown`,
        sequence: occurrenceNumber * 2,
        type: 'decision.shown',
        recordedAt: TIME,
        displayedOptionCount: sceneId === 'ending' ? 0 : 1,
        slidePosition: null,
      },
    ],
  };
}
function syntheticView(): AuditView {
  return {
    scenarioId: 'audit-synthetic',
    runId: RUN,
    selectedAt: TIME,
    capturedAt: TIME,
    scenario: { status: 'matching', title: 'Synthetic audit' },
    coverage: [
      { artifact: 'selection', inclusion: 'validated-raw', issue: null, observedUtf8Bytes: 100 },
      { artifact: 'events', inclusion: 'validated-raw', issue: null, observedUtf8Bytes: 200 },
      { artifact: 'play', inclusion: 'validated-raw', issue: null, observedUtf8Bytes: 300 },
      { artifact: 'mode', inclusion: 'omitted', issue: 'invalid-content', observedUtf8Bytes: 30 },
      {
        artifact: 'timer',
        inclusion: 'opaque-raw',
        issue: 'invalid-content',
        observedUtf8Bytes: 40,
      },
      { artifact: 'lineage', inclusion: 'omitted', issue: 'missing', observedUtf8Bytes: null },
      { artifact: 'scenario', inclusion: 'validated-raw', issue: null, observedUtf8Bytes: 500 },
    ],
    occurrences: [
      occurrence('first', 'opening', 1),
      occurrence('terminal', 'ending', 2),
      occurrence('reopened', 'opening', 3),
    ],
    latestActivity: {
      occurrenceId: 'reopened',
      eventId: 'reopened-shown',
      sequence: 6,
      sceneId: 'opening',
      recordedAt: TIME,
      slidePosition: null,
    },
    checkpoint: {
      status: 'validated',
      sceneId: 'opening',
      playRevision: 1,
      terminalByMatchingScenario: false,
      modePosition: null,
      modeValidated: false,
    },
    warnings: ['completeness-unproven', 'route-disagreement', 'historical-rendering-unavailable'],
    exportBlockReason: null,
  };
}
function disclosure(view: AuditView): AuditDownloadDisclosure {
  return {
    format: 'cynario-presentation-audit/1',
    scenarioId: view.scenarioId,
    runId: view.runId,
    capturedAt: TIME,
    filename: 'synthetic-audit.json',
    serializedUtf8Bytes: 2000,
    bundleDigest: `sha256-${'b'.repeat(64)}`,
    coverage: view.coverage,
    warnings: view.warnings,
    includesSavedAnswersAndValues: true,
    includesMatchingScenario: true,
    includesNotesAndUnshownBranches: true,
    destination: 'local-download',
  };
}

let view: AuditView;
let session: PresentationAuditSession;
let factory: Mock<() => PresentationAuditSession>;
let runtimeImports: Mock<() => void>;
let sink: Mock<() => void>;
let mutations: Array<ReturnType<typeof vi.spyOn>>;
let svelte: typeof import('svelte');
const mounted: Array<ReturnType<(typeof import('svelte'))['mount']>> = [];
let requireProtected = false;

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem('synthetic-evidence', 'untouched');
  document.body.innerHTML = '';
  history.replaceState(null, '', `/scenarios/recovery?id=audit-synthetic&expectedrun=${RUN}`);
  mutations = ['setItem', 'removeItem', 'clear'].map((method) =>
    vi.spyOn(Storage.prototype, method as 'setItem').mockImplementation(() => {
      throw new Error('Unexpected recovery storage mutation');
    })
  );
  view = syntheticView();
  requireProtected = false;
  sink = vi.fn();
  runtimeImports = vi.fn();
  session = {
    getState: () => 'reviewing',
    capture: vi.fn(
      async (): Promise<AuditResult<AuditCapture>> => ({
        ok: true,
        value: {
          snapshot: SNAPSHOT,
          view,
          sourceHandling: requireProtected ? 'protected' : 'ordinary',
        },
      })
    ),
    occurrence: vi.fn<PresentationAuditSession['occurrence']>((_snapshot, id) => {
      const found = view.occurrences.find((item) => item.occurrenceId === id);
      return found ? { ok: true, value: found } : { ok: false, reason: 'occurrence-not-found' };
    }),
    prepare: vi.fn(
      async (): Promise<AuditResult<AuditPreparation>> => ({
        ok: true,
        value: { prepared: PREPARED, disclosure: disclosure(view) },
      })
    ),
    download: vi.fn<PresentationAuditSession['download']>(async (_prepared, consent) => {
      if (!(await consent.confirmScope(disclosure(view))))
        return { ok: false, reason: 'consent-declined' };
      if (
        requireProtected &&
        !(await consent.confirmProtected?.({
          title: 'Protected audit evidence',
          message:
            'Synthetic protected-source disclosure. Notes and saved answers leave protected storage.',
          confirmLabel: 'Allow protected local audit',
        }))
      ) {
        return { ok: false, reason: 'consent-declined' };
      }
      sink();
      return { ok: true, value: { status: 'download-initiated' } };
    }),
    report: vi.fn<PresentationAuditSession['report']>(async (_prepared, request) => {
      if (
        request.audience === 'full-facilitator' &&
        !(await request.confirmScope?.({
          audience: request.audience,
          format: request.format,
          disclosure: disclosure(view),
        }))
      ) {
        return { ok: false, reason: 'consent-declined' };
      }
      if (request.format === 'markdown') {
        sink();
        return {
          ok: true,
          value: { status: 'download-initiated', filename: 'synthetic-report.md' },
        };
      }
      const report = await buildPresentationAuditReport({
        audience: request.audience,
        view,
        disclosure: disclosure(view),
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
  factory = vi.fn(() => session);
  // Only the frozen facade is mocked here; real import/mutation proof is in the entry suite.
  vi.doMock('@/lib/presentation/presentationAuditDownload', () => {
    runtimeImports();
    return { createPresentationAuditSession: factory };
  });
});

afterEach(async () => {
  for (const instance of mounted.splice(0)) await svelte.unmount(instance);
  try {
    for (const mutation of mutations) expect(mutation).not.toHaveBeenCalled();
    expect(localStorage.getItem('synthetic-evidence')).toBe('untouched');
  } finally {
    vi.restoreAllMocks();
    vi.doUnmock('@/lib/presentation/presentationAuditDownload');
    localStorage.clear();
    document.body.innerHTML = '';
  }
});

async function render(search?: string): Promise<HTMLElement> {
  if (search !== undefined) history.replaceState(null, '', `/scenarios/recovery${search}`);
  svelte = await import('svelte');
  const { default: Recovery } = await import('./PresentationAuditRecovery.svelte');
  const target = document.createElement('div');
  document.body.appendChild(target);
  mounted.push(svelte.mount(Recovery as never, { target }));
  await svelte.tick();
  return target;
}
async function loaded(target: HTMLElement): Promise<void> {
  await vi.waitFor(() => expect(target.querySelector('[data-audit-history]')).not.toBeNull());
}
async function click(target: HTMLElement, selector: string): Promise<void> {
  const button = target.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  button!.click();
  await svelte.tick();
}
async function startDownload(target: HTMLElement): Promise<void> {
  await click(target, '[data-audit-prepare]');
  await vi.waitFor(() => expect(target.querySelector('[data-audit-download]')).not.toBeNull());
  await click(target, '[data-audit-download]');
  await vi.waitFor(() =>
    expect(target.querySelector('[data-audit-confirmation="scope"]')).not.toBeNull()
  );
}
async function accept(target: HTMLElement): Promise<void> {
  target.querySelector<HTMLInputElement>('[data-audit-acknowledge]')!.click();
  await svelte.tick();
  await click(target, '[data-audit-confirm]');
}

describe('PresentationAuditRecovery isolated controls', () => {
  it.each([
    '',
    '?id=',
    '?id=a&id=b',
    '?id=a&expectedrun=',
    '?id=a&expectedrun=wrong',
    '?id=a&extra=1',
    '?id=%ZZ',
    '?id=%C0%AF',
  ])('refuses invalid entry before importing capture/download: %s', async (search) => {
    const target = await render(search);
    await vi.waitFor(() => expect(target.textContent).toContain('recovery address is invalid'));
    expect(runtimeImports).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('retains six events and separates an earlier ending from the latest Opening and saved checkpoint', async () => {
    const target = await render();
    await loaded(target);
    const select = target.querySelector<HTMLSelectElement>('#audit-occurrence')!;
    expect(select.options).toHaveLength(3);
    select.value = 'terminal';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await svelte.tick();
    expect(session.occurrence).toHaveBeenCalledWith(SNAPSHOT, 'terminal');
    expect(target.querySelector('[data-audit-history]')?.textContent).toContain('Earlier ending');
    expect(target.querySelector('[data-audit-history]')?.textContent).toContain(
      'not a recorded completion verdict'
    );
    expect(target.querySelector('[data-audit-latest]')?.textContent).toContain('Sequence 6');
    expect(target.querySelector('[data-audit-checkpoint]')?.textContent).toContain(
      'Saved Mode validation: not validated'
    );
    expect(target.querySelector('[data-audit-checkpoint]')?.textContent).toContain(
      'does not prove whole-run resumability'
    );
    expect(session.prepare).not.toHaveBeenCalled();
    expect(session.download).not.toHaveBeenCalled();
  });

  it('renders untrusted authored titles only as text', async () => {
    view = {
      ...view,
      scenario: { status: 'matching', title: '<img src="https://invalid.test/x" onerror="bad()">' },
    };
    const target = await render();
    await loaded(target);
    expect(target.textContent).toContain('<img src=');
    expect(target.querySelector('img, iframe, video, audio, object')).toBeNull();
  });

  it('shows exact omissions and requires fresh full-scope and protected confirmation', async () => {
    requireProtected = true;
    const target = await render();
    await loaded(target);
    await startDownload(target);
    const scope = target.querySelector('[data-audit-confirmation="scope"]')!;
    expect(scope.textContent).not.toContain('synthetic-audit.json');
    expect(scope.textContent).toContain('Raw evidence (');
    expect(scope.textContent).toContain('Saved answers and values: included');
    expect(scope.textContent).toContain('Notes and unshown branches: included');
    expect(scope.textContent).toContain('Omitted: missing');
    expect(scope.textContent).toContain('invalid opaque evidence');
    expect(scope.textContent).toContain('2000');
    expect(target.querySelector<HTMLButtonElement>('[data-audit-confirm]')!.disabled).toBe(true);
    expect(sink).not.toHaveBeenCalled();
    await accept(target);
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="protected"]')).not.toBeNull()
    );
    expect(target.textContent).toContain('Synthetic protected-source disclosure');
    expect(target.querySelector<HTMLInputElement>('[data-audit-acknowledge]')!.checked).toBe(false);
    expect(sink).not.toHaveBeenCalled();
    await accept(target);
    await vi.waitFor(() => expect(target.textContent).toContain('Download initiated.'));
    expect(sink).toHaveBeenCalledTimes(1);
    expect(target.textContent).toContain('does not prove that the browser saved');
    expect(target.querySelector('[data-audit-download]')).toBeNull();
    expect(session.download).toHaveBeenCalledTimes(1);
  });

  it.each(['scope', 'protected'] as const)(
    'cancels %s consent without a sink or reusable preparation',
    async (kind) => {
      requireProtected = kind === 'protected';
      const target = await render();
      await loaded(target);
      await startDownload(target);
      if (kind === 'protected') {
        await accept(target);
        await vi.waitFor(() =>
          expect(target.querySelector('[data-audit-confirmation="protected"]')).not.toBeNull()
        );
      }
      await click(target, '[data-audit-cancel]');
      expect(session.cancel).toHaveBeenCalledTimes(1);
      expect(sink).not.toHaveBeenCalled();
      expect(target.querySelector('[data-audit-confirmation]')).toBeNull();
      expect(target.querySelector('[data-audit-download]')).toBeNull();
      expect(target.querySelector<HTMLButtonElement>('[data-audit-prepare]')!.disabled).toBe(true);
      expect(target.textContent).toContain('Operation cancelled');
    }
  );

  it.each([
    'selection-changed',
    'source-changed',
    'source-unverifiable',
    'provenance-check-failed',
    'oversized',
  ] as AuditError[])(
    'keeps review inert on %s and does not recreate the session',
    async (reason) => {
      const target = await render();
      await loaded(target);
      vi.mocked(session.prepare).mockResolvedValueOnce({ ok: false, reason });
      await click(target, '[data-audit-prepare]');
      await vi.waitFor(() =>
        expect(target.querySelector<HTMLButtonElement>('[data-audit-prepare]')!.disabled).toBe(true)
      );
      expect(target.querySelector('[data-audit-history]')).not.toBeNull();
      expect(target.querySelector('[data-audit-download]')).toBeNull();
      vi.mocked(session.capture).mockResolvedValueOnce({ ok: false, reason: 'selection-changed' });
      await click(target, '[data-audit-recapture]');
      await vi.waitFor(() =>
        expect(target.textContent).toContain('will not switch to another run')
      );
      expect(factory).toHaveBeenCalledTimes(1);
      expect(sink).not.toHaveBeenCalled();
    }
  );

  it.each(['missing', 'invalid', 'unavailable', 'mismatched'] as const)(
    'allows inert history review with %s Scenario content',
    async (status) => {
      view = {
        ...view,
        scenario: { status, title: null },
        checkpoint: { status: 'unavailable', reason: 'scenario-mismatch' },
      };
      const target = await render();
      await loaded(target);
      expect(target.textContent).toContain('Authored title unavailable');
      expect(target.querySelectorAll('#audit-occurrence option')).toHaveLength(3);
      expect(factory).toHaveBeenCalledWith({ scenarioId: 'audit-synthetic', expectedRunId: RUN });
    }
  );

  it('blocks preparation while still exposing artifact coverage and history', async () => {
    view = { ...view, exportBlockReason: 'source-unverifiable' };
    const target = await render();
    await loaded(target);
    expect(target.querySelector('[data-audit-export-block]')?.textContent).toContain(
      'download is blocked'
    );
    expect(target.querySelector<HTMLButtonElement>('[data-audit-prepare]')!.disabled).toBe(true);
    await click(target, '[data-audit-prepare]');
    expect(session.prepare).not.toHaveBeenCalled();
  });

  it('cancels a pending runtime import and explicitly retries only the original validated selection', async () => {
    let finishImport!: () => void;
    const importGate = new Promise<void>((resolve) => {
      finishImport = resolve;
    });
    vi.doMock('@/lib/presentation/presentationAuditDownload', async () => {
      runtimeImports();
      await importGate;
      return { createPresentationAuditSession: factory };
    });
    const target = await render();
    await vi.waitFor(() => expect(runtimeImports).toHaveBeenCalledTimes(1));
    expect(factory).not.toHaveBeenCalled();
    expect(session.capture).not.toHaveBeenCalled();
    await click(target, '[data-audit-cancel]');
    expect(target.textContent).toContain('Operation cancelled');
    expect(target.querySelector<HTMLButtonElement>('[data-audit-recapture]')!.disabled).toBe(false);
    expect(session.cancel).not.toHaveBeenCalled();
    history.replaceState(
      null,
      '',
      '/scenarios/recovery?id=replacement-synthetic&expectedrun=22222222-2222-4222-8222-222222222222'
    );
    finishImport();
    await vi.dynamicImportSettled();
    await svelte.tick();
    expect(factory).not.toHaveBeenCalled();
    expect(session.capture).not.toHaveBeenCalled();
    expect(session.download).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();
    expect(target.querySelector('[data-audit-history]')).toBeNull();
    expect(target.textContent).toContain('Operation cancelled');
    await click(target, '[data-audit-recapture]');
    await loaded(target);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledWith({ scenarioId: 'audit-synthetic', expectedRunId: RUN });
    expect(session.capture).toHaveBeenCalledTimes(1);
    expect(session.download).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();
  });

  it('does not install a capture that completes after cancellation', async () => {
    let finish!: (result: AuditResult<AuditCapture>) => void;
    vi.mocked(session.capture).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const target = await render();
    await vi.waitFor(() => expect(session.capture).toHaveBeenCalledTimes(1));
    await click(target, '[data-audit-cancel]');
    finish({
      ok: true,
      value: {
        snapshot: SNAPSHOT,
        view,
        sourceHandling: requireProtected ? 'protected' : 'ordinary',
      },
    });
    await svelte.tick();
    expect(target.querySelector('[data-audit-history]')).toBeNull();
    expect(target.textContent).toContain('Operation cancelled');
  });

  it('discards a late preparation and refuses a second concurrent prepare click', async () => {
    let finish!: (result: AuditResult<AuditPreparation>) => void;
    vi.mocked(session.prepare).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const target = await render();
    await loaded(target);
    await click(target, '[data-audit-prepare]');
    await click(target, '[data-audit-prepare]');
    expect(session.prepare).toHaveBeenCalledTimes(1);
    await click(target, '[data-audit-cancel]');
    finish({ ok: true, value: { prepared: PREPARED, disclosure: disclosure(view) } });
    await svelte.tick();
    expect(target.querySelector('[data-audit-download]')).toBeNull();
  });

  it('unmounting settles pending consent false and disposes the owning session', async () => {
    const target = await render();
    await loaded(target);
    await startDownload(target);
    await svelte.unmount(mounted.pop()!);
    await svelte.tick();
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(sink).not.toHaveBeenCalled();
    expect(target.querySelector('[data-audit-confirmation]')).toBeNull();
  });

  it('pagehide disposes and clears captured DTO references without a sink', async () => {
    const target = await render();
    await loaded(target);
    await startDownload(target);
    window.dispatchEvent(new Event('pagehide'));
    await svelte.tick();
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(target.querySelector('[data-audit-history]')).toBeNull();
    expect(target.querySelector('[data-audit-confirmation]')).toBeNull();
    expect(sink).not.toHaveBeenCalled();
  });

  it('defaults the readable report to observer-safe and offers both local actions', async () => {
    const target = await render();
    await loaded(target);
    const section = target.querySelector('[data-audit-report]')!;
    expect(section.textContent).toContain('JSON');
    expect(
      target.querySelector<HTMLInputElement>('[data-audit-report-audience="observer-safe"]')!
        .checked
    ).toBe(true);
    expect(
      target.querySelector<HTMLInputElement>('[data-audit-report-audience="full-facilitator"]')!
        .checked
    ).toBe(false);
    expect(target.querySelector('[data-audit-report-open]')).not.toBeNull();
    expect(target.querySelector('[data-audit-report-download]')).not.toBeNull();
  });

  it('opens an observer-safe printable report without confirmation and as text only', async () => {
    view = {
      ...view,
      scenario: { status: 'matching', title: '<img src="https://invalid.test/x">' },
    };
    const target = await render();
    await loaded(target);
    await click(target, '[data-audit-report-open]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-report-view="observer-safe"]')).not.toBeNull()
    );
    expect(target.querySelector('[data-audit-confirmation]')).toBeNull();
    expect(session.report).toHaveBeenCalledWith(
      PREPARED,
      expect.objectContaining({ audience: 'observer-safe', format: 'printable' })
    );
    const reportView = target.querySelector('[data-audit-report-view]')!;
    expect(reportView.querySelector('[data-audit-report-digest]')?.textContent).toContain(
      `sha256-${'b'.repeat(64)}`
    );
    expect(reportView.querySelector('[data-audit-report-limits]')).not.toBeNull();
    expect(target.querySelector('img, iframe, video, audio, object, script')).toBeNull();
    expect(session.download).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();
    await click(target, '[data-audit-report-close]');
    expect(target.querySelector('[data-audit-report-view]')).toBeNull();
    // The report never consumed the preparation; the bundle download stays available.
    expect(target.querySelector('[data-audit-download]')).not.toBeNull();
  });

  it('ignores an old confirmed report even after switching back to the same audience', async () => {
    const create = vi.mocked(session.report).getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const delayed = vi.mocked(session.report).mockImplementationOnce(async (...args) => {
      const result = await create(...args);
      await gate;
      return result;
    });
    const target = await render();
    await loaded(target);
    await click(target, '[data-audit-report-audience="full-facilitator"]');
    await click(target, '[data-audit-report-open]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="report"]')).not.toBeNull()
    );
    await accept(target);
    await click(target, '[data-audit-report-audience="observer-safe"]');
    expect(session.cancel).toHaveBeenCalledOnce();
    await click(target, '[data-audit-report-audience="full-facilitator"]');
    await click(target, '[data-audit-report-open]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="report"]')).not.toBeNull()
    );
    release();
    await delayed.mock.results[0].value;
    await svelte.tick();
    expect(target.querySelector('[data-audit-report-view], [data-audit-report-print]')).toBeNull();
    // A stale completion must neither render nor resolve the new confirmation.
    await accept(target);
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-report-view="full-facilitator"]')).not.toBeNull()
    );
  });

  it('requires explicit confirmation before a full facilitator report', async () => {
    const target = await render();
    await loaded(target);
    target
      .querySelector<HTMLInputElement>('[data-audit-report-audience="full-facilitator"]')!
      .click();
    await svelte.tick();
    await click(target, '[data-audit-report-download]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="report"]')).not.toBeNull()
    );
    const panel = target.querySelector('[data-audit-confirmation="report"]')!;
    expect(panel.textContent).toContain('protected content');
    expect(panel.textContent).toContain(`sha256-${'b'.repeat(64)}`);
    expect(target.querySelector<HTMLButtonElement>('[data-audit-confirm]')!.disabled).toBe(true);
    expect(sink).not.toHaveBeenCalled();
    await accept(target);
    await vi.waitFor(() => expect(target.textContent).toContain('synthetic-report.md'));
    expect(sink).toHaveBeenCalledTimes(1);
    expect(session.download).not.toHaveBeenCalled();
  });

  it('cancelling the protected full facilitator report discloses no filename or download', async () => {
    requireProtected = true;
    const target = await render();
    await loaded(target);
    target
      .querySelector<HTMLInputElement>('[data-audit-report-audience="full-facilitator"]')!
      .click();
    await svelte.tick();
    await click(target, '[data-audit-report-open]');
    await vi.waitFor(() =>
      expect(target.querySelector('[data-audit-confirmation="report"]')).not.toBeNull()
    );
    expect(target.querySelector('[data-audit-confirmation]')?.textContent).not.toContain(
      'synthetic-audit.json'
    );
    await click(target, '[data-audit-cancel]');
    await vi.waitFor(() =>
      expect(target.textContent).toContain('Report cancelled. Nothing was opened or downloaded.')
    );
    expect(target.querySelector('[data-audit-report-view]')).toBeNull();
    expect(sink).not.toHaveBeenCalled();
  });

  it('does not expose a raw exception through status text', async () => {
    vi.mocked(session.capture).mockRejectedValueOnce(new Error('SYNTHETIC-RAW-ERROR-CANARY'));
    const target = await render();
    await vi.waitFor(() => expect(target.textContent).toContain('Browser evidence is unavailable'));
    expect(target.textContent).not.toContain('SYNTHETIC-RAW-ERROR-CANARY');
  });
});

describe('Review timeline disclosure is presentation state, not evidence', () => {
  async function mountTimeline(count: number, forPrint = false) {
    const occurrences = Array.from({ length: count }, (_, i) => ({
      ...occurrence(`o-${i}`, i === count - 1 ? 'ending' : `scene-${i}`, i + 1),
      titleFromMatchingSavedScenario: 'PRIVATE-RAW-TITLE',
    }));
    const projection = await buildPresentationAuditReport({
      audience: 'observer-safe',
      view: { ...view, occurrences },
      disclosure: disclosure(view),
      scenario: null,
      events: null,
      play: null,
      timer: null,
    });
    const report = {
      ...projection,
      visits: projection.visits.map((v) => ({
        ...v,
        content: {
          status: 'recorded-authored' as const,
          text: `Visible participant wording for visit ${v.visit}.`,
        },
      })),
    };
    svelte = await import('svelte');
    const { default: Report } = await import('./PresentationAuditReportView.svelte');
    const target = document.createElement('div');
    document.body.append(target);
    const props = { report, review: true, forPrint, onclose: () => {} };
    const MountableReport = Report as unknown as Component<typeof props>;
    mounted.push(svelte.mount(MountableReport, { target, props }));
    await svelte.tick();
    const expanded = () =>
      Array.from(target.querySelectorAll('.visit-toggle[aria-expanded="true"]'), (el) => el.id);
    const control = (text: string) =>
      Array.from(target.querySelectorAll('button')).find((el) => el.textContent?.trim() === text)!;
    return { target, expanded, control, report };
  }
  it.each([2, 4, 8])('starts a %i-visit page at its local defaults', async (count) => {
    const t = await mountTimeline(count);
    expect(t.expanded()).toEqual(
      (count <= 4 ? Array.from({ length: count }, (_, i) => i) : [0, count - 1]).map(
        (i) => `visit-toggle-${i}`
      )
    );
    expect(t.target.querySelectorAll('.visits .authored')).toHaveLength(count <= 4 ? count : 2);
  });
  it('toggles all without leaking raw wording or changing the Markdown; path jumps focus the native visit control', async () => {
    const t = await mountTimeline(8);
    for (const [action, count] of [
      ['Expand all', 8],
      ['Collapse all', 0],
    ] as const) {
      const button = t.control(action);
      button.focus();
      button.click();
      await svelte.tick();
      expect(document.activeElement).toBe(button);
      expect(t.expanded()).toHaveLength(count);
      expect(t.target.querySelectorAll('.visits .authored')).toHaveLength(count);
      expect(t.target.outerHTML).not.toContain('PRIVATE-RAW-TITLE');
    }
    for (const visit of t.report.visits)
      expect(renderPresentationAuditReportMarkdown(t.report)).toContain(
        `Visible participant wording for visit ${visit.visit}.`
      );
    await click(t.target, '[aria-label="Jump to visit 06"]');
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('visit-toggle-5'));
    expect(t.expanded()).toEqual(['visit-toggle-5']);
    const visit = document.activeElement as HTMLButtonElement;
    expect(visit.tagName).toBe('BUTTON');
    visit.click();
    await svelte.tick();
    expect(visit.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(visit);
  });
  it('renders all eight approved bodies for authorized print regardless of screen toggles', async () => {
    const t = await mountTimeline(8, true);
    t.control('Collapse all').click();
    await svelte.tick();
    expect(t.expanded()).toHaveLength(0);
    expect(t.target.querySelectorAll('.visits .authored')).toHaveLength(8);
    expect(t.target.outerHTML).not.toContain('PRIVATE-RAW-TITLE');
  });
});
