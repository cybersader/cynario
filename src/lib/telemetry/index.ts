import { getDeployConfig } from '../deployConfig';
import { resolveIssueUrl } from '../issueLink';
import {
  isSinkConfigured,
  isTelemetryEnabled,
  sanitizeReport,
  sendToAdapter,
  type FeedbackInput,
  type DiagnosticReport,
} from './adapters';
import { diagnosticBuffer } from './ringBuffer';
import {
  sanitizeEvent,
  usageEvents,
  type UsageEvent,
  type DiagnosticEvent,
  type EventFields,
} from './schema';
import type { MicroPromptSurface } from './preferences';

export type { FeedbackInput, DiagnosticReport } from './adapters';
export { installPassiveDiagnosticListeners } from './ringBuffer';

export function recordDiagnostic<E extends DiagnosticEvent>(
  event: E,
  fields: EventFields<E> = {}
): void {
  if (!usageEvents.includes(event)) diagnosticBuffer.record(event, fields);
}

/** The only background network entry point, requiring local opt-in and respecting GPC. */
export async function trackUsage<E extends UsageEvent>(
  event: E,
  fields: EventFields<E> = {}
): Promise<boolean> {
  if (!usageEvents.includes(event)) return false;
  return sendToAdapter('usage', { kind: 'event', event, fields });
}

/** Local preview. No network, storage, scenario reads or browser URL query/hash reads. */
export function buildDiagnosticReport(): DiagnosticReport {
  return sanitizeReport({ entries: diagnosticBuffer.snapshot() });
}

/** Call only from an explicit Send action after the user has reviewed the report. */
export function sendDiagnosticReport(report: unknown = buildDiagnosticReport()): Promise<boolean> {
  return sendToAdapter('errors', sanitizeReport(report), true);
}

/** User-authored feedback is the only free-text surface. It is never filled from Scenario state. */
export function submitFeedback(input: FeedbackInput): Promise<boolean> {
  return sendToAdapter(
    'feedback',
    {
      kind: 'feedback',
      message: input.message,
      category: input.category,
      replyEmail: input.replyEmail,
      ...(input.includeDiagnostics === true
        ? { diagnostics: input.diagnostics ?? buildDiagnosticReport() }
        : {}),
    },
    true
  );
}

export interface MicroFeedbackInput {
  surface: MicroPromptSurface;
  rating: 'positive' | 'negative' | 'neutral';
  note?: string;
}
export function submitMicroFeedback(input: MicroFeedbackInput): Promise<boolean> {
  const safe = sanitizeEvent('micro_feedback', { surface: input.surface, rating: input.rating });
  if (!safe?.fields.surface || !safe.fields.rating) return Promise.resolve(false);
  return sendToAdapter(
    'feedback',
    {
      kind: 'event',
      ...safe,
      ...(input.rating === 'negative' ? { note: input.note } : {}),
    },
    true
  );
}

export function getTelemetryCapabilities() {
  const config = getDeployConfig()?.telemetry;
  const usage = isSinkConfigured('usage');
  const feedback = isSinkConfigured('feedback');
  const errors = isSinkConfigured('errors');
  const replay = !!config?.replay && config.mode !== 'off' && config.replay.provider !== 'none';
  return {
    configured: usage || feedback || errors || replay,
    enabled: isTelemetryEnabled(),
    usage,
    feedback,
    errors,
    replay,
    microPrompts: feedback && config?.feedback?.microPrompts === true,
    privacyUrl: config?.privacyUrl ?? '/privacy',
    issueUrl: resolveIssueUrl(),
    feedbackUrl: config?.feedbackUrl ?? null,
    jamUrl: config?.jamUrl ?? null,
  };
}
