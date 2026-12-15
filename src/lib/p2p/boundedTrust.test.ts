import { describe, it, expect, beforeEach } from 'vitest';
import { get as storeGet } from 'svelte/store';
import {
  TokenBucket,
  checkIncomingOp,
  checkIncomingSnapshot,
  checkIncomingPresence,
  checkIncomingEject,
  checkIncomingProseCrdt,
  mutePeer,
  unmutePeer,
  isPeerMuted,
  resetTrust,
  peerAdvisoriesStore,
  mutedPeerIdsStore,
  OP_BUCKET_CAPACITY,
  OP_REFILL_PER_SEC,
  SNAPSHOT_BUCKET_CAPACITY,
  PRESENCE_BUCKET_CAPACITY,
  CRDT_BUCKET_CAPACITY,
  PER_PEER_SESSION_OP_BYTES_BUDGET,
  PER_PEER_SESSION_OP_COUNT_BUDGET,
  MAX_FUTURE_CLOCK_SKEW_MS,
} from './boundedTrust';

const PEER = 'peer-a';
const OTHER_PEER = 'peer-b';

describe('TokenBucket', () => {
  it('allows up to capacity immediately (burst), then denies', () => {
    const bucket = new TokenBucket(3, 1, 0);
    expect(bucket.tryConsume(1, 0)).toBe(true);
    expect(bucket.tryConsume(1, 0)).toBe(true);
    expect(bucket.tryConsume(1, 0)).toBe(true);
    expect(bucket.tryConsume(1, 0)).toBe(false); // exhausted, no time has passed
  });

  it('refills over time at refillPerSec', () => {
    const bucket = new TokenBucket(1, 2, 0); // 1 token, refills at 2/sec
    expect(bucket.tryConsume(1, 0)).toBe(true);
    expect(bucket.tryConsume(1, 100)).toBe(false); // 100ms later, not enough refilled
    expect(bucket.tryConsume(1, 1000)).toBe(true); // 1 full second later, refilled
  });

  it('never exceeds capacity even after a long idle period', () => {
    const bucket = new TokenBucket(2, 100, 0);
    // Huge elapsed time — tokens must clamp at capacity, not grow unbounded.
    expect(bucket.tryConsume(1, 1_000_000)).toBe(true);
    expect(bucket.tryConsume(1, 1_000_000)).toBe(true);
    expect(bucket.tryConsume(1, 1_000_000)).toBe(false);
  });
});

describe('checkIncomingOp — rate limiting', () => {
  beforeEach(() => resetTrust());

  it('allows ops up to the bucket capacity in a burst', () => {
    for (let i = 0; i < OP_BUCKET_CAPACITY; i++) {
      expect(checkIncomingOp(PEER, 100, 0, 0).allowed).toBe(true);
    }
  });

  it('denies the op once the burst capacity is exhausted at the same instant', () => {
    for (let i = 0; i < OP_BUCKET_CAPACITY; i++) checkIncomingOp(PEER, 100, 0, 0);
    const result = checkIncomingOp(PEER, 100, 0, 0);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('rate-limited');
  });

  it('recovers after waiting long enough for the sustained refill rate', () => {
    for (let i = 0; i < OP_BUCKET_CAPACITY; i++) checkIncomingOp(PEER, 100, 0, 0);
    expect(checkIncomingOp(PEER, 100, 0, 0).allowed).toBe(false);
    // Wait long enough for at least one token at OP_REFILL_PER_SEC.
    const later = Math.ceil(1000 / OP_REFILL_PER_SEC) + 10;
    expect(checkIncomingOp(PEER, 100, later, later).allowed).toBe(true);
  });

  it('rate-limits each peer independently', () => {
    for (let i = 0; i < OP_BUCKET_CAPACITY; i++) checkIncomingOp(PEER, 100, 0, 0);
    expect(checkIncomingOp(PEER, 100, 0, 0).allowed).toBe(false);
    // A different peer's budget is untouched.
    expect(checkIncomingOp(OTHER_PEER, 100, 0, 0).allowed).toBe(true);
  });
});

describe('checkIncomingOp — clock-skew sanity', () => {
  beforeEach(() => resetTrust());

  it('accepts an op timestamped at (or slightly before) now', () => {
    const now = 1_000_000;
    expect(checkIncomingOp(PEER, 100, now, now).allowed).toBe(true);
  });

  it('accepts an op timestamped within the future-skew tolerance', () => {
    const now = 1_000_000;
    const withinSkew = now + MAX_FUTURE_CLOCK_SKEW_MS - 1;
    resetTrust();
    expect(checkIncomingOp(PEER, 100, withinSkew, now).allowed).toBe(true);
  });

  it('rejects an op timestamped further in the future than the skew tolerance', () => {
    const now = 1_000_000;
    const beyondSkew = now + MAX_FUTURE_CLOCK_SKEW_MS + 1000;
    const result = checkIncomingOp(PEER, 100, beyondSkew, now);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('clock-skew');
  });

  it('does not reject a stale (far-past) timestamp — only future skew is bounded here', () => {
    const now = 1_000_000;
    const farPast = now - 999_999_999;
    expect(checkIncomingOp(PEER, 100, farPast, now).allowed).toBe(true);
  });

  it('ignores a non-numeric timestamp for skew purposes (shape validators own that failure)', () => {
    const now = 1_000_000;
    expect(checkIncomingOp(PEER, 100, 'not-a-number', now).allowed).toBe(true);
  });
});

describe('checkIncomingOp — per-peer and per-session aggregate budgets', () => {
  beforeEach(() => resetTrust());

  it('blocks a peer once its cumulative accepted op bytes exceed the per-peer budget', () => {
    // Space calls far enough apart in fake time that the rate limiter itself
    // never blocks first — isolates the byte-budget behavior.
    const chunk = Math.floor(PER_PEER_SESSION_OP_BYTES_BUDGET / 4);
    let now = 0;
    let sawBudgetDenial = false;
    for (let i = 0; i < 8; i++) {
      now += 10_000; // plenty of time for the op bucket to fully refill
      const result = checkIncomingOp(PEER, chunk, now, now);
      if (!result.allowed) {
        expect(result.reason).toBe('peer-byte-budget');
        sawBudgetDenial = true;
        break;
      }
    }
    expect(sawBudgetDenial).toBe(true);
  });

  it('a peer blocked by the byte budget stays blocked (sticky) even after more time passes', () => {
    const chunk = PER_PEER_SESSION_OP_BYTES_BUDGET;
    let now = 0;
    expect(checkIncomingOp(PEER, chunk, now, now).allowed).toBe(true);
    now += 1_000_000;
    const result = checkIncomingOp(PEER, 1, now, now);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('peer-byte-budget');
  });

  it('blocks a peer once its cumulative accepted op COUNT exceeds the per-peer op-count budget', () => {
    let now = 0;
    let sawBudgetDenial = false;
    for (let i = 0; i < PER_PEER_SESSION_OP_COUNT_BUDGET + 5; i++) {
      now += 100; // > enough time for ~1 token/tick at the sustained refill rate
      const result = checkIncomingOp(PEER, 1, now, now);
      if (!result.allowed && result.reason === 'peer-op-budget') {
        sawBudgetDenial = true;
        break;
      }
    }
    expect(sawBudgetDenial).toBe(true);
  });

  it('enforces a whole-session ceiling across MULTIPLE peers combined', () => {
    // Each of 4 peers sends exactly its own per-peer cap (allowed on its own
    // standing) — together they exactly fill the whole-session budget. A 5th
    // peer, nowhere near ITS OWN per-peer budget, is then denied purely
    // because the ROOM's combined total would exceed the session ceiling.
    const chunk = PER_PEER_SESSION_OP_BYTES_BUDGET; // session budget / 4
    let now = 0;
    for (const peerId of ['peer-1', 'peer-2', 'peer-3', 'peer-4']) {
      now += 10_000;
      expect(checkIncomingOp(peerId, chunk, now, now).allowed).toBe(true);
    }
    now += 10_000;
    const result = checkIncomingOp('peer-5', 1, now, now);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('session-byte-budget');
  });
});

describe('checkIncomingSnapshot / checkIncomingPresence — independent buckets', () => {
  beforeEach(() => resetTrust());

  it('rate-limits snapshots independently of the op bucket', () => {
    for (let i = 0; i < SNAPSHOT_BUCKET_CAPACITY; i++) {
      expect(checkIncomingSnapshot(PEER, 0).allowed).toBe(true);
    }
    expect(checkIncomingSnapshot(PEER, 0).allowed).toBe(false);
    // Ops are untouched by snapshot exhaustion.
    expect(checkIncomingOp(PEER, 100, 0, 0).allowed).toBe(true);
  });

  it('rate-limits presence independently of the op/snapshot buckets', () => {
    for (let i = 0; i < PRESENCE_BUCKET_CAPACITY; i++) {
      expect(checkIncomingPresence(PEER, 0).allowed).toBe(true);
    }
    const result = checkIncomingPresence(PEER, 0);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('rate-limited');
  });

  it('rate-limits scene-prose CRDT updates independently of the op/snapshot/presence buckets', () => {
    for (let i = 0; i < CRDT_BUCKET_CAPACITY; i++) {
      expect(checkIncomingProseCrdt(PEER, 0).allowed).toBe(true);
    }
    const result = checkIncomingProseCrdt(PEER, 0);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('rate-limited');
    // Ops/snapshot/presence are untouched by CRDT-bucket exhaustion.
    expect(checkIncomingOp(PEER, 10, 0, 0).allowed).toBe(true);
    expect(checkIncomingSnapshot(PEER, 0).allowed).toBe(true);
    expect(checkIncomingPresence(PEER, 0).allowed).toBe(true);
  });

  it('a realistic fast-typing burst (well under the capacity) never throttles', () => {
    // 15 keystrokes in under a second — deliberately below CRDT_BUCKET_CAPACITY
    // (60) to prove real typing has generous headroom, not just "eventually
    // recovers."
    for (let i = 0; i < 15; i++) {
      expect(checkIncomingProseCrdt(PEER, i * 30).allowed).toBe(true);
    }
  });

  it('a peer auto-blocked by the op aggregate budget is also denied on the CRDT channel', () => {
    for (let i = 0; i < PER_PEER_SESSION_OP_COUNT_BUDGET; i++) {
      checkIncomingOp(PEER, 1, undefined, i * 1000);
    }
    expect(checkIncomingOp(PEER, 1, undefined, 999999999).allowed).toBe(false);
    const result = checkIncomingProseCrdt(PEER, 999999999);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('peer-op-budget');
  });
});

describe('mutePeer / unmutePeer / isPeerMuted', () => {
  beforeEach(() => resetTrust());

  it('a muted peer is denied every message kind regardless of budget standing', () => {
    mutePeer(PEER, 0);
    expect(isPeerMuted(PEER)).toBe(true);
    expect(checkIncomingOp(PEER, 10, 0, 0)).toEqual({ allowed: false, reason: 'muted' });
    expect(checkIncomingSnapshot(PEER, 0)).toEqual({ allowed: false, reason: 'muted' });
    expect(checkIncomingPresence(PEER, 0)).toEqual({ allowed: false, reason: 'muted' });
    expect(checkIncomingEject(PEER, 0)).toEqual({ allowed: false, reason: 'muted' });
    expect(checkIncomingProseCrdt(PEER, 0)).toEqual({ allowed: false, reason: 'muted' });
  });

  it('unmutePeer restores normal traffic', () => {
    mutePeer(PEER, 0);
    unmutePeer(PEER);
    expect(isPeerMuted(PEER)).toBe(false);
    expect(checkIncomingOp(PEER, 10, 100, 100).allowed).toBe(true);
  });

  it('muting one peer does not affect another', () => {
    mutePeer(PEER, 0);
    expect(checkIncomingOp(OTHER_PEER, 10, 0, 0).allowed).toBe(true);
  });
});

describe('quiet UI signal stores', () => {
  beforeEach(() => resetTrust());

  it('flags a peer in peerAdvisoriesStore when it is rate-limited', () => {
    for (let i = 0; i < OP_BUCKET_CAPACITY; i++) checkIncomingOp(PEER, 10, 0, 0);
    checkIncomingOp(PEER, 10, 0, 0);
    const advisories = storeGet(peerAdvisoriesStore);
    expect(advisories.get(PEER)?.reason).toBe('rate-limited');
  });

  it('clears a transient (rate-limit) flag once the peer is allowed again', () => {
    for (let i = 0; i < OP_BUCKET_CAPACITY; i++) checkIncomingOp(PEER, 10, 0, 0);
    checkIncomingOp(PEER, 10, 0, 0); // denied, flags the peer
    expect(storeGet(peerAdvisoriesStore).has(PEER)).toBe(true);
    const later = Math.ceil(1000 / OP_REFILL_PER_SEC) + 10;
    checkIncomingOp(PEER, 10, later, later); // allowed again
    expect(storeGet(peerAdvisoriesStore).has(PEER)).toBe(false);
  });

  it('mutedPeerIdsStore reflects mutePeer/unmutePeer', () => {
    mutePeer(PEER, 0);
    expect(storeGet(mutedPeerIdsStore).has(PEER)).toBe(true);
    unmutePeer(PEER);
    expect(storeGet(mutedPeerIdsStore).has(PEER)).toBe(false);
  });

  it('a sticky (muted) flag is not cleared by clearTransientFlag on a later allowed check', () => {
    mutePeer(PEER, 0);
    unmutePeer(PEER); // only way to clear a mute is explicitly
    // Re-mute and confirm an unrelated allowed presence check for ANOTHER
    // peer never touches this peer's advisory.
    mutePeer(PEER, 0);
    checkIncomingPresence(OTHER_PEER, 0);
    expect(storeGet(peerAdvisoriesStore).get(PEER)?.reason).toBe('muted');
  });
});

describe('resetTrust', () => {
  it('wipes all per-peer state and session totals for a fresh session', () => {
    mutePeer(PEER, 0);
    for (let i = 0; i < OP_BUCKET_CAPACITY; i++) checkIncomingOp(PEER, 10, 0, 0);
    resetTrust();
    expect(isPeerMuted(PEER)).toBe(false);
    expect(storeGet(peerAdvisoriesStore).size).toBe(0);
    expect(storeGet(mutedPeerIdsStore).size).toBe(0);
    expect(checkIncomingOp(PEER, 10, 0, 0).allowed).toBe(true);
  });
});
