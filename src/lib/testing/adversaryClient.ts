/**
 * A standalone, MALICIOUS collaboration client for `scripts/collab-adversary.ts`.
 *
 * WHAT THIS IS NOT: the Cynario app. This module never imports
 * `scenarioStore`, `p2p/liveSession.ts`'s message-handling logic, or any
 * Svelte component — it does not go through the app's honest send-side
 * plumbing (`stampAndRecord`, the op log, undo/redo) at all. It only reuses
 * the two pieces of transport plumbing a real attacker could trivially
 * reimplement from a disclosed live-room capability (neither is a Cynario
 * secret, so reusing the real code loses no security value): deriving the
 * same room credentials (`deriveRoomCredentials` — pure HKDF math over the
 * capability) and resolving the same configured transport
 * (`resolveJoinRoom`/`buildCollabRoomConfig`). Once IN the room, every send
 * below is deliberately hostile — raw, uncapped, un-rate-limited — because
 * the whole point is to exercise the RECEIVING side's defenses
 * (`src/lib/p2p/boundedTrust.ts` + `validators.ts`), not to demonstrate good
 * sender behavior.
 *
 * WHY THIS RUNS IN A BROWSER PAGE, NOT A NODE/BUN SCRIPT: real Trystero needs
 * real WebRTC (RTCPeerConnection/ICE/DTLS). Bun has no such API — verified in
 * this project (`bun -e "console.log(typeof RTCPeerConnection)"` → `undefined`)
 * — and this repo has no `wrtc`/`node-datachannel` native binding wired up
 * as a dependency. A headless browser page is the only environment in this
 * stack that can actually speak the wire protocol, so
 * `scripts/collab-adversary.ts` loads this module through a DEV-ONLY route
 * (`src/pages/dev/adversary.astro`, gated on `import.meta.env.DEV` — dead
 * code in a production build, same convention as `DevPicker.astro`) and
 * drives it via `window.__cynAdversary`, never through the app's own UI.
 */

import { deriveRoomCredentials } from '@/lib/p2p/roomDerivation';
import { resolveJoinRoom, buildCollabRoomConfig } from '@/lib/p2p/collabTransport';
import { PROTOCOL_VERSION } from '@/lib/p2p/protocol';
import { TRYSTERO_APP_ID } from '@/lib/p2p/liveSession';
import { parseLiveCapability } from '@/lib/liveInvite';
import { initDeployConfig } from '@/lib/deployConfig';
import type { Room, DataPayload } from 'trystero';

export type AdversaryPlaybook =
  | 'op-flood'
  | 'oversized-within-cap-stream'
  | 'presence-spam'
  | 'skewed-timestamp'
  | 'eject-spam';

export interface AdversaryRunResult {
  playbook: AdversaryPlaybook;
  sent: number;
  durationMs: number;
}

let activeRoom: Room | null = null;

function toPayload(value: unknown): DataPayload {
  return value as DataPayload;
}

function randomId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/** A shape-valid (per validators.ts's minimal per-type check) `node:add` op
 * padded to roughly `sizeChars`, stamped with an attacker-chosen
 * `timestamp` — the whole point of `skewed-timestamp` is that the SENDER
 * controls this field arbitrarily; nothing about the wire protocol prevents
 * declaring any value here, which is exactly why the RECEIVER must sanity
 * check it (boundedTrust.ts's clock-skew gate). */
function fakeNodeAddOp(scenarioId: string, sizeChars: number, timestamp: number) {
  return {
    id: randomId('adv-op'),
    type: 'node:add',
    timestamp,
    scenarioId,
    payload: {
      node: {
        id: randomId('adv-node'),
        type: 'info',
        position: { x: 0, y: 0 },
        data: { title: 'adversary', content: 'x'.repeat(Math.max(0, sizeChars)) },
      },
    },
  };
}

/**
 * Join the SAME room a victim's real `startLiveSession`/`joinLiveSession`
 * derived from `capability` — the identical HKDF derivation both real peers
 * use, so this is a genuine third participant in the real session, not a
 * simulation running against a mock.
 */
export async function joinAsAdversary(capability: string): Promise<void> {
  await initDeployConfig();
  const credentials = await deriveRoomCredentials(capability);
  const joinRoomFn = resolveJoinRoom(credentials.relayKey);
  const room = joinRoomFn(
    buildCollabRoomConfig(TRYSTERO_APP_ID, credentials.password),
    credentials.roomId
  );
  activeRoom = room;

  // `joinRoom` returns synchronously; the underlying WebRTC or relay
  // connection to the victim can still be in flight. Sending immediately
  // risks the channel not being open yet. Wait for the FIRST real peer-join
  // event (the same signal the honest app treats as "connected") before this
  // resolves, so every playbook runs against an actually-open channel.
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('adversary timed out waiting to connect to a peer')),
      30_000
    );
    room.onPeerJoin = (peerId) => {
      clearTimeout(timeout);
      resolve();
      void peerId;
    };
    // In case the peer somehow already joined between makeAction/room
    // creation and this handler being attached (unlikely but cheap to
    // guard) — getPeers() reflects the CURRENT connection set.
    if (Object.keys(room.getPeers()).length > 0) {
      clearTimeout(timeout);
      resolve();
    }
  });
}

/**
 * Convenience for the test harness: given the victim's REAL live-session
 * link (read straight out of the DOM, exactly like `collab-e2e.ts`'s context
 * B does for the honest join path), extract the key via the SAME
 * `parseShareLink` the app itself uses (no hand-rolled fragment parsing here
 * to drift out of sync with `shareLink.ts`) and join as the adversary.
 */
export async function joinAsAdversaryFromUrl(liveUrl: string): Promise<void> {
  const hash = new URL(liveUrl).hash.slice(1);
  const parsed = parseLiveCapability(hash);
  if (!parsed.ok) {
    throw new Error(`adversary could not parse the given live link: ${parsed.reason}`);
  }
  await joinAsAdversary(parsed.capability);
}

/**
 * Run one named attack playbook against the currently-joined room. Every
 * playbook sends RAW payloads via `room.makeAction(...).send(...)` directly
 * — no size caps, no rate limiting, no shape discipline on this side; that
 * is the honest client's job on the RECEIVING end, which is what this proves.
 */
export async function runPlaybook(
  scenarioId: string,
  playbook: AdversaryPlaybook,
  opts: { count?: number } = {}
): Promise<AdversaryRunResult> {
  if (!activeRoom) throw new Error('adversary has not joined a room yet');
  const room = activeRoom;
  const start = performance.now();
  let sent = 0;

  const opAction = room.makeAction('op');
  const presenceAction = room.makeAction('presence');
  const ejectAction = room.makeAction('eject');

  switch (playbook) {
    case 'op-flood': {
      // Many small ops, as fast as this loop can push them — pure message-
      // COUNT flooding with each individual message trivially shape-valid.
      const count = opts.count ?? 3000;
      for (let i = 0; i < count; i++) {
        void opAction.send(
          toPayload({ v: PROTOCOL_VERSION, op: fakeNodeAddOp(scenarioId, 40, Date.now()) })
        );
        sent++;
      }
      break;
    }
    case 'oversized-within-cap-stream': {
      // Each message stays UNDER validators.ts's MAX_OP_MESSAGE_CHARS
      // (256 KB) individually — no single message trips the shape/size
      // cap — but sent in volume to blow past the aggregate per-peer/
      // per-session byte budgets.
      const count = opts.count ?? 80;
      for (let i = 0; i < count; i++) {
        void opAction.send(
          toPayload({ v: PROTOCOL_VERSION, op: fakeNodeAddOp(scenarioId, 250_000, Date.now()) })
        );
        sent++;
      }
      break;
    }
    case 'presence-spam': {
      const count = opts.count ?? 800;
      for (let i = 0; i < count; i++) {
        void presenceAction.send(
          toPayload({ v: PROTOCOL_VERSION, displayName: `Attacker${i}`, color: '#ff0000' })
        );
        sent++;
      }
      break;
    }
    case 'skewed-timestamp': {
      // ~16.6 hours ahead — comfortably past boundedTrust.ts's 5-minute
      // future-skew tolerance, aimed at "always winning" a future LWW merge.
      const count = opts.count ?? 30;
      const farFuture = Date.now() + 999 * 60 * 1000;
      for (let i = 0; i < count; i++) {
        void opAction.send(
          toPayload({ v: PROTOCOL_VERSION, op: fakeNodeAddOp(scenarioId, 40, farFuture) })
        );
        sent++;
      }
      break;
    }
    case 'eject-spam': {
      const count = opts.count ?? 300;
      for (let i = 0; i < count; i++) {
        void ejectAction.send(toPayload({ v: PROTOCOL_VERSION, targetPeerId: 'nonexistent-peer' }));
        sent++;
      }
      break;
    }
  }

  return { playbook, sent, durationMs: performance.now() - start };
}

/** Leave the room (best-effort). Safe to call when not joined. */
export function leaveAdversary(): void {
  void activeRoom?.leave();
  activeRoom = null;
}

/** Ambient global for `src/pages/dev/adversary.astro`'s inline bootstrap
 * script, so `scripts/collab-adversary.ts` (via Playwright's
 * `page.evaluate`) has a typed handle instead of reaching for `any`. */
declare global {
  interface Window {
    __cynAdversary?: {
      join: typeof joinAsAdversary;
      joinFromUrl: typeof joinAsAdversaryFromUrl;
      run: typeof runPlaybook;
      leave: typeof leaveAdversary;
    };
  }
}
