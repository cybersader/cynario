/**
 * The capture sink — coercion + validation for untrusted PLAYER INPUT before it
 * is recorded into the run and bound into content.
 *
 * This is the one value that enters the engine from OUTSIDE the sandboxed
 * namespace (see dd-2026-06-25-logic-engine-security §2). The XSS path is
 * already closed downstream (the `{{ }}` binding HTML-escapes every value), so
 * this layer defends the two remaining input hazards (security pass C7):
 *   - resource/DoS  — an unbounded paste bloating the run log / localStorage;
 *   - display-spoof — bidi-override / zero-width / control chars that reorder or
 *                     hide text inside the rendered content binding.
 *
 * Pure + deterministic: the same raw string always coerces to the same value,
 * so the recorded payload replays identically. Validation lives HERE (the sink),
 * never in the evaluator — `capture` just assigns the already-coerced value.
 */

/** Max retained length for a captured free-text value (a few KB). */
export const MAX_TEXT_LEN = 2000;

/**
 * Inclusive codepoint ranges stripped from captured text. These carry no
 * meaning in player input but can hide or reorder rendered text
 * (Trojan-source-style spoofing) once bound into content. Tab (0x09), LF
 * (0x0A) and CR (0x0D) are intentionally kept.
 */
const UNSAFE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x08], // C0 controls (below tab)
  [0x0b, 0x0c], // VT, FF (between tab and CR)
  [0x0e, 0x1f], // C0 controls (above CR)
  [0x7f, 0x9f], // DEL + C1 controls
  [0x200b, 0x200f], // zero-width space..joiner + LRM/RLM marks
  [0x202a, 0x202e], // bidi embeddings / overrides
  [0x2066, 0x2069], // bidi isolates
  [0xfeff, 0xfeff], // BOM / zero-width no-break space
];

function isUnsafeCode(code: number): boolean {
  return UNSAFE_RANGES.some(([lo, hi]) => code >= lo && code <= hi);
}

/**
 * Coerce a raw free-text field: hard-cap the raw input first (so a pathological
 * multi-MB paste can't drive normalize/iteration cost), NFC-normalize, strip
 * unsafe chars, trim, then cap to the retained length.
 */
export function coerceCapturedText(raw: string): string {
  const capped = String(raw).slice(0, MAX_TEXT_LEN * 4);
  let out = '';
  for (const ch of capped.normalize('NFC')) {
    if (!isUnsafeCode(ch.codePointAt(0) ?? 0)) out += ch;
  }
  out = out.trim();
  return out.length > MAX_TEXT_LEN ? out.slice(0, MAX_TEXT_LEN) : out;
}

/**
 * Coerce a raw number field: finite numbers only, within optional bounds.
 * Returns `{ value }` on success or `{ error }` to BLOCK the submit (fail
 * closed — never silently coerce a bad value and continue).
 */
export function coerceCapturedNumber(
  raw: string,
  min?: number,
  max?: number
): { value: number } | { error: string } {
  const trimmed = String(raw).trim();
  if (trimmed === '') return { error: 'Please enter a number.' };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { error: 'Please enter a valid number.' };
  if (min !== undefined && n < min) return { error: `Must be at least ${min}.` };
  if (max !== undefined && n > max) return { error: `Must be at most ${max}.` };
  return { value: n };
}

/**
 * Coerce a raw enum field: the value must be EXACTLY one of the declared
 * `options`. Anything else (empty, an option that was removed, a hand-forged
 * payload) BLOCKS the submit — fail closed, never fall back to a default.
 */
export function coerceCapturedEnum(
  raw: string,
  options: readonly string[] | undefined
): { value: string } | { error: string } {
  const opts = options ?? [];
  if (opts.length === 0) return { error: 'No options are configured.' };
  const value = String(raw);
  if (!opts.includes(value)) return { error: 'Please choose one of the options.' };
  return { value };
}

/**
 * Coerce a raw multi-select field: the captured SUBSET must be drawn entirely
 * from the declared `options`. This is a trust boundary — an imported scenario's
 * recorded value is untrusted — so it is fail-closed:
 *   - non-array input BLOCKS (never coerce a scalar/forged shape into a list);
 *   - any selected value NOT in `options` BLOCKS the whole submit, naming the
 *     offending value (never silently drop it and continue);
 *   - duplicates are collapsed (a set, order-preserving by first occurrence);
 *   - `min`/`max` bound the COUNT after dedupe (clear message on either side).
 * Returns `{ value: string[] }` on success or `{ error }` to block.
 */
export function coerceCapturedList(
  raw: unknown,
  options: readonly string[] | undefined,
  min?: number,
  max?: number
): { value: string[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: 'Please make a selection.' };
  const opts = options ?? [];
  if (opts.length === 0) return { error: 'No options are configured.' };
  const seen = new Set<string>();
  const value: string[] = [];
  for (const item of raw) {
    const v = String(item);
    if (!opts.includes(v)) return { error: `“${v}” is not one of the options.` };
    if (!seen.has(v)) {
      seen.add(v);
      value.push(v);
    }
  }
  if (min !== undefined && value.length < min) {
    return { error: `Please select at least ${min}.` };
  }
  if (max !== undefined && value.length > max) {
    return { error: `Please select at most ${max}.` };
  }
  return { value };
}

/**
 * Coerce a raw boolean field: accept only the two truth values (a checkbox's
 * boolean, or its 'true'/'false' string form). Any other shape BLOCKS the
 * submit — fail closed, never treat an unknown value as falsy.
 */
export function coerceCapturedBoolean(raw: unknown): { value: boolean } | { error: string } {
  if (raw === true || raw === 'true') return { value: true };
  if (raw === false || raw === 'false') return { value: false };
  return { error: 'Please choose yes or no.' };
}
