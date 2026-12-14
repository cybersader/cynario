import { canonicalJson } from './canonicalJson';
import { signBytesWithIdentity, type Identity } from './identity';
import { parseOptionalPublisherSourceIdentity } from './sourceIdentity';

export const SOURCE_LIFECYCLE_STATEMENT_FORMAT = 'source-lifecycle/1' as const;
export const SOURCE_LIFECYCLE_REASON_MAX_CHARS = 500;
export const SOURCE_LIFECYCLE_SUCCESSOR_URL_MAX_CHARS = 2048;
export const SOURCE_LIFECYCLE_SIDECAR_MAX_BYTES = 16 * 1024;

export type SourceLifecycleState = 'active' | 'deprecated' | 'replaced' | 'withdrawn';

export interface SourceLifecycle {
  state: SourceLifecycleState;
  successorUrl?: string;
  reason?: string;
  stampedAt?: string;
}

/** Publisher input. Sequence orders signed source-level statements across carriers. */
export interface SourceLifecyclePublication extends SourceLifecycle {
  sequence: number;
}

export interface SourceLifecycleSignature {
  algorithm: 'Ed25519';
  value: string;
  keyId?: string;
}

export interface UnsignedSourceLifecycleStatement {
  format: typeof SOURCE_LIFECYCLE_STATEMENT_FORMAT;
  sourceId: string;
  /** Carrier binding only; lifecycle state remains source-level. */
  revision: string;
  /** Positive publisher-managed monotonic statement sequence. */
  sequence: number;
  lifecycle: SourceLifecycle;
}

export interface SourceLifecycleStatement extends UnsignedSourceLifecycleStatement {
  signature: SourceLifecycleSignature;
}

export type SourceLifecycleValidationReason =
  | 'invalid-object'
  | 'unsupported-state'
  | 'missing-successor'
  | 'unexpected-successor'
  | 'invalid-successor'
  | 'invalid-reason'
  | 'invalid-stamp'
  | 'unsupported-field';

export type OptionalSourceLifecycleResult =
  | { ok: true; lifecycle?: SourceLifecycle }
  | { ok: false; reason: SourceLifecycleValidationReason };

export type OptionalSourceLifecyclePublicationResult =
  | { ok: true; publication?: SourceLifecyclePublication }
  | { ok: false; reason: SourceLifecycleValidationReason | 'invalid-sequence' };

export type SourceLifecycleStatementErrorReason =
  | SourceLifecycleValidationReason
  | 'unsupported-format'
  | 'invalid-source-identity'
  | 'invalid-sequence'
  | 'invalid-signature';

export type SourceLifecycleStatementResult =
  | { ok: true; statement: SourceLifecycleStatement }
  | { ok: false; reason: SourceLifecycleStatementErrorReason };

const CONTROL_OR_FORMAT_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const STAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SIGNATURE_PATTERN = /^[0-9a-f]{128}$/;
const LIFECYCLE_KEYS = ['state', 'successorUrl', 'reason', 'stampedAt'] as const;
const PUBLICATION_KEYS = ['sequence', ...LIFECYCLE_KEYS] as const;
const UNSIGNED_STATEMENT_KEYS = [
  'format',
  'sourceId',
  'revision',
  'sequence',
  'lifecycle',
] as const;
const SIGNED_STATEMENT_KEYS = [...UNSIGNED_STATEMENT_KEYS, 'signature'] as const;
const SIGNATURE_KEYS = ['algorithm', 'value', 'keyId'] as const;
const SIGNATURE_DOMAIN = new TextEncoder().encode('cynario\0source-lifecycle-signature\0v1\0');

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(record).every((key) => allowedSet.has(key));
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isValidSequence(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

/** Resolve the protected sibling deliberately preserving query-addressed source context. */
export function sourceLifecycleSidecarUrl(bootstrapUrl: string): string {
  const bootstrap = new URL(bootstrapUrl);
  const sidecar = new URL('./lifecycle.json', bootstrap);
  sidecar.search = bootstrap.search;
  return sidecar.toString();
}

/** Parse the CLI's exact positive-decimal sequence syntax without guessing a default. */
export function parseSourceLifecycleSequenceText(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return isValidSequence(parsed) ? parsed : null;
}

function isSafeOpaqueLabel(value: unknown, maximumLength = 256): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= maximumLength &&
    !CONTROL_OR_FORMAT_CHARACTER.test(value)
  );
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' || host === '::1' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

export function isValidSourceLifecycleSuccessorUrl(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > SOURCE_LIFECYCLE_SUCCESSOR_URL_MAX_CHARS ||
    value.trim() !== value ||
    CONTROL_OR_FORMAT_CHARACTER.test(value) ||
    value.includes('#')
  ) {
    return false;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    url.hash
  ) {
    return false;
  }
  return url.protocol === 'https:' || isLoopbackHost(url.hostname);
}

function isValidReason(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= SOURCE_LIFECYCLE_REASON_MAX_CHARS &&
    value.trim() === value &&
    !CONTROL_OR_FORMAT_CHARACTER.test(value)
  );
}

function isValidStampedAt(value: unknown): value is string {
  if (typeof value !== 'string' || !STAMP_PATTERN.test(value)) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return false;
  return parsed.toISOString().replace('.000Z', 'Z') === value;
}

/** Validate an optional inner lifecycle block without rewriting accepted values. */
export function parseOptionalSourceLifecycle(
  value: unknown,
  present: boolean
): OptionalSourceLifecycleResult {
  if (!present) return { ok: true };
  if (!isRecord(value)) return { ok: false, reason: 'invalid-object' };
  if (!hasOnlyKeys(value, LIFECYCLE_KEYS)) return { ok: false, reason: 'unsupported-field' };

  const state = value.state;
  if (
    state !== 'active' &&
    state !== 'deprecated' &&
    state !== 'replaced' &&
    state !== 'withdrawn'
  ) {
    return { ok: false, reason: 'unsupported-state' };
  }

  const successorPresent = hasOwn(value, 'successorUrl');
  if (state === 'replaced' && !successorPresent) {
    return { ok: false, reason: 'missing-successor' };
  }
  if (state !== 'replaced' && successorPresent) {
    return { ok: false, reason: 'unexpected-successor' };
  }
  if (successorPresent && !isValidSourceLifecycleSuccessorUrl(value.successorUrl)) {
    return { ok: false, reason: 'invalid-successor' };
  }

  const reasonPresent = hasOwn(value, 'reason');
  if (reasonPresent && !isValidReason(value.reason)) {
    return { ok: false, reason: 'invalid-reason' };
  }

  const stampPresent = hasOwn(value, 'stampedAt');
  if (stampPresent && !isValidStampedAt(value.stampedAt)) {
    return { ok: false, reason: 'invalid-stamp' };
  }

  return {
    ok: true,
    lifecycle: {
      state,
      ...(successorPresent ? { successorUrl: value.successorUrl as string } : {}),
      ...(reasonPresent ? { reason: value.reason as string } : {}),
      ...(stampPresent ? { stampedAt: value.stampedAt as string } : {}),
    },
  };
}

/** Validate publisher input, including the anti-rollback sequence. */
export function parseOptionalSourceLifecyclePublication(
  value: unknown,
  present: boolean
): OptionalSourceLifecyclePublicationResult {
  if (!present) return { ok: true };
  if (!isRecord(value)) return { ok: false, reason: 'invalid-object' };
  if (!hasOnlyKeys(value, PUBLICATION_KEYS)) return { ok: false, reason: 'unsupported-field' };
  if (!isValidSequence(value.sequence)) return { ok: false, reason: 'invalid-sequence' };

  const lifecycleValue = { ...value };
  delete lifecycleValue.sequence;
  const parsed = parseOptionalSourceLifecycle(lifecycleValue, true);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    publication: { sequence: value.sequence, ...(parsed.lifecycle as SourceLifecycle) },
  };
}

function parseUnsignedStatement(
  value: unknown
):
  | { ok: true; statement: UnsignedSourceLifecycleStatement }
  | { ok: false; reason: SourceLifecycleStatementErrorReason } {
  if (!isRecord(value)) return { ok: false, reason: 'invalid-object' };
  if (!hasOnlyKeys(value, UNSIGNED_STATEMENT_KEYS)) {
    return { ok: false, reason: 'unsupported-field' };
  }
  if (value.format !== SOURCE_LIFECYCLE_STATEMENT_FORMAT) {
    return { ok: false, reason: 'unsupported-format' };
  }
  const identity = parseOptionalPublisherSourceIdentity(
    value.sourceId,
    value.revision,
    hasOwn(value, 'sourceId'),
    hasOwn(value, 'revision')
  );
  if (!identity.ok || !identity.identity) {
    return { ok: false, reason: 'invalid-source-identity' };
  }
  if (!isValidSequence(value.sequence)) return { ok: false, reason: 'invalid-sequence' };
  const lifecycle = parseOptionalSourceLifecycle(value.lifecycle, hasOwn(value, 'lifecycle'));
  if (!lifecycle.ok) return lifecycle;
  if (!lifecycle.lifecycle) return { ok: false, reason: 'invalid-object' };

  return {
    ok: true,
    statement: {
      format: SOURCE_LIFECYCLE_STATEMENT_FORMAT,
      sourceId: identity.identity.sourceId,
      revision: identity.identity.revision,
      sequence: value.sequence,
      lifecycle: lifecycle.lifecycle,
    },
  };
}

function parseSignature(value: unknown): SourceLifecycleSignature | null {
  if (!isRecord(value) || !hasOnlyKeys(value, SIGNATURE_KEYS)) return null;
  if (value.algorithm !== 'Ed25519' || typeof value.value !== 'string') return null;
  if (!SIGNATURE_PATTERN.test(value.value)) return null;
  if (hasOwn(value, 'keyId') && !isSafeOpaqueLabel(value.keyId)) return null;
  return {
    algorithm: 'Ed25519',
    value: value.value,
    ...(hasOwn(value, 'keyId') ? { keyId: value.keyId as string } : {}),
  };
}

/** Parse the exact signed statement shape. No carried key is accepted. */
export function parseSourceLifecycleStatement(value: unknown): SourceLifecycleStatementResult {
  if (!isRecord(value)) return { ok: false, reason: 'invalid-object' };
  if (!hasOnlyKeys(value, SIGNED_STATEMENT_KEYS)) {
    return { ok: false, reason: 'unsupported-field' };
  }
  const unsignedValue = { ...value };
  delete unsignedValue.signature;
  const unsigned = parseUnsignedStatement(unsignedValue);
  if (!unsigned.ok) return unsigned;
  const signature = parseSignature(value.signature);
  if (!signature) return { ok: false, reason: 'invalid-signature' };
  return { ok: true, statement: { ...unsigned.statement, signature } };
}

function concatBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const combined = new Uint8Array(first.byteLength + second.byteLength);
  combined.set(first);
  combined.set(second, first.byteLength);
  return combined;
}

/** Canonical signed bytes. The signature object itself is deliberately excluded. */
export function canonicalSourceLifecycleStatementBytes(
  value: SourceLifecycleStatement | UnsignedSourceLifecycleStatement
): Uint8Array {
  if (!isRecord(value) || !hasOnlyKeys(value, SIGNED_STATEMENT_KEYS)) {
    throw new TypeError('Invalid source lifecycle statement.');
  }
  const unsignedValue = { ...value } as Record<string, unknown>;
  delete unsignedValue.signature;
  const parsed = parseUnsignedStatement(unsignedValue);
  if (!parsed.ok) throw new TypeError(`Invalid source lifecycle statement: ${parsed.reason}.`);
  return concatBytes(SIGNATURE_DOMAIN, new TextEncoder().encode(canonicalJson(parsed.statement)));
}

/** Create and sign the carrier-neutral lifecycle statement used by both publishers. */
export async function signSourceLifecycleStatement(input: {
  sourceId: string;
  revision: string;
  publication: SourceLifecyclePublication;
  identity: Identity;
  keyId?: string;
}): Promise<SourceLifecycleStatement> {
  const publication = parseOptionalSourceLifecyclePublication(input.publication, true);
  if (!publication.ok) {
    throw new Error(`Invalid source lifecycle publication: ${publication.reason}.`);
  }
  if (!publication.publication) {
    throw new Error('Invalid source lifecycle publication: invalid-object.');
  }
  const sourceIdentity = parseOptionalPublisherSourceIdentity(
    input.sourceId,
    input.revision,
    true,
    true
  );
  if (!sourceIdentity.ok || !sourceIdentity.identity) {
    throw new Error('A valid sourceId and revision are required for lifecycle publication.');
  }
  if (!input.identity?.privateKey || !input.identity.publicKey) {
    throw new Error('A publisher signing identity is required for lifecycle publication.');
  }
  if (input.keyId !== undefined && !isSafeOpaqueLabel(input.keyId)) {
    throw new Error(
      'Lifecycle keyId must be a non-empty, control-free string of at most 256 characters.'
    );
  }

  const { sequence, ...lifecycle } = publication.publication;
  const unsigned: UnsignedSourceLifecycleStatement = {
    format: SOURCE_LIFECYCLE_STATEMENT_FORMAT,
    sourceId: sourceIdentity.identity.sourceId,
    revision: sourceIdentity.identity.revision,
    sequence,
    lifecycle,
  };
  const value = await signBytesWithIdentity(
    canonicalSourceLifecycleStatementBytes(unsigned),
    input.identity
  );
  return {
    ...unsigned,
    signature: {
      algorithm: 'Ed25519',
      value,
      ...(input.keyId === undefined ? {} : { keyId: input.keyId }),
    },
  };
}
