/**
 * Batched FORM capture — the payload a Scene's single `submit` Output records
 * when it submits several player-input fields at once.
 *
 * A Scene with input Outputs plus exactly one `submit` Output renders ONE form
 * (every field + one button labelled with the submit Output's label). On submit
 * each field is validated at the sink, then the validated values are recorded as
 * ONE step payload shaped `{ kind: 'form', values: { [var]: value } }` (keys in
 * authored field order). A `capture` action for `var` reads `values[var]` out of
 * that envelope instead of taking the whole event value.
 *
 * Backward compatible: every payload recorded before this envelope existed is a
 * scalar or a list (the input sinks never produce a plain object), so
 * `captureValueFor` returns those unchanged and old logs replay exactly as before.
 */
import { FORBIDDEN_KEYS, RESERVED_PREFIX } from './types';

export interface FormCapturePayload {
  kind: 'form';
  values: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/** True for a recorded form envelope (exactly `kind` + `values`, nothing else). */
export function isFormCapturePayload(value: unknown): value is FormCapturePayload {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    keys.includes('kind') &&
    keys.includes('values') &&
    value.kind === 'form' &&
    isPlainObject(value.values)
  );
}

/**
 * Build the envelope from `[var, value]` pairs in authored field order. Vars a
 * `capture` could never write (forbidden / reserved names) are dropped; a
 * repeated var keeps the LAST field's value (authored order wins).
 */
export function formCapturePayload(entries: Array<[string, unknown]>): FormCapturePayload {
  const values: Record<string, unknown> = {};
  for (const [name, value] of entries) {
    if (!name || FORBIDDEN_KEYS.has(name) || name.startsWith(RESERVED_PREFIX)) continue;
    if (Object.prototype.hasOwnProperty.call(values, name)) delete values[name];
    values[name] = value;
  }
  return { kind: 'form', values };
}

/**
 * The value a `capture` into `varName` takes from a step's event value: the
 * matching field of a form envelope (undefined when the form did not carry that
 * var — the capture then leaves the var untouched, fail closed), otherwise the
 * event value itself (the single-field path, unchanged).
 */
export function captureValueFor(eventValue: unknown, varName: string): unknown {
  if (!isFormCapturePayload(eventValue)) return eventValue;
  return Object.prototype.hasOwnProperty.call(eventValue.values, varName)
    ? eventValue.values[varName]
    : undefined;
}
