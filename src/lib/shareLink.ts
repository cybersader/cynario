/**
 * Encrypted share links — the "SHARE" rung of the sharing ladder
 * (dd-2026-07-12-sharing-collab-design.md; builds on the zero-knowledge model
 * in docs/zero-knowledge-sharing.md and dd-2026-07-11-sharing-collab-p2p-design.md
 * phase 1/2).
 *
 * A snapshot link is SELF-CONTAINED: the entire encrypted Scenario (ciphertext +
 * IV) travels inside the URL FRAGMENT alongside the decryption key. There is
 * no server, no id, and no persisted blob store — the fragment never reaches
 * any server (browsers never send it), so this is genuinely zero-knowledge
 * with zero infrastructure. The tradeoff, stated honestly: the link is long
 * (proportional to scenario size) and only as durable as wherever it's pasted
 * — there is no "the server keeps it for you" promise, because there is no
 * server. A future phase-2 (per the P2P design doc) can add an OPTIONAL
 * persisted-blob rung without changing this module's public shape.
 *
 * Every function here is pure (no DOM/store access) so it round-trips in
 * plain unit tests without a browser.
 */

import {
  encryptScenario,
  decryptScenario,
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from './crypto';
import { MAX_SCENARIO_BYTES } from './validateScenario';
import type { Scenario } from '@/types/scenario';

/** Separator between the encoded blob and the key inside the fragment.
 * Both halves are base64url (alphabet: A-Z a-z 0-9 - _) so "." is unambiguous. */
const FRAGMENT_SEPARATOR = '.';

/**
 * Pre-decrypt cap on the RAW fragment, enforced BEFORE any base64 decode or
 * AES-GCM decrypt attempt. Without this, a hostile link (crafted with a huge
 * ciphertext blob — the attacker need not know the real key; the auth check
 * only runs AFTER the full decrypt attempt) would make the *victim's* tab pay
 * for decoding + decrypting a multi-hundred-MB buffer before failing closed.
 * `inspectImport` already caps the raw import TEXT the same way
 * (MAX_IMPORT_TEXT_LENGTH) — this is the equivalent cap for the encrypted
 * fragment that arrives one step earlier in the share-link path. Derived from
 * MAX_SCENARIO_BYTES with headroom for AES-GCM's IV+tag overhead and base64's
 * ~4/3 expansion, plus the appended `.{key}` half.
 */
export const MAX_FRAGMENT_LENGTH = Math.ceil((MAX_SCENARIO_BYTES * 4) / 3) + 1024;

/**
 * Legacy live-session suffix: `<blob>.<key>.live`. New invitations use the
 * independent compact `/live#<capability>` contract, but parsing/generation
 * remains here for compatibility tests and already-distributed links. Base64url
 * blob/key text cannot contain a literal ".", so the suffix is unambiguous and
 * the remaining fragment still decrypts as an ordinary snapshot.
 */
const LIVE_SUFFIX = '.live';

/**
 * A QR code becomes unreliable to scan well past this many characters (dense
 * modules, small phone cameras, print scaling). This is a *readability* budget,
 * not a hard QR spec limit — past it we tell the user honestly instead of
 * rendering a QR nobody's phone can actually scan (owner tests on a real phone).
 */
export const QR_READABLE_CHAR_BUDGET = 1400;

export interface BuiltShareLink {
  /** The full shareable URL, e.g. `https://cynar.io/shared#<blob>.<key>`. */
  url: string;
  /** Just the fragment (without the leading `#`) — what's embedded in the URL. */
  fragment: string;
  /** Length of the fragment, in characters — the honest size signal for the UI. */
  fragmentLength: number;
  /** Whether the fragment is small enough to render as a reliably-scannable QR. */
  qrEligible: boolean;
  /** Whether this is a legacy `.live` snapshot artifact. New UI never generates one. */
  live: boolean;
  /**
   * The raw base64url snapshot-decryption key embedded in `fragment`.
   * Legacy `.live` handoff also derives room credentials from this value;
   * compact invitations use `liveInvite.ts` instead.
   */
  key: string;
}

/**
 * Encrypt a scenario and build a self-contained share link. Uses the existing
 * `crypto.ts` (AES-256-GCM, key-in-fragment) untouched — no new crypto here.
 *
 * `live: true` exists only for legacy compatibility and regression fixtures.
 * Production UI builds compact invitations through `liveInvite.ts`. A legacy
 * marked link remains a fully valid async snapshot and can still hand its key
 * to the old room-join path.
 */
export async function buildShareLink(
  scenario: Scenario,
  origin: string,
  path = '/shared',
  options: { live?: boolean } = {}
): Promise<BuiltShareLink> {
  const { encryptedBlob, key } = await encryptScenario(scenario);
  const blobStr = arrayBufferToBase64(encryptedBlob);
  const live = options.live === true;
  const fragment = `${blobStr}${FRAGMENT_SEPARATOR}${key}${live ? LIVE_SUFFIX : ''}`;
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return {
    url: `${normalizedOrigin}${normalizedPath}#${fragment}`,
    fragment,
    fragmentLength: fragment.length,
    qrEligible: fragment.length <= QR_READABLE_CHAR_BUDGET,
    live,
    key,
  };
}

export type ShareLinkParseFailureReason =
  | 'empty'
  | 'malformed'
  | 'too-large'
  | 'decrypt-failed'
  | 'not-json'
  | 'invalid-scenario';

export interface ShareLinkParseResult {
  ok: boolean;
  /** Present iff ok. Untrusted — caller MUST still run it through the normal
   * import safety gate (`inspectImport`/`validateScenario`); this module does
   * not skip that boundary. */
  scenarioJson?: string;
  /** Present iff ok. Whether the sender flagged this as a live-session invite. */
  live?: boolean;
  /** Present iff ok. The raw decryption key — needed to derive live-session
   * room credentials (`p2p/roomDerivation.ts`) when `live` is true. Untrusted
   * in the sense that it's attacker-controlled input shape-wise (a peer could
   * send a garbage fragment), but it's exactly the same key that already
   * successfully decrypted `scenarioJson` above, so by this point it has
   * proven itself as "the real key for this link." */
  key?: string;
  reason?: ShareLinkParseFailureReason;
  /** Plain-language, fail-closed message safe to show a user directly. */
  message?: string;
}

/**
 * Decrypt a share-link fragment. NEVER throws — always resolves to a tagged
 * result so the receiving page can fail closed with a clear message instead
 * of a partial/half-loaded state. Returns the decrypted JSON *string*
 * (not a parsed/validated Scenario) — the caller still owes it a pass through
 * the existing untrusted-input gate (security-passes discipline: a decrypted
 * link is exactly as untrusted as an imported file).
 */
export async function parseShareLink(fragment: string): Promise<ShareLinkParseResult> {
  const trimmed = fragment.replace(/^#/, '').trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: 'empty',
      message: 'This link has no scenario attached to it.',
    };
  }

  // Size cap BEFORE any base64 decode / AES-GCM decrypt work — a hostile link
  // can carry an arbitrarily large blob whether or not it holds the real key,
  // and the auth check only runs after the full decrypt is attempted.
  if (trimmed.length > MAX_FRAGMENT_LENGTH) {
    return {
      ok: false,
      reason: 'too-large',
      message: 'This link is far larger than a shared scenario should be, so it was refused.',
    };
  }

  // A live link ends in the literal ".live" marker — strip it before the
  // normal blob/key split runs on the remainder (see LIVE_SUFFIX comment).
  const live = trimmed.endsWith(LIVE_SUFFIX);
  const core = live ? trimmed.slice(0, -LIVE_SUFFIX.length) : trimmed;

  const sepIndex = core.lastIndexOf(FRAGMENT_SEPARATOR);
  if (sepIndex <= 0 || sepIndex === core.length - 1) {
    return {
      ok: false,
      reason: 'malformed',
      message: "This link isn't shaped like a Cynario share link: it may be cut off or corrupted.",
    };
  }

  const blobStr = core.slice(0, sepIndex);
  const key = core.slice(sepIndex + 1);

  let decrypted: object;
  try {
    const blob = base64ToArrayBuffer(blobStr);
    decrypted = await decryptScenario(blob, key);
  } catch {
    // Wrong/corrupted key, tampered ciphertext, or truncated blob all land
    // here (AES-GCM authentication fails closed on any of these) — we can't
    // and shouldn't try to distinguish them for the user.
    return {
      ok: false,
      reason: 'decrypt-failed',
      message:
        "This link couldn't be decrypted. The key may be missing, altered, or the link may have been truncated when it was shared.",
    };
  }

  let scenarioJson: string;
  try {
    scenarioJson = JSON.stringify(decrypted);
  } catch {
    return {
      ok: false,
      reason: 'not-json',
      message: 'The decrypted content is not a valid scenario.',
    };
  }

  return { ok: true, scenarioJson, live, key };
}
