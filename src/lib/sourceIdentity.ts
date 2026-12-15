export const PUBLISHER_SOURCE_ID_MAX_CHARS = 256;
export const PUBLISHER_REVISION_MAX_CHARS = 256;

export interface PublisherSourceIdentity {
  sourceId: string;
  revision: string;
}

export type OptionalPublisherSourceIdentityResult =
  | { ok: true; identity?: PublisherSourceIdentity }
  | {
      ok: false;
      reason: 'incomplete' | 'invalid-source-id' | 'invalid-revision';
    };

const CONTROL_OR_FORMAT_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

function isSafeOpaqueLabel(value: unknown, maximumLength: number): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= maximumLength &&
    !CONTROL_OR_FORMAT_CHARACTER.test(value)
  );
}

/**
 * Parse the optional publisher-declared plaintext source identity pair.
 *
 * These values are opaque recognition metadata, not paths, runtime IDs, trust
 * anchors, or versions. Accepted values are preserved exactly. Callers pass
 * explicit presence bits so a missing key remains distinguishable from a
 * present hostile value such as null or undefined.
 */
export function parseOptionalPublisherSourceIdentity(
  sourceId: unknown,
  revision: unknown,
  sourceIdPresent: boolean,
  revisionPresent: boolean
): OptionalPublisherSourceIdentityResult {
  if (!sourceIdPresent && !revisionPresent) return { ok: true };
  if (sourceIdPresent !== revisionPresent) return { ok: false, reason: 'incomplete' };
  if (!isSafeOpaqueLabel(sourceId, PUBLISHER_SOURCE_ID_MAX_CHARS)) {
    return { ok: false, reason: 'invalid-source-id' };
  }
  if (!isSafeOpaqueLabel(revision, PUBLISHER_REVISION_MAX_CHARS)) {
    return { ok: false, reason: 'invalid-revision' };
  }
  return { ok: true, identity: { sourceId, revision } };
}
