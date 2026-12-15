import type { Room } from 'trystero';
import { initDeployConfig } from '@/lib/deployConfig';
import { inspectImport, prepareScenarioForEmission, saveScenario } from '@/lib/storage';
import type { Scenario } from '@/types/scenario';
import { TokenBucket, SNAPSHOT_BUCKET_CAPACITY, SNAPSHOT_REFILL_PER_SEC } from './boundedTrust';
import {
  buildCollabRoomConfig,
  describeCollabTransport,
  isCollabTransportUnavailable,
  resolveJoinRoom,
  waitForCollabRoomReady,
} from './collabTransport';
import { reportTransportPath } from './transportPath';
import {
  HANDOFF_ACTION,
  HANDOFF_APP_ID,
  HANDOFF_PROTOCOL_VERSION as v,
  type HandoffRejection,
} from './protocol';
import { deriveRoomCredentials } from './roomDerivation';
import { cleanHandoffTitle, validateHandoffMessage } from './validators';

export const HANDOFF_DURATION_MS = 10 * 60 * 1000;
export const HANDOFF_RECEIVE_TIMEOUT_MS = 20_000;
export const MAX_HANDOFF_CONCURRENT_SENDS = 4;
const MAX_HANDOFF_PEERS = 256;
const HELLO_RETRY_MS = 4000;
const ACK_GRACE_MS = 1500;

async function joinHandoffRoom(capability: string, signal: AbortSignal): Promise<Room> {
  const [credentials] = await Promise.all([
    deriveRoomCredentials(capability, 'handoff'),
    initDeployConfig(),
  ]);
  signal.throwIfAborted();
  // This path joins only the handoff namespace. It never registers live actions.
  return resolveJoinRoom(credentials.relayKey, { orderedMessages: true })(
    buildCollabRoomConfig(HANDOFF_APP_ID, credentials.password),
    credentials.roomId
  );
}

export interface HandoffSenderStatus {
  expiresAt: number | null;
  receipts: number[];
}

export interface HandoffSender {
  extend(): void;
  close(): void;
}

interface Transfer {
  sending: boolean;
  finished: boolean;
  offered: boolean;
  timer: ReturnType<typeof setTimeout>;
}

interface SenderPeer {
  helloBudget: TokenBucket;
  sent: boolean;
  transfer?: Transfer;
}

export async function startHandoffSender(
  capability: string,
  scenario: Scenario,
  onStatus: (status: HandoffSenderStatus) => void,
  signal: AbortSignal
): Promise<HandoffSender> {
  signal.throwIfAborted();
  const scenarioJson = JSON.stringify(prepareScenarioForEmission(scenario));
  const offer = { v, type: 'offer', scenarioJson } as const;
  if (validateHandoffMessage(offer) === 'too-large') {
    throw new Error('This scenario is too large to send by QR. Send the file instead.');
  }
  const meta = {
    v,
    type: 'meta',
    title: cleanHandoffTitle(scenario.meta.title),
    sizeChars: scenarioJson.length,
  } as const;
  const room = await joinHandoffRoom(capability, signal);
  const peers = new Map<string, SenderPeer>();
  const receipts: number[] = [];
  // Bound work even if a flood rotates peer IDs. These buckets belong to
  // this room, not the live session's global trust state.
  const roomHelloBudget = new TokenBucket(32, 16);
  let inFlight = 0;
  let expiresAt: number | null = null;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function publish(): void {
    onStatus({ expiresAt, receipts: [...receipts] });
  }

  function close(): void {
    if (closed) return;
    closed = true;
    expiresAt = null;
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    for (const peer of peers.values()) clearTimeout(peer.transfer?.timer);
    peers.clear();
    void room.leave().catch(() => undefined);
    reportTransportPath('handoff', null);
    publish();
  }

  function isOpen(): boolean {
    if (closed || expiresAt === null) return false;
    // A callback can run before an expired timer when a background tab wakes.
    if (Date.now() >= expiresAt) {
      close();
      return false;
    }
    return true;
  }

  function scheduleExpiry(): void {
    clearTimeout(timer);
    if (expiresAt !== null) timer = setTimeout(close, Math.max(0, expiresAt - Date.now()));
    publish();
  }

  function extend(): void {
    if (!isOpen() || expiresAt === null) return;
    expiresAt += HANDOFF_DURATION_MS;
    scheduleExpiry();
  }

  function releaseIfFinished(peer: SenderPeer, transfer: Transfer): void {
    if (transfer.sending || !transfer.finished || peer.transfer !== transfer) return;
    clearTimeout(transfer.timer);
    peer.transfer = undefined;
    inFlight--;
  }

  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    const action = room.makeAction(HANDOFF_ACTION);
    room.onPeerLeave = (peerId) => {
      // Keep sent IDs until close. A final acknowledgement may still be
      // decrypting after a relay leave, so keep its slot until ack or timeout.
      if (!peers.get(peerId)?.sent) peers.delete(peerId);
    };
    action.onMessage = async (raw, { peerId }) => {
      if (!isOpen()) return;
      const type = raw && typeof raw === 'object' && 'type' in raw ? raw.type : undefined;
      const existing = peers.get(peerId);
      if (type === 'ack') {
        const transfer = existing?.transfer;
        if (!existing || !transfer?.offered || transfer.finished) return;
        const ack = validateHandoffMessage(raw);
        if (!ack || ack === 'too-large' || ack.type !== 'ack') return;
        transfer.finished = true;
        releaseIfFinished(existing, transfer);
        if (ack.ok) {
          receipts.push(Date.now());
          publish();
        }
        return;
      }
      if (type !== 'hello' || existing?.sent || !roomHelloBudget.tryConsume()) return;
      if (!existing && peers.size >= MAX_HANDOFF_PEERS) return;
      if (!Object.hasOwn(room.getPeers(), peerId)) return;
      const peer = existing ?? { helloBudget: new TokenBucket(2, 1), sent: false };
      peers.set(peerId, peer);
      if (!peer.helloBudget.tryConsume() || inFlight >= MAX_HANDOFF_CONCURRENT_SENDS) return;
      const hello = validateHandoffMessage(raw);
      if (!hello || hello === 'too-large' || hello.type !== 'hello') return;

      peer.sent = true;
      inFlight++;
      const transfer: Transfer = {
        sending: true,
        finished: false,
        offered: false,
        timer: setTimeout(() => {
          transfer.finished = true;
          releaseIfFinished(peer, transfer);
        }, HANDOFF_RECEIVE_TIMEOUT_MS),
      };
      peer.transfer = transfer;
      try {
        await action.send(meta, { target: peerId });
        if (!isOpen() || transfer.finished || !Object.hasOwn(room.getPeers(), peerId)) return;
        transfer.offered = true;
        await action.send(offer, { target: peerId });
      } catch {
        transfer.finished = true;
      } finally {
        transfer.sending = false;
        if (!transfer.offered) transfer.finished = true;
        releaseIfFinished(peer, transfer);
      }
    };
    await waitForCollabRoomReady(room, HANDOFF_RECEIVE_TIMEOUT_MS);
    signal.throwIfAborted();
    reportTransportPath('handoff', describeCollabTransport());
    expiresAt = Date.now() + HANDOFF_DURATION_MS;
    scheduleExpiry();
    return { extend, close };
  } catch (error) {
    close();
    throw error;
  }
}

export type HandoffReceiveResult =
  | { ok: true; id: string; title: string }
  | {
      ok: false;
      reason: HandoffRejection | 'timeout' | 'sender-left' | 'cancelled' | 'unavailable';
      /** For 'unavailable': the plain reason sharing is refused on this deploy. */
      message?: string;
      /** For 'unavailable': true when a retry can succeed (the settings failed to load). */
      retryable?: boolean;
    };

/** Only a complete offer from the first peer to answer our hello can save. */
export function receiveHandoff(
  capability: string,
  onTitle: (title: string) => void,
  signal: AbortSignal
): Promise<HandoffReceiveResult> {
  return new Promise((resolve) => {
    const connection = new AbortController();
    let room: Room | undefined;
    let settled = false;
    let sender: { peerId: string; sizeChars: number } | undefined;
    let retry: ReturnType<typeof setInterval> | undefined;
    let ackTimer: ReturnType<typeof setTimeout> | undefined;
    const requested = new Map<string, number>();
    const helloBudget = new TokenBucket(30, 2);
    const offerBudget = new TokenBucket(SNAPSHOT_BUCKET_CAPACITY, SNAPSHOT_REFILL_PER_SEC);
    const deadline = Date.now() + HANDOFF_RECEIVE_TIMEOUT_MS;
    const timer = setTimeout(
      () => finish({ ok: false, reason: 'timeout' }),
      HANDOFF_RECEIVE_TIMEOUT_MS
    );

    function leave(): void {
      clearTimeout(ackTimer);
      signal.removeEventListener('abort', cancel);
      connection.abort();
      const joined = room;
      room = undefined;
      void joined?.leave().catch(() => undefined);
      if (joined) reportTransportPath('handoff', null);
    }

    function cancel(): void {
      finish({ ok: false, reason: 'cancelled' });
      leave();
    }

    function finish(result: HandoffReceiveResult, sendAck?: () => Promise<unknown>): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(retry);
      requested.clear();
      resolve(result);
      if (sendAck) {
        ackTimer = setTimeout(leave, ACK_GRACE_MS);
        void Promise.resolve()
          .then(sendAck)
          .catch(() => undefined)
          .finally(leave);
      } else {
        leave();
      }
    }

    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    void joinHandoffRoom(capability, connection.signal)
      .then(async (joined) => {
        if (settled) {
          void joined.leave().catch(() => undefined);
          return;
        }
        room = joined;
        const action = joined.makeAction(HANDOFF_ACTION);
        function request(peerId: string): void {
          if (settled || sender || (!requested.has(peerId) && requested.size >= MAX_HANDOFF_PEERS))
            return;
          const now = Date.now();
          if (
            now - (requested.get(peerId) ?? -Infinity) < HELLO_RETRY_MS ||
            !helloBudget.tryConsume(1, now)
          )
            return;
          requested.set(peerId, now);
          void action.send({ v, type: 'hello' }, { target: peerId }).catch(() => undefined);
        }
        joined.onPeerJoin = request;
        joined.onPeerLeave = (peerId) => {
          requested.delete(peerId);
          if (sender?.peerId === peerId) finish({ ok: false, reason: 'sender-left' });
        };
        action.onMessage = (raw, { peerId }) => {
          if (settled || !requested.has(peerId) || (sender && sender.peerId !== peerId)) return;
          if (Date.now() >= deadline) return finish({ ok: false, reason: 'timeout' });
          const type = raw && typeof raw === 'object' && 'type' in raw ? raw.type : undefined;
          if ((!sender && type !== 'meta') || (sender && type !== 'offer')) return;
          const refuse = (reason: HandoffRejection) =>
            finish({ ok: false, reason }, () =>
              action.send({ v, type: 'ack', ok: false, reason }, { target: peerId })
            );
          if (sender && !offerBudget.tryConsume()) return;
          const message = validateHandoffMessage(raw);
          if (message === 'too-large') return refuse('too-large');
          if (!sender) {
            if (message?.type !== 'meta') return;
            sender = { peerId, sizeChars: message.sizeChars };
            clearInterval(retry);
            onTitle(message.title);
            return;
          }
          if (message?.type !== 'offer' || message.scenarioJson.length !== sender.sizeChars) {
            return refuse('invalid');
          }
          const inspection = inspectImport(
            message.scenarioJson,
            'received by QR from a nearby device'
          );
          if (!inspection.ok) return refuse('invalid');
          // inspectImport assigned a fresh ID. This never overwrites the sender's
          // original or attaches the new copy to an editing channel.
          try {
            const saved = saveScenario(inspection.scenario);
            if (!saved.persisted) return refuse('save-failed');
            finish({ ok: true, id: saved.scenario.id, title: saved.scenario.meta.title }, () =>
              action.send({ v, type: 'ack', ok: true }, { target: peerId })
            );
          } catch {
            refuse('save-failed');
          }
        };
        function requestConnectedPeers(): void {
          for (const peerId of Object.keys(joined.getPeers())) request(peerId);
        }
        await waitForCollabRoomReady(joined, HANDOFF_RECEIVE_TIMEOUT_MS);
        if (!settled) reportTransportPath('handoff', describeCollabTransport());
        if (!settled && !sender) {
          requestConnectedPeers();
          retry = setInterval(requestConnectedPeers, HELLO_RETRY_MS);
        }
      })
      .catch((error) => {
        // The deploy's transport policy refused (config unreadable, bad relay,
        // relay required): say so now, so the user can retry.
        if (isCollabTransportUnavailable(error)) {
          finish({
            ok: false,
            reason: 'unavailable',
            message: error.message,
            retryable: error.reason === 'config-unavailable',
          });
        }
        // Any other unavailable transport is indistinguishable from nobody
        // sharing. The same deadline and fallback apply without probing another network.
      });
  });
}
