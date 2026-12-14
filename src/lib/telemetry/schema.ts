import { getDeployConfig } from '../deployConfig';
import { version, commitHash } from '../version';

const modes = ['decision', 'slides', 'quiz', 'video', 'image', 'custom'] as const;
const surfaces = ['builder', 'player', 'presenter', 'import', 'export', 'ai-kit'] as const;
const reasons = ['invalid', 'unsupported', 'timeout', 'network', 'quota', 'unknown'] as const;
const bytes = ['unknown', 'lt-100kb', '100kb-1mb', '1mb-10mb', 'gte-10mb'] as const;
const counts = ['unknown', '0', '1-10', '11-50', '51-200', 'gte-201'] as const;
const durations = ['unknown', 'lt-100ms', '100ms-1s', '1s-5s', 'gte-5s'] as const;
const blocked = ['inline', 'eval', 'data', 'blob', 'self', 'known-origin', 'remote-other'] as const;

/** Both field names AND values are closed. No message, title, id, URL, stack or user text. */
export const eventSchema = {
  mode_used: { mode: modes },
  export_completed: { format: ['json', 'pdf', 'csv', 'zip', 'scorm'], bytes },
  ai_kit_action: { action: ['copy', 'download', 'import', 'open'] },
  session_mode: { mode: ['solo', 'presenter', 'audience', 'collaborative'] },
  micro_feedback: { surface: surfaces, rating: ['positive', 'negative', 'neutral'] },
  import_failed: { reason: reasons, bytes },
  import_slow: { duration: durations, bytes, count: counts },
  fit_all_failed: { reason: reasons, count: counts },
  relay_fallback: { reason: reasons },
  connect_failed: { reason: reasons },
  csp_violation: {
    blocked,
    directive: ['script-src', 'style-src', 'img-src', 'connect-src', 'font-src', 'other'],
  },
  storage_error: { operation: ['read', 'write', 'remove'], reason: reasons },
  uncaught_error: { kind: ['error', 'rejection'] },
} as const;

export type EventName = keyof typeof eventSchema;
export type UsageEvent =
  | 'mode_used'
  | 'export_completed'
  | 'ai_kit_action'
  | 'session_mode'
  | 'micro_feedback';
export type DiagnosticEvent = Exclude<EventName, UsageEvent>;
export type EventFields<E extends EventName> = {
  [K in keyof (typeof eventSchema)[E]]?: (typeof eventSchema)[E][K] extends readonly string[]
    ? (typeof eventSchema)[E][K][number]
    : never;
};
export type SafeFields = Record<string, string>;
export const usageEvents: readonly EventName[] = [
  'mode_used',
  'export_completed',
  'ai_kit_action',
  'session_mode',
  'micro_feedback',
];

export function sanitizeEvent(
  event: unknown,
  fields: unknown = {}
): {
  event: EventName;
  fields: SafeFields;
} | null {
  if (typeof event !== 'string' || !Object.hasOwn(eventSchema, event)) return null;
  const name = event as EventName;
  const output: SafeFields = {};
  if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
    for (const [key, allowed] of Object.entries(eventSchema[name])) {
      const value: unknown = (fields as Record<string, unknown>)[key];
      if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
        output[key] = value;
      }
    }
  }
  return { event: name, fields: output };
}

function bucket<T extends string>(n: number, limits: number[], labels: readonly T[]): T {
  if (!Number.isFinite(n) || n < 0) return labels[0];
  return labels[1 + limits.filter((limit) => n >= limit).length];
}
export const bucketBytes = (n: number) => bucket(n, [100_000, 1_000_000, 10_000_000], bytes);
export const bucketCount = (n: number) => bucket(n, [1, 11, 51, 201], counts);
export const bucketMs = (n: number) => bucket(n, [100, 1000, 5000], durations);

const routes = [
  '/',
  '/builder',
  '/player',
  '/presenter',
  '/audience',
  '/live',
  '/marketplace',
  '/results',
  '/scenarios',
  '/scenarios/review',
  '/create/with-ai',
  '/privacy',
  '/docs',
  '/about',
  '/help',
] as const;
export type RouteTemplate = (typeof routes)[number] | '/other';
/** Accept a pathname only. Query/fragment content is never consulted or returned. */
export function mapRouteTemplate(pathname: string): RouteTemplate {
  const path = pathname.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/';
  return (routes as readonly string[]).includes(path) ? (path as RouteTemplate) : '/other';
}

/** Best-effort user-authored feedback redaction, NOT a sanitizer for scenario/error content. */
export function redactFreeText(str: string, maxLen = 2000): string {
  return str
    .slice(0, 16_000)
    .replace(/https?:\/\/[^\s<>]+|www\.[^\s<>]+/gi, '[url]')
    .replace(/[?#][^\s<>]+/g, '[link-data]')
    .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, '[email]')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, '[identifier]')
    .replace(/\d{6,}/g, '[number]')
    .replace(/\p{Cc}/gu, ' ')
    .slice(0, Math.max(0, Math.min(maxLen, 4000)));
}

/** A local bundle frame only. Raw error messages/stacks never enter reports. */
export function sanitizeErrorFrame(stack: unknown): string | undefined {
  if (typeof stack !== 'string' || typeof location === 'undefined') return undefined;
  for (const match of stack.slice(0, 16_000).matchAll(/https?:\/\/[^\s)]+/g)) {
    const frame = /^(.*):(\d{1,7})(?::\d{1,7})$/.exec(match[0]);
    if (!frame) continue;
    try {
      const url = new URL(frame[1]);
      if (url.origin !== location.origin || url.search || url.hash) continue;
      // Only generated Astro bundles. Do not let arbitrary filenames become text channels.
      if (!/^\/_astro\/[a-zA-Z0-9.-]+\.js$/.test(url.pathname)) continue;
      return `${url.pathname.split('/').pop()}:${frame[2]}`;
    } catch {
      /* malformed frame */
    }
  }
  return undefined;
}

export function classifyBlockedUri(uri: string): (typeof blocked)[number] {
  if (uri === 'inline' || uri === 'eval') return uri;
  if (uri.startsWith('data:')) return 'data';
  if (uri.startsWith('blob:')) return 'blob';
  try {
    const url = new URL(uri);
    if (typeof location !== 'undefined' && url.origin === location.origin) return 'self';
    if (
      [
        'https://us.i.posthog.com',
        'https://eu.i.posthog.com',
        'https://api.web3forms.com',
        'https://formspree.io',
      ].includes(url.origin)
    )
      return 'known-origin';
  } catch {
    /* invalid and opaque URIs share the least specific bucket */
  }
  return 'remote-other';
}

const viewportBuckets = ['unknown', 'small', 'medium', 'large'] as const;
const osFamilies = ['android', 'ios', 'windows', 'macos', 'linux', 'other'] as const;
const browserFamilies = ['firefox', 'edge', 'chromium', 'safari', 'other'] as const;
const deployKinds = ['public', 'configured', 'unknown'] as const;

export function buildTelemetryContext() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const width = typeof window === 'undefined' ? 0 : window.innerWidth;
  return {
    appVersion: version,
    buildSha: commitHash,
    routeTemplate: mapRouteTemplate(typeof location === 'undefined' ? '/' : location.pathname),
    viewportBucket: (width === 0
      ? 'unknown'
      : width < 640
        ? 'small'
        : width < 1024
          ? 'medium'
          : 'large') as (typeof viewportBuckets)[number],
    osFamily: (/Android/.test(ua)
      ? 'android'
      : /iPhone|iPad/.test(ua)
        ? 'ios'
        : /Windows/.test(ua)
          ? 'windows'
          : /Mac/.test(ua)
            ? 'macos'
            : /Linux/.test(ua)
              ? 'linux'
              : 'other') as (typeof osFamilies)[number],
    browserFamily: (/Firefox/.test(ua)
      ? 'firefox'
      : /Edg\//.test(ua)
        ? 'edge'
        : /Chrome|Chromium/.test(ua)
          ? 'chromium'
          : /Safari/.test(ua)
            ? 'safari'
            : 'other') as (typeof browserFamilies)[number],
    deployKind: (typeof location !== 'undefined' && location.hostname === 'cynar.io'
      ? 'public'
      : getDeployConfig()
        ? 'configured'
        : 'unknown') as (typeof deployKinds)[number],
  };
}
export type TelemetryContext = ReturnType<typeof buildTelemetryContext>;

/** Validate a caller/previewed context through closed allowlists without rebuilding live fields. */
export function sanitizeTelemetryContext(input: unknown): TelemetryContext {
  const fallback = buildTelemetryContext();
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fallback;
  const raw = input as Record<string, unknown>;
  const pick = <T extends string>(value: unknown, allowed: readonly T[], def: T): T =>
    typeof value === 'string' && (allowed as readonly string[]).includes(value)
      ? (value as T)
      : def;
  const route =
    typeof raw.routeTemplate === 'string' &&
    (raw.routeTemplate === '/other' || (routes as readonly string[]).includes(raw.routeTemplate))
      ? (raw.routeTemplate as RouteTemplate)
      : fallback.routeTemplate;
  return {
    appVersion: version,
    buildSha: commitHash,
    routeTemplate: route,
    viewportBucket: pick(raw.viewportBucket, viewportBuckets, fallback.viewportBucket),
    osFamily: pick(raw.osFamily, osFamilies, fallback.osFamily),
    browserFamily: pick(raw.browserFamily, browserFamilies, fallback.browserFamily),
    deployKind: pick(raw.deployKind, deployKinds, fallback.deployKind),
  };
}
