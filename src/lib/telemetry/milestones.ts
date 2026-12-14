import { getDeployConfigLoadState, initDeployConfig } from '../deployConfig';
import { recordDiagnostic, trackUsage } from './index';
import { getBetaTelemetryOptIn, isGlobalPrivacyControlEnabled } from './preferences';
import { bucketBytes, bucketCount, bucketMs, eventSchema, type EventFields } from './schema';

type Session = (typeof eventSchema.session_mode.mode)[number];
type Scene = (typeof eventSchema.mode_used.mode)[number];
type Format = (typeof eventSchema.export_completed.format)[number];
type Action = (typeof eventSchema.ai_kit_action.action)[number];

// An island may be ready before the layout's config promise. Never queue a pre-consent
// action, retry a failed config load, or let telemetry failures affect the product action.
// trackUsage checks consent and GPC again at dispatch.
function usage(send: () => Promise<boolean>): boolean {
  if (isGlobalPrivacyControlEnabled() || !getBetaTelemetryOptIn()) return false;
  const ready = getDeployConfigLoadState() === null ? initDeployConfig() : Promise.resolve();
  void ready.then(send).catch(() => {});
  return true;
}

const seen = new Set<Scene>();
export function sceneEntered(mode: Scene): void {
  if (!eventSchema.mode_used.mode.includes(mode) || seen.has(mode)) return;
  if (usage(() => trackUsage('mode_used', { mode }))) seen.add(mode);
}

export function sessionStarted(mode: Session): void {
  usage(() => trackUsage('session_mode', { mode }));
}

export function exportCompleted(format: Format, size = NaN): void {
  const bytes = bucketBytes(size);
  usage(() => trackUsage('export_completed', { format, bytes }));
}

export function kitAction(action: Action): void {
  usage(() => trackUsage('ai_kit_action', { action }));
}

// Error names select constants. Messages, stack traces and arbitrary names are never recorded.
export function failureReason(error: unknown): NonNullable<EventFields<'storage_error'>['reason']> {
  if (!(error instanceof Error || error instanceof DOMException)) return 'unknown';
  switch (error.name) {
    case 'QuotaExceededError':
    case 'NS_ERROR_DOM_QUOTA_REACHED':
      return 'quota';
    case 'SecurityError':
    case 'NotSupportedError':
      return 'unsupported';
    case 'SyntaxError':
    case 'DataError':
      return 'invalid';
    case 'TimeoutError':
      return 'timeout';
    case 'NetworkError':
      return 'network';
    default:
      return 'unknown';
  }
}

export function fitFailed(nodes: number, error?: unknown): void {
  recordDiagnostic('fit_all_failed', { count: bucketCount(nodes), reason: failureReason(error) });
}

export function storageFailed(operation: 'read' | 'write' | 'remove', error: unknown): void {
  recordDiagnostic('storage_error', { operation, reason: failureReason(error) });
}

export function importFailed(
  size: number,
  reason: NonNullable<EventFields<'import_failed'>['reason']>
): void {
  recordDiagnostic('import_failed', { bytes: bucketBytes(size), reason });
}

export function slowImport(ms: number, size: number, nodes: number): void {
  recordDiagnostic('import_slow', {
    duration: bucketMs(ms),
    bytes: bucketBytes(size),
    count: bucketCount(nodes),
  });
}
