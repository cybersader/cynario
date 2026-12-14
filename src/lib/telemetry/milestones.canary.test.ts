import { installSiteTelemetry } from '@/lib/telemetry/startup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __setDeployConfigForTest } from '../deployConfig';
import { searchDecisionFitScale } from '../presentation/decisionFit';
import { downloadText } from '../runExport/downloadText';
import {
  createScenario,
  downloadScenario,
  inspectImport,
  readSavedScenarioSnapshot,
  saveScenario,
} from '../storage';
import {
  exportCompleted,
  failureReason,
  kitAction,
  sceneEntered,
  sessionStarted,
} from './milestones';
import { setBetaTelemetryOptIn } from './preferences';
import { diagnosticBuffer } from './ringBuffer';
import { eventSchema, sanitizeEvent } from './schema';
import * as telemetry from './index';

const secret = 'CANARY_PRIVATE_SCENARIO';
const sink = { provider: 'webhook', endpoint: 'https://telemetry.example/submit' } as const;
const send = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response());
let gpc = false;

beforeEach(() => {
  installSiteTelemetry();
  localStorage.clear();
  diagnosticBuffer.clear();
  __setDeployConfigForTest({
    telemetry: { usage: sink, errors: { provider: 'sentry-envelope', endpoint: sink.endpoint } },
  });
  gpc = false;
  Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, get: () => gpc });
  send.mockClear();
  vi.stubGlobal('fetch', send);
  history.replaceState(null, '', `/scenarios/review/?id=${secret}#${secret}`);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'globalPrivacyControl');
  history.replaceState(null, '', '/');
  __setDeployConfigForTest(null);
  localStorage.clear();
});

function actions() {
  for (const mode of eventSchema.mode_used.mode) {
    for (let i = 0; i < 30; i++) sceneEntered(mode);
  }
  for (const mode of eventSchema.session_mode.mode) sessionStarted(mode);
  for (const action of eventSchema.ai_kit_action.action) kitAction(action);
  for (const format of eventSchema.export_completed.format) exportCompleted(format, 100_000);
}

describe('production telemetry boundaries', () => {
  it('installs only local listeners at startup, including on repeated initialization', () => {
    setBetaTelemetryOptIn(true);
    installSiteTelemetry();
    window.dispatchEvent(new ErrorEvent('error', { message: secret }));
    const csp = new Event('securitypolicyviolation');
    Object.assign(csp, {
      effectiveDirective: 'script-src-elem',
      blockedURI: `https://example.org/${secret}`,
    });
    window.dispatchEvent(csp);
    expect(diagnosticBuffer.snapshot().map(({ event, fields }) => [event, fields])).toEqual([
      ['uncaught_error', { kind: 'error' }],
      ['csp_violation', { blocked: 'remote-other', directive: 'script-src' }],
    ]);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not replay pre-consent actions, skip GPC or send after revocation', async () => {
    const track = vi.spyOn(telemetry, 'trackUsage');
    actions();
    setBetaTelemetryOptIn(true);
    gpc = true;
    actions();
    gpc = false;
    await Promise.resolve();
    expect(track).not.toHaveBeenCalled();
    kitAction('copy');
    setBetaTelemetryOptIn(false);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
  });

  it('passes only schema values before sanitization, once per scene mode per page', async () => {
    setBetaTelemetryOptIn(true);
    const track = vi.spyOn(telemetry, 'trackUsage');
    actions();
    sceneEntered(secret as 'quiz');
    await Promise.resolve();
    expect(track).toHaveBeenCalledTimes(6 + 4 + 4 + 5);
    for (const [event, fields] of track.mock.calls) {
      expect(sanitizeEvent(event, fields)).toEqual({ event, fields });
      if (event === 'export_completed') expect(fields).toMatchObject({ bytes: '100kb-1mb' });
    }
    expect(send).toHaveBeenCalledTimes(track.mock.calls.length);
    for (const [, init] of send.mock.calls) {
      expect(JSON.parse(String(init?.body)).context.routeTemplate).toBe('/scenarios/review');
      expect(init?.referrerPolicy).toBe('no-referrer');
    }
    expect(JSON.stringify(send.mock.calls)).not.toContain(secret);
  });

  it('counts only successful download handoffs and measures UTF-8 bytes without names or text', async () => {
    setBetaTelemetryOptIn(true);
    vi.spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementationOnce(() => {
        throw new Error(secret);
      })
      .mockImplementation(() => {});
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL() {
          return 'blob:local';
        }
        static revokeObjectURL() {}
      }
    );
    expect(downloadText(secret, secret, 'application/json')).toBe(false);
    expect(downloadText(secret, 'é'.repeat(50_000), 'text/csv;charset=utf-8')).toBe(true);
    expect(await downloadScenario(createScenario(secret))).toBe('downloaded');
    await Promise.resolve();
    expect(send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).fields)).toEqual([
      { format: 'csv', bytes: '100kb-1mb' },
      { format: 'json', bytes: 'lt-100kb' },
    ]);
    expect(JSON.stringify(send.mock.calls)).not.toContain(secret);
  });

  it('records import, storage and failed fit buckets locally even with a configured sink', async () => {
    setBetaTelemetryOptIn(true);
    const scenario = createScenario(secret);
    expect(inspectImport(secret, secret).ok).toBe(false);
    expect(
      inspectImport(JSON.stringify(scenario), secret, {
        file: { started: performance.now() - 6000, bytes: 1_500_000 },
      }).ok
    ).toBe(true);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new DOMException(secret, 'SecurityError');
    });
    readSavedScenarioSnapshot(secret);
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'cynario_scenario_index') throw new DOMException(secret, 'QuotaExceededError');
      write.call(this, key, value);
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {
      throw new Error(secret);
    });
    expect(saveScenario(scenario).persisted).toBe(false);
    await searchDecisionFitScale({ settle: async () => true, overflows: () => true });
    expect(diagnosticBuffer.snapshot().map(({ event, fields }) => [event, fields])).toEqual([
      ['import_failed', { reason: 'invalid', bytes: 'lt-100kb' }],
      ['import_slow', { duration: 'gte-5s', bytes: '1mb-10mb', count: '1-10' }],
      ['storage_error', { operation: 'read', reason: 'unsupported' }],
      ['storage_error', { operation: 'write', reason: 'quota' }],
      ['storage_error', { operation: 'remove', reason: 'unknown' }],
      ['fit_all_failed', { reason: 'unknown', count: '1-10' }],
    ]);
    expect(failureReason(Object.assign(new Error(secret), { name: secret }))).toBe('unknown');
    expect(JSON.stringify(telemetry.buildDiagnosticReport())).not.toContain(secret);
    expect(send).not.toHaveBeenCalled();
  });
});
