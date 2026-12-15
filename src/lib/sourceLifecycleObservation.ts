import { writable } from 'svelte/store';
import { canonicalizeSourceUrl } from './canonicalSourceUrl';
import { readBoundedResponseText } from './http/readBoundedResponse';
import { verifyBytes } from './identity';
import {
  SOURCE_LIFECYCLE_SIDECAR_MAX_BYTES,
  canonicalSourceLifecycleStatementBytes,
  parseSourceLifecycleStatement,
  sourceLifecycleSidecarUrl,
  type SourceLifecycleState,
} from './sourceLifecycle';

export type LifecycleClaimBasis = 'verified-publisher' | 'source-address';

export interface SourceLifecycleObservation {
  format: 'source-lifecycle-observation/1';
  sourceUrl: string;
  status: 'declared' | 'absent' | 'invalid';
  state?: SourceLifecycleState;
  successorUrl?: string;
  reason?: string;
  stampedAt?: string;
  observedAt: string;
  claimBasis?: LifecycleClaimBasis;
  sequence?: number;
}

interface VerifiedLifecycleHead {
  sequence: number;
  signature: string;
}

interface ObserveLifecycleInput {
  sourceUrl: string;
  lifecyclePresent: boolean;
  lifecycleValue?: unknown;
  expectedSourceId?: string;
  expectedRevision?: string;
  pinnedPublicKey?: string;
  observedAt?: string;
}

export interface ProtectedLifecycleFetchResult {
  ok: boolean;
  observation?: SourceLifecycleObservation;
}

const observations = writable<Record<string, SourceLifecycleObservation>>({});
const currentObservations = new Map<string, SourceLifecycleObservation>();
const verifiedHeads = new Map<string, VerifiedLifecycleHead>();

export const sourceLifecycleObservations = { subscribe: observations.subscribe };

function observationUrl(sourceUrl: string): string {
  const canonical = canonicalizeSourceUrl(sourceUrl);
  if (!canonical) throw new TypeError('Invalid lifecycle source URL.');
  return canonical;
}

function replaceObservation(observation: SourceLifecycleObservation): SourceLifecycleObservation {
  currentObservations.set(observation.sourceUrl, observation);
  observations.set(Object.fromEntries(currentObservations));
  return observation;
}

function baseObservation(
  sourceUrl: string,
  status: 'absent' | 'invalid',
  observedAt: string
): SourceLifecycleObservation {
  return {
    format: 'source-lifecycle-observation/1',
    sourceUrl,
    status,
    observedAt,
  };
}

export function getSourceLifecycleObservation(
  sourceUrl: string | undefined
): SourceLifecycleObservation | undefined {
  if (!sourceUrl) return undefined;
  try {
    return currentObservations.get(observationUrl(sourceUrl));
  } catch {
    return undefined;
  }
}

/** Forget displayed evidence on a policy change, not the anti-rollback head. */
export function invalidateSourceLifecycleObservation(url?: string): void {
  if (!url) return;
  const key = canonicalizeSourceUrl(url);
  if (key && currentObservations.delete(key))
    observations.set(Object.fromEntries(currentObservations));
}

/** Test/session reset. Observations are deliberately in-memory, never localStorage state. */
export function clearSourceLifecycleObservations(): void {
  currentObservations.clear();
  verifiedHeads.clear();
  observations.set({});
}

/**
 * Parse, bind, optionally verify, and atomically replace the latest source observation.
 * A missing statement after this session has seen verified lifecycle support is a downgrade,
 * not an Active/absent claim. Transport failures must not call this function.
 */
export async function observeSourceLifecycle(
  input: ObserveLifecycleInput
): Promise<SourceLifecycleObservation> {
  const sourceUrl = observationUrl(input.sourceUrl);
  const observedAt = input.observedAt ?? new Date().toISOString();
  const verifiedHead = verifiedHeads.get(sourceUrl);

  if (!input.lifecyclePresent) {
    return replaceObservation(
      baseObservation(sourceUrl, verifiedHead ? 'invalid' : 'absent', observedAt)
    );
  }

  const parsed = parseSourceLifecycleStatement(input.lifecycleValue);
  if (!parsed.ok) return replaceObservation(baseObservation(sourceUrl, 'invalid', observedAt));
  const statement = parsed.statement;
  if (
    !input.expectedSourceId ||
    !input.expectedRevision ||
    statement.sourceId !== input.expectedSourceId ||
    statement.revision !== input.expectedRevision
  ) {
    return replaceObservation(baseObservation(sourceUrl, 'invalid', observedAt));
  }

  let claimBasis: LifecycleClaimBasis = 'source-address';
  if (input.pinnedPublicKey) {
    const verified = await verifyBytes(
      canonicalSourceLifecycleStatementBytes(statement),
      statement.signature.value,
      input.pinnedPublicKey
    );
    if (!verified) return replaceObservation(baseObservation(sourceUrl, 'invalid', observedAt));

    if (
      verifiedHead &&
      (statement.sequence < verifiedHead.sequence ||
        (statement.sequence === verifiedHead.sequence &&
          statement.signature.value !== verifiedHead.signature))
    ) {
      return replaceObservation(baseObservation(sourceUrl, 'invalid', observedAt));
    }
    verifiedHeads.set(sourceUrl, {
      sequence: statement.sequence,
      signature: statement.signature.value,
    });
    claimBasis = 'verified-publisher';
  }

  return replaceObservation({
    format: 'source-lifecycle-observation/1',
    sourceUrl,
    status: 'declared',
    state: statement.lifecycle.state,
    ...(statement.lifecycle.successorUrl ? { successorUrl: statement.lifecycle.successorUrl } : {}),
    ...(statement.lifecycle.reason ? { reason: statement.lifecycle.reason } : {}),
    ...(statement.lifecycle.stampedAt ? { stampedAt: statement.lifecycle.stampedAt } : {}),
    observedAt,
    claimBasis,
    sequence: statement.sequence,
  });
}

/**
 * Read the public protected-source sibling during an existing source-open operation.
 * Missing legacy sidecars are observations; transport/origin/size failures are not.
 */
export async function fetchProtectedSourceLifecycle(input: {
  sourceUrl: string;
  expectedSourceId: string;
  expectedRevision: string;
  pinnedPublicKey?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<ProtectedLifecycleFetchResult> {
  const fetchFn = input.fetchFn ?? fetch;
  const sidecarUrl = sourceLifecycleSidecarUrl(input.sourceUrl);
  const expectedOrigin = new URL(input.sourceUrl).origin;
  let response: Response;
  try {
    response = await fetchFn(sidecarUrl, {
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
      signal: input.signal,
    });
  } catch {
    return { ok: false };
  }

  if (response.status === 404 || response.status === 410) {
    return {
      ok: true,
      observation: await observeSourceLifecycle({
        sourceUrl: input.sourceUrl,
        lifecyclePresent: false,
        expectedSourceId: input.expectedSourceId,
        expectedRevision: input.expectedRevision,
        pinnedPublicKey: input.pinnedPublicKey,
      }),
    };
  }
  if (!response.ok || response.redirected || response.type === 'opaqueredirect')
    return { ok: false };
  try {
    const finalUrl = new URL(response.url || sidecarUrl);
    if (finalUrl.origin !== expectedOrigin) return { ok: false };
    const text = await readBoundedResponseText(response, {
      maxBytes: SOURCE_LIFECYCLE_SIDECAR_MAX_BYTES,
      maxChars: SOURCE_LIFECYCLE_SIDECAR_MAX_BYTES,
    });
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      value = null;
    }
    return {
      ok: true,
      observation: await observeSourceLifecycle({
        sourceUrl: input.sourceUrl,
        lifecyclePresent: true,
        lifecycleValue: value,
        expectedSourceId: input.expectedSourceId,
        expectedRevision: input.expectedRevision,
        pinnedPublicKey: input.pinnedPublicKey,
      }),
    };
  } catch {
    return { ok: false };
  }
}
