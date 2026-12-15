/**
 * Bounded-trust layer for the live-collaboration room (`liveSession.ts`).
 *
 * `validators.ts` proves an inbound message is SHAPED correctly (right
 * types, right size, right room) — it says nothing about VOLUME or TIMING.
 * A peer who legitimately holds the room link (nothing here assumes an
 * attacker without the link — Trystero's room isolation already keeps those
 * out, see `docs/p2p-threat-model.md` §2) can still send a shape-valid op
 * every microsecond forever (CPU/render DoS from re-applying + re-rendering
 * the scenario on every message), replay snapshot requests to force repeated
 * full-scenario re-parses, spam presence updates, or stamp an op's
 * `timestamp` far in the future to try to game any timestamp-ordered merge
 * (today: receipt-order apply; the field is explicitly reserved for a future
 * CRDT/LWW merge — see `types/operations.ts`'s `timestamp` comment and
 * `liveSession.ts`'s consistency-model note). This module is the SECOND gate
 * every inbound message passes, after `validators.ts`: shape-valid AND within
 * this peer's / this session's trust budget.
 *
 * ORDERING MATTERS: callers (`liveSession.ts`) run the cheap O(1) checks here
 * BEFORE the O(size) shape/size validators, not after — a hostile peer who
 * floods pure message COUNT (regardless of content) must be stopped before
 * paying the cost of `JSON.stringify`-measuring or parsing each one. Rate
 * limiting is the first gate; shape validation is the second; `applyOperation`
 * is the third. All three fail closed independently.
 *
 * PER-SESSION STATE ONLY. There is no cross-session peer reputation or ban
 * list — every field below lives only as long as the room does and is wiped
 * by `resetTrust()` (called from `liveSession.ts`'s `teardown`). A muted/
 * budget-exhausted peer who leaves and rejoins (or simply opens a fresh
 * Trystero connection) starts with a clean budget — Trystero peer ids are
 * per-connection, not a durable identity Cynario controls. This is a
 * defensive FLOOR (bound the damage one session can do), not an
 * authentication or ban system. See the honest-limits discussion in
 * `knowledge-base/02-learnings/collab-hostile-peer-defense-2026-07-12.md`.
 */

import { writable } from 'svelte/store';

// ============================================
// Token bucket — the shared rate-limit primitive
// ============================================

/**
 * Classic token bucket: `capacity` tokens available immediately (burst
 * allowance), refilling at `refillPerSec` tokens/second thereafter. Pure and
 * clock-injectable (`now` param) so tests don't need real sleeps.
 */
export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    now: number = Date.now()
  ) {
    this.tokens = capacity;
    this.lastRefillMs = now;
  }

  /** Attempt to spend `cost` tokens. Returns false (spends nothing) if the
   * bucket doesn't have enough — fail closed, never goes negative. */
  tryConsume(cost = 1, now: number = Date.now()): boolean {
    const elapsedSec = Math.max(0, now - this.lastRefillMs) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillPerSec);
    this.lastRefillMs = now;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }
}

// ============================================
// Defaults — every number here is a documented, tunable line, not a magic
// constant. Generous enough that two humans co-editing one scenario never
// notice them; tight enough that a scripted flood hits the ceiling in well
// under a second. Exercised directly by `scripts/collab-adversary.ts`.
// ============================================

/** Ops: sustained editing rate + a burst allowance for legitimate batches
 * (multi-select move, auto-layout) that already cap at MAX_TRANSACTION_OPS
 * as ONE op message, not 500 separate ones. */
export const OP_BUCKET_CAPACITY = 40;
export const OP_REFILL_PER_SEC = 15;

/** Snapshots: a peer only legitimately NEEDS to send one (the source, on
 * each join) — this just bounds how often we'll even look at one. */
export const SNAPSHOT_BUCKET_CAPACITY = 2;
export const SNAPSHOT_REFILL_PER_SEC = 2 / 60; // 2/min

/** Presence: settings changes + the one-per-join send are bursty but rare. */
export const PRESENCE_BUCKET_CAPACITY = 10;
export const PRESENCE_REFILL_PER_SEC = 3;

/** Eject advisories: a handful per session is realistic; more is spam. */
export const EJECT_BUCKET_CAPACITY = 5;
export const EJECT_REFILL_PER_SEC = 1 / 10;

/**
 * Scene-prose CRDT updates (`ProseCrdtMessage` — dd-2026-07-13-concurrent-
 * editing.md, `settings.collabTextCrdt`). A DEDICATED bucket, not a reuse of
 * `OP_BUCKET_CAPACITY`/`OP_REFILL_PER_SEC`, because the traffic SHAPE is
 * different: in CRDT mode `SceneSource.svelte` skips its normal 400ms
 * debounce entirely (the store must never lag behind the live view — see
 * `textCrdt.ts`'s header), so one update fires per keystroke rather than one
 * op per debounced commit. Sized so real typing never throttles: a fast-but-
 * real human tops out around 10-15 keys/sec in short bursts (sustained typing
 * is usually 3-7 cps); 30/sec sustained + a 60-message burst allowance is
 * roughly 2-4x that ceiling. A paste doesn't multiply this either —
 * `applyLocalProseEdit` diffs the WHOLE new value in one `Y.Doc` transaction
 * per call, so pasting a paragraph is one update message, not one per
 * pasted character. A scripted flood (thousands/sec) still hits this
 * ceiling well under a second, same shape as every other bucket here.
 * Deliberately NOT wired into the per-peer/session aggregate op-byte/op-count
 * budgets below (those exist to bound a WHOLE session's worth of op-log
 * payloads) — each CRDT message is already capped per-message by
 * `MAX_PROSE_CRDT_MESSAGE_CHARS` (protocol.ts), and the number of distinct
 * docs a peer can force us to allocate is separately capped by `textCrdt.ts`'s
 * `MAX_TRACKED_PROSE_DOCS`; a third aggregate-byte counter for this one
 * flagged-spike surface would be new policy, not a rate bucket doing its job.
 */
export const CRDT_BUCKET_CAPACITY = 60;
export const CRDT_REFILL_PER_SEC = 30;

/** Per-peer aggregate ceilings for the lifetime of ONE session — a peer
 * stays under the per-message rate limit but drip-feeds an unbounded total
 * is still bounded by these. Crossing either marks the peer auto-blocked
 * (distinct from an owner's explicit `mutePeer` — see `PeerBudget.blocked`). */
export const PER_PEER_SESSION_OP_BYTES_BUDGET = 25 * 1024 * 1024; // 25 MB
export const PER_PEER_SESSION_OP_COUNT_BUDGET = 20_000;

/** Whole-room ceiling regardless of how many peers are contributing —
 * bounds total memory/CPU this session will ever spend applying ops, even if
 * several peers stay individually under their own per-peer budget. */
export const SESSION_TOTAL_OP_BYTES_BUDGET = 100 * 1024 * 1024; // 100 MB

/** An op timestamped more than this far in the future is nonsensical for a
 * real client (clock drift is normally seconds, not minutes) and is rejected
 * outright rather than clamped — clamping would let a hostile peer silently
 * win an LWW merge race by re-declaring "now"; rejecting removes the
 * incentive entirely. Generous enough to tolerate real unsynced clocks. */
export const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000; // 5 minutes

// ============================================
// Per-peer state
// ============================================

export type ThrottleReason =
  | 'rate-limited'
  | 'peer-byte-budget'
  | 'peer-op-budget'
  | 'session-byte-budget'
  | 'clock-skew'
  | 'muted';

export interface PeerAdvisory {
  reason: ThrottleReason;
  at: number;
}

interface PeerBudget {
  opBucket: TokenBucket;
  snapshotBucket: TokenBucket;
  presenceBucket: TokenBucket;
  ejectBucket: TokenBucket;
  crdtBucket: TokenBucket;
  bytesAccepted: number;
  opsAccepted: number;
  /** Auto-set once a per-peer aggregate budget is exceeded — sticky for the
   * rest of the session (never auto-clears; only a fresh session/reconnect
   * resets it). Distinct from `muted` (an owner's deliberate action). */
  blocked: boolean;
  /** Set by `mutePeer()` (the session-starter's local eject action) or by an
   * honored `EjectMessage` from another peer. Sticky until `unmutePeer()`. */
  muted: boolean;
}

export interface TrustCheckResult {
  allowed: boolean;
  reason?: ThrottleReason;
}

let peers = new Map<string, PeerBudget>();
let sessionBytesAccepted = 0;

/** Quiet UI signal (AvatarStack) — the most recent throttle/mute reason per
 * peer id. Not cleared automatically on the next allowed message for
 * 'muted'/'blocked' (those are sticky states); rate/budget flags clear the
 * moment that peer sends something acceptable again, so the indicator
 * reflects current standing, not history. */
const peerAdvisories = writable<Map<string, PeerAdvisory>>(new Map());
export const peerAdvisoriesStore = { subscribe: peerAdvisories.subscribe };

/** Peer ids currently muted (owner-ejected or ejected-by-advisory) — drives
 * both the quiet UI indicator and `liveSession.ts`'s hard drop. */
const mutedPeerIds = writable<Set<string>>(new Set());
export const mutedPeerIdsStore = { subscribe: mutedPeerIds.subscribe };

function getOrCreatePeer(peerId: string, now: number): PeerBudget {
  let p = peers.get(peerId);
  if (!p) {
    p = {
      opBucket: new TokenBucket(OP_BUCKET_CAPACITY, OP_REFILL_PER_SEC, now),
      snapshotBucket: new TokenBucket(SNAPSHOT_BUCKET_CAPACITY, SNAPSHOT_REFILL_PER_SEC, now),
      presenceBucket: new TokenBucket(PRESENCE_BUCKET_CAPACITY, PRESENCE_REFILL_PER_SEC, now),
      ejectBucket: new TokenBucket(EJECT_BUCKET_CAPACITY, EJECT_REFILL_PER_SEC, now),
      crdtBucket: new TokenBucket(CRDT_BUCKET_CAPACITY, CRDT_REFILL_PER_SEC, now),
      bytesAccepted: 0,
      opsAccepted: 0,
      blocked: false,
      muted: false,
    };
    peers.set(peerId, p);
  }
  return p;
}

function flag(peerId: string, reason: ThrottleReason, now: number): void {
  peerAdvisories.update((m) => {
    const next = new Map(m);
    next.set(peerId, { reason, at: now });
    return next;
  });
}

/** Clear a peer's advisory ONLY if it isn't a sticky one (muted/blocked) —
 * called after an accepted message so a peer that was merely rate-limited a
 * moment ago (and has since caught up) stops showing as throttled. */
function clearTransientFlag(peerId: string, p: PeerBudget): void {
  if (p.muted || p.blocked) return;
  peerAdvisories.update((m) => {
    if (!m.has(peerId)) return m;
    const next = new Map(m);
    next.delete(peerId);
    return next;
  });
}

function deny(peerId: string, reason: ThrottleReason, now: number): TrustCheckResult {
  flag(peerId, reason, now);
  return { allowed: false, reason };
}

// ============================================
// Cheap pre-measurement helper — liveSession.ts calls this to get a size
// figure for `checkIncomingOp` BEFORE running the full recursive shape walk
// in `validators.ts`. Mirrors `validators.ts`'s own internal
// `exceedsCharBudget` (same JSON.stringify-to-measure approach — a message
// that isn't even JSON-serializable is scored `Infinity`, which trips every
// budget check below and is rejected, never crashes on).
// ============================================

export function measureMessageSize(raw: unknown): number {
  try {
    const json = JSON.stringify(raw);
    return typeof json === 'string' ? json.length : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

// ============================================
// Public checks — one per message kind, called by liveSession.ts BEFORE the
// corresponding validators.ts function.
// ============================================

/**
 * Gate an incoming op. `rawSizeChars` is a cheap `JSON.stringify(raw).length`
 * the caller already needs for the validator's own budget — pass it through
 * rather than re-measuring. `opTimestamp` is the op's OWN declared
 * `timestamp` field (untrusted — this is exactly the value being sanity
 * checked), read straight off the raw payload before full shape validation
 * (a malformed non-number timestamp is caught here as a skew violation by
 * `Number.isFinite` failing, and again by `validateIncomingOp` afterward —
 * belt and suspenders, not a substitute for that check).
 */
export function checkIncomingOp(
  peerId: string,
  rawSizeChars: number,
  opTimestamp: unknown,
  now: number = Date.now()
): TrustCheckResult {
  const p = getOrCreatePeer(peerId, now);
  if (p.muted) return deny(peerId, 'muted', now);
  if (p.blocked)
    return deny(
      peerId,
      p.bytesAccepted >= PER_PEER_SESSION_OP_BYTES_BUDGET ? 'peer-byte-budget' : 'peer-op-budget',
      now
    );

  if (typeof opTimestamp === 'number' && Number.isFinite(opTimestamp)) {
    if (opTimestamp - now > MAX_FUTURE_CLOCK_SKEW_MS) return deny(peerId, 'clock-skew', now);
  }
  // A non-numeric/missing timestamp isn't THIS module's job to reject —
  // validators.ts's `isFiniteNumber` check on `op.timestamp` already fails
  // closed on that shape defect.

  if (!p.opBucket.tryConsume(1, now)) return deny(peerId, 'rate-limited', now);

  if (p.bytesAccepted + rawSizeChars > PER_PEER_SESSION_OP_BYTES_BUDGET) {
    p.blocked = true;
    return deny(peerId, 'peer-byte-budget', now);
  }
  if (p.opsAccepted + 1 > PER_PEER_SESSION_OP_COUNT_BUDGET) {
    p.blocked = true;
    return deny(peerId, 'peer-op-budget', now);
  }
  if (sessionBytesAccepted + rawSizeChars > SESSION_TOTAL_OP_BYTES_BUDGET) {
    // A whole-room ceiling, not this peer's individual fault — flag but don't
    // mark THIS peer permanently blocked (a different peer may be the one
    // that filled the room budget).
    return deny(peerId, 'session-byte-budget', now);
  }

  p.bytesAccepted += rawSizeChars;
  p.opsAccepted += 1;
  sessionBytesAccepted += rawSizeChars;
  clearTransientFlag(peerId, p);
  return { allowed: true };
}

export function checkIncomingSnapshot(peerId: string, now: number = Date.now()): TrustCheckResult {
  const p = getOrCreatePeer(peerId, now);
  if (p.muted) return deny(peerId, 'muted', now);
  if (p.blocked) return deny(peerId, 'peer-byte-budget', now);
  if (!p.snapshotBucket.tryConsume(1, now)) return deny(peerId, 'rate-limited', now);
  clearTransientFlag(peerId, p);
  return { allowed: true };
}

export function checkIncomingPresence(peerId: string, now: number = Date.now()): TrustCheckResult {
  const p = getOrCreatePeer(peerId, now);
  if (p.muted) return deny(peerId, 'muted', now);
  if (!p.presenceBucket.tryConsume(1, now)) return deny(peerId, 'rate-limited', now);
  clearTransientFlag(peerId, p);
  return { allowed: true };
}

export function checkIncomingEject(peerId: string, now: number = Date.now()): TrustCheckResult {
  const p = getOrCreatePeer(peerId, now);
  if (p.muted) return deny(peerId, 'muted', now);
  if (!p.ejectBucket.tryConsume(1, now)) return deny(peerId, 'rate-limited', now);
  clearTransientFlag(peerId, p);
  return { allowed: true };
}

/**
 * Gate an incoming scene-prose CRDT update (`ProseCrdtMessage`). Rate-limit
 * only — see `CRDT_BUCKET_CAPACITY`'s doc comment for why this deliberately
 * doesn't also feed the per-peer/session aggregate op-byte budgets. Blocked
 * peers (from the op aggregate budgets) are ALSO denied here — a peer that
 * earned a sticky block by flooding the op channel doesn't get a fresh
 * unbounded channel to keep hammering this session through.
 */
export function checkIncomingProseCrdt(peerId: string, now: number = Date.now()): TrustCheckResult {
  const p = getOrCreatePeer(peerId, now);
  if (p.muted) return deny(peerId, 'muted', now);
  if (p.blocked)
    return deny(
      peerId,
      p.bytesAccepted >= PER_PEER_SESSION_OP_BYTES_BUDGET ? 'peer-byte-budget' : 'peer-op-budget',
      now
    );
  if (!p.crdtBucket.tryConsume(1, now)) return deny(peerId, 'rate-limited', now);
  clearTransientFlag(peerId, p);
  return { allowed: true };
}

// ============================================
// Mute / eject — the session starter's local action, plus honoring an
// advisory eject broadcast from another peer. BOTH are LOCAL-ONLY effects:
// see the module header + KB write-up for the honest limits.
// ============================================

export function mutePeer(peerId: string, now: number = Date.now()): void {
  const p = getOrCreatePeer(peerId, now);
  p.muted = true;
  mutedPeerIds.update((s) => new Set(s).add(peerId));
  flag(peerId, 'muted', now);
}

export function unmutePeer(peerId: string): void {
  const p = peers.get(peerId);
  if (p) p.muted = false;
  mutedPeerIds.update((s) => {
    if (!s.has(peerId)) return s;
    const next = new Set(s);
    next.delete(peerId);
    return next;
  });
  peerAdvisories.update((m) => {
    if (!m.has(peerId)) return m;
    const next = new Map(m);
    next.delete(peerId);
    return next;
  });
}

export function isPeerMuted(peerId: string): boolean {
  return peers.get(peerId)?.muted ?? false;
}

/** Reset ALL trust state — called by `liveSession.ts`'s `teardown()` on
 * leave/end so a fresh session starts with a clean slate (see module header:
 * this is per-session state by design, not a durable ban list). */
export function resetTrust(): void {
  peers = new Map();
  sessionBytesAccepted = 0;
  peerAdvisories.set(new Map());
  mutedPeerIds.set(new Set());
}
