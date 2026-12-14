/**
 * Live collaboration session — the Trystero room layer.
 *
 * dd-2026-07-12-sharing-collab-design.md §5 called this "rung 2" (real
 * session presence, live join/leave) and §7 (2026-07-12, RESILIENCE) removed
 * the single point of failure §5 shipped with and added reconnection/rejoin.
 * Read §7 before changing anything below — this header covers the
 * steady-state model; §7 covers custody/reconnect in full.
 *
 * WHAT SYNCS AND HOW (read this before changing anything below):
 *
 *   - Room identity: `roomDerivation.ts` derives a room id + password from
 *     the compact live capability via HKDF. Legacy `.live` snapshot links use
 *     the same canonical 32-byte key shape and remain compatible. Trystero signaling
 *     layer (default strategy = Nostr relays, or a self-hosted signaling
 *     tracker — see `collabTransport.ts`) NEVER sees the key — only the
 *     derived, one-way, unguessable room id. See that module's header for
 *     the full argument.
 *   - Transport selection: `collabTransport.ts`'s `resolveJoinRoom()` /
 *     `buildCollabRoomConfig()` decide which transport this session uses,
 *     driven by the deploy config surface (`deployConfig.ts`'s `collab`
 *     field). With no deploy config this is byte-identical to the public
 *     app's long-standing Trystero/Nostr behavior. When `collab.relayUrl` is
 *     set, `resolveJoinRoom()` returns the BORING RELAY transport instead
 *     (`relayTransport.ts`) — a `Room`-shaped WebSocket client, not Trystero
 *     at all — which is why `credentials.relayKey` (below) is derived
 *     unconditionally alongside `roomId`/`password`: cheap when unused, and
 *     it means this module never has to branch on which transport it got.
 *   - Transport encryption: Trystero's own room-level encryption
 *     (`password` in the room config) encrypts session descriptions over the
 *     signaling channel; actual data-channel traffic is already E2E via
 *     WebRTC/DTLS. No new crypto primitive is introduced here.
 *   - Sync currency: `scenarioStore`'s existing forward operations. Ordinary
 *     edits are stamped+recorded (`stampAndRecord`); supported Scene-title
 *     undo/redo emits a fresh recordless compensation (`stampAndBroadcast`).
 *     This module subscribes via `onLocalOperation` and broadcasts both through
 *     the same action. A received op is validated
 *     (`validators.ts` — untrusted input, same discipline as an imported
 *     file) and, if it passes, applied through `applyRemoteOperation`, which
 *     calls the SAME `applyOperation` reducer local edits use. There is one
 *     apply code path, not two.
 *   - CONSISTENCY MODEL (the honest MVP tradeoff, stated plainly): this is
 *     **last-writer-wins per field**. Ops are applied in receipt order with
 *     no vector clock / CRDT merge — if two peers edit the SAME field within
 *     the same round-trip window, whichever op each peer receives last wins
 *     on that peer, and the two peers can end up believing different things
 *     briefly until the next edit arrives. For the "two people co-editing
 *     one scenario, usually touching different nodes" use case this targets,
 *     that's an acceptable, honestly-documented MVP limitation — not a
 *     silent gap. A future rung can add a proper CRDT/OT merge without
 *     changing this module's public shape (the op log is already the sync
 *     substrate a CRDT would ride).
 *   - Undo/redo remain per-participant history, but the first collaborative
 *     traversal slice is synced: a canonical Scene-title `node:update` builds a
 *     fresh forward compensation against CURRENT state, applies it through the
 *     ordinary reducer, and publishes it once. Deferred families (structural,
 *     transactions, prose, and other patch fields) retain legacy local-only
 *     traversal and can still diverge during collaboration. This is deliberately
 *     narrower than claiming the whole undo system is collaboration-safe.
 *   - SNAPSHOT CUSTODY (§7 — no longer pinned to the starter): any peer
 *     with `hasCompleteState === true` (the starter from t=0; any other peer
 *     the moment it adopts/reconciles a snapshot) is eligible to serve a
 *     late joiner. Readiness is broadcast via `PresenceMessage.ready` so
 *     every peer can independently run deterministic responder election
 *     (`election.ts` — lexicographically-lowest ready peer id) on a peer
 *     join, avoiding duplicate snapshot storms. The joining peer still
 *     accepts only the FIRST valid snapshot it receives (below), which is
 *     what makes an occasional election race harmless rather than wrong.
 *     THE SESSION SURVIVES THE STARTER LEAVING: the room is identified by
 *     credentials derived from the link, not by any one peer's continued
 *     presence — see dd-2026-07-12 §7.1/§7.2 for the full "no privileged
 *     peer once live" argument.
 *   - RECONNECTION + REJOIN (§7.3): a transport drop is detected via the
 *     browser's own `online`/`offline` events (the same signal Trystero's
 *     relay layer already listens for internally). On `offline`,
 *     `liveSessionStatus` moves to `'reconnecting'` WITHOUT tearing down the
 *     room (a channel that survives a brief blip shouldn't be punished for
 *     it). On `online`, this peer forces a clean leave+rejoin of the SAME
 *     derived room (bounded exponential backoff if that itself fails) rather
 *     than trusting low-level ICE/data-channel state to have recovered
 *     transparently — simpler and more deterministic, and it reuses the
 *     exact same onPeerJoin-driven catch-up path a fresh join uses. On
 *     rejoin, this peer accepts exactly one more snapshot
 *     (`awaitingSnapshotSince`) and reconciles it with a bounded transport
 *     journal that stays subscribed across room replacement — remote snapshot
 *     as the base, ordered local outage ops replayed on top AND rebroadcast.
 *     See `reconcile.ts`'s
 *     header for the honest divergence limits (a peer's own edits win the
 *     fields it touched during the outage; a concurrent delete elsewhere
 *     no-ops a local edit to the same entity rather than resurrecting it).
 *   - STATUS VOCABULARY (§7.4): `'connected'` (peers present),
 *     `'reconnecting'` (THIS peer's own transport is down),
 *     `'alone-in-session'` (peer count is zero but this peer's own network
 *     is fine — everyone else left or hasn't joined yet; the link still
 *     works). These are never conflated: "I'm having network trouble" and
 *     "nobody else is here right now" are different, honestly-labeled
 *     states, and neither is a stuck "waiting for the host" — there is no
 *     host.
 *   - Loop prevention: a remote op is applied via `applyRemoteOperation`,
 *     which deliberately never calls `stampAndRecord`, `stampAndBroadcast`, or
 *     the local-operation listeners — so it can never itself trigger a
 *     rebroadcast. That is a structural guarantee, not a
 *     runtime check. As defense-in-depth we additionally drop any inbound
 *     op whose `actorId` equals our own (`getActorId()`), in case a
 *     misbehaving/duplicating relay ever echoes a message back to its
 *     sender.
 *   - SECURITY: every inbound message (op / snapshot / presence / eject) is
 *     UNTRUSTED and is validated at the boundary (`validators.ts`) before
 *     touching any store — malformed shapes, oversized payloads, and
 *     "wrong-room ghosts" (an op stamped for a different scenarioId) are all
 *     dropped silently rather than applied. See validators.test.ts for the
 *     hostile-input cases this is built to withstand.
 *   - BOUNDED TRUST (`boundedTrust.ts`): shape-valid is not the same as
 *     well-behaved — a peer who legitimately holds the room link can still
 *     flood shape-valid ops, spam snapshots/presence, or stamp a far-future
 *     op timestamp to try to game a future LWW/CRDT merge. Every handler
 *     below runs a per-peer rate/budget/clock-skew check BEFORE the
 *     validators.ts shape check, and the session starter has a local
 *     `ejectPeer` action (best-effort — see its doc comment for the honest
 *     limits of "ejecting" anyone in a trustless mesh). See
 *     `docs/p2p-threat-model.md` §7 and
 *     `knowledge-base/02-learnings/collab-hostile-peer-defense-2026-07-12.md`.
 *   - SCENE-PROSE CRDT (dd-2026-07-13-concurrent-editing.md,
 *     `settings.collabTextCrdt`, default OFF): the ONE exception to the LWW
 *     model above. While the flag is on, a Scene's markup `content` field
 *     syncs via a per-node Yjs doc (`p2p/textCrdt.ts`) instead of an ordinary
 *     LWW op — two peers editing the SAME field, even at the same time,
 *     merge word-by-word instead of one clobbering the other. Everything
 *     else on this page (titles, outputs, variables, node positions, ...)
 *     is completely unaffected — still plain ops, still LWW, still exactly
 *     as described above. A fourth Trystero action (`proseCrdt`) carries
 *     these updates, size-capped and validated the same as every other
 *     message kind AND run through the SAME bounded-trust gate as every other
 *     handler below (`checkIncomingProseCrdt` — see boundedTrust.ts); the
 *     existing snapshot gains an OPTIONAL `crdtDocs` field so a late joiner
 *     adopts the same originating CRDT doc a live peer already has (see
 *     `textCrdt.ts`'s header for why that matters). Local undo/redo for this
 *     field is a SEPARATE mechanism (a Yjs `UndoManager` scoped to this
 *     device's own edits) from the historyStore-based op-log undo everything
 *     else uses — see `scenarioStore.ts`'s `undoNodeProse`/`redoNodeProse`.
 */

import { get, writable } from 'svelte/store';
import type { Room, DataPayload, MessageAction } from 'trystero';
import { isLiveSessionStatusActive, liveSessionStatus } from './liveSessionState';
export { liveSessionStatus, type LiveSessionStatus } from './liveSessionState';
import { selfId } from 'trystero';
import {
  resolveJoinRoom,
  buildCollabRoomConfig,
  waitForCollabRoomReady,
  describeCollabTransport,
  isCollabTransportUnavailable,
  type TransportPathInfo,
} from './collabTransport';
import { reportTransportPath } from './transportPath';
import { deriveRoomCredentials } from './roomDerivation';
import {
  validateIncomingOp,
  validateIncomingPresence,
  validateIncomingSnapshot,
  validateIncomingEject,
  validateIncomingProseCrdtMessage,
} from './validators';
import {
  PROTOCOL_VERSION,
  buildOpMessage,
  type PresenceMessage,
  type SnapshotMessage,
  type EjectMessage,
  type ProseCrdtMessage,
} from './protocol';
import { bytesToBase64 } from './base64';
import * as textCrdt from './textCrdt';
import {
  checkIncomingOp,
  checkIncomingSnapshot,
  checkIncomingPresence,
  checkIncomingEject,
  checkIncomingProseCrdt,
  measureMessageSize,
  mutePeer,
  unmutePeer,
  isPeerMuted,
  resetTrust,
  peerAdvisoriesStore,
  mutedPeerIdsStore,
} from './boundedTrust';
import {
  currentScenario,
  hasUnsavedChanges,
  onLocalOperation,
  applyRemoteOperation,
  getActorId,
  setNodeContentFromCrdt,
} from '@/stores/scenarioStore';
import { clearHistory } from '@/stores/historyStore';
import { inspectImport, saveScenario } from '@/lib/storage';
import { recordDiagnostic } from '@/lib/telemetry';
import { failureReason, sessionStarted } from '@/lib/telemetry/milestones';
import { initDeployConfig } from '@/lib/deployConfig';
import { parseLiveCapability } from '@/lib/liveInvite';
import type { Operation } from '@/types/operations';
import {
  upsertParticipant,
  removeParticipant,
  clearRemoteParticipants,
} from '@/stores/presenceStore';
import { settings } from '@/stores/settingsStore';
import { electSnapshotResponder } from './election';
import { reconcileWithSnapshot } from './reconcile';

/** A single, fixed appId for every Cynario live session — Trystero namespaces
 * peers by (appId, roomId) together, and roomId is already the unguessable,
 * per-session value (see roomDerivation.ts), so this can be a stable public
 * constant without weakening room isolation. Exported so the adversary test
 * harness (`src/lib/testing/adversaryClient.ts`) joins the SAME namespace
 * rather than hand-duplicating this literal and risking silent drift. */
export const TRYSTERO_APP_ID = 'cynario-live-collab-v1';

/** Bounded backoff schedule for a forced rejoin after `online` fires and no
 * peer has (yet) reappeared — see the module header's "RECONNECTION +
 * REJOIN" section. Capped, not infinite: after the last attempt with still
 * no peers, this peer settles into `'alone-in-session'` rather than retrying
 * forever (being alone may be entirely legitimate, not a failure). */
const RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 16000];

export const liveSessionError = writable<string | null>(null);
/** Peer count, for a quiet "N others here" affordance beyond AvatarStack. */
export const liveSessionPeerCount = writable<number>(0);

export type LiveBootstrapResult =
  | { ok: true; scenarioId: string }
  | {
      ok: false;
      reason: 'invalid-capability' | 'network-blocked' | 'no-ready-peer' | 'save-failed' | 'ended';
      message: string;
    };

interface BootstrapAttempt {
  token: symbol;
  resolve: (result: LiveBootstrapResult) => void;
  timeout: ReturnType<typeof setTimeout>;
}

/** True only for the peer that originally started this session (called
 * `startLiveSession`) — a UI-only designation that survives THIS peer's own
 * reconnects (see the `reconnect` branch of `enterRoom` below), distinct from
 * `hasCompleteState` (which any peer can earn by adopting a snapshot). UI
 * gates the "eject peer" action on this — see `ejectPeer` below and its
 * honest best-effort documentation. */
export const isLiveSessionHost = writable<boolean>(false);
/** Re-exported so UI (`AvatarStack.svelte`) has one place to import the quiet
 * throttle/mute signal from without reaching into `boundedTrust.ts` for
 * session-status stores too. */
export { peerAdvisoriesStore, mutedPeerIdsStore };

let room: Room | null = null;
let roomGeneration = 0;
let bootstrapRequestGeneration = 0;
let activeShareKey: string | null = null;
let bootstrapAttempt: BootstrapAttempt | null = null;
let bootstrapAwaitingState = false;
const MAX_BOOTSTRAP_BUFFERED_OPS = 256;
let bootstrapBufferedOps: Operation[] = [];

function settleBootstrap(result: LiveBootstrapResult): void {
  const attempt = bootstrapAttempt;
  if (!attempt) return;
  bootstrapAttempt = null;
  clearTimeout(attempt.timeout);
  attempt.resolve(result);
}

/** True once THIS peer holds complete, caught-up scenario state — the
 * starter from t=0; any other peer the moment it adopts/reconciles a
 * snapshot (§7.1). Replaces the old starter-only `isSnapshotSource`. */
let hasCompleteState = false;
/**
 * Non-null while this peer will accept exactly ONE more snapshot as a
 * catch-up (a fresh join, OR a post-reconnect reconciliation — §7.3). The
 * value is "since when" this peer needs to replay its own ops on top of
 * that snapshot: `0` for a fresh join (no local ops predate it), or the
 * outage's start timestamp for a reconnect. `null` = steady state, ignore
 * any inbound snapshot (avoids needless re-processing/churn once caught up).
 * Replaces the old starter-only `receivedInitialSnapshot` boolean — that flag
 * is fully subsumed by this field being non-null.
 */
let awaitingSnapshotSince: number | null = null;
// Explicitly typed as `MessageAction` (not `ReturnType<Room['makeAction']>` —
// that overloaded-function utility type quirk resolves to the LAST overload,
// `RequestAction`, not the actual no-config-argument `MessageAction` this
// call site produces at runtime).
let ejectAction: MessageAction<DataPayload> | null = null;
let unsubscribeLocalOps: (() => void) | null = null;
let sendLocalOperation: ((op: Operation) => Promise<void>) | null = null;
export const MAX_RECONNECT_BUFFERED_LOCAL_OPS = 256;
let reconnectBufferedLocalOps: Operation[] = [];
let localOperationFlushPromise: Promise<void> | null = null;
let snapshotReconciliationInFlight = false;
let unsubscribeLocalProse: (() => void) | null = null;
let unsubscribeSettings: (() => void) | null = null;
/**
 * Each peer imports the same Scenario into its own freshly-minted local id.
 * Pin the first valid scenarioId PER transport peer, not globally, so a third
 * participant's legitimate operations are accepted while a peer that changes
 * ids mid-connection is still treated as a wrong-room ghost.
 */
let remoteScenarioIdsByPeer = new Map<string, string>();

/** Readiness of every OTHER peer currently known (from presence traffic),
 * keyed by Trystero peer id. Feeds `election.ts` — see the module header's
 * SNAPSHOT CUSTODY section. Cleared on teardown; entries removed on leave. */
let readyPeers = new Map<string, boolean>();

// --- Reconnection bookkeeping (§7.3) ---------------------------------------
let disconnectedAt: number | null = null;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let handleOffline: (() => void) | null = null;
let handleOnline: (() => void) | null = null;

function currentPeerCount(): number {
  return room ? Object.keys(room.getPeers()).length : 0;
}

function currentPresencePayload(): PresenceMessage {
  const s = get(settings);
  return {
    v: PROTOCOL_VERSION,
    // “You” is local UI vocabulary, not a useful remote identity. Older
    // clients broadcast it for blank names, which made another person appear
    // to be the viewer. New clients use a neutral remote-safe fallback.
    displayName: s.displayName?.trim() || 'Guest',
    color: s.avatarColor,
    ready: hasCompleteState && awaitingSnapshotSince === null,
  };
}

/** Every message we send here is genuinely plain JSON (OpMessage/
 * SnapshotMessage/PresenceMessage) — this cast exists only because
 * Trystero's `DataPayload` generic constraint wants an index signature our
 * named interfaces don't structurally carry (see the `makeAction` comment
 * below), not because the value is actually untyped. */
function toPayload(value: unknown): DataPayload {
  return value as DataPayload;
}

function bufferLocalOperation(op: Operation): void {
  if (reconnectBufferedLocalOps.length >= MAX_RECONNECT_BUFFERED_LOCAL_OPS) {
    liveSessionStatus.set('error');
    liveSessionError.set(
      'Too many local changes accumulated while reconnecting. Rejoin before continuing.'
    );
    return;
  }
  reconnectBufferedLocalOps.push(structuredClone(op));
}

function canAcceptLocalSessionOperations(): boolean {
  const status = get(liveSessionStatus);
  return activeShareKey !== null && status !== 'idle' && status !== 'ended' && status !== 'error';
}

function ensureLocalOperationSubscription(): void {
  if (unsubscribeLocalOps) return;
  unsubscribeLocalOps = onLocalOperation((op) => {
    if (!canAcceptLocalSessionOperations()) return;

    // Enqueue before attempting transport. The listener stays installed for the
    // whole session, including async room replacement, so this bounded journal
    // is the sole catch-up source for ordinary edits and recordless title
    // undo/redo compensations alike.
    bufferLocalOperation(op);
    if (get(liveSessionStatus) === 'error') return;
    if (
      disconnectedAt !== null ||
      awaitingSnapshotSince !== null ||
      snapshotReconciliationInFlight ||
      !sendLocalOperation
    ) {
      return;
    }

    void flushBufferedLocalOperations().catch(() => {
      liveSessionStatus.set('error');
      liveSessionError.set(
        'A local change was kept on this device, but could not be sent to the live session.'
      );
    });
  });
}

async function flushBufferedLocalOperations(allowDuringCatchup = false): Promise<void> {
  if (localOperationFlushPromise) await localOperationFlushPromise;
  if (reconnectBufferedLocalOps.length === 0) return;

  const flushGeneration = roomGeneration;
  localOperationFlushPromise = (async () => {
    while (reconnectBufferedLocalOps.length > 0) {
      if (flushGeneration !== roomGeneration) return;
      const sender = sendLocalOperation;
      if (!sender) throw new Error('Local operation transport is unavailable.');
      if (
        !allowDuringCatchup &&
        (disconnectedAt !== null ||
          awaitingSnapshotSince !== null ||
          snapshotReconciliationInFlight)
      ) {
        return;
      }

      const batch = reconnectBufferedLocalOps.slice();
      for (const op of batch) await sender(op);

      // If a transport drop began while a steady-state send was in flight,
      // retain the batch for snapshot reconciliation instead of assuming the
      // transport promise proved peer delivery.
      if (
        flushGeneration !== roomGeneration ||
        (!allowDuringCatchup &&
          (disconnectedAt !== null ||
            awaitingSnapshotSince !== null ||
            snapshotReconciliationInFlight))
      ) {
        return;
      }
      reconnectBufferedLocalOps.splice(0, batch.length);
    }
  })();

  try {
    await localOperationFlushPromise;
  } finally {
    localOperationFlushPromise = null;
  }

  if (allowDuringCatchup && reconnectBufferedLocalOps.length > 0) {
    await flushBufferedLocalOperations(true);
  }
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function detachTransportListeners(): void {
  if (typeof window === 'undefined') return;
  if (handleOffline) window.removeEventListener('offline', handleOffline);
  if (handleOnline) window.removeEventListener('online', handleOnline);
  handleOffline = null;
  handleOnline = null;
}

/**
 * Tear down any existing session before starting/joining a new one. Safe to
 * call when no session is active (all steps are no-ops on a clean state).
 */
async function teardown(): Promise<void> {
  roomGeneration += 1;
  settleBootstrap({
    ok: false,
    reason: 'ended',
    message: 'The live-session attempt ended before a Scenario was received.',
  });
  bootstrapAwaitingState = false;
  bootstrapBufferedOps = [];
  clearReconnectTimer();
  detachTransportListeners();
  unsubscribeLocalOps?.();
  unsubscribeLocalOps = null;
  sendLocalOperation = null;
  reconnectBufferedLocalOps = [];
  snapshotReconciliationInFlight = false;
  unsubscribeLocalProse?.();
  unsubscribeLocalProse = null;
  unsubscribeSettings?.();
  unsubscribeSettings = null;
  if (room) {
    try {
      await room.leave();
    } catch {
      // Best-effort — the room may already be defunct (network drop). Never
      // let a leave failure block the caller from starting a fresh session.
    }
  }
  room = null;
  reportTransportPath('live', null);
  activeShareKey = null;
  hasCompleteState = false;
  awaitingSnapshotSince = null;
  ejectAction = null;
  isLiveSessionHost.set(false);
  remoteScenarioIdsByPeer = new Map();
  readyPeers = new Map();
  disconnectedAt = null;
  reconnectAttempt = 0;
  clearRemoteParticipants();
  liveSessionPeerCount.set(0);
  // Per-session only (module header) — a fresh session gets a clean budget,
  // not a carried-over ban list.
  resetTrust();
}

/**
 * Shared room-entry logic for starting, joining, AND reconnecting — the
 * only differences between the three are captured in `EnterRoomOptions`.
 */
interface EnterRoomOptions {
  /** True only for the original "Start live session" click — this peer
   * begins with complete state and never needs a catch-up snapshot. */
  asStarter: boolean;
  /** Fresh compact-invite receiver: may enter with no local Scenario and
   * resolves only after a validated peer snapshot is persisted. */
  bootstrap?: boolean;
  /**
   * Set on a reconnect-triggered re-entry (§7.3), never on a fresh
   * start/join. Preserves this peer's belief that it held complete state
   * before the outage and arms it to accept exactly one reconciliation
   * snapshot, replaying its own ops recorded since the outage began.
   */
  reconnect?: { hadCompleteState: boolean; disconnectedAtMs: number };
}

async function enterRoom(shareKey: string, options: EnterRoomOptions): Promise<void> {
  const { asStarter, reconnect } = options;
  const isBootstrap = options.bootstrap === true || bootstrapAwaitingState;
  const bootstrapToken = isBootstrap ? bootstrapAttempt?.token : null;
  const scenario = get(currentScenario);
  if (!scenario && !isBootstrap) {
    liveSessionStatus.set('error');
    liveSessionError.set('No scenario is open to collaborate on.');
    return;
  }
  const entryGeneration = ++roomGeneration;

  // A reconnect re-entry tears down the OLD room object (if any) but must
  // NOT reset the bookkeeping teardown() would normally clear — it's about
  // to be recomputed below from `reconnect`. Note this deliberately does NOT
  // call boundedTrust's `resetTrust()` (only the full `teardown()` does, on
  // an explicit `endLiveSession`) — a peer's rate-limit/budget standing,
  // keyed by peer id in a module-level map untouched by our own room churn,
  // survives OUR forced reconnect. A flooding peer already blocked before we
  // reconnect stays blocked after; our reconnect gives it no fresh budget.
  if (room) {
    try {
      await room.leave();
    } catch {
      /* best-effort, see teardown() */
    }
  }
  clearReconnectTimer();
  detachTransportListeners();
  // Keep the local-op listener installed across async room replacement. It
  // journals edits while no room/action exists, closing the old unsubscribe gap.
  sendLocalOperation = null;
  unsubscribeLocalProse?.();
  unsubscribeLocalProse = null;
  unsubscribeSettings?.();
  unsubscribeSettings = null;
  room = null;

  activeShareKey = shareKey;
  if (reconnect) {
    hasCompleteState = reconnect.hadCompleteState;
    awaitingSnapshotSince = reconnect.disconnectedAtMs;
    // isLiveSessionHost is deliberately left untouched here — it tracks "was
    // I the original starter," a UI-only designation (gates the eject
    // button in AvatarStack.svelte), not custody/readiness. A reconnect
    // always calls enterRoom with `asStarter: false` (see
    // attemptForcedRejoin below), so setting it from `asStarter` on a
    // reconnect would wrongly strip the starter's eject affordance the
    // moment their own connection blips.
  } else {
    hasCompleteState = asStarter;
    awaitingSnapshotSince = asStarter ? null : 0; // joiner accepts the very first snapshot unconditionally
    isLiveSessionHost.set(asStarter);
  }
  disconnectedAt = null;

  liveSessionStatus.set('connecting');
  liveSessionError.set(null);

  let credentials: { roomId: string; password: string; relayKey: string };
  try {
    credentials = await deriveRoomCredentials(shareKey);
  } catch {
    if (entryGeneration !== roomGeneration) return;
    liveSessionStatus.set('error');
    liveSessionError.set('Could not prepare a live session on this device.');
    if (isBootstrap) {
      settleBootstrap({
        ok: false,
        reason: 'invalid-capability',
        message: 'This live-session capability is invalid or incomplete.',
      });
    }
    return;
  }

  // Transport policy is deploy configuration, not a best-effort enhancement.
  // Wait for the same idempotent boot promise the layout warms so a slow
  // private-relay config can never silently fall through to public signaling.
  await initDeployConfig();
  if (entryGeneration !== roomGeneration) return;

  // A relay failure can reach both onJoinError and the readiness rejection.
  let joinFailed = false;
  function connectionFailed(reason: 'network' | 'timeout' | 'unsupported') {
    if (!joinFailed) recordDiagnostic('connect_failed', { reason });
    joinFailed = true;
  }
  let joinedRoom: Room;
  let joinedPath: TransportPathInfo;
  try {
    joinedPath = describeCollabTransport();
    const joinRoomFn = resolveJoinRoom(credentials.relayKey);
    joinedRoom = joinRoomFn(
      buildCollabRoomConfig(TRYSTERO_APP_ID, credentials.password),
      credentials.roomId,
      {
        onJoinError: () => {
          if (entryGeneration !== roomGeneration) return;
          connectionFailed('network');
          liveSessionStatus.set('error');
          liveSessionError.set(
            'Could not join the live session: the link may be stale, or the network is blocking the connection.'
          );
          if (isBootstrap) {
            settleBootstrap({
              ok: false,
              reason: 'network-blocked',
              message:
                'This device could not reach the live session. The network may be blocking peer or relay connections.',
            });
            void teardown();
          }
        },
      }
    );
  } catch (error) {
    if (entryGeneration !== roomGeneration) return;
    // A refusal from the deploy's transport policy says exactly why, in plain words.
    const refusal = isCollabTransportUnavailable(error) ? error.message : null;
    connectionFailed(refusal ? 'unsupported' : 'network');
    liveSessionStatus.set('error');
    liveSessionError.set(refusal ?? 'Could not start a live session on this network.');
    room = null;
    if (isBootstrap) {
      settleBootstrap({
        ok: false,
        reason: 'network-blocked',
        message:
          refusal ??
          'This device could not start the live connection. The network may require Cynario’s encrypted relay.',
      });
    }
    return;
  }

  try {
    await waitForCollabRoomReady(joinedRoom);
  } catch (error) {
    try {
      await joinedRoom.leave();
    } catch {
      // Best-effort cleanup of a transport that never became ready.
    }
    if (entryGeneration !== roomGeneration) return;
    connectionFailed(failureReason(error) === 'timeout' ? 'timeout' : 'network');
    liveSessionStatus.set('error');
    liveSessionError.set('Could not start a live session on this network.');
    if (isBootstrap) {
      settleBootstrap({
        ok: false,
        reason: 'network-blocked',
        message:
          'This device could not start the live connection. The network may require Cynario’s encrypted relay.',
      });
    }
    return;
  }

  if (entryGeneration !== roomGeneration) {
    try {
      await joinedRoom.leave();
    } catch {
      // A superseded attempt is already dead from the caller's perspective.
    }
    return;
  }
  room = joinedRoom;
  reportTransportPath('live', joinedPath);

  // No generic type param on `makeAction` here: Trystero's `DataPayload`
  // constraint requires an index-signature-compatible shape, and our named
  // message interfaces (OpMessage/SnapshotMessage/PresenceMessage) — being
  // real TS interfaces with optional/union-typed fields — don't structurally
  // satisfy that at the generic-constraint level even though every value
  // sent is genuinely plain JSON. Sending/receiving casts through `unknown`
  // at the two boundaries below instead; `validators.ts` already treats
  // every inbound message as `unknown` regardless.
  const opAction = room.makeAction('op');
  sendLocalOperation = async (op) => {
    await opAction.send(toPayload(buildOpMessage(op)));
  };
  // Initial setup subscribes only after a usable room/action exists, so a
  // failed start cannot alter later solo history semantics. Reconnect already
  // has this same subscription and deliberately keeps it across replacement.
  ensureLocalOperationSubscription();
  const snapshotAction = room.makeAction('snapshot');
  const presenceAction = room.makeAction('presence');
  ejectAction = room.makeAction('eject');
  const proseCrdtAction = room.makeAction('proseCrdt');

  // BOUNDED-TRUST GATE (boundedTrust.ts): every handler below checks rate/
  // budget/mute standing FIRST — an O(1) mute check, then the peer's token
  // bucket — and only THEN runs the corresponding validators.ts shape check.
  // A flooding or muted peer's messages are dropped before paying the cost
  // of the (comparatively more expensive) recursive shape validation, let
  // alone touching any store. See boundedTrust.ts's module header for the
  // full threat this defends and docs/p2p-threat-model.md §7.

  opAction.onMessage = (raw, context) => {
    const peerId = context.peerId;
    if (isPeerMuted(peerId)) return; // ejected (locally or by advisory) — zero-cost drop
    const opTimestamp =
      raw && typeof raw === 'object' && 'op' in raw
        ? (raw as { op?: { timestamp?: unknown } }).op?.timestamp
        : undefined;
    const trust = checkIncomingOp(peerId, measureMessageSize(raw), opTimestamp);
    if (!trust.allowed) return; // rate-limited / over budget / clock-skewed — dropped, fail closed
    // Reconnect reconciliation owns the whole catch-up window, even after the
    // replacement room reports connected. Bootstrap is different: it buffers
    // validated remote ops below so edits racing the first snapshot survive.
    if (!isBootstrap && awaitingSnapshotSince !== null) return;

    const expectedScenarioId = remoteScenarioIdsByPeer.get(peerId) ?? null;
    const op = validateIncomingOp(raw, expectedScenarioId);
    if (!op) return; // malformed, oversized, or this peer changed document ids
    if (op.actorId === getActorId()) return; // defense-in-depth self-echo guard
    remoteScenarioIdsByPeer.set(peerId, op.scenarioId);

    // A compact receiver cannot apply an operation before it has a document,
    // but dropping it can lose an edit that raced the elected snapshot. Keep
    // a bounded validated buffer and replay it onto the accepted snapshot.
    if (isBootstrap && !hasCompleteState) {
      if (bootstrapBufferedOps.length < MAX_BOOTSTRAP_BUFFERED_OPS) {
        bootstrapBufferedOps.push(op);
      }
      return;
    }

    applyRemoteOperation(op);

    // Until the receiver leaves this page for Builder, its durable copy is the
    // handoff boundary. Persist any operation that lands in that narrow window
    // so a full navigation cannot reload an older snapshot.
    if (isBootstrap && bootstrapAwaitingState) {
      const updated = get(currentScenario);
      if (!updated) return;
      const saved = saveScenario(updated);
      if (!saved.persisted) {
        liveSessionStatus.set('error');
        liveSessionError.set(
          'The live Scenario changed, but this browser could not save the update.'
        );
        settleBootstrap({
          ok: false,
          reason: 'save-failed',
          message: 'The Scenario arrived safely, but this browser could not save it locally.',
        });
        void teardown();
        return;
      }
      currentScenario.set(saved.scenario);
      hasUnsavedChanges.set(false);
    }
  };

  snapshotAction.onMessage = async (raw, context) => {
    const peerId = context.peerId;
    if (isPeerMuted(peerId)) return;
    const trust = checkIncomingSnapshot(peerId);
    if (!trust.allowed) return; // rate-limited — a flooding "snapshot" spammer is dropped pre-parse
    // Steady state: not expecting a snapshot right now — ignore (§7.3 arms
    // this exactly once per fresh-join/reconnect episode, not forever; also
    // covers the old starter-only `isSnapshotSource` case, since a starter's
    // `awaitingSnapshotSince` is `null` from t=0).
    if (awaitingSnapshotSince === null || snapshotReconciliationInFlight) return;
    if (bootstrapToken && bootstrapAttempt?.token !== bootstrapToken) return;
    const validated = validateIncomingSnapshot(raw);
    if (!validated) return; // fail closed — malformed/oversized envelope
    const localScenarioId = get(currentScenario)?.id;
    const inspection = inspectImport(
      validated.scenarioJson,
      'received via a live collaboration session',
      localScenarioId ? { appOwnedScenarioId: localScenarioId } : undefined
    );
    if (!inspection.ok) return; // fail closed — untrusted content that didn't pass the import gate
    snapshotReconciliationInFlight = true;

    // A compact receiver replays the bounded REMOTE operations that raced the
    // snapshot. Reconnect/fresh-join catch-up uses the continuously-subscribed
    // LOCAL transport journal, not undoStack reconstruction, so recordless title
    // compensations and ordinary edits share one ordered replay source.
    const bufferedBootstrapOps = isBootstrap ? bootstrapBufferedOps : [];
    const localReplayOps = isBootstrap ? [] : reconnectBufferedLocalOps.slice();
    const merged = reconcileWithSnapshot(inspection.scenario, [
      ...bufferedBootstrapOps,
      ...localReplayOps,
    ]);
    let adopted = merged;

    if (isBootstrap) {
      const saved = saveScenario(merged);
      if (!saved.persisted) {
        settleBootstrap({
          ok: false,
          reason: 'save-failed',
          message: 'The Scenario arrived safely, but this browser could not save it locally.',
        });
        void teardown();
        return;
      }
      adopted = saved.scenario;
    } else {
      saveScenario(merged);
    }

    currentScenario.set(adopted);
    if (!reconnect && localReplayOps.length === 0) {
      // Fresh join/bootstrap — no local edits predate this snapshot, nothing
      // belongs in this browser's undo stack.
      clearHistory();
      hasUnsavedChanges.set(false);
    } else {
      // Reconnect retains pre-outage history even when the outage itself had no
      // local edits. Queued edits/compensations remain real local history intent.
      hasUnsavedChanges.set(true);
    }

    // Bootstrap-buffered ops came from remote peers and must never be echoed as
    // locally authored. The local journal is cleared only after every ordered
    // send resolves successfully; new local ops that arrive during the await are
    // appended and drained by the same bounded loop.
    try {
      if (reconnectBufferedLocalOps.length > 0) {
        await flushBufferedLocalOperations(true);
      }
    } catch {
      snapshotReconciliationInFlight = false;
      liveSessionStatus.set('error');
      liveSessionError.set(
        'Local changes were kept on this device, but could not be replayed after reconnecting.'
      );
      return;
    }

    // Scene-prose CRDT bootstrap (only meaningful entries if the sender had
    // `collabTextCrdt` on when it built this snapshot — an empty map
    // otherwise). Each entry adopts the SAME originating doc the sender has;
    // a bad entry was already dropped by the validator above, and
    // `applyProseSnapshotPayload` quarantines any that still fail to decode
    // as a real Yjs update without touching the others. Runs on BOTH a fresh
    // join and a post-reconnect reconciliation — a late joiner is the case
    // this was built for; on reconnect it's the same "adopt the sender's
    // doc" mechanism, with an honest known cut: unlike plain ops (whose
    // `opsToReplay` are explicitly replayed on top above), a reconnecting
    // peer's own LOCAL prose edits made purely during the outage are not
    // specially replayed here — `bootstrapProseFromSnapshot` always adopts
    // the incoming doc wholesale (see textCrdt.ts's header on origin
    // discipline). Building CRDT-aware outage replay is out of scope for
    // this reconciliation; this is the same flagged-spike limitation H1
    // shipped, not a new gap introduced here.
    if (Object.keys(validated.crdtDocs).length > 0) {
      const texts = textCrdt.applyProseSnapshotPayload(validated.crdtDocs);
      for (const [nodeId, text] of Object.entries(texts)) {
        setNodeContentFromCrdt(nodeId, text);
      }
    }

    snapshotReconciliationInFlight = false;
    awaitingSnapshotSince = null;
    hasCompleteState = true;
    // Tell the room we're ready to serve future joiners too (§7.1) — this
    // matters after both a fresh join AND a reconnect, since peers may have
    // pruned our prior readiness while we were unreachable.
    void presenceAction.send(toPayload(currentPresencePayload()));
    if (isBootstrap) {
      bootstrapBufferedOps = [];
      settleBootstrap({ ok: true, scenarioId: adopted.id });
    }
  };

  // Scene-prose CRDT inbound handler (dd-2026-07-13-concurrent-editing.md) —
  // gets the SAME bounded-trust treatment as every other handler above: a
  // zero-cost mute check first, then a dedicated rate bucket
  // (`checkIncomingProseCrdt` — see boundedTrust.ts's doc comment for why
  // it's sized above the op bucket), BEFORE the validators.ts shape check.
  // Unlike opAction, this does NOT gate on `liveSessionStatus === 'reconnecting'`
  // — Yjs updates are commutative/idempotent (unlike LWW ops, applying one
  // late or out of order never produces a wrong result), so there's no
  // determinism argument for dropping one that slips through during a known
  // transport blip.
  proseCrdtAction.onMessage = (raw, context) => {
    const peerId = context.peerId;
    if (isPeerMuted(peerId)) return; // ejected — zero-cost drop
    const trust = checkIncomingProseCrdt(peerId);
    if (!trust.allowed) return; // rate-limited / peer already blocked — dropped, fail closed
    if (isBootstrap && !hasCompleteState) return;
    const validated = validateIncomingProseCrdtMessage(raw);
    if (!validated) return; // fail closed — malformed/oversized message
    const text = textCrdt.applyRemoteProseUpdate(validated.nodeId, validated.update);
    if (text === null) return; // hostile/corrupt update — fail closed, this message only
    setNodeContentFromCrdt(validated.nodeId, text);
  };

  presenceAction.onMessage = (raw, context) => {
    const peerId = context.peerId;
    if (isPeerMuted(peerId)) return;
    const trust = checkIncomingPresence(peerId);
    if (!trust.allowed) return; // rate-limited — presence spam/impersonation churn is dropped
    const presence = validateIncomingPresence(raw);
    if (!presence) return; // fail closed — includes the strict hex-color check
    upsertParticipant({
      id: peerId,
      displayName: presence.displayName,
      color: presence.color,
    });
    readyPeers.set(context.peerId, presence.ready);
  };

  // Advisory-only "please also ignore this peer" — the wire form of another
  // peer's local eject action (see `ejectPeer` below + protocol.ts's
  // EjectMessage doc comment for the honest best-effort limits: any peer,
  // including the ejected one, can choose to ignore this).
  ejectAction.onMessage = (raw, context) => {
    const peerId = context.peerId;
    if (isPeerMuted(peerId)) return;
    const trust = checkIncomingEject(peerId);
    if (!trust.allowed) return; // rate-limited — bounds eject-spam as its own flood vector
    const targetPeerId = validateIncomingEject(raw);
    if (!targetPeerId) return;
    mutePeer(targetPeerId);
  };

  room.onPeerJoin = (peerId) => {
    liveSessionPeerCount.set(currentPeerCount());
    if (
      get(liveSessionStatus) === 'reconnecting' ||
      get(liveSessionStatus) === 'alone-in-session'
    ) {
      liveSessionStatus.set('connected');
      reconnectAttempt = 0;
      clearReconnectTimer();
    }
    void presenceAction.send(toPayload(currentPresencePayload()), { target: peerId });

    // Deterministic responder election (§7.1, election.ts) — only the
    // lexicographically-lowest ready peer (excluding the joiner itself)
    // sends the catch-up snapshot. This is an optimization, not a
    // correctness requirement: the joiner accepts only the first valid
    // snapshot it receives, so a rare election race is harmless.
    if (hasCompleteState && awaitingSnapshotSince === null) {
      const readyIds = [...readyPeers.entries()].filter(([, ready]) => ready).map(([id]) => id);
      readyIds.push(selfId);
      if (electSnapshotResponder(readyIds, peerId) === selfId) {
        const current = get(currentScenario);
        if (current) {
          const snapshot: SnapshotMessage = {
            v: PROTOCOL_VERSION,
            scenarioJson: JSON.stringify(current),
            // Scene-prose CRDT bootstrap for the joiner (dd-2026-07-13):
            // attached by WHICHEVER peer the election above picked — any
            // `hasCompleteState` peer is eligible to serve a late joiner
            // (§7.1), and that now includes handing over CRDT doc state, not
            // just the plain scenario. Empty/omitted when the flag is off,
            // so a flag-off session's snapshot is byte-identical to before.
            ...(get(settings).collabTextCrdt
              ? {
                  crdtDocs: textCrdt.buildProseSnapshotPayload(
                    current.nodes.map((n) => ({ id: n.id, content: n.data.content ?? '' }))
                  ),
                }
              : {}),
          };
          void snapshotAction.send(toPayload(snapshot), { target: peerId });
        }
      }
    }
  };

  room.onPeerLeave = (peerId) => {
    removeParticipant(peerId);
    readyPeers.delete(peerId);
    remoteScenarioIdsByPeer.delete(peerId);
    const remaining = currentPeerCount();
    liveSessionPeerCount.set(remaining);
    // Only relabel a clean "everyone left" as `'alone-in-session'` — never
    // stomp `'reconnecting'` (this peer's OWN transport trouble, tracked
    // separately via the online/offline listeners below) or a terminal
    // status like `'error'`/`'ended'` (§7.4).
    if (remaining === 0 && get(liveSessionStatus) === 'connected') {
      liveSessionStatus.set('alone-in-session');
    }
  };

  // A starter can author while room setup is still resolving. It does not need
  // a snapshot, so drain that setup-window journal as soon as the action exists.
  if (awaitingSnapshotSince === null && reconnectBufferedLocalOps.length > 0) {
    void flushBufferedLocalOperations().catch(() => {
      liveSessionStatus.set('error');
      liveSessionError.set(
        'Local changes were kept on this device, but could not be sent to the live session.'
      );
    });
  }

  // Scene-prose CRDT broadcast — fires for both fresh local edits AND local
  // undo/redo (both are broadcast-worthy per `textCrdt.ts`'s persistent
  // update listener). Subscribed unconditionally, same as `onLocalOperation`
  // above: `applyLocalProseEdit` is only ever called from
  // `scenarioStore.updateNodeProse`'s flag-gated branch, so this simply never
  // fires while `collabTextCrdt` is off — no need to duplicate that check here.
  unsubscribeLocalProse = textCrdt.onLocalProseUpdate((nodeId, update) => {
    if (!room) return;
    const msg: ProseCrdtMessage = { v: PROTOCOL_VERSION, nodeId, update: bytesToBase64(update) };
    void proseCrdtAction.send(toPayload(msg));
  });

  // Broadcast an updated presence whenever local display name/color changes
  // while the session is live. `writable.subscribe` fires immediately with
  // the current value too — harmless (broadcasts to whatever peers exist
  // right now, which is correct behavior, not just a side effect to ignore).
  unsubscribeSettings = settings.subscribe(() => {
    if (!room) return;
    void presenceAction.send(toPayload(currentPresencePayload()));
  });

  // --- Transport-drop detection + forced rejoin (§7.3) ---------------------
  handleOffline = () => {
    if (get(liveSessionStatus) === 'connected' || get(liveSessionStatus) === 'alone-in-session') {
      disconnectedAt = Date.now();
      liveSessionStatus.set('reconnecting');
      // Deliberately does NOT tear down `room` here — a brief blip may
      // leave the underlying channel intact, and there's nothing to gain by
      // discarding a connection that might still work.
    }
  };
  handleOnline = () => {
    if (get(liveSessionStatus) !== 'reconnecting') return;
    reconnectAttempt = 0;
    attemptForcedRejoin();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
  }

  liveSessionStatus.set(currentPeerCount() > 0 ? 'connected' : 'alone-in-session');
  // Compact bootstrap hands off to the Builder, which performs the real editing join.
  if (!reconnect && !isBootstrap && !joinFailed) sessionStarted('collaborative');
}

/**
 * Force a clean leave+rejoin of the SAME derived room (§7.3) — the
 * reconnection strategy this module uses instead of inspecting low-level
 * ICE/data-channel state (fragile cross-browser). Retries with bounded
 * exponential backoff if the room itself can't be (re)joined; if peers
 * simply aren't there once rejoined, that's `'alone-in-session'`, not a
 * retry-worthy failure.
 */
function attemptForcedRejoin(): void {
  if (!activeShareKey) return;
  const shareKey = activeShareKey;
  const hadCompleteState = hasCompleteState;
  const outageStart = disconnectedAt ?? Date.now();

  void enterRoom(shareKey, {
    asStarter: false,
    reconnect: { hadCompleteState, disconnectedAtMs: outageStart },
  }).then(() => {
    if (get(liveSessionStatus) === 'error') return; // onJoinError already surfaced this
    if (currentPeerCount() > 0) {
      liveSessionStatus.set('connected');
      reconnectAttempt = 0;
      return;
    }
    // No peer showed up yet — retry with backoff, up to the cap, then settle
    // honestly into `'alone-in-session'` rather than looping forever.
    if (reconnectAttempt < RECONNECT_BACKOFF_MS.length) {
      const delay = RECONNECT_BACKOFF_MS[reconnectAttempt];
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        if (get(liveSessionStatus) === 'connected') return; // a peer joined in the meantime
        attemptForcedRejoin();
      }, delay);
    } else {
      liveSessionStatus.set('alone-in-session');
      reconnectAttempt = 0;
    }
  });
}

/**
 * Join a compact live invite before this page has any local Scenario. The
 * promise settles only after one peer snapshot crosses the ordinary wire
 * validator + inspectImport boundary and is saved locally.
 */
export async function bootstrapLiveSession(
  capability: string,
  options: { timeoutMs?: number } = {}
): Promise<LiveBootstrapResult> {
  const parsed = parseLiveCapability(capability);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: 'invalid-capability',
      message: parsed.message,
    };
  }

  const requestGeneration = ++bootstrapRequestGeneration;
  await teardown();
  if (requestGeneration !== bootstrapRequestGeneration) {
    return {
      ok: false,
      reason: 'ended',
      message: 'A newer live-session attempt replaced this one.',
    };
  }
  bootstrapAwaitingState = true;
  const token = Symbol('live-bootstrap');
  const timeoutMs = options.timeoutMs ?? 20_000;

  return new Promise<LiveBootstrapResult>((resolve) => {
    const timeout = setTimeout(() => {
      if (bootstrapAttempt?.token !== token) return;
      recordDiagnostic('connect_failed', { reason: 'timeout' });
      settleBootstrap({
        ok: false,
        reason: 'no-ready-peer',
        message:
          'No ready participant supplied the Scenario. Ask someone already in the session to keep their tab open, then try again.',
      });
      void teardown();
    }, timeoutMs);

    bootstrapAttempt = { token, resolve, timeout };
    void enterRoom(parsed.capability, { asStarter: false, bootstrap: true });
  });
}

/**
 * Start a live session on the CURRENTLY open Scenario using a freshly-built
 * compact capability. Rejects when room setup fails so ShareModal never shows
 * an invitation for a session that did not actually start.
 */
export async function startLiveSession(shareKey: string): Promise<void> {
  await enterRoom(shareKey, { asStarter: true });
  if (get(liveSessionStatus) === 'error') {
    throw new Error(get(liveSessionError) ?? 'Could not start the live session.');
  }
}

/**
 * Join a live session after a Scenario is already open. This covers the
 * Builder handoff after compact bootstrap and legacy `.live` snapshot links.
 * The first valid snapshot from a ready peer supersedes the local copy.
 */
export async function joinLiveSession(shareKey: string): Promise<void> {
  await enterRoom(shareKey, { asStarter: false });
}

/** End the live session (if any). Idempotent — safe to call when idle. A
 * clean, explicit departure — never leaves a zombie/"watching" state behind
 * for peers still in the room (their `onPeerLeave` fires normally). */
export async function endLiveSession(): Promise<void> {
  bootstrapRequestGeneration += 1;
  await teardown();
  liveSessionStatus.set('ended');
  liveSessionError.set(null);
}

/** Whether a live session is currently connecting/connected — for UI gates
 * that shouldn't offer "Start live session" twice. */
export function isLiveSessionActive(): boolean {
  return isLiveSessionStatusActive(get(liveSessionStatus));
}

/** Stop this browser from accepting future activity from one transport peer.
 * This is local, reversible, session-scoped filtering — not removal, a ban, or
 * invitation revocation. Resuming does not replay messages skipped while the
 * peer was ignored. */
export function ignorePeerActivity(peerId: string): void {
  mutePeer(peerId);
}

/** Resume accepting future activity from a locally ignored transport peer. */
export function resumePeerActivity(peerId: string): void {
  unmutePeer(peerId);
}

/**
 * Local "mute/eject peer" action (`boundedTrust.ts`'s `mutePeer`), plus a
 * best-effort broadcast asking every other connected peer to do the same.
 *
 * HONEST LIMITS (read before wiring a "kick" button anywhere new): this is
 * NOT a real ejection. There is no central authority in a trustless P2P mesh
 * that can force a peer out of a room or revoke its ability to speak —
 * `mutePeer` only makes THIS client stop listening to that peer id, and the
 * broadcast below is a polite request other clients are free to ignore
 * (including the ejected peer itself, which could simply keep sending — this
 * client just won't act on it anymore, and an unpatched/malicious peer build
 * could ignore the advisory entirely). If the ejected peer still holds the
 * share link, nothing here stops them from opening a FRESH connection with a
 * new Trystero peer id and starting over — the only way to truly end a
 * session no one else should reach is `endLiveSession` (tear down the whole
 * room) plus sharing a new link. See
 * `knowledge-base/02-learnings/collab-hostile-peer-defense-2026-07-12.md` for
 * the full residual-risk writeup.
 */
export function ejectPeer(peerId: string): void {
  mutePeer(peerId);
  if (!room || !ejectAction) return; // no active session — the local mute still takes effect if this id resurfaces this session
  const msg: EjectMessage = { v: PROTOCOL_VERSION, targetPeerId: peerId };
  void ejectAction.send(toPayload(msg));
}
