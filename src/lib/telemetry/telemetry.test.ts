import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __setDeployConfigForTest, type DeployConfigTelemetry } from '../deployConfig';
import {
  buildDiagnosticReport,
  getTelemetryCapabilities,
  recordDiagnostic,
  sendDiagnosticReport,
  submitFeedback,
  submitMicroFeedback,
  trackUsage,
} from './index';
import { sendToAdapter, sentryTarget } from './adapters';
import {
  createRingBuffer,
  diagnosticBuffer,
  installPassiveDiagnosticListeners,
} from './ringBuffer';
import {
  canShowMicroPrompt,
  dismissMicroPrompt,
  getBetaReplayOptIn,
  getBetaTelemetryOptIn,
  markMicroPromptShown,
  MICRO_PROMPT_COOLDOWN_MS,
  setBetaReplayOptIn,
  setBetaTelemetryOptIn,
} from './preferences';
import {
  disableOptInReplay,
  enableOptInReplay,
  getReplayState,
  isReplayEligible,
} from './replayController';
import { bucketBytes, bucketCount, bucketMs, mapRouteTemplate, sanitizeErrorFrame } from './schema';

const fetchMock = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
  async () => new Response('', { status: 200 })
);
const webhook = { provider: 'webhook', endpoint: 'https://telemetry.example/submit' } as const;
function configure(config: DeployConfigTelemetry) {
  __setDeployConfigForTest({ telemetry: config });
}
function body() {
  return JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body));
}

beforeEach(() => {
  __setDeployConfigForTest(null);
  localStorage.clear();
  diagnosticBuffer.clear();
  disableOptInReplay();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(navigator, 'globalPrivacyControl', {
    configurable: true,
    get: () => false,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  __setDeployConfigForTest(null);
});

describe('consent gates', () => {
  it('makes zero requests with no config, including explicit sends', async () => {
    setBetaTelemetryOptIn(true);
    await trackUsage('mode_used', { mode: 'slides' });
    await submitFeedback({ message: 'A useful improvement' });
    await sendDiagnosticReport();
    await submitMicroFeedback({ surface: 'builder', rating: 'negative' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('background telemetry defaults off, needs opt-in and respects revocation and GPC', async () => {
    configure({ usage: webhook });
    expect(getBetaTelemetryOptIn()).toBe(false);
    expect(await trackUsage('mode_used', { mode: 'slides' })).toBe(false);
    setBetaTelemetryOptIn(true);
    expect(await trackUsage('mode_used', { mode: 'slides' })).toBe(true);
    setBetaTelemetryOptIn(false);
    await trackUsage('mode_used', { mode: 'slides' });
    setBetaTelemetryOptIn(true);
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      configurable: true,
      get: () => true,
    });
    await trackUsage('mode_used', { mode: 'slides' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('explicit sends are single-action consent even with GPC and no background opt-in', async () => {
    configure({
      feedback: webhook,
      errors: { provider: 'posthog', endpoint: 'https://eu.i.posthog.com' },
      usage: { ...webhook, key: 'public-key' },
    });
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      configurable: true,
      get: () => true,
    });
    expect(await submitFeedback({ message: 'Button is hard to find' })).toBe(true);
    expect(await sendDiagnosticReport()).toBe(true);
    expect(
      await submitMicroFeedback({ surface: 'builder', rating: 'negative', note: 'Hard to use' })
    ).toBe(true);
    expect(getBetaTelemetryOptIn()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it('mode off overrides explicit and background sends', async () => {
    configure({ mode: 'off', usage: webhook, feedback: webhook });
    setBetaTelemetryOptIn(true);
    await trackUsage('mode_used', { mode: 'slides' });
    await submitFeedback({ message: 'Feedback' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('invalid endpoints or incomplete sinks never send', async () => {
    setBetaTelemetryOptIn(true);
    for (const usage of [
      { provider: 'posthog', endpoint: 'http://example.com', key: 'key' },
      { provider: 'posthog', endpoint: 'https://example.com' },
      { provider: 'umami', endpoint: 'https://example.com' },
      { provider: 'none' },
    ] as const) {
      configure({ usage });
      await trackUsage('mode_used', { mode: 'slides' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('adapters', () => {
  it.each(['https://us.i.posthog.com', 'https://eu.i.posthog.com'])('PostHog %s', async (host) => {
    configure({ usage: { provider: 'posthog', endpoint: host, key: 'public-key' } });
    setBetaTelemetryOptIn(true);
    await trackUsage('mode_used', { mode: 'quiz' });
    expect(fetchMock.mock.calls[0][0]).toBe(host + '/capture/');
    const first = body();
    expect(first).toMatchObject({
      api_key: 'public-key',
      event: 'mode_used',
      properties: {
        person_profiles: 'never',
        $process_person_profile: false,
        $current_url: '/',
        $pathname: '/',
        $referrer: '',
        $ip: null,
        fields: { mode: 'quiz' },
      },
    });
    await trackUsage('mode_used', { mode: 'slides' });
    expect(body().properties.distinct_id).toBe(first.properties.distinct_id);
    expect(localStorage.length).toBe(1); // consent only, never identity
  });
  it('Umami uses the site ID and route template', async () => {
    configure({
      usage: { provider: 'umami', endpoint: 'https://stats.example', siteId: 'site-1' },
    });
    setBetaTelemetryOptIn(true);
    await trackUsage('ai_kit_action', { action: 'copy' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://stats.example/api/send');
    expect(body()).toMatchObject({
      type: 'event',
      payload: {
        website: 'site-1',
        url: '/',
        name: 'ai_kit_action',
        data: { fields: { action: 'copy' } },
      },
    });
  });
  it('Umami feedback can use its own website key without a usage slot', async () => {
    configure({
      feedback: { provider: 'umami', endpoint: 'https://stats.example/api/send', key: 'site-2' },
    });
    expect(await submitFeedback({ message: 'Clearer labels please' })).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('https://stats.example/api/send');
    expect(body()).toMatchObject({
      type: 'event',
      payload: {
        website: 'site-2',
        name: 'beta_feedback',
        data: { message: 'Clearer labels please' },
      },
    });
  });
  it('keeps PostHog capture endpoints canonical without redirecting', async () => {
    configure({
      feedback: {
        provider: 'posthog',
        endpoint: 'https://stats.example/capture/',
        key: 'public-key',
      },
    });
    await submitFeedback({ message: 'Clearer labels please' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://stats.example/capture/');
  });
  it('Plausible uses the configured domain', async () => {
    configure({
      usage: { provider: 'plausible', endpoint: 'https://stats.example', siteId: 'example.org' },
    });
    setBetaTelemetryOptIn(true);
    await trackUsage('session_mode', { mode: 'solo' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://stats.example/api/event');
    expect(body()).toMatchObject({
      domain: 'example.org',
      name: 'session_mode',
      url: '/',
      props: { fields: { mode: 'solo' } },
    });
  });
  it('webhook sends only the allowlisted envelope', async () => {
    configure({ feedback: webhook });
    await submitFeedback({ message: 'Useful feedback', category: 'confusing' });
    expect(Object.keys(body()).sort()).toEqual(['category', 'context', 'kind', 'message']);
  });
  it.each(['web3forms', 'formspree'] as const)(
    '%s sends explicit feedback and optional diagnostics',
    async (provider) => {
      configure({
        feedback: { provider, endpoint: 'https://forms.example/submit', key: 'public-key' },
      });
      recordDiagnostic('storage_error', { operation: 'write', reason: 'quota' });
      await submitFeedback({
        message: 'Help please',
        replyEmail: 'reply@example.org',
        includeDiagnostics: true,
      });
      expect(body()).toMatchObject({ message: 'Help please', email: 'reply@example.org' });
      expect(JSON.parse(body().diagnostics).entries).toHaveLength(1);
      if (provider === 'web3forms') expect(body().access_key).toBe('public-key');
      await submitMicroFeedback({ surface: 'export', rating: 'negative', note: 'Difficult' });
      expect(body().message).toContain('Difficult');
    }
  );
  it('Sentry uses DSN path prefixes and standard NDJSON lengths without PII or breadcrumbs', async () => {
    configure({
      errors: { provider: 'sentry-envelope', dsn: 'https://public@errors.example/prefix/42' },
    });
    recordDiagnostic('uncaught_error', { kind: 'error' });
    await sendDiagnosticReport();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://errors.example/prefix/api/42/envelope/?sentry_key=public&sentry_version=7'
    );
    const [header, item, data] = String(fetchMock.mock.calls[0][1]?.body)
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(header.event_id).toHaveLength(32);
    expect(item.type).toBe('event');
    expect(item.length).toBe(new TextEncoder().encode(JSON.stringify(data)).length);
    expect(data.extra.diagnostic.entries).toHaveLength(1);
    expect(data.user).toBeUndefined();
    expect(data.breadcrumbs).toBeUndefined();
    expect(
      sentryTarget({ provider: 'sentry-envelope', dsn: 'https://public@errors.example/nope' })
    ).toBeNull();
  });
  it('Sentry feedback envelopes contain user-provided feedback only', async () => {
    configure({
      errors: { provider: 'sentry-envelope', endpoint: 'https://errors.example/api/42/envelope/' },
    });
    await sendToAdapter('errors', { kind: 'feedback', message: 'Help please' }, true);
    const [, item, data] = String(fetchMock.mock.calls[0][1]?.body)
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(item.type).toBe('feedback');
    expect(data.contexts.feedback).toEqual({ message: 'Help please' });
  });
  it('all HTTP requests omit credentials and referrers and refuse redirects', async () => {
    configure({ feedback: webhook });
    await submitFeedback({ message: 'Useful feedback' });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      keepalive: false,
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
    });
    fetchMock.mockRejectedValueOnce(new Error('network'));
    expect(await submitFeedback({ message: 'Useful feedback' })).toBe(false);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    expect(await submitFeedback({ message: 'Useful feedback' })).toBe(false);
  });
  it('preserves previewed diagnostic context even if viewport resizes before Send', async () => {
    configure({ feedback: webhook });
    const prevWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    try {
      recordDiagnostic('fit_all_failed', { reason: 'timeout' });
      const preview = buildDiagnosticReport();
      expect(preview.context.viewportBucket).toBe('large');
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      await submitFeedback({
        message: 'Resized before send',
        includeDiagnostics: true,
        diagnostics: preview,
      });
      const sent = body();
      expect(
        (sent.diagnostics as { context: { viewportBucket: string } }).context.viewportBucket
      ).toBe('large');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true });
    }
  });
  it('bounds written feedback, reply email and optional micro feedback note', async () => {
    configure({ feedback: webhook });
    await submitFeedback({
      message: 'a'.repeat(3000),
      replyEmail: 'x'.repeat(255) + '@example.org',
    });
    expect(body().message).toHaveLength(2000);
    expect(body().replyEmail).toBeUndefined();
    expect(body().diagnostics).toBeUndefined();
    await submitMicroFeedback({ surface: 'builder', rating: 'negative', note: 'a'.repeat(900) });
    expect(body().note).toHaveLength(500);
    await submitMicroFeedback({ surface: 'builder', rating: 'positive', note: 'Should not send' });
    expect(body().note).toBeUndefined();
  });
});

describe('local diagnostics and preferences', () => {
  it('caps the ring at 50, rejects unknown events and fields, and snapshots defensively', () => {
    const ring = createRingBuffer();
    for (let i = 0; i < 80; i++)
      ring.record('import_failed', { reason: 'invalid', text: 'private' });
    ring.record('unknown', { reason: 'invalid' });
    expect(ring.snapshot()).toHaveLength(50);
    expect(ring.snapshot()[0].fields).toEqual({ reason: 'invalid' });
    ring.snapshot()[0].fields.reason = 'mutated';
    expect(ring.snapshot()[0].fields.reason).toBe('invalid');
    expect(localStorage.length).toBe(0);
  });
  it('passive listeners are idempotent, local and clean up', () => {
    const cleanup = installPassiveDiagnosticListeners();
    expect(installPassiveDiagnosticListeners()).toBe(cleanup);
    window.dispatchEvent(new Event('error'));
    window.dispatchEvent(new Event('unhandledrejection'));
    expect(buildDiagnosticReport().entries).toHaveLength(2);
    cleanup();
    window.dispatchEvent(new Event('error'));
    expect(buildDiagnosticReport().entries).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('micro prompts require opt-in, cool down per surface and remember dismissal', () => {
    expect(canShowMicroPrompt('builder')).toBe(false);
    setBetaTelemetryOptIn(true);
    expect(canShowMicroPrompt('builder')).toBe(true);
    markMicroPromptShown('builder', 1000);
    expect(canShowMicroPrompt('builder', 1001)).toBe(false);
    expect(canShowMicroPrompt('player', 1001)).toBe(true);
    expect(canShowMicroPrompt('builder', 1000 + MICRO_PROMPT_COOLDOWN_MS)).toBe(true);
    dismissMicroPrompt('builder');
    expect(canShowMicroPrompt('builder', 1000 + MICRO_PROMPT_COOLDOWN_MS)).toBe(false);
  });
  it('revokes consent immediately even if storage writes start failing', () => {
    setBetaTelemetryOptIn(true);
    setBetaReplayOptIn(true);
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(setBetaTelemetryOptIn(false)).toBe(false);
    expect(setBetaReplayOptIn(false)).toBe(false);
    expect(getBetaTelemetryOptIn()).toBe(false);
    expect(getBetaReplayOptIn()).toBe(false);
    write.mockRestore();
    setBetaTelemetryOptIn(false);
    setBetaReplayOptIn(false);
  });
  it('blocked storage fails closed', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(getBetaTelemetryOptIn()).toBe(false);
    expect(getBetaReplayOptIn()).toBe(false);
    expect(setBetaTelemetryOptIn(true)).toBe(false);
    expect(setBetaReplayOptIn(true)).toBe(false);
    expect(() => dismissMicroPrompt('builder')).not.toThrow();
  });
  it('replay requires its own consent and configuration, never loads a script or sends', () => {
    expect(isReplayEligible()).toBe(false);
    configure({ replay: { provider: 'rrweb-local', optInOnly: true, masking: 'strict' } });
    setBetaTelemetryOptIn(true);
    expect(enableOptInReplay()).toBe(false);
    setBetaReplayOptIn(true);
    expect(enableOptInReplay()).toBe(true);
    expect(getReplayState()).toBe('eligible');
    setBetaReplayOptIn(false);
    expect(getReplayState()).toBe('disabled');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('exposes usable capabilities and operator links', () => {
    configure({
      usage: webhook,
      privacyUrl: '/org-privacy',
      issueUrl: null,
      feedbackUrl: 'https://example.com/help',
      jamUrl: 'https://example.com/jam',
    });
    expect(getTelemetryCapabilities()).toMatchObject({
      usage: true,
      feedback: false,
      errors: false,
      replay: false,
      enabled: false,
      privacyUrl: '/org-privacy',
      issueUrl: null,
      feedbackUrl: 'https://example.com/help',
      jamUrl: 'https://example.com/jam',
    });
  });
  it('uses coarse buckets, closed routes and local bundle frames', () => {
    expect(bucketBytes(100_000)).toBe('100kb-1mb');
    expect(bucketCount(0)).toBe('0');
    expect(bucketCount(201)).toBe('gte-201');
    expect(bucketMs(NaN)).toBe('unknown');
    expect(mapRouteTemplate('/player?secret=x#key')).toBe('/player');
    expect(mapRouteTemplate('/scenarios/review/?id=CANARY#key')).toBe('/scenarios/review');
    expect(mapRouteTemplate('/scenarios/review/private-id')).toBe('/other');
    expect(mapRouteTemplate('/player/private-id')).toBe('/other');
    expect(sanitizeErrorFrame(`Error\n at ${location.origin}/_astro/index.abc123.js:20:5`)).toBe(
      'index.abc123.js:20'
    );
    expect(sanitizeErrorFrame('at https://remote.example/index.js:20:5')).toBeUndefined();
  });
});
