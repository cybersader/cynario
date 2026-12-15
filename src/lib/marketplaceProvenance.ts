/**
 * Provenance/integrity DERIVATION — pure functions, no DOM/network/crypto.
 *
 * Ground: dd-2026-07-09-marketplace-federation-ia.md §4.4 — the trust/verify
 * surface is the highest-risk one to scaffold: "it must never render a green
 * ✓/'Verified' for content that wasn't actually verified." This module derives
 * an honest, real-data-only description of what actually happened for a given
 * entry/source — it never invents a check that didn't run.
 *
 * Shipped Examples and local file bundles do not have fetched bytes to verify.
 * On the network path, successful resolution means every required check passed:
 * a declared hash (mandatory for remote official content) matched the original
 * bytes and a source-pinned key, if present, verified the content signature.
 * None of these checks authenticate the plaintext index or its listing metadata.
 *
 * Callers MUST only pass `resolved: true` after `resolveContent()` actually
 * returned a Scenario for this exact entry — that is the only fact licensing
 * the "checked" states below. Passing `resolved` from any other source
 * (e.g. "the entry exists in the index") would launder a fake verdict.
 */

import {
  isShippedExample,
  resolveEntryContentUrl,
  hasMalformedFingerprint,
  type MarketplaceEntry,
  type MarketplaceSource,
  type Trust,
} from './marketplace';

/** How a resolved entry's bytes reached the caller — governs what was actually checked. */
export type IntegrityBasis =
  | 'official' // shipped Example; trusted as part of the build
  | 'inline' // content travels inside the entry/source file; never fetched, never checked
  | 'network' // fetched via contentUrl; fail-closed checks ran
  | 'unresolved'; // no Scenario content reached the caller — nothing to say a check ran on

export interface HashState {
  /** Does the entry declare a sha-256 `hash`? */
  declared: boolean;
  /** Was it actually matched against downloaded bytes (fail-closed, real)? */
  checked: boolean;
}

export interface SignatureState {
  /** Does the entry declare a `sig`? */
  declared: boolean;
  /** Does the SOURCE pin a publisher key (the only anchor resolveContent trusts)? */
  keyPinned: boolean;
  /** Was it actually verified against that pinned key? */
  checked: boolean;
}

export interface EntryProvenance {
  trust: Trust;
  official: boolean;
  basis: IntegrityBasis;
  hash: HashState;
  signature: SignatureState;
}

/**
 * Derive the honest integrity state for one resolved (or unresolved) entry.
 * Pure: takes only the entry, its source, and whether resolution succeeded.
 */
export function deriveEntryProvenance(
  entry: MarketplaceEntry,
  source: MarketplaceSource | undefined,
  resolved: boolean
): EntryProvenance {
  const trust: Trust = source?.trust ?? 'community';
  const official = trust === 'official';
  const inline = !!entry.content;
  const hashDeclared = !!entry.hash;
  const sigDeclared = !!entry.sig;
  const keyPinned = !!source?.publicKey;

  let basis: IntegrityBasis;
  // The private catalog marker identifies a bundled example even before inspection.
  // It says where the content came from, never that its bytes were verified.
  if (isShippedExample(entry)) basis = 'official';
  else if (!resolved) basis = 'unresolved';
  else if (inline) basis = 'inline';
  else basis = 'network';

  // Only the network path checks original bytes.
  const hashChecked = basis === 'network' && hashDeclared;
  const sigChecked = basis === 'network' && sigDeclared && keyPinned;

  return {
    trust,
    official,
    basis,
    hash: { declared: hashDeclared, checked: hashChecked },
    signature: { declared: sigDeclared, keyPinned, checked: sigChecked },
  };
}

/** In-memory evidence from successful resolution, not from a listing or saved copy. */
export interface CheckedMarketplaceSignature {
  sourceId: string;
  entryId: string;
  contentUrl: string;
  signature: string;
  publisherKey: string;
}

/** Call only after the resolver succeeded for this exact entry and source. */
export function signatureProofAfterResolution(
  entry: MarketplaceEntry,
  source?: MarketplaceSource
): CheckedMarketplaceSignature | undefined {
  if (
    !source?.publicKey ||
    !entry.contentUrl ||
    !entry.sig ||
    !deriveEntryProvenance(entry, source, true).signature.checked
  )
    return undefined;
  return {
    sourceId: entry.source,
    entryId: entry.id,
    contentUrl: entry.contentUrl,
    signature: entry.sig,
    publisherKey: source.publicKey,
  };
}

/** Plain-language line for the integrity-hash row. Never claims a check that didn't run. */
export function hashLine(p: EntryProvenance): string {
  switch (p.basis) {
    case 'official':
      return 'No hash check: ships bundled with the app, trusted by default.';
    case 'inline':
      return p.hash.declared
        ? 'Declares a hash, but content travels inline in the source file. It isn’t independently checked.'
        : 'No integrity hash declared for this entry.';
    case 'network':
      if (p.hash.checked) return 'Integrity hash verified: the downloaded file matched it.';
      return 'No SHA-256 hash was declared, so none was checked.';
    case 'unresolved':
    default:
      return 'Not available to check: this scenario has not loaded.';
  }
}

/** Plain-language line for the signature row. Never claims a check that didn't run. */
export function signatureLine(p: EntryProvenance): string {
  switch (p.basis) {
    case 'official':
      return 'No signature: ships bundled with the app, not independently signed.';
    case 'inline':
      return p.signature.declared
        ? 'Declares a signature, but content travels inline in the source file. It isn’t independently checked.'
        : 'No signature declared for this entry.';
    case 'network':
      if (p.signature.checked) {
        return "Signature verified: the file's bytes were signed by the pinned publisher key.";
      }
      if (p.signature.declared && !p.signature.keyPinned) {
        return 'A signature is declared, but no publisher key is pinned for this source, so it wasn’t checked.';
      }
      if (!p.signature.declared && p.signature.keyPinned) {
        // Not reachable in practice — resolveContent() fails closed before a
        // caller could hold a resolved Scenario in this state — but kept
        // honest rather than assumed away.
        return 'This source pins a publisher key, but no signature was provided.';
      }
      return 'No signature declared, and no publisher key is pinned for this source.';
    case 'unresolved':
    default:
      return 'Not available to check: this scenario has not loaded.';
  }
}

/** One-line summary of WHY this basis is what it is — the "what does this mean" root fact. */
export function basisLine(p: EntryProvenance): string {
  switch (p.basis) {
    case 'official':
      return 'Trusted because it ships with Cynario, not because of a cryptographic check.';
    case 'inline':
      return 'Bundled directly inside the source file you added: never fetched or checked separately.';
    case 'network':
      return 'Downloaded from its source. The hash and signature rows report separate checks on the file.';
    case 'unresolved':
    default:
      return 'This scenario’s content has not loaded; no successful file check is reported.';
  }
}

// ============================================================================
// Source-level provenance (for the /marketplace/sources rows)
// ============================================================================

export interface SourceProvenance {
  trust: Trust;
  official: boolean;
  builtin: boolean;
  /** Serves entries inline (bundledEntries) — a file source, or a deploy-config file source. */
  inline: boolean;
  hasFileDownloads: boolean;
  /** Fetches entries over a URL. */
  networked: boolean;
  policy: NonNullable<MarketplaceSource['integrityPolicy']>;
  keyPinned: boolean;
}

export function deriveSourceProvenance(source: MarketplaceSource): SourceProvenance {
  return {
    trust: source.trust,
    official: source.trust === 'official',
    builtin: !!source.builtin,
    inline: !!source.bundledEntries,
    hasFileDownloads: !!source.bundledEntries?.some(
      (e) => !e.content && !!resolveEntryContentUrl(e)
    ),
    networked: !source.builtin && !!source.url,
    policy: source.integrityPolicy ?? 'if-declared',
    keyPinned: !!source.publicKey,
  };
}

/** Tier and configuration describe the catalog, not the integrity of a particular download. */
function officialListingLine(keyPinned: boolean): string {
  return keyPinned
    ? "Official catalog, publisher key pinned. Downloads require a valid signature from the pinned publisher key. This listing hasn't been independently verified."
    : "Official catalog, no publisher key pinned. This listing hasn't been independently verified.";
}

function downloadHashPolicy(p: SourceProvenance): string {
  return p.official || p.policy !== 'if-declared'
    ? 'A SHA-256 hash is required, and the download must match it.'
    : 'If a listing declares a SHA-256 hash, the download must match it.';
}

function downloadSignaturePolicy(p: SourceProvenance): string {
  if (p.keyPinned) return 'Downloads require a valid signature from the pinned publisher key.';
  return p.policy === 'signature-required'
    ? 'Downloads are refused until a publisher key is pinned.'
    : 'Signatures aren’t checked because no publisher key is pinned.';
}

/** Plain-language one-liner for a source row: what happens to ITS entries, honestly. */
export function sourceIntegrityLine(p: SourceProvenance): string {
  if (p.builtin) {
    return 'Ships with the app: its scenarios are trusted by default, not signature-checked.';
  }
  if (p.official) {
    const reason = p.keyPinned
      ? ''
      : ' No publisher key is pinned, so the publisher is not authenticated.';
    return `${officialListingLine(p.keyPinned)} ${downloadHashPolicy(p)}${reason}`;
  }
  if (p.inline) {
    const inline =
      p.keyPinned || p.policy !== 'if-declared'
        ? 'Inline scenario data cannot satisfy this source’s required content checks.'
        : 'For inline contents, any declared fingerprint or signature isn’t independently checked.';
    return p.hasFileDownloads
      ? `${inline} ${downloadHashPolicy(p)} ${downloadSignaturePolicy(p)}`
      : inline;
  }
  if (p.networked) {
    return `${downloadHashPolicy(p)} ${downloadSignaturePolicy(p)}`;
  }
  return 'No entries to check yet.';
}

/** Card disclosure describes source controls, never a verification result for the listing. */
export function cardTrustLine(source: MarketplaceSource): string {
  const p = deriveSourceProvenance(source);
  if (p.builtin) return sourceIntegrityLine(p);
  if (p.official) return officialListingLine(p.keyPinned);
  const control = source.pinned ? 'Configured by your organization' : 'Added by you';
  const key = p.keyPinned ? 'publisher key pinned' : 'no publisher key is pinned';
  const setting = `${control}, ${key}.`;
  if (p.inline) return `${setting} ${sourceIntegrityLine(p)}`;
  if (!p.networked) return setting;
  const signature =
    p.keyPinned || p.policy === 'signature-required' ? ` ${downloadSignaturePolicy(p)}` : '';
  return `${setting} ${downloadHashPolicy(p)}${signature}`;
}

export const NO_FINGERPRINT_EXPLANATION =
  'The publisher did not include a fingerprint for this file, so Cynario cannot tell whether it changed after publishing.';
/** Listing and source metadata only. A declared signature without a pinned key cannot check a download. */
export function uncheckedDownload(
  entry: MarketplaceEntry,
  source?: MarketplaceSource | null
): boolean {
  return (
    !!source &&
    source.id === entry.source &&
    !source.builtin &&
    source.sourceKind !== 'protected' &&
    source.trust !== 'official' &&
    (!source.integrityPolicy || source.integrityPolicy === 'if-declared') &&
    !source.publicKey &&
    !entry.hash &&
    !hasMalformedFingerprint(entry) &&
    !entry.content &&
    !!resolveEntryContentUrl(entry, source)
  );
}
