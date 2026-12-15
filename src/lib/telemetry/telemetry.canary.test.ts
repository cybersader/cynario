import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __setDeployConfigForTest, type DeployConfigTelemetry } from '../deployConfig';
import { sendToAdapter, sanitizeReport } from './adapters';
import { buildDiagnosticReport, submitFeedback, submitMicroFeedback, trackUsage } from './index';
import { diagnosticBuffer, installPassiveDiagnosticListeners } from './ringBuffer';
import { setBetaTelemetryOptIn } from './preferences';
import {
  buildTelemetryContext,
  classifyBlockedUri,
  mapRouteTemplate,
  redactFreeText,
  sanitizeErrorFrame,
  sanitizeEvent,
} from './schema';

const canaries = [
  'CANARY_SCENARIO_TITLE',
  'CANARY_NODE_BODY',
  'CANARY_VAR_VALUE',
  '#CANARY_SHARE_KEY',
  '?secret=CANARY_QUERY',
  'https://evil.example/CANARY_TRACKER.png',
];
const secret = canaries.join(' ');
const fetchMock = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
  async () => new Response('', { status: 200 })
);
let cleanup: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  diagnosticBuffer.clear();
  fetchMock.mockClear();
  __setDeployConfigForTest(null);
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(navigator, 'globalPrivacyControl', {
    configurable: true,
    get: () => false,
  });
  history.replaceState(null, '', '/player?secret=CANARY_QUERY#CANARY_SHARE_KEY');
});
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  __setDeployConfigForTest(null);
  history.replaceState(null, '', '/');
});

function assertNoCanaries(value: unknown) {
  expect(JSON.stringify(value)).not.toContain('CANARY_');
}
function poisonedReport() {
  return {
    kind: 'diagnostic',
    context: { title: secret, routeTemplate: secret },
    message: secret,
    entries: canaries.flatMap((value) => [
      { tSec: 4, event: 'import_failed', fields: { reason: value, body: value, title: value } },
      { tSec: value, event: value, fields: { value } },
      { tSec: 4, event: 'uncaught_error', fields: { kind: 'error', message: value, stack: value } },
    ]),
  };
}

describe('non-negotiable privacy canaries', () => {
  it('drops scenario content from routes, error frames, CSP classes and runtime event guards', () => {
    for (const value of canaries) {
      assertNoCanaries(mapRouteTemplate('/' + value));
      assertNoCanaries(mapRouteTemplate('/builder?' + value));
      assertNoCanaries(sanitizeErrorFrame(`Error: ${value}\n at ${value}:20:5`) ?? null);
      assertNoCanaries(sanitizeErrorFrame(`at ${location.origin}/_astro/${value}.js:20:5`) ?? null);
      assertNoCanaries(classifyBlockedUri(value));
      assertNoCanaries(sanitizeEvent('import_failed', { reason: value, title: value }));
      expect(sanitizeEvent(value, { reason: 'invalid' })).toBeNull();
      diagnosticBuffer.record('import_failed', { reason: value, title: value });
      diagnosticBuffer.record(value, { reason: 'invalid' });
    }
    assertNoCanaries(diagnosticBuffer.snapshot());
    assertNoCanaries(buildTelemetryContext());
    assertNoCanaries(buildDiagnosticReport());
    assertNoCanaries(sanitizeReport(poisonedReport()));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
  it('does not even read raw error or rejection content and reduces CSP to enums', () => {
    __setDeployConfigForTest({
      telemetry: {
        errors: { provider: 'sentry-envelope', endpoint: 'https://telemetry.example/errors' },
        usage: { provider: 'webhook', endpoint: 'https://telemetry.example/usage' },
      },
    });
    setBetaTelemetryOptIn(true);
    cleanup = installPassiveDiagnosticListeners();
    expect(installPassiveDiagnosticListeners()).toBe(cleanup);
    for (const value of canaries) {
      window.dispatchEvent(
        new ErrorEvent('error', { message: value, error: new Error(value), filename: value })
      );
      const rejection = new Event('unhandledrejection');
      Object.defineProperty(rejection, 'reason', {
        get: () => {
          throw new Error(value);
        },
      });
      window.dispatchEvent(rejection);
      const csp = new Event('securitypolicyviolation');
      Object.defineProperties(csp, {
        blockedURI: { value },
        effectiveDirective: { value },
        sample: { value },
        documentURI: { value },
      });
      window.dispatchEvent(csp);
    }
    const entries = diagnosticBuffer.snapshot();
    expect(entries).toHaveLength(canaries.length * 3);
    expect(entries.slice(0, 3).map(({ event, fields }) => [event, fields])).toEqual([
      ['uncaught_error', { kind: 'error' }],
      ['uncaught_error', { kind: 'rejection' }],
      ['csp_violation', { blocked: 'remote-other', directive: 'other' }],
    ]);
    assertNoCanaries(buildDiagnosticReport());
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('redacts user-entered URLs, fragments, query strings, emails, IDs and long numbers', () => {
    assertNoCanaries(redactFreeText(secret));
    const text = redactFreeText('me@example.org 550e8400-e29b-41d4-a716-446655440000 123456789');
    expect(text).not.toMatch(/me@|550e8400|123456789/);
  });

  const adapters: {
    name: string;
    config: DeployConfigTelemetry;
    slot: 'usage' | 'feedback' | 'errors';
  }[] = [
    {
      name: 'posthog-us',
      slot: 'usage',
      config: {
        usage: { provider: 'posthog', endpoint: 'https://us.i.posthog.com', key: 'public-key' },
      },
    },
    {
      name: 'posthog-eu',
      slot: 'usage',
      config: {
        usage: { provider: 'posthog', endpoint: 'https://eu.i.posthog.com', key: 'public-key' },
      },
    },
    {
      name: 'umami',
      slot: 'usage',
      config: {
        usage: { provider: 'umami', endpoint: 'https://stats.example', siteId: 'site-1' },
      },
    },
    {
      name: 'plausible',
      slot: 'usage',
      config: {
        usage: { provider: 'plausible', endpoint: 'https://stats.example', siteId: 'example.org' },
      },
    },
    {
      name: 'webhook',
      slot: 'feedback',
      config: {
        feedback: { provider: 'webhook', endpoint: 'https://stats.example/intake' },
      },
    },
    {
      name: 'web3forms',
      slot: 'feedback',
      config: {
        feedback: { provider: 'web3forms', key: 'public-key' },
      },
    },
    {
      name: 'formspree',
      slot: 'feedback',
      config: {
        feedback: { provider: 'formspree', endpoint: 'https://formspree.io/f/example' },
      },
    },
    {
      name: 'sentry-envelope',
      slot: 'errors',
      config: {
        errors: { provider: 'sentry-envelope', dsn: 'https://public@errors.example/42' },
      },
    },
  ];
  it.each(adapters)(
    '$name sends zero canaries in URL, headers or body',
    async ({ config, slot }) => {
      __setDeployConfigForTest({ telemetry: config });
      setBetaTelemetryOptIn(true);
      const report = poisonedReport();
      for (const value of canaries)
        diagnosticBuffer.record('storage_error', { reason: value, text: value });
      // Every adapter exercises the same terminal sanitizer, including written feedback attachments.
      expect(
        await sendToAdapter(
          slot,
          {
            kind: 'feedback',
            message: secret,
            diagnostics: report,
            title: secret,
            context: { routeTemplate: secret },
          },
          true
        )
      ).toBe(true);
      if (slot === 'usage') {
        await trackUsage('mode_used', { mode: 'slides', ...{ title: secret, url: secret } });
        await sendToAdapter(slot, report, true);
      }
      if (slot === 'feedback') {
        await submitFeedback({ message: secret, includeDiagnostics: true });
        await submitMicroFeedback({ surface: 'builder', rating: 'negative', note: secret });
      }
      expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
      for (const [url, init] of fetchMock.mock.calls) {
        assertNoCanaries(String(url));
        assertNoCanaries(init?.headers);
        assertNoCanaries(init?.body);
        expect(init).toMatchObject({
          credentials: 'omit',
          keepalive: false,
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        });
      }
    }
  );
});
