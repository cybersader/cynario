export type ContentFingerprint = `sha256-${string}`;

export interface Scorm12Identifiers {
  manifest: `MANIFEST_${string}`;
  organization: `ORG_${string}`;
  item: `ITEM_${string}`;
  resource: `RES_${string}`;
}

const FINGERPRINT_RE = /^sha256-([0-9a-f]{64})$/;

export function requireContentFingerprint(value: unknown): ContentFingerprint {
  if (typeof value !== 'string' || !FINGERPRINT_RE.test(value)) {
    throw new Error(
      'SCORM content fingerprint must be sha256- followed by 64 lowercase hex characters.'
    );
  }
  return value as ContentFingerprint;
}

export function scorm12Identifiers(fingerprint: ContentFingerprint): Scorm12Identifiers {
  const digest = FINGERPRINT_RE.exec(requireContentFingerprint(fingerprint))?.[1];
  if (!digest) throw new Error('SCORM content fingerprint is invalid.');
  const prefix = digest.slice(0, 24);
  return {
    manifest: `MANIFEST_${prefix}`,
    organization: `ORG_${prefix}`,
    item: `ITEM_${prefix}`,
    resource: `RES_${prefix}`,
  };
}
