/**
 * State-name (variable / computed / segment id) rules — the ONE definition of
 * what makes a valid reference token, shared by every naming surface.
 *
 * A state id is referenced verbatim from markup (`{{ score }}`, `{% if
 * dangerHigh %}`, Markdoc `{% if $dangerHigh %}`) and from logic ASTs
 * (`{var:"score"}`), where `resolveVar` splits on `.` for path traversal. So a
 * valid id is `[A-Za-z0-9_]` only (a space would make it a multi-word token
 * that resolves to nothing), must not start with a digit, must not start with
 * the reserved `_` prefix (engine-maintained implicit state: `_visits`,
 * `_path`, …), must not be a proto-pollution key, and must be unique across
 * the whole flat runtime namespace (variables ∪ computed ∪ segments) —
 * `buildContext` layers them all into ONE var map, so a duplicate id silently
 * shadows.
 */
import type { Scenario } from '@/types/scenario';
import { FORBIDDEN_KEYS, RESERVED_PREFIX } from './types';

/**
 * Sanitize free text into a reference-safe identifier (same policy the
 * Variables panel has always applied): non-word characters fold to `_`, a
 * leading digit is prefixed. Does NOT resolve reserved-prefix / uniqueness —
 * that's `validateStateId`'s job.
 */
export function toIdentifier(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^([0-9])/, '_$1');
}

/** Every declared state id in the scenario's flat runtime namespace. */
export function declaredStateIds(scenario: Pick<Scenario, 'variables' | 'computed' | 'segments'>): string[] {
  return [
    ...(scenario.variables ?? []).map((v) => v.id),
    ...(scenario.computed ?? []).map((c) => c.id),
    ...(scenario.segments ?? []).map((s) => s.id),
  ];
}

/**
 * Validate a candidate state id against the naming rules + the scenario's
 * existing namespace. Returns a human-readable problem, or null when valid.
 * `ignore` is the entry's own current id (so renaming to itself passes).
 */
export function validateStateId(
  id: string,
  scenario: Pick<Scenario, 'variables' | 'computed' | 'segments'>,
  ignore?: string
): string | null {
  if (!id) return 'Give it a name.';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) {
    return 'Use letters, numbers, and _ only (no spaces).';
  }
  if (id.startsWith(RESERVED_PREFIX)) {
    return 'Names starting with _ are reserved for built-in state.';
  }
  if (FORBIDDEN_KEYS.has(id)) return 'That name is not allowed.';
  const taken = declaredStateIds(scenario).some((x) => x === id && x !== ignore);
  if (taken) return 'That name is already taken.';
  return null;
}
