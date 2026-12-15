import type { AuditResult, AuditSelectionInput } from './presentationAudit';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const invalid = (): AuditResult<never> => ({ ok: false, reason: 'invalid-selection' });

function validScenarioId(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 256 ||
    value.trim() !== value ||
    [...value].some((ch) => {
      const n = ch.charCodeAt(0);
      return n < 32 || (n >= 127 && n <= 159);
    }) ||
    value === 'index' ||
    ['origin_', 'provenance_', 'import_revision_'].some((p) => value.startsWith(p))
  )
    return false;
  encodeURIComponent(value);
  return true;
}

export function validatePresentationAuditSelection(
  input: unknown
): AuditResult<AuditSelectionInput> {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
    const descriptors = Object.getOwnPropertyDescriptors(input);
    const keys = Reflect.ownKeys(descriptors);
    if (
      !keys.includes('scenarioId') ||
      keys.some((key) => key !== 'scenarioId' && key !== 'expectedRunId')
    )
      return invalid();
    if (keys.some((key) => !Object.hasOwn(descriptors[key as string], 'value'))) return invalid();
    const scenarioId: unknown = descriptors.scenarioId.value;
    if (!validScenarioId(scenarioId)) return invalid();
    if (keys.includes('expectedRunId')) {
      const expectedRunId: unknown = descriptors.expectedRunId.value;
      if (typeof expectedRunId !== 'string' || !UUID_V4.test(expectedRunId)) return invalid();
      return { ok: true, value: Object.freeze({ scenarioId, expectedRunId }) };
    }
    return { ok: true, value: Object.freeze({ scenarioId }) };
  } catch {
    return invalid();
  }
}

export function parsePresentationAuditRoute(
  search: string,
  runKey: 'expectedrun' | 'run' = 'expectedrun'
): AuditResult<AuditSelectionInput> {
  try {
    if (typeof search !== 'string') return invalid();
    const query = search.startsWith('?') ? search.slice(1) : search;
    if (!query || query.length > 4096) return invalid();
    const values = new Map<string, string>();
    for (const entry of query.split('&')) {
      const split = entry.indexOf('=');
      if (split < 0) return invalid();
      const key = decodeURIComponent(entry.slice(0, split).replace(/\+/g, ' '));
      const value = decodeURIComponent(entry.slice(split + 1).replace(/\+/g, ' '));
      if ((key !== 'id' && key !== runKey) || values.has(key) || !value) return invalid();
      values.set(key, value);
    }
    if (!values.has('id')) return invalid();
    return validatePresentationAuditSelection({
      scenarioId: values.get('id'),
      ...(values.has(runKey) ? { expectedRunId: values.get(runKey) } : {}),
    });
  } catch {
    return invalid();
  }
}
