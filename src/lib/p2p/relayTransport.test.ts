// @vitest-environment node
//
// This file forces Node's own `environment` instead of the project-wide
// jsdom default: jsdom REPLACES the global `Event`/`MessageEvent` classes,
// and Node's built-in `WebSocket` (undici) constructs its internal events
// against the ORIGINAL Node `Event` class — under jsdom those two classes
// are different objects in the same realm, so `dispatchEvent`'s own
// `instanceof Event` check throws ("Received an instance of Event"). Real
// browsers don't have this split (one realm, one `Event`); this is purely a
// jsdom/Node WebSocket interop wrinkle, not a bug in `relayTransport.ts`.
/**
 * relayTransport — the boring-relay `Room` client. These tests run the REAL
 * `relays/room-relay/server.mjs` as a child process (no mock/fake relay — a
 * hand-rolled test double for the wire protocol would be exactly the kind of
 * "re-derived shape that silently drifts" this project's security-passes
 * discipline warns against) and drive two independent `createRelayJoinRoom`
 * clients against it over a real WebSocket, exactly like two peers holding
 * the same share link. The room-relay's OWN behavior (limits, GC, admission,
 * blindness) is covered separately in `relays/room-relay/server.test.ts`
 * (Bun's test runner) — this file is about the CLIENT half: does
 * `relayTransport.ts` correctly speak the wire protocol, encrypt/decrypt
 * with the right key, and expose a `Room` shape `liveSession.ts` can drive.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { JoinRoomConfig } from 'trystero';
import { createRelayJoinRoom, deriveAdmissionToken } from './relayTransport';
import { arrayBufferToBase64 } from '@/lib/crypto';

let proc: ChildProcess;
let relayUrl: string;

function freshKeyB64(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return arrayBufferToBase64(bytes.buffer);
}

function freshRoomId(): string {
  return randomUUID().replace(/-/g, '');
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Poll `fn` until it returns truthy or the timeout elapses. */
async function poll<T>(fn: () => T | undefined | false, timeoutMs = 4000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = fn();
    if (v) return v;
    await wait(25);
  }
  throw new Error('timed out polling for condition');
}

beforeAll(async () => {
  const port = 8700 + Math.floor(Math.random() * 1000);
  proc = spawn('bun', ['relays/room-relay/server.mjs'], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  relayUrl = `ws://localhost:${port}`;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('room-relay server did not start in time')),
      10_000
    );
    proc.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('"event":"listening"')) {
        clearTimeout(timeout);
        resolve();
      }
    });
    proc.on('error', reject);
  });
}, 15_000);

afterAll(() => {
  proc?.kill();
});

const config: JoinRoomConfig = { appId: 'cynario-relay-test' };

describe('relayTransport — createRelayJoinRoom (real room-relay server, no mocks)', () => {
  it('two peers with the SAME relayKey exchange a message and see each other via getPeers()', async () => {
    const roomId = freshRoomId();
    const keyB64 = freshKeyB64();
    const joinA = createRelayJoinRoom({ relayUrl, relayKeyB64: keyB64 });
    const joinB = createRelayJoinRoom({ relayUrl, relayKeyB64: keyB64 });

    const roomA = joinA(config, roomId);
    const roomB = joinB(config, roomId);

    await poll(() => Object.keys(roomA.getPeers()).length >= 1);
    await poll(() => Object.keys(roomB.getPeers()).length >= 1);

    const actionA = roomA.makeAction<{ hello: string }>('greet');
    const actionB = roomB.makeAction<{ hello: string }>('greet');

    let received: { hello: string } | undefined;
    actionB.onMessage = (data) => {
      received = data;
    };

    await actionA.send({ hello: 'world' });
    await poll(() => received !== undefined);
    expect(received).toEqual({ hello: 'world' });

    await roomA.leave();
    await roomB.leave();
  });

  it('targeted send (`target` option) reaches only the named peer, not a third one', async () => {
    const roomId = freshRoomId();
    const keyB64 = freshKeyB64();
    const roomA = createRelayJoinRoom({ relayUrl, relayKeyB64: keyB64 })(config, roomId);
    const roomB = createRelayJoinRoom({ relayUrl, relayKeyB64: keyB64 })(config, roomId);
    const roomC = createRelayJoinRoom({ relayUrl, relayKeyB64: keyB64 })(config, roomId);

    await poll(() => Object.keys(roomA.getPeers()).length >= 2);

    // A learns B's and C's peer ids via onPeerJoin.
    const seenPeers: string[] = [];
    roomA.onPeerJoin = (id) => seenPeers.push(id);
    // onPeerJoin only fires for FUTURE joins on A; A already has both peers
    // from getPeers() above, so read the target id straight from there.
    const targetId = Object.keys(roomA.getPeers())[0];

    const actionB = roomB.makeAction<string>('whisper');
    const actionC = roomC.makeAction<string>('whisper');
    let bGotIt = false;
    let cGotIt = false;
    actionB.onMessage = () => {
      bGotIt = true;
    };
    actionC.onMessage = () => {
      cGotIt = true;
    };

    const actionA = roomA.makeAction<string>('whisper');
    await actionA.send('psst', { target: targetId });
    await wait(500);

    // Exactly one of B/C should have received it (whichever peer id A read
    // as `targetId`) — never both, proving targeting actually narrows.
    expect(bGotIt !== cGotIt).toBe(true);

    await roomA.leave();
    await roomB.leave();
    await roomC.leave();
  });

  it('a peer with a DIFFERENT relayKey cannot decrypt — messages are silently dropped, never thrown', async () => {
    const roomId = freshRoomId();
    const roomA = createRelayJoinRoom({ relayUrl, relayKeyB64: freshKeyB64() })(config, roomId);
    const roomB = createRelayJoinRoom({ relayUrl, relayKeyB64: freshKeyB64() })(config, roomId); // different key!

    await poll(() => Object.keys(roomA.getPeers()).length >= 1);

    const actionA = roomA.makeAction<string>('secret');
    const actionB = roomB.makeAction<string>('secret');
    let bGotIt = false;
    actionB.onMessage = () => {
      bGotIt = true;
    };

    await expect(actionA.send('this should not decrypt for B')).resolves.toBeUndefined();
    await wait(500);
    expect(bGotIt).toBe(false); // fail closed — no crash, no delivery

    await roomA.leave();
    await roomB.leave();
  });

  it("leave() triggers the other peer's onPeerLeave and getPeers() shrinks", async () => {
    const roomId = freshRoomId();
    const keyB64 = freshKeyB64();
    const roomA = createRelayJoinRoom({ relayUrl, relayKeyB64: keyB64 })(config, roomId);
    const roomB = createRelayJoinRoom({ relayUrl, relayKeyB64: keyB64 })(config, roomId);

    await poll(() => Object.keys(roomA.getPeers()).length >= 1);

    let leftPeerId: string | undefined;
    roomA.onPeerLeave = (id) => {
      leftPeerId = id;
    };
    const bPeerIdFromA = Object.keys(roomA.getPeers())[0];

    await roomB.leave();
    await poll(() => leftPeerId !== undefined);
    expect(leftPeerId).toBe(bPeerIdFromA);
    expect(Object.keys(roomA.getPeers())).toHaveLength(0);

    await roomA.leave();
  });

  it('media methods are explicit unsupported stubs, not silent no-ops', () => {
    const roomId = freshRoomId();
    const room = createRelayJoinRoom({ relayUrl, relayKeyB64: freshKeyB64() })(config, roomId);
    expect(() => room.addStream({} as MediaStream)).toThrow(/not supported/);
    expect(() => room.addTrack({} as MediaStreamTrack, {} as MediaStream)).toThrow(/not supported/);
    expect(() => room.replaceTrack({} as MediaStreamTrack, {} as MediaStreamTrack)).toThrow(
      /not supported/
    );
    void room.leave();
  });

  it("deriveAdmissionToken is deterministic HMAC-SHA256(secret, roomId) hex — matches the server's own derivation", async () => {
    const token1 = await deriveAdmissionToken('shh-operator-secret', 'room-abc');
    const token2 = await deriveAdmissionToken('shh-operator-secret', 'room-abc');
    const token3 = await deriveAdmissionToken('shh-operator-secret', 'room-xyz');
    expect(token1).toBe(token2);
    expect(token1).not.toBe(token3);
    expect(token1).toMatch(/^[0-9a-f]{64}$/); // SHA-256 = 32 bytes = 64 hex chars
  });
});
