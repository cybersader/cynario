import { classifyBlockedUri, sanitizeEvent, type EventName, type SafeFields } from './schema';

export interface DiagnosticEntry {
  tSec: number;
  event: EventName;
  fields: SafeFields;
}

export function createRingBuffer() {
  const entries: DiagnosticEntry[] = [];
  const started = Date.now();
  return {
    record(event: unknown, fields: unknown = {}): void {
      const safe = sanitizeEvent(event, fields);
      if (!safe) return;
      entries.push({ tSec: Math.max(0, Math.floor((Date.now() - started) / 1000)), ...safe });
      if (entries.length > 50) entries.shift();
    },
    snapshot(): DiagnosticEntry[] {
      return entries.map((entry) => ({ ...entry, fields: { ...entry.fields } }));
    },
    clear(): void {
      entries.length = 0;
    },
  };
}

export const diagnosticBuffer = createRingBuffer();
let cleanup: (() => void) | undefined;

/** Passive and local only. Never reads error messages, reasons, stacks or document URLs. */
export function installPassiveDiagnosticListeners(): () => void {
  if (cleanup) return cleanup;
  if (typeof window === 'undefined') return () => {};
  const onError = () => diagnosticBuffer.record('uncaught_error', { kind: 'error' });
  const onRejection = () => diagnosticBuffer.record('uncaught_error', { kind: 'rejection' });
  const onCsp = (event: SecurityPolicyViolationEvent) => {
    const directive = event.effectiveDirective?.replace(/-elem$|-attr$/, '') ?? 'other';
    diagnosticBuffer.record('csp_violation', {
      blocked: classifyBlockedUri(event.blockedURI ?? ''),
      directive: ['script-src', 'style-src', 'img-src', 'connect-src', 'font-src'].includes(
        directive
      )
        ? directive
        : 'other',
    });
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('securitypolicyviolation', onCsp);
  cleanup = () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('securitypolicyviolation', onCsp);
    cleanup = undefined;
  };
  return cleanup;
}
