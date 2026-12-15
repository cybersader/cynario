/**
 * `PUBLIC_CYNARIO_RELAY_REQUIRED`: the build-time switch for deploys that must
 * never share directly. Read in two places that must agree:
 *
 *   astro.config.mjs        fails the BUILD on a value it does not recognize,
 *                           so a typo like `yes` or `ture` never ships a
 *                           deploy that silently shares directly
 *   collabTransport.ts      reads the inlined value at runtime; anything it
 *                           does not recognize counts as required (fail closed)
 *
 * Recognized, after trimming and lowercasing: unset, empty, `false`, `0` (off)
 * and `true`, `1` (on). Nothing else.
 */
export type RelayRequiredFlag = { ok: true; required: boolean } | { ok: false; raw: string };

export const RELAY_REQUIRED_ENV = 'PUBLIC_CYNARIO_RELAY_REQUIRED';

export function parseRelayRequiredFlag(value: unknown): RelayRequiredFlag {
  if (value === undefined || value === null || value === false)
    return { ok: true, required: false };
  if (value === true) return { ok: true, required: true };
  const v = String(value).trim().toLowerCase();
  if (v === '' || v === 'false' || v === '0') return { ok: true, required: false };
  if (v === 'true' || v === '1') return { ok: true, required: true };
  return { ok: false, raw: String(value).slice(0, 40) };
}

/** Throws with a plain message when the flag is set to something unrecognized. Used by the build. */
export function assertRelayRequiredFlag(value: unknown): boolean {
  const parsed = parseRelayRequiredFlag(value);
  if (!parsed.ok) {
    throw new Error(
      `${RELAY_REQUIRED_ENV} is set to ${JSON.stringify(parsed.raw)}. Use "true" or "1" to require the relay, or "false", "0" or leave it unset.`
    );
  }
  return parsed.required;
}
