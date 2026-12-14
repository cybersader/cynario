/**
 * Live-session wire protocol (dd-2026-07-12 sharing ladder → live
 * collaboration rung). Every shape here crosses a Trystero room boundary,
 * which means every value of this shape is UNTRUSTED the instant it's
 * received — a message from a peer is exactly as untrusted as an imported
 * file or a decrypted share link (security-passes discipline: no parallel
 * trust boundary). This module only declares shapes + size caps; the actual
 * boundary checks live in `validators.ts`.
 */

import type { Operation } from '@/types/operations';
import { FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH } from '@/types/scenario';

/** Bumped if the wire shape ever changes incompatibly. A peer on a different
 * version simply fails validation (mismatched `v`) instead of half-applying
 * a message it doesn't understand.
 *
 * v2 (2026-08-10): added scenario-level ending-status operations.
 * v3 (2026-08-27): added Presenter node-field deletion semantics and
 * scenario-level facilitation/document operations. Version mismatch refuses
 * the whole session up front rather than allowing silent state divergence.
 */
export const PROTOCOL_VERSION = 3;

/**
 * A single forward operation, broadcast the moment it's locally recorded
 * (scenarioStore's `stampAndRecord` chokepoint — see `onLocalOperation`).
 * Undo/redo are NOT broadcast in this MVP — see liveSession.ts header for the
 * documented consistency-model tradeoff. Only fresh forward edits travel.
 */
type SupportDocumentOperation = Extract<
  Operation,
  {
    type:
      | 'facilitation-document:add'
      | 'facilitation-document:update'
      | 'facilitation-document:remove';
  }
>;

export interface OpMessage {
  v: number;
  op: Operation | Omit<SupportDocumentOperation, 'inverse'>;
}

export function buildOpMessage(op: Operation): OpMessage {
  if (
    op.type === 'facilitation-document:add' ||
    op.type === 'facilitation-document:update' ||
    op.type === 'facilitation-document:remove'
  ) {
    // Remote application needs only the forward edit. Keep the prior body in
    // local history, not in every transmission (including deletes).
    const { inverse: _inverse, ...forward } = op;
    return { v: PROTOCOL_VERSION, op: forward };
  }
  return { v: PROTOCOL_VERSION, op };
}

/**
 * The full current scenario, sent to a newly-joined peer so it can catch up
 * instead of starting blank. Travels as a JSON STRING (not a live object) so
 * the receiver can byte-cap it before ever calling JSON.parse — exactly like
 * the existing file-import and share-link receive paths.
 *
 * `crdtDocs` (OPTIONAL — only present when `settings.collabTextCrdt` is on):
 * per-nodeId base64-encoded Yjs doc state for every Scene's prose CRDT
 * (`p2p/textCrdt.ts`'s `buildProseSnapshotPayload`/`applyProseSnapshotPayload`).
 * This is how a late joiner gets the SAME originating CRDT doc a live peer
 * already has — see `textCrdt.ts`'s module header for why that origin
 * sharing (not independent re-seeding) is required for correctness.
 */
export interface SnapshotMessage {
  v: number;
  scenarioJson: string;
  crdtDocs?: Record<string, string>;
}

/**
 * ONE scene-prose CRDT surface's incremental update (dd-2026-07-13). Carries
 * a base64-encoded Yjs binary update for exactly one node's `content` field.
 * No `scenarioId` field, deliberately — scoped by Trystero room membership
 * alone, the same trust boundary `PresenceMessage` already relies on (this
 * class of message is "who/what is in the room," not "which scenario" — see
 * `validators.ts`).
 */
export interface ProseCrdtMessage {
  v: number;
  nodeId: string;
  update: string;
}

/** One incremental prose-CRDT update — generous vs. real per-debounce
 * keystroke deltas, mirrors `MAX_OP_MESSAGE_CHARS`'s sizing rationale. */
export const MAX_PROSE_CRDT_MESSAGE_CHARS = 256 * 1024;
export const MAX_PROSE_CRDT_NODE_ID_CHARS = 200;

/**
 * "Who's here" info a peer broadcasts on join and whenever it changes.
 *
 * `ready` (dd-2026-07-12 §7 — resilience) is this peer's live
 * `hasCompleteState`: true once it holds a full, caught-up copy of the
 * scenario (the starter from t=0; any other peer the moment it adopts or
 * reconciles a snapshot). Every peer tracks the whole room's readiness from
 * this field to run deterministic snapshot-responder election
 * (`election.ts`) — custody of "who can serve a late joiner" is no longer
 * pinned to whoever happened to click "Start live session."
 */
export interface PresenceMessage {
  v: number;
  displayName: string;
  color: string;
  ready: boolean;
}

/**
 * Advisory-only "please also ignore this peer" broadcast — the wire form of
 * the session starter's local mute/eject action (`boundedTrust.ts`,
 * `liveSession.ts`'s `ejectPeer`). `targetPeerId` is a Trystero peer id, the
 * SAME id space `context.peerId` in every `onMessage` handler already uses —
 * not a self-reported field inside the payload, so a receiver cross-checks it
 * against the transport-authenticated sender id space, not free-form text.
 * This is BEST-EFFORT by design (see the module header of `boundedTrust.ts`
 * for the honest limits): any peer can choose to ignore an eject broadcast,
 * including the ejected peer re-broadcasting its own "un-eject." There is no
 * central authority in a trustless mesh that can enforce this.
 */
export interface EjectMessage {
  v: number;
  targetPeerId: string;
}

/**
 * Size caps enforced BEFORE any JSON.parse / structural walk — a hostile or
 * buggy peer sending an oversized payload must be rejected cheaply, not after
 * paying the cost of parsing it. Numbers are generous for real scenario
 * editing while still capping the memory a malicious peer could force us to
 * allocate.
 */
export const MAX_OP_MESSAGE_CHARS = 256 * 1024;
// A forward support body can use all of the shared budget. JSON can use
// six characters for an escaped code point, plus room for the envelope.
export const MAX_SUPPORT_DOCUMENT_OP_ENVELOPE_CHARS = 4096;
export const MAX_SUPPORT_DOCUMENT_OP_MESSAGE_CHARS =
  6 * FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH + MAX_SUPPORT_DOCUMENT_OP_ENVELOPE_CHARS;
export const MAX_SNAPSHOT_MESSAGE_CHARS = 12 * 1024 * 1024; // 12 MB — same order of magnitude as the existing import-gate cap
export const MAX_DISPLAY_NAME_CHARS = 60;
export const MAX_TRANSACTION_OPS = 500; // a single undoable step legitimately batches at most a few hundred ops (e.g. auto-layout)
/** An eject message carries nothing but a peer id — generous but still capped
 * so a hostile peer can't abuse this action type as a fourth flood vector. */
export const MAX_EJECT_MESSAGE_CHARS = 4 * 1024;

/** Strict 6-hex-digit color, e.g. "#4f46e5" — rendered straight into a CSS
 * `background-color` value by AvatarStack.svelte. Anything looser risks CSS
 * injection from a hostile peer's presence message, so this is enforced at
 * the wire boundary, not just trusted from settingsStore's own palette. */
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

// A QR handoff carries a copy, never any live collaboration actions.
export const HANDOFF_APP_ID = 'cynario-handoff-v1';
export const HANDOFF_ACTION = 'qrHandoff';
export const HANDOFF_PROTOCOL_VERSION = 1;
export const MAX_HANDOFF_TITLE_CHARS = 80;
export type HandoffRejection = 'invalid' | 'save-failed' | 'too-large';
export type HandoffMessage = { v: typeof HANDOFF_PROTOCOL_VERSION } & (
  | { type: 'hello' }
  | { type: 'meta'; title: string; sizeChars: number }
  | { type: 'offer'; scenarioJson: string }
  | { type: 'ack'; ok: true }
  | { type: 'ack'; ok: false; reason: HandoffRejection }
);
