import { cleanTelemetryUrl, getDeployConfig, type DeployConfigTelemetry } from '../deployConfig';
import { getBetaTelemetryOptIn, isGlobalPrivacyControlEnabled } from './preferences';
import {
  buildTelemetryContext,
  redactFreeText,
  sanitizeEvent,
  sanitizeTelemetryContext,
  type EventName,
  type SafeFields,
  type TelemetryContext,
} from './schema';
import type { DiagnosticEntry } from './ringBuffer';

export interface DiagnosticReport {
  kind: 'diagnostic';
  context: TelemetryContext;
  entries: DiagnosticEntry[];
}
export interface FeedbackInput {
  message: string;
  category?: 'bug' | 'idea' | 'confusing' | 'other';
  replyEmail?: string;
  includeDiagnostics?: boolean;
  /** Optional reviewed snapshot; sanitized again at the network boundary. */
  diagnostics?: DiagnosticReport;
}
interface FeedbackEnvelope {
  kind: 'feedback';
  context: TelemetryContext;
  message: string;
  category: 'bug' | 'idea' | 'confusing' | 'other';
  replyEmail?: string;
  diagnostics?: DiagnosticReport;
}
interface EventEnvelope {
  kind: 'event';
  context: TelemetryContext;
  event: EventName;
  fields: SafeFields;
  note?: string;
}
export type TelemetryEnvelope = DiagnosticReport | FeedbackEnvelope | EventEnvelope;
export type TelemetrySlot = 'usage' | 'feedback' | 'errors';
type Sink = NonNullable<DeployConfigTelemetry[TelemetrySlot]>;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Rebuild at the network boundary, never spread caller-controlled reports or context. */
export function sanitizeReport(input: unknown): DiagnosticReport {
  const raw = object(input);
  const entries: DiagnosticEntry[] = [];
  if (Array.isArray(raw?.entries)) {
    for (const item of raw.entries.slice(-50)) {
      const entry = object(item);
      if (!entry) continue;
      const safe = sanitizeEvent(entry.event, entry.fields);
      if (!safe) continue;
      const seconds =
        typeof entry.tSec === 'number' && Number.isFinite(entry.tSec)
          ? Math.min(86400, Math.max(0, Math.floor(entry.tSec)))
          : 0;
      entries.push({ tSec: seconds, ...safe });
    }
  }
  return { kind: 'diagnostic', context: sanitizeTelemetryContext(raw?.context), entries };
}

export function sanitizeEnvelope(input: unknown): TelemetryEnvelope | null {
  const raw = object(input);
  if (!raw) return null;
  if (raw.kind === 'diagnostic') return sanitizeReport(raw);
  if (raw.kind === 'event') {
    const safe = sanitizeEvent(raw.event, raw.fields);
    return safe
      ? {
          kind: 'event',
          context: buildTelemetryContext(),
          ...safe,
          ...(safe.event === 'micro_feedback' && typeof raw.note === 'string'
            ? { note: redactFreeText(raw.note, 500) }
            : {}),
        }
      : null;
  }
  if (raw.kind === 'feedback' && typeof raw.message === 'string') {
    const message = redactFreeText(raw.message).trim();
    if (!message) return null;
    return {
      kind: 'feedback',
      context: buildTelemetryContext(),
      message,
      category:
        raw.category === 'bug' || raw.category === 'idea' || raw.category === 'confusing'
          ? raw.category
          : 'other',
      ...(typeof raw.replyEmail === 'string' &&
      raw.replyEmail.length <= 254 &&
      /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(raw.replyEmail)
        ? { replyEmail: raw.replyEmail }
        : {}),
      ...(raw.diagnostics ? { diagnostics: sanitizeReport(raw.diagnostics) } : {}),
    };
  }
  return null;
}

export function isTelemetryEnabled(): boolean {
  const config = getDeployConfig()?.telemetry;
  return (
    !!config && config.mode !== 'off' && getBetaTelemetryOptIn() && !isGlobalPrivacyControlEnabled()
  );
}

function endpoint(base: string | undefined, path: string): string | null {
  if (!cleanTelemetryUrl(base)) return null;
  const url = new URL(base!);
  if (url.search) return null;
  const pathname = url.pathname.replace(/\/$/, '');
  url.pathname = pathname.endsWith(path.replace(/\/$/, ''))
    ? pathname + (path.endsWith('/') ? '/' : '')
    : pathname + path;
  return url.href;
}

function keyFor(sink: Sink, config: DeployConfigTelemetry): string | undefined {
  return 'key' in sink && sink.key ? sink.key : config.usage?.key;
}

/** Public DSN has a public ingest key, optional path prefix, and numeric project ID. */
export function sentryTarget(sink: NonNullable<DeployConfigTelemetry['errors']>): {
  url: string;
  dsn?: string;
} | null {
  if (sink.dsn && cleanTelemetryUrl(sink.dsn, true)) {
    const url = new URL(sink.dsn);
    const parts = url.pathname.split('/').filter(Boolean);
    const project = parts.pop();
    if (!project || !/^\d+$/.test(project) || !/^[a-zA-Z0-9_-]{1,256}$/.test(url.username)) {
      return null;
    }
    const key = url.username;
    url.username = '';
    url.pathname = `${parts.length ? '/' + parts.join('/') : ''}/api/${project}/envelope/`;
    url.search = new URLSearchParams({ sentry_key: key, sentry_version: '7' }).toString();
    return { url: url.href, dsn: sink.dsn };
  }
  return cleanTelemetryUrl(sink.endpoint) ? { url: sink.endpoint! } : null;
}

let pageId: string | undefined;
function distinctId(): string {
  pageId ??= crypto.randomUUID();
  return pageId;
}
function eventName(envelope: TelemetryEnvelope): string {
  return envelope.kind === 'event'
    ? envelope.event
    : envelope.kind === 'feedback'
      ? 'beta_feedback'
      : 'diagnostic_report';
}
function ingestKey(value: string | undefined): string | null {
  return value && value.length <= 256 && /^[a-zA-Z0-9._-]+$/.test(value) ? value : null;
}

export function isSinkConfigured(slot: TelemetrySlot): boolean {
  const config = getDeployConfig()?.telemetry;
  const sink = config?.[slot];
  if (!config || !sink || sink.provider === 'none' || config.mode === 'off') return false;
  switch (sink.provider) {
    case 'posthog':
      return !!endpoint(sink.endpoint, '/capture/') && !!ingestKey(keyFor(sink, config));
    case 'umami':
      return (
        !!endpoint(sink.endpoint, '/api/send') &&
        !!ingestKey('siteId' in sink ? sink.siteId : (config.usage?.siteId ?? keyFor(sink, config)))
      );
    case 'plausible':
      return !!endpoint(sink.endpoint, '/api/event') && !!ingestKey(sink.siteId);
    case 'web3forms':
      return !!ingestKey(sink.key) && (!sink.endpoint || !!cleanTelemetryUrl(sink.endpoint));
    case 'formspree':
    case 'webhook':
      return !!cleanTelemetryUrl(sink.endpoint);
    case 'sentry-envelope':
      return !!sentryTarget(sink);
  }
}

/** No SDK, cookies, referrer, redirect forwarding, queued retry or automatic network activity. */
export async function sendToAdapter(
  slot: TelemetrySlot,
  input: unknown,
  explicitConsent = false
): Promise<boolean> {
  if ((!explicitConsent && !isTelemetryEnabled()) || !isSinkConfigured(slot)) return false;
  const config = getDeployConfig()!.telemetry!;
  const sink = config[slot]!;
  const report = sanitizeEnvelope(input);
  if (!report) return false;
  const formFeedback =
    report.kind === 'feedback'
      ? report
      : report.kind === 'event' && report.event === 'micro_feedback'
        ? {
            message:
              `${report.fields.surface ?? 'other'}: ${report.fields.rating ?? 'neutral'}` +
              (report.note ? `\n${report.note}` : ''),
            category: 'other',
            replyEmail: undefined,
            diagnostics: undefined,
          }
        : null;
  // Form endpoints only receive deliberate feedback, never background analytics.
  if (['web3forms', 'formspree'].includes(sink.provider) && !formFeedback) return false;
  let url: string | null = null;
  let payload: unknown;
  let contentType = 'application/json';
  const name = eventName(report);
  const route = report.context.routeTemplate;
  switch (sink.provider) {
    case 'posthog':
      url = endpoint(sink.endpoint, '/capture/');
      payload = {
        api_key: keyFor(sink, config),
        event: name,
        properties: {
          ...report,
          distinct_id: distinctId(),
          person_profiles: 'never',
          $process_person_profile: false,
          $current_url: route,
          $pathname: route,
          $referrer: '',
          $ip: null,
          $geoip_disable: true,
        },
      };
      break;
    case 'umami':
      url = endpoint(sink.endpoint, '/api/send');
      payload = {
        type: 'event',
        payload: {
          website: 'siteId' in sink ? sink.siteId : (config.usage?.siteId ?? keyFor(sink, config)),
          hostname: typeof location === 'undefined' ? 'unknown' : location.hostname,
          url: route,
          name,
          data: report,
        },
      };
      break;
    case 'plausible':
      url = endpoint(sink.endpoint, '/api/event');
      payload = { domain: sink.siteId, name, url: route, props: report };
      break;
    case 'webhook':
      url = sink.endpoint ?? null;
      payload = report;
      break;
    case 'web3forms':
      url = sink.endpoint ?? 'https://api.web3forms.com/submit';
      payload = formFeedback
        ? {
            access_key: sink.key,
            subject: 'Cynario feedback',
            message: formFeedback.message,
            category: formFeedback.category,
            ...(formFeedback.replyEmail ? { email: formFeedback.replyEmail } : {}),
            ...(formFeedback.diagnostics
              ? { diagnostics: JSON.stringify(formFeedback.diagnostics) }
              : {}),
          }
        : null;
      break;
    case 'formspree':
      url = sink.endpoint ?? null;
      payload = formFeedback
        ? {
            message: formFeedback.message,
            category: formFeedback.category,
            ...(formFeedback.replyEmail ? { email: formFeedback.replyEmail } : {}),
            ...(formFeedback.diagnostics
              ? { diagnostics: JSON.stringify(formFeedback.diagnostics) }
              : {}),
          }
        : null;
      break;
    case 'sentry-envelope': {
      const target = sentryTarget(sink);
      if (!target) return false;
      url = target.url;
      const id = crypto.randomUUID().replaceAll('-', '');
      const item = report.kind === 'feedback' ? 'feedback' : 'event';
      const body =
        report.kind === 'feedback'
          ? {
              event_id: id,
              contexts: {
                feedback: {
                  message: report.message,
                  ...(report.replyEmail ? { contact_email: report.replyEmail } : {}),
                },
              },
              ...(report.diagnostics ? { extra: { diagnostic: report.diagnostics } } : {}),
            }
          : {
              event_id: id,
              platform: 'javascript',
              level: 'error',
              message: name,
              release: report.context.appVersion,
              extra: { diagnostic: report },
            };
      const bodyText = JSON.stringify(body);
      payload =
        JSON.stringify({ event_id: id, ...(target.dsn ? { dsn: target.dsn } : {}) }) +
        '\n' +
        JSON.stringify({ type: item, length: new TextEncoder().encode(bodyText).length }) +
        '\n' +
        bodyText +
        '\n';
      contentType = 'application/x-sentry-envelope';
      break;
    }
    default:
      return false;
  }
  if (!url || !cleanTelemetryUrl(url) || !payload) return false;
  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'omit',
      keepalive: false,
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': contentType },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });
    return response.ok;
  } catch {
    return false;
  }
}
