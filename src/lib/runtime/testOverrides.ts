/**
 * "Test this scene" — variable overrides for an ephemeral builder test run.
 *
 * An author testing a single scene wants to enter the graph mid-way "with these
 * variables" instead of the declared initials. This module is the fail-closed
 * boundary for those overrides. The Builder sanitizes before issuing the
 * nonce-bound Player test ticket, and the Player sanitizes again while consuming
 * that untrusted sessionStorage capability before it can seed runtime state.
 *
 * TRUST BOUNDARY: the override blob could be hand-edited in devtools, or carry a
 * stale key from a since-renamed variable. So `sanitizeOverrides` is the sink guard:
 *   - a key that is NOT a declared variable is DROPPED (never introduces a var),
 *   - a value that cannot be coerced to the variable's declared type is DROPPED
 *     (fail closed — the declared initial stands), not forced to a junk value,
 *   - the result only ever contains declared ids mapped to type-correct values.
 * Nothing here persists; playerLaunch owns the one-use sessionStorage transport.
 */
import type { Scenario, ScenarioVariable, VarType } from '../../types/scenario';

/**
 * Coerce a raw value to the variable's declared type, or return `undefined` to
 * signal "drop this override" (fail closed). Coercion is deliberately narrow —
 * it accepts the values the overrides UI produces plus the obvious string form a
 * hand-edited blob might carry — and refuses anything ambiguous rather than
 * inventing a value.
 */
function coerce(v: ScenarioVariable, raw: unknown): unknown {
  switch (v.type) {
    case 'number': {
      if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
      if (typeof raw === 'string' && raw.trim() !== '') {
        const n = Number(raw);
        return Number.isFinite(n) ? n : undefined;
      }
      return undefined;
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      return undefined;
    }
    case 'string': {
      if (typeof raw === 'string') return raw;
      if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
      return undefined;
    }
    case 'enum': {
      // Only a declared member is valid; anything else is dropped.
      if (typeof raw !== 'string') return undefined;
      return v.enumValues?.includes(raw) ? raw : undefined;
    }
    case 'list': {
      // Accept an array (defensively shallow-copied); refuse everything else.
      return Array.isArray(raw) ? [...raw] : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Sanitize a raw override blob against the scenario's declared variables. Returns
 * a fresh record containing ONLY declared ids mapped to type-correct values;
 * unknown keys and un-coercible values are dropped. Pure — no storage, no throw.
 */
export function sanitizeOverrides(scenario: Scenario, raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object') return out;
  const byId = new Map<string, ScenarioVariable>();
  for (const v of scenario.variables ?? []) byId.set(v.id, v);

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const declared = byId.get(key);
    if (!declared) continue; // unknown var → dropped
    const coerced = coerce(declared, value);
    if (coerced !== undefined) out[key] = coerced; // un-coercible → dropped
  }
  return out;
}

/** Re-export for callers that want the declared type list without importing types. */
export type { VarType };
